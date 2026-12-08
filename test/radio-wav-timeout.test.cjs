const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

for (const page of ['index.html', 'wi59-canary/index.html']) {
  const html = fs.readFileSync(path.join(__dirname, '..', page), 'utf8');
  function script(start, end) {
    const first = html.indexOf(start);
    const last = html.indexOf(end, first + start.length);
    assert.ok(first >= 0 && last > first, start);
    return html.slice(first, last);
  }

  function fixture() {
    const timers = new Map();
    const clips = [];
    const events = [];
    let nextTimer = 0;
    class Audio {
      constructor() { clips.push(this); }
      play() {
        this.onplaying?.();
        if (this.src.includes('REJECTED')) return Promise.reject(new Error('synthetic play rejection'));
        if (this.src.includes('NEXT')) queueMicrotask(() => this.onended());
        return new Promise(() => {});
      }
      pause() { this.paused = true; }
      removeAttribute(name) { delete this[name]; }
      load() { this.released = true; }
    }
    const context = vm.createContext({
      Audio,
      setTimeout(callback, delay) {
        timers.set(++nextTimer, {callback, delay});
        return nextTimer;
      },
      clearTimeout(id) { timers.delete(id); },
      VOICE_BASE:'voice/', CLOCK_VOICE_BASE:'clock/', wait:async () => {},
      radioDiagNow_:() => 0, radioDiagElapsed_:() => 0,
      radioDiagEvent_:(_context, event) => events.push(event),
    });
    vm.runInContext(script('const WAV_CLIP_TIMEOUT_MS', page === 'index.html'
      ? 'async function playRadioUnavailableCue_' : 'function playStoredMp3Base64'), context);
    vm.runInContext(script('async function playRadioQueue(items', '    /**'), context);
    return {context, timers, clips, events};
  }

  test(page + ' stops and releases a stalled clip, then plays the next clip', {timeout:1000}, async () => {
    const {context, timers, clips, events} = fixture();
    const playback = context.playRadioQueue([{type:'wav', key:'STALLED'}, {type:'wav', key:'NEXT'}], {}, () => {});
    const [stalled] = clips;
    const lateEnded = stalled.onended;
    const [timer] = timers.values();
    assert.equal(timer.delay, 20000);
    assert.equal(stalled.src, 'voice/STALLED.wav');
    timer.callback();
    lateEnded();
    const result = await playback;
    assert.equal(clips.length, 2);
    for (const clip of clips) {
      assert.equal(clip.paused, true);
      assert.equal(clip.released, true);
      assert.equal(clip.src, undefined);
      assert.equal(clip.onended, null);
      assert.equal(clip.onerror, null);
    }
    assert.equal(timers.size, 0);
    if (page === 'index.html') {
      assert.equal(result.wavFailed, 1);
      assert.equal(result.wavComplete, 1);
      assert.deepEqual(events.map(event => [event.index, event.event, event.errorClass]), [
        [0, 'play-start', undefined], [0, 'play-error', 'timeout'],
        [1, 'play-start', undefined], [1, 'play-ended', undefined],
      ]);
    }
  });

  test(page + ' clears the deadline and releases the clip on play rejection', {timeout:1000}, async () => {
    const {context, timers, clips} = fixture();
    assert.equal(await context.playWav('REJECTED', 'voice/'), 'play-rejected');
    assert.equal(timers.size, 0);
    assert.equal(clips[0].released, true);
  });
}
