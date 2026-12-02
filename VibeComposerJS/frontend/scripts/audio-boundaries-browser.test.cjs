const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { findBrowser, createBrowserServer, listen, launchBrowser, closeBrowser, watchBrowser } = require('./support/browser-harness.cjs');

test('shaker onset respects velocity and region export fades to its exact end', { skip: !findBrowser() }, async () => {
  const esbuild = require(require.resolve('esbuild', { paths: [path.dirname(require.resolve('@angular/build/package.json'))] }));
  const bundle = esbuild.buildSync({ stdin: { contents: `
    export { prepareProjectAudio, renderPreparedAudio } from './src/app/core/audio/audio-export';
    export { createInstrumentEngine } from './src/app/core/audio/create-instrument-engine';
    export { DEFAULT_PROJECT } from './src/app/core/project/project-defaults';`,
    resolveDir: path.join(__dirname, '..'), loader: 'ts' }, bundle: true, write: false,
    format: 'iife', globalName: 'Audio', platform: 'browser' }).outputFiles[0].text;
  const html = '<!doctype html><script>' + bundle + '</script><script>(' + (async () => {
    try {
      const rate = 48000;
      const ctx = new OfflineAudioContext(1, rate, rate);
      const synth = await Audio.createInstrumentEngine(ctx, 'chiptune');
      // Use a known nonzero first noise sample, independent of TinySynth's RNG.
      synth.synth.noiseBuf.n0.getChannelData(0).fill(.8);
      const starts = [.125, .375 + 1e-12, .625 + .25 / rate];
      const voices = starts.flatMap(start => synth.schedule(ctx.destination, 0, true, 82, 60, start, .1));
      const pcm = (await ctx.startRendering()).getChannelData(0);
      const onsets = starts.map(start => {
        const frame = Math.floor(start * rate);
        return Array.from(pcm.subarray(frame - 1, frame + 5));
      });
      voices.forEach(voice => voice.dispose());
      synth.dispose();

      const defaults = Audio.DEFAULT_PROJECT;
      const melody = defaults.tracks.find(track => track.role === 'melody');
      // Xylophone's longer release keeps the voice cutoff outside the export fade.
      const track = { ...melody, mix: { ...melody.mix, program: 13, muted: false, solo: false } };
      const project = { ...defaults, tempoBpm: 120, tracks: [track],
        arrangement: [{ ...defaults.arrangement[0], measures: 1, trackPresence: { [track.id]: true },
          trackPhrases: { [track.id]: [{ id: 'held', startBeat: 0, durationBeats: 2, midi: 60, velocity: 100 }] },
        }] };
      const render = region => {
        const prepared = Audio.prepareProjectAudio(project, region);
        return Audio.renderPreparedAudio(prepared, prepared.tracks, { kind: 'chiptune', normalize: false });
      };
      const full = await render();
      const region = await render({ startBeat: 0, endBeat: .25001 });
      const tiny = await render({ startBeat: 0, endBeat: .000001 });
      const frameCount = region.frameCount;
      const channels = [0, 1].map(channel => {
        const reference = full.buffer.getChannelData(channel), clipped = region.buffer.getChannelData(channel);
        let bodyDifference = 0, fadeDifference = 0, referencePeak = 0;
        const last = frameCount - 1, fadeFrames = .005 * rate;
        for (let frame = 0; frame < frameCount; frame++) {
          if (frame <= last - fadeFrames) bodyDifference = Math.max(bodyDifference, Math.abs(clipped[frame] - reference[frame]));
          else {
            referencePeak = Math.max(referencePeak, Math.abs(reference[frame]));
            fadeDifference = Math.max(fadeDifference, Math.abs(clipped[frame] - reference[frame] * (last - frame) / fadeFrames));
          }
        }
        return { bodyDifference, fadeDifference, referencePeak, last: clipped[last], single: tiny.buffer.getChannelData(channel)[0] };
      });
      await fetch('/result', { method: 'POST', body: JSON.stringify({ onsets, channels, frameCount, tinyFrames: tiny.frameCount }) });
    } catch (error) {
      await fetch('/result', { method: 'POST', body: JSON.stringify({ error: error.stack }) });
    }
  }).toString() + ')();</script>';
  let resolve, reject;
  const result = new Promise((done, fail) => { resolve = done; reject = fail; });
  result.catch(() => {});
  const server = createBrowserServer({ html, resolve, reject });
  await listen(server);
  const child = launchBrowser(findBrowser(), ['--headless', '--disable-gpu', '--no-first-run',
    '--autoplay-policy=no-user-gesture-required', 'http://127.0.0.1:' + server.address().port]);
  const watchdog = watchBrowser(child, reject, 30000);
  try {
    const output = await result;
    assert.equal(output.error, undefined);
    for (const onset of output.onsets) {
      const peak = Math.max(...onset.map(Math.abs));
      assert.ok(peak > .035 && peak < .045, 'shaker onset stays at velocity-scaled gain: ' + onset);
      assert.equal(onset[0], 0);
    }
    assert.equal(output.frameCount, 6001);
    assert.equal(output.tinyFrames, 1);
    for (const { bodyDifference, fadeDifference, referencePeak, last, single } of output.channels) {
      assert.ok(referencePeak > .01, 'the region cuts through audible PCM');
      assert.ok(bodyDifference < 1e-5, 'the PCM before the fade is unchanged');
      assert.ok(fadeDifference < 1e-5, 'the final 5 ms taper linearly: ' + JSON.stringify(output.channels));
      assert.ok(Math.abs(last) < 1e-6 && single === 0, 'each channel ends in silence: ' + last + ', ' + single);
    }
  } finally { await closeBrowser({ child, server, watchdog }); }
});
