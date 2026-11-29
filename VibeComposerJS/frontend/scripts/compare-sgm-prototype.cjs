// Render the local reference, fit the GM/Standard kit bank, and make a listening comparison.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadMusic } = require('./music-loader.cjs');
const { findBrowser, createBrowserServer, listen, launchBrowser, watchBrowser, closeBrowser } =
  require('./support/browser-harness.cjs');
const { RATE, VELOCITY, SECONDS } = require('./support/sgm-patch-fit.cjs');
const { isNoise } = require('./support/sgm-noise-cleanup.cjs');

const frontend = path.resolve(__dirname, '..');
const fit = process.argv.includes('--fit');
const cleanup = process.argv.includes('--cleanup-noise');
const sourcePath = path.join(frontend, '../SGM-V2.01.sf2');
const outputDir = path.join(frontend, cleanup ? '.angular/sgm-noise-cleanup' : '.angular/sgm-prototype');
const outputSource = path.join(frontend, 'src/app/core/audio/sgm-prototype-patches.ts');
const variants = [['reference', 'SGM SF2'], cleanup ? ['before', 'SGM before cleanup'] : ['stock', 'Stock TinySynth'],
  ['fitted', cleanup ? 'SGM after cleanup' : 'SGM (TinySynth)']];
const original = [
  { key: 'PipeOrgan', name: 'Pipe organ', program: 19, midi: [48, 60, 72, 55, 67] },
  { key: 'AcousticBass', name: 'Acoustic bass', program: 32, midi: [36, 45, 55, 40, 48] },
  { key: 'Trumpet', name: 'Trumpet', program: 56, midi: [53, 60, 69, 57, 65] },
  { key: 'Piano', name: 'Acoustic grand piano', program: 0, midi: [48, 60, 72, 55, 67] },
  { key: 'NylonGuitar', name: 'Nylon guitar', program: 24, midi: [45, 55, 64, 50, 60] },
  { key: 'Kick', name: 'Kick (MIDI 36)', program: 0, drum: 36 },
  { key: 'Snare', name: 'Snare (MIDI 38)', program: 0, drum: 38 },
];
const { GM_INSTRUMENTS } = loadMusic('gm-instruments.ts');
const { DRUM_INSTRUMENTS } = loadMusic('drum-instruments.ts');
const melodicNotes = program => program >= 32 && program <= 39 || program === 43
  ? [36, 48, 60, 43, 55] : [48, 60, 72, 55, 67];
const instruments = [
  ...original.map(instrument => ({ ...instrument, original: true })),
  ...GM_INSTRUMENTS.filter(({ program }) => !original.some(item => !item.drum && item.program === program))
    .map(({ program, name }) => ({ key: 'Program' + program, name, program, midi: melodicNotes(program),
      // The SGM helicopter takes 2.4 seconds to reach the top of its attack.
      hold: program === 125 ? 3.4 : undefined })),
  ...DRUM_INSTRUMENTS.filter(({ midi }) => !original.some(item => item.drum === midi))
    .map(({ midi, name }) => ({ key: 'Drum' + midi, name: `${name} (MIDI ${midi})`, program: 0, drum: midi })),
].map(instrument => ({ ...instrument, probes: instrument.drum
  ? [VELOCITY, 70, 115].map((velocity, i) => ({ midi: instrument.drum, velocity, training: i === 0 }))
  : instrument.midi.map((midi, i) => ({ midi, velocity: i < 3 ? VELOCITY : i === 3 ? 70 : 115, training: i < 3 })) }));

function loadBank() {
  const { Sf2Bank } = loadMusic('../audio/sf2-resolver.ts');
  const bytes = fs.readFileSync(sourcePath);
  return new Sf2Bank(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}

function loadReference(bank, batch) {
  const samples = {};
  const sources = batch.map(instrument => {
    const { drum, program } = instrument;
    const preset = bank.resolve(drum ? 128 : 0, program);
    const probes = instrument.probes.map(probe => {
      const regions = preset.regions.filter(({ keyRange, velRange }) =>
        probe.midi >= keyRange[0] && probe.midi <= keyRange[1]
        && probe.velocity >= velRange[0] && probe.velocity <= velRange[1]);
      assert.ok(regions.length, `${instrument.name} has no region for MIDI ${probe.midi} at velocity ${probe.velocity}`);
      for (const region of regions) {
        if (region.sample in samples) continue;
        const pcm16 = Int16Array.from(bank.pcm(region), value => value * 32768);
        samples[region.sample] = Buffer.from(pcm16.buffer).toString('base64');
      }
      return { ...probe, preset: { ...preset, regions } };
    });
    return { ...instrument, probes };
  });
  return { sources, samples };
}

async function runBrowser({ sources, samples, current, cleanup }) {
  const { TinySynthEngine, Sf2InstrumentEngine, measureInstrumentProbe, fitMelodic, fitDrum, fitResonantPatch, compare,
    RATE, HOLD, SECONDS, MAX_CALIBRATION_GAIN, cleanMelodicNoise, isNoise, noiseLevels, noisePolicy } = Prototype;
  document.title = 'Decoding SGM comparison samples';
  // Keep noise-based fitting diagnostics repeatable without changing runtime randomness.
  const noiseSeed = 0x51f15e;
  let entropy = noiseSeed;
  Math.random = () => {
    entropy ^= entropy << 13; entropy ^= entropy >>> 17; entropy ^= entropy << 5;
    return (entropy >>> 0) / 4294967296;
  };
  const decode = text => Uint8Array.from(atob(text), character => character.charCodeAt(0));
  const pcm = Object.fromEntries(Object.entries(samples).map(([key, encoded]) =>
    [key, new Int16Array(decode(encoded).buffer)]));
  const lead = .04, leadFrames = RATE * lead;
  const render = async (createEngine, instrument, probe) => {
    // Use the same noise seed for both synth variants of this probe, including
    // when running the comparison with the already generated patch bank.
    entropy = noiseSeed ^ (probe.midi << 8) ^ probe.velocity;
    const clipFrames = Math.round(RATE * (SECONDS + (instrument.hold ?? HOLD) - HOLD));
    const context = new OfflineAudioContext(2, leadFrames + clipFrames, RATE);
    const engine = createEngine(context);
    const voices = [];
    try {
      await engine.prepare();
      voices.push(...engine.schedule(context.destination, instrument.program, !!instrument.drum,
        probe.midi, probe.velocity, lead, instrument.drum ? .2 : instrument.hold ?? HOLD));
      await engine.flush();
      const audio = await context.startRendering();
      const left = audio.getChannelData(0), right = audio.getChannelData(1);
      const mono = left.subarray(leadFrames).map((value, i) => (value + right[i + leadFrames]) / 2);
      if (!mono.some(value => Math.abs(value) > 1e-6) || !mono.every(Number.isFinite)) {
        throw Error(`Invalid PCM for ${instrument.name} at MIDI ${probe.midi}`);
      }
      return mono;
    } finally {
      voices.forEach(voice => voice.dispose());
      engine.dispose();
    }
  };
  const patches = current ? structuredClone(current) : { melodic: {}, drums: {}, waves: {} };
  const gains = { melodic: {}, drums: {} };
  for (const instrument of sources) {
    document.title = 'Rendering ' + instrument.name;
    const { drum, program, probes, original, hold } = instrument;
    const ref = [];
    for (const probe of probes) {
      document.title = `Rendering ${instrument.name} reference MIDI ${probe.midi} velocity ${probe.velocity}`;
      const { preset } = probe;
      ref.push(await render(context => new Sf2InstrumentEngine(context, {
        resolve: () => preset,
        pcm: region => Float32Array.from(pcm[region.sample], value => value / 32768),
        toSmplr: () => ({ samples: { baseUrl: '', formats: [] }, groups: [{ regions: preset.regions }] }),
      }), instrument, probe));
    }
    const makeFitted = context => new TinySynthEngine(context, patches);
    if (!current) {
      document.title = 'Fitting ' + instrument.name;
      if (drum) {
        patches.drums[drum - 35] = original ? fitDrum(ref[0], drum === 36)
          : fitResonantPatch(ref[0], { percussion: true });
      } else if (program >= 119) {
        // Sound effects often have energy unrelated to the played pitch.
        patches.melodic[program] = fitResonantPatch(ref[1], { percussion: false, hold });
      } else {
        const tonal = fitMelodic(probes.flatMap(({ midi, training }, i) =>
          training ? [{ midi, pcm: ref[i] }] : []), instrument.key, patches.waves);
        patches.melodic[program] = tonal;
        if (!original) {
          // Score a resonant/noise model on the center training note when a
          // harmonic patch misses substantial energy or an evolving attack.
          const center = 1;
          const score = async () => {
            const audio = await render(makeFitted, instrument, probes[center]);
            const { envelopeDb, spectralDistance } = compare(ref[center], audio, false);
            return { spectralDistance, combined: spectralDistance + .035 * envelopeDb };
          };
          const harmonic = tonal.length ? await score() : { spectralDistance: 1, combined: Infinity };
          if (harmonic.spectralDistance >= .27) {
            const resonant = fitResonantPatch(ref[center], { percussion: false, midi: probes[center].midi });
            if (resonant.length) {
              patches.melodic[program] = resonant;
              if ((await score()).combined < harmonic.combined - .015) {
                for (const { w } of tonal) delete patches.waves[w];
              } else patches.melodic[program] = tonal;
            }
          }
        }
      }
    }
    const oldOperators = current?.melodic[program];
    const renderPatch = (operators, waves, index) => render(context => new TinySynthEngine(context, {
      melodic: { [program]: operators }, drums: {}, waves,
    }), instrument, probes[index]);
    let policy, changed = false;
    if (!drum && (cleanup || !current) && patches.melodic[program].some(isNoise)) {
      document.title = 'Checking noise layers for ' + instrument.name;
      const before = patches.melodic[program];
      const clean = await cleanMelodicNoise({ program, name: instrument.key, probes, reference: ref, before,
        waves: Object.fromEntries(before.filter(({ w }) => patches.waves[w]).map(({ w }) => [w, patches.waves[w]])),
        render: renderPatch });
      changed = clean.operators !== before;
      policy = clean.policy;
      if (changed) {
        patches.melodic[program] = clean.operators;
        Object.assign(patches.waves, clean.waves);
      }
    }
    if (!current || changed) {
      const operators = drum ? patches.drums[drum - 35] : patches.melodic[program];
      if (!operators.length) throw Error('No audible operators fitted for ' + instrument.name);
      document.title = 'Calibrating ' + instrument.name;
      const measure = () => {
        entropy = noiseSeed;
        return measureInstrumentProbe(program, !!drum, drum ?? 60, makeFitted);
      };
      let gain = await measure();
      // Very quiet reference programs need a louder raw patch to leave enough
      // room within the app's normalization range. Keep carrier ratios intact.
      for (let i = 0; i < 4 && gain === MAX_CALIBRATION_GAIN; i++) {
        for (const operator of operators) operator.v *= 2;
        gain = await measure();
      }
      (drum ? gains.drums : gains.melodic)[drum ?? program] = Number(gain.toFixed(6));
    }
    const second = cleanup ? 'before' : 'stock';
    const clips = { reference: [], [second]: [], fitted: [] };
    const metrics = [];
    for (const [i, probe] of probes.entries()) {
      document.title = `Comparing ${instrument.name} MIDI ${probe.midi} velocity ${probe.velocity}`;
      const reference = ref[i];
      const prior = cleanup
        ? await render(context => new TinySynthEngine(context, current), instrument, probe)
        : await render(context => new TinySynthEngine(context), instrument, probe);
      const fitted = await render(makeFitted, instrument, probe);
      const compareProbe = audio => compare(reference, audio, !!drum, hold, cleanup);
      let noise;
      if (cleanup) {
        const measureNoise = async (operators, full) => {
          const layers = operators.filter(isNoise);
          return layers.length ? noiseLevels(await renderPatch(layers, {}, i), full, hold) : { attack: 0, body: 0 };
        };
        const before = await measureNoise(oldOperators, prior);
        const after = changed ? await measureNoise(patches.melodic[program], fitted) : before;
        noise = { before, after };
      }
      metrics.push({ midi: probe.midi, velocity: probe.velocity, training: probe.training,
        [second]: compareProbe(prior), fitted: compareProbe(fitted), ...(noise ? { noise } : {}) });
      if (!original && !(cleanup && program === 16) && i !== (drum ? 2 : 4)) continue;
      const all = [reference, prior, fitted];
      const levels = all.map(audio => Math.sqrt(audio.reduce((sum, value) => sum + value * value, 0) / audio.length));
      const peaks = all.map(audio => audio.reduce((max, value) => Math.max(max, Math.abs(value)), 0));
      const level = Math.min(.085, ...peaks.map((peak, j) => .89 * levels[j] / peak));
      all.forEach((audio, j) => {
        const data = Int16Array.from(audio, value => Math.round(value * level / levels[j] * 32767));
        const bytes = new Uint8Array(data.buffer);
        let chars = '';
        for (let offset = 0; offset < bytes.length; offset += 8192) {
          chars += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
        }
        clips[['reference', second, 'fitted'][j]].push(btoa(chars));
      });
    }
    // Send one instrument at a time to keep each request within the browser broker's limits.
    const response = await fetch('/result', { method: 'POST',
      body: JSON.stringify({ row: { key: instrument.key, name: instrument.name, program, drum, original, hold,
        ...(cleanup ? { policy: policy ?? noisePolicy(program).label, changed } : {}), metrics, clips } }) });
    if (!response.ok) throw Error('Could not write comparison for ' + instrument.name);
  }
  document.title = 'Writing SGM comparison';
  return { patches, gains };
}

async function renderComparison(input) {
  const browser = findBrowser();
  if (!browser) throw Error('Set OVERVIEW_TEST_BROWSER or start the protected browser broker.');
  const esbuild = require(require.resolve('esbuild', { paths: [path.dirname(require.resolve('@angular/build/package.json'))] }));
  const bundle = esbuild.buildSync({ stdin: {
    contents: `export { TinySynthEngine } from './src/app/core/audio/tiny-synth-engine';
      export { Sf2InstrumentEngine } from './src/app/core/audio/sf2-instrument-engine';
      export { measureInstrumentProbe, MAX_CALIBRATION_GAIN } from './src/app/core/audio/instrument-calibration';
      export { RATE, HOLD, SECONDS, fitMelodic, fitDrum, fitResonantPatch, compare } from './scripts/support/sgm-patch-fit.cjs';
      export { cleanMelodicNoise, isNoise, noiseLevels, noisePolicy } from './scripts/support/sgm-noise-cleanup.cjs';`,
    resolveDir: frontend, loader: 'ts',
  }, bundle: true, write: false, format: 'iife', globalName: 'Prototype', platform: 'browser' }).outputFiles[0].text;
  const json = JSON.stringify(input).replaceAll('<', '\\u003c');
  const html = `<!doctype html><meta charset="utf-8"><title>Loading SGM comparison</title>
    <script>window.addEventListener('error', event => fetch('/result', {
      method: 'POST', body: JSON.stringify({ error: event.error?.stack ?? event.message })
    }));</script>
    <script>${bundle}</script><script type="application/json" id="input">${json}</script><script>
    (${runBrowser})(JSON.parse(document.getElementById('input').textContent)).then(
      result => fetch('/result', { method: 'POST', body: JSON.stringify(result) }),
      error => fetch('/result', { method: 'POST', body: JSON.stringify({ error: document.title + ': ' + error.stack }) }));
    </script>`;
  let resolve, reject;
  const result = new Promise((done, fail) => { resolve = done; reject = fail; });
  result.catch(() => {});
  const rows = [];
  const server = createBrowserServer({ html, reject, resolve: output => {
    if (output.row) rows.push(output.row);
    else resolve(output);
  } });
  await listen(server);
  const child = launchBrowser(browser, ['--headless', '--disable-gpu', '--no-first-run',
    '--autoplay-policy=no-user-gesture-required',
    `http://127.0.0.1:${server.address().port}`]);
  const watchdog = watchBrowser(child, reject, 90000);
  try {
    const output = await result;
    if (output.error) throw Error(output.error);
    assert.equal(rows.length, input.sources.length);
    return { ...output, rows };
  } finally { await closeBrowser({ child, server, watchdog }); }
}

function wav(clips) {
  const silence = Buffer.alloc(RATE * .18 * 2);
  const pcm = Buffer.concat(clips.flatMap(clip => [silence, Buffer.from(clip, 'base64')]));
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVEfmt ', 8); header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(RATE, 24); header.writeUInt32LE(RATE * 2, 28);
  header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36); header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function writeComparison(rows) {
  fs.mkdirSync(outputDir, { recursive: true });
  const notes = row => (row.original || cleanup && row.program === 16 ? row.metrics : row.metrics.slice(-1)).map(({ midi, velocity, training }) =>
    `${midi} at ${velocity}${training ? '' : ' (held out)'}`).join(' · ');
  const title = cleanup ? 'SGM Noise Cleanup Listening Comparison' : 'SGM Listening Comparison';
  const html = rows.map(row => `<section><h2>${row.name}</h2>
    <p>${row.drum ? 'Standard kit' : 'GM program ' + (row.program + 1)}${row.policy ? ' · ' + row.policy : ''} · MIDI note and velocity · ${notes(row)}</p>
    <div>${variants.map(([key, title]) => `<label>${title}<audio controls preload="none" src="${row.key}-${key}.wav"></audio></label>`).join('')}</div></section>`);
  fs.writeFileSync(path.join(outputDir, 'index.html'), `<!doctype html><html lang="en"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
    <style>
      *{box-sizing:border-box}body{font:16px system-ui;margin:2.5rem auto;max-width:72rem;padding:0 1.25rem;color:#202322;background:#f5f6f2}
      section{background:#fff;border:1px solid #d8ded8;border-radius:10px;margin:1rem 0;padding:1.25rem}
      h2{font-size:1.15rem;margin:0}p{color:#4e5953}section div{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:1rem}
      label{display:grid;gap:.5rem;font-size:.9rem;font-weight:600}audio{width:100%}a{color:#275446}
      input{padding:.65rem;border:1px solid #78877c;border-radius:6px;font:inherit;width:min(100%,30rem)}
    </style><main><h1>${title}</h1>
    <p>Compare level-matched mono renders of the same notes. SGM v2.01 reference by Shan.</p>
    <label>Find an instrument <input id="search" type="search" placeholder="Name, GM program or drum note"></label>
    <p><a href="metrics.json">Envelope and spectrum measurements</a></p>
    ${html.join('\n')}</main>
    <script>
    document.getElementById('search').addEventListener('input', event => {
      const query = event.target.value.trim().toLowerCase();
      for (const section of document.querySelectorAll('section')) {
        section.hidden = !section.textContent.toLowerCase().includes(query);
        if (section.hidden) section.querySelectorAll('audio').forEach(audio => audio.pause());
      }
    });
    document.addEventListener('play', event => {
      for (const player of document.querySelectorAll('audio')) if (player !== event.target) player.pause();
    }, true);</script></html>`);
  for (const { key: instrument, clips } of rows) {
    for (const [key] of variants) fs.writeFileSync(path.join(outputDir, `${instrument}-${key}.wav`), wav(clips[key]));
  }
  const report = rows.map(({ clips, ...row }) => row);
  fs.writeFileSync(path.join(outputDir, 'metrics.json'), JSON.stringify({ sampleRate: RATE, clipSeconds: SECONDS, instruments: report }, null, 2));
  const groups = cleanup ? [['Refitted', report.filter(row => row.changed)], ['Intentional noise', report.filter(row => !row.changed)]]
    : [['GM programs', report.filter(row => !row.drum)], ['Standard kit', report.filter(row => row.drum)]];
  const second = cleanup ? 'before' : 'stock';
  console.table(groups.map(([group, items]) => {
    const heldOut = items.flatMap(({ metrics }) => metrics.filter(probe => !probe.training));
    const mean = (variant, metric) => (heldOut.reduce((sum, probe) => sum + probe[variant][metric], 0) / heldOut.length).toFixed(3);
    return { group, 'Patches': items.length, [second + ' envelope (dB)']: mean(second, 'envelopeDb'),
      'Fitted envelope (dB)': mean('fitted', 'envelopeDb'), [second + ' spectrum']: mean(second, 'spectralDistance'),
      'Fitted spectrum': mean('fitted', 'spectralDistance'),
      ...(cleanup ? { 'before narrow-band spectrum': mean('before', 'spectralDetailDistance'),
        'fitted narrow-band spectrum': mean('fitted', 'spectralDetailDistance') } : {}) };
  }));
}

function selectPatches(bank, batch) {
  const patches = { melodic: {}, drums: {}, waves: {} };
  for (const { drum, program } of batch) {
    const group = drum ? 'drums' : 'melodic';
    const key = drum ? drum - 35 : program;
    const operators = bank[group][key];
    assert.ok(operators?.length, `Missing fitted patch ${group} ${key}; run with --fit`);
    patches[group][key] = operators;
    for (const { w } of operators) if (bank.waves[w]) patches.waves[w] = bank.waves[w];
  }
  return patches;
}

async function main() {
  assert.ok(!(fit && cleanup), 'Choose either --fit or --cleanup-noise');
  const baselineIndex = process.argv.indexOf('--baseline');
  const baseline = baselineIndex === -1 ? outputSource : path.resolve(process.argv[baselineIndex + 1] ?? '');
  assert.ok(baselineIndex === -1 || cleanup && fs.statSync(baseline).isFile(), 'Use --baseline FILE with --cleanup-noise');
  const saved = fit ? undefined : loadMusic(baseline);
  const current = saved?.SGM_PROTOTYPE_PATCHES;
  const bank = loadBank();
  const patches = cleanup ? structuredClone(current) : { melodic: {}, drums: {}, waves: {} };
  const gains = cleanup ? structuredClone(saved.SGM_PROTOTYPE_GAINS) : { melodic: {}, drums: {} };
  const rows = [];
  const targets = cleanup ? instruments.filter(({ drum, program }) => !drum && current.melodic[program].some(isNoise)) : instruments;
  if (cleanup) {
    fs.mkdirSync(outputDir, { recursive: true });
    const snapshot = path.join(outputDir, 'before-patches.ts');
    if (path.relative(snapshot, baseline)) fs.copyFileSync(baseline, snapshot);
  }
  // Decode and release one set of reference samples at a time, especially for
  // stereo multilayer patches. Each Chromium fixture has its own audio graph.
  const batchSize = 8;
  for (let start = 0; start < targets.length; start += batchSize) {
    const batch = targets.slice(start, start + batchSize);
    console.log(`${cleanup ? 'Auditing' : fit ? 'Fitting' : 'Comparing'} ${start + 1}–${start + batch.length} of ${targets.length}: ${batch[0].name} … ${batch.at(-1).name}`);
    const result = await renderComparison({ ...loadReference(bank, batch), current: current && selectPatches(current, batch), cleanup });
    rows.push(...result.rows);
    for (const group of Object.keys(patches)) Object.assign(patches[group], result.patches[group]);
    for (const group of Object.keys(gains)) Object.assign(gains[group], result.gains[group]);
  }
  writeComparison(rows);
  if (fit || cleanup) {
    const usedWaves = new Set([...Object.values(patches.melodic), ...Object.values(patches.drums)].flatMap(operators => operators.map(op => op.w)));
    for (const name of Object.keys(patches.waves)) if (!usedWaves.has(name)) delete patches.waves[name];
    assert.equal(Object.keys(patches.melodic).length, 128);
    assert.equal(Object.keys(patches.drums).length, DRUM_INSTRUMENTS.length);
    assert.equal(Object.keys(gains.melodic).length, 128);
    assert.equal(Object.keys(gains.drums).length, DRUM_INSTRUMENTS.length);
    fs.writeFileSync(outputSource, [
      '// Generated by scripts/compare-sgm-prototype.cjs --fit from SGM v2.01 by Shan.',
      "import type { SynthPatchBank } from './tiny-synth-engine';",
      '',
      'export const SGM_PROTOTYPE_PATCHES: SynthPatchBank = {',
      ...['melodic', 'drums', 'waves'].flatMap(group => [
        `  ${group}: {`,
        ...Object.entries(patches[group]).map(([key, value]) => `    ${key}: ${JSON.stringify(value)},`),
        '  },',
      ]),
      '};', '',
      'type ProbeGains = Readonly<Record<number, number | undefined>>;',
      'export const SGM_PROTOTYPE_GAINS: { melodic: ProbeGains; drums: ProbeGains } = {',
      `  melodic: ${JSON.stringify(gains.melodic)},`,
      `  drums: ${JSON.stringify(gains.drums)},`,
      '};', '',
    ].join('\n'));
  }
  console.log(`Listening comparison: ${path.join(outputDir, 'index.html')}`);
}

main().catch(error => { console.error(error); process.exitCode = 1; });
