'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname,'..');
const read = name => fs.readFileSync(path.join(root,name),'utf8');
const fixture = () => JSON.parse(read('finance/public-burden/fixture.json'));
const now = new Date('2026-12-12T00:00:00Z');

const window = {document:{querySelector:() => null}, SignageView:{h:() => null}};
vm.runInNewContext(read('finance/public-burden/public-burden.js'),{window, Intl, Date});
const {validate} = window.SignagePublicBurden;
// Objects are rebuilt from JSON, as they are after a real response.
const check = change => { const data = fixture(); change(data); return validate(data, now); };
const year = (data, value) => data.years.find(entry => entry.year === value);

test('the synthetic fixture is valid and covers partial, complete and provisional years', () => {
  assert.equal(check(() => {}), true);
  assert.deepEqual([...new Set(fixture().years.map(entry => entry.status))], ['partial','complete','provisional']);
  assert.ok(fixture().years.some(entry => entry.cash === null));
  assert.equal(year(fixture(), 2014).items.find(item => item.id === 'resident_tax').amount, null);
});

const rejected = {
  'other schema':data => { data.schema = 'x'; },
  'no years':data => { data.years = []; },
  'years out of order':data => { data.years.reverse(); },
  'burden that is not the sum of its items':data => { year(data,2025).burden += 5; },
  'credits subtracted twice':data => { const entry = year(data,2025); entry.net -= entry.credits; entry.rate = entry.net / entry.income; },
  'credit total mismatch':data => { year(data,2025).credits += 5; },
  'benefit total mismatch':data => { year(data,2025).benefits += 5; },
  'wrong rate':data => { year(data,2025).rate += .01; },
  'complete year without a rate':data => { year(data,2025).rate = null; },
  'partial year with a rate':data => { year(data,2015).rate = .1; },
  'partial year with a net amount':data => { year(data,2015).net = 1; },
  'missing item shown as zero':data => { year(data,2015).items.find(item => item.status === 'missing').amount = 0; },
  'text amount':data => { year(data,2025).items[0].amount = '1'; },
  'duplicate item':data => { const entry = year(data,2015); entry.items.push(entry.items.find(item => item.amount === null)); },
  'cash total mismatch':data => { year(data,2025).cash.net += 5; },
  'refund counted as paid':data => { year(data,2025).cash.items.find(item => item.section === 'refund').section = 'tax'; },
  'missing resident total with an amount':data => { data.residentFiscal.find(row => row.status === 'missing').total = 5; },
  'missing benefit in a year with a rate':data => { const entry = year(data,2025); for (const item of entry.items) if (item.section === 'benefit') Object.assign(item, {amount:null, status:'missing'}); entry.benefits = null; entry.net = entry.burden; entry.rate = entry.net / entry.income; },
  'income that is not the sum of its items':data => { const entry = year(data,2025); entry.income *= 2; entry.rate /= 2; },
  'cash settlement in the annual view':data => { const entry = year(data,2025); entry.items.push({...entry.items[0], section:'settlement', id:'tax_payment'}); },
  'missing cash item':data => { Object.assign(year(data,2025).cash.items.at(-1), {amount:null, status:'missing'}); },
  'missing definition':data => { delete data.definitions.rate; }
};
for (const [name, change] of Object.entries(rejected)) {
  test('rejects ' + name, () => assert.equal(check(change), false));
}

test('the page loads its own versioned files and both menus link to it last in 家計', () => {
  const html = read('finance/public-burden/index.html');
  assert.match(html,/data-finance-view="finance_public_burden"/);
  assert.match(html,/public-burden\.js\?v=/);
  for (const [file, url] of [['index.html','finance/public-burden/'],['wi59-canary/index.html','../finance/public-burden/']]) {
    const menu = read(file).match(/finance: \[([\s\S]*?)\],/)[1];
    assert.ok(menu.trim().split('\n').at(-1).includes(`withVersionParam_('${url}')`), file);
  }
});
