'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {webcrypto}=require('node:crypto');

test('PC encrypts an existing key for the kiosk without exposing plaintext in the relay',async()=>{
  const keys=await webcrypto.subtle.generateKey({name:'RSA-OAEP',modulusLength:2048,
    publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},false,['encrypt','decrypt']);
  const publicKey=Buffer.from(await webcrypto.subtle.exportKey('spki',keys.publicKey)).toString('base64url');
  const credential='sg1_'+ 'a'.repeat(43),requestId='a'.repeat(32);
  let sent;
  const root={
    module:{exports:{}},location:{protocol:'https:'},crypto:webcrypto,
    atob:value=>Buffer.from(value,'base64').toString('binary'),
    btoa:value=>Buffer.from(value,'binary').toString('base64'),
    TextEncoder,
    localStorage:{getItem:key=>key==='signage.scoped-key.v1'?credential:null},
    fetch:async(_url,options)=>{sent=JSON.parse(options.body);return {ok:true,json:async()=>({ok:true,state:'approved'})};},
    AbortController,setTimeout,clearTimeout,Uint8Array,
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../wi59-canary/assets/signage-boundary.js'),'utf8'),root);
  const result=await root.module.exports.approvePairing('https://script.google.com/macros/s/'+'a'.repeat(40)+'/exec',requestId,publicKey);
  assert.equal(result.state,'approved');
  assert.equal(sent.action,'pairApprove');
  assert.equal(sent.requestId,requestId);
  assert(!sent.ciphertext.includes(credential));
  const decrypted=await webcrypto.subtle.decrypt({name:'RSA-OAEP'},keys.privateKey,Buffer.from(sent.ciphertext,'base64url'));
  assert.equal(new TextDecoder().decode(decrypted),credential);
});

const pairingScript=fs.readFileSync(path.join(__dirname,'../wi59-canary/setup/pairing.js'),'utf8');
function setup(search,{removalFails=false,saved=true}={}){
  const events=[];
  const elements=Object.fromEntries(['pairStart','pairAdmin','pairStatus','pairBegin','pairReplace',
    'pairRefresh','pairRequests','status'].map(id=>[id,{}]));
  const window={
    document:{getElementById:id=>elements[id]},
    location:{href:'https://example.test/setup/'+search,reload(){events.push('reload');}},
    history:{replaceState(_state,_title,url){events.push(new URL(url).search);}},
    SignageBoundary:{
      credentialStatus:()=>saved?'saved':'not_configured',
      removeCredential(){
        if(removalFails)throw Error('storage');
        events.push('remove');
      },
      async request(_url,{action}){events.push(action);return {pending:[]};},
      saveCredential(){events.push('save');}
    },
    btoa,atob,
    crypto:{
      subtle:{
        async generateKey(){return {};},
        async exportKey(){return new Uint8Array(1);},
        async decrypt(){return new Uint8Array(1);}
      },
      getRandomValues:value=>value
    },
    async fetch(_url,options){
      const {action}=JSON.parse(options.body);
      events.push(action);
      const code='ABCDEF12';
      return {ok:true,json:async()=>action==='pairBegin'
        ?{ok:true,requestId:'a'.repeat(32),code,expiresAt:Date.now()+60000}
        :{ok:true,state:'approved',code,ciphertext:'a'.repeat(342)}};
    }
  };
  elements.pairRequests.replaceChildren=()=>{};
  vm.runInNewContext(pairingScript,{window,URL,AbortController,TextDecoder,clearTimeout,
    setTimeout:(callback,delay)=>delay===5000?queueMicrotask(callback):0});
  return {elements,events};
}

test('replaces a stored key only after an explicit click and saves after approval',async()=>{
  const {elements,events}=setup('?replace=1&other=kept');
  assert.deepEqual(events,[]);
  assert.equal(elements.pairReplace.hidden,false);
  assert.equal(elements.pairBegin.hidden,true);
  await elements.pairReplace.onclick();
  assert.deepEqual(events,['remove','pairBegin','pairPoll','save','?other=kept','reload']);
  assert.equal(elements.pairReplace.hidden,true);
  assert.equal(elements.pairBegin.hidden,false);
});

test('keeps ordinary setup and approval available and stops when key removal fails',async()=>{
  const registered=setup('');
  assert.equal(registered.elements.pairAdmin.hidden,false);
  assert.equal(registered.elements.pairReplace.hidden,true);
  assert.deepEqual(registered.events,['pairList']);
  const unregistered=setup('',{saved:false});
  assert.equal(unregistered.elements.pairBegin.hidden,false);
  assert.equal(unregistered.elements.pairReplace.hidden,true);
  const failed=setup('?replace=1',{removalFails:true});
  await failed.elements.pairReplace.onclick();
  assert.deepEqual(failed.events,[]);
  assert.equal(failed.elements.pairReplace.hidden,false);
  assert.match(failed.elements.pairStatus.textContent,/保存領域/);
});
