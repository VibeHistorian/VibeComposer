const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

function fixture(request, preferences = { drumMapping: () => 'auto' }, clock = performance) {
  const signal = value => {
    const read = () => value;
    read.set = next => { value = next; };
    read.update = transform => { value = transform(value); };
    read.asReadonly = () => read;
    return read;
  };
  const project = {
    behaviorSettings: () => ({ drumMapping: preferences.drumMapping() }),
    project: () => ({ pitchGlideRanges: Array(16).fill(2) }),
  };
  const angular = { signal, computed: read => read, inject: () => project, Injectable: () => type => type };
  const source = fs.readFileSync(path.join(__dirname, '../src/app/core/audio/midi-output.service.ts'), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, experimentalDecorators: true,
  } }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', 'navigator', 'performance', compiled)(name => name.includes('drum-instruments')
    ? require('./music-loader.cjs').loadMusic('drum-instruments.ts')
    : name === '../music/midi-glides' ? require('./music-loader.cjs').loadMusic('midi-glides.ts')
    : name === '../music/track-voicing' ? require('./music-loader.cjs').loadMusic('track-voicing.ts')
    : name === './mix-values' ? require('./music-loader.cjs').loadMusic('../audio/mix-values.ts') : angular, module, module.exports,
    request ? { requestMIDIAccess: request } : {}, clock);
  return new module.exports.MidiOutputService();
}

function port(id) {
  return { id, name: `Synth ${id}`, state: 'connected', messages: [], cleared: 0, closed: 0,
    async open() {}, async close() { this.closed++; }, clear() { this.cleared++; },
    send(data, timestamp) { this.messages.push({ data, timestamp }); },
  };
}

function midiVelocity(velocity, track) {
  return velocity <= 0 || track.mix.volumePercent <= 0 ? 0
    : Math.max(1, Math.min(127, Math.round(velocity * track.mix.volumePercent / 100)));
}

test('expanded drum identities use project slots for both MIDI messages and follow Auto without editing them', async () => {
  const output = port('expanded');
  const service = fixture(async () => ({ outputs: new Map([[output.id, output]]), addEventListener() {}, removeEventListener() {} }));
  const slots = { 49: 37, 64: 50 };
  const track = { midiChannel: 10, role: 'drums', mix: { program: 0, volumePercent: 100, panPercent: 0 } };
  assert.equal(service.drumLabel(49, slots), 'Crash cymbal · 49');
  await service.refresh(); await service.select(output.id);
  service.schedule(track, 49, 100, 1000, .25, slots);
  assert.deepEqual(output.messages.slice(-2).map(message => message.data), [[0x99, 37, 100], [0x89, 37, 0]]);
  assert.equal(service.drumLabel(49, slots), 'Crash cymbal · 37');
  await service.select(null);
  assert.equal(service.drumLabel(49, slots), 'Crash cymbal · 49');
  assert.deepEqual(slots, { 49: 37, 64: 50 });
  service.ngOnDestroy();
});

test('legato and time controls reach the MIDI device and file before notes, without synthetic bends', async () => {
  const { parseMidi } = require('midi-file');
  const { loadMusic } = require('./music-loader.cjs');
  const { generatePhraseMidi } = loadMusic('midi-export.ts');
  const { DEFAULT_PROJECT } = loadMusic('../project/project-defaults.ts');
  const output = port('legato');
  let now = 0;
  const service = fixture(async () => ({ outputs: new Map([[output.id, output]]), addEventListener() {}, removeEventListener() {} }),
    undefined, { now: () => now });
  await service.refresh(); await service.select(output.id);
  const track = { ...DEFAULT_PROJECT.tracks.find(track => track.role === 'bass'), midiChannel: 3, voiceMode: 'legato', glideMs: 1000 };
  service.schedule(track, 60, 90, 1000, .5);
  assert.deepEqual(output.messages.slice(1, 5).map(({ data }) => data), [[0xb2, 126, 1], [0xb2, 68, 127], [0xb2, 5, 64], [0xb2, 65, 127]]);
  assert.ok(output.messages.slice(0, -1).every(message => message.timestamp === 1000));
  now = 1001;
  service.configure({ ...track, glideMs: 0 });
  assert.deepEqual(output.messages.at(-1).data, [0xb2, 65, 0]);
  service.silence();
  assert.deepEqual(output.messages.slice(-4).map(({ data }) => data), [[0xb2, 127, 0], [0xb2, 68, 0], [0xb2, 5, 0], [0xb2, 65, 0]]);
  const notes = [{ id: 'note', midi: 60, velocity: 90, startBeat: 0, durationBeats: 1 }];
  const events = parseMidi(generatePhraseMidi('Voice mode', 120, [{ track, notes }], 4)).tracks[1];
  const before = events.slice(0, events.findIndex(event => event.type === 'noteOn'));
  assert.deepEqual(before.filter(event => [126, 68, 5, 65].includes(event.controllerType)).map(event => [event.controllerType, event.value]),
    [[126, 1], [68, 127], [5, 64], [65, 127]]);
  assert.ok(events.every(event => event.type !== 'pitchBend'));
  service.ngOnDestroy();
});

test('shared MIDI channels queue setup before each changed note and keep live volume on the current track', async () => {
  const output = port('shared');
  let now = 0;
  const service = fixture(async () => ({ outputs: new Map([[output.id, output]]), addEventListener() {}, removeEventListener() {} }),
    undefined, { now: () => now });
  await service.refresh(); await service.select(output.id);
  const a = { id: 'a', role: 'bass', midiChannel: 3, mix: { program: 32, volumePercent: 100, panPercent: 0 } };
  const b = { ...a, id: 'b', mix: { program: 20, volumePercent: 50, panPercent: -100 } };
  service.schedule(a, 60, 90, 1000, .02);
  service.schedule(b, 61, 90, 1050, .02);
  service.schedule(b, 62, 90, 1100, .02);
  for (const [time, track, pitch] of [[1000, a, 60], [1050, b, 61]]) {
    const messages = output.messages.filter(message => message.timestamp === time).map(message => message.data);
    assert.deepEqual(messages, [
      [0xc2, track.mix.program], [0xb2, 7, track === a ? 127 : 64], [0xb2, 10, track === a ? 64 : 0], [0x92, pitch, midiVelocity(90, track)],
    ]);
  }
  assert.ok(output.messages.every(message => message.timestamp !== undefined));
  assert.deepEqual(output.messages.filter(message => message.timestamp === 1100).map(message => message.data), [[0x92, 62, midiVelocity(90, b)]]);
  now = 1010;
  service.updateVolume(a, 25);
  assert.deepEqual(output.messages.at(-1), { data: [0xb2, 7, 32], timestamp: undefined });
  service.silence();
  output.messages.length = 0;
  service.schedule(b, 63, 90, 1120, .02);
  assert.deepEqual(output.messages[0], { data: [0xc2, 20], timestamp: 1120 });
  service.ngOnDestroy();
});

test('live mix edits skip idle siblings and rebuild only the affected queued channel settings', async () => {
  const output = port('live-mix');
  let now = 0;
  const activeQueue = [];
  const send = output.send.bind(output);
  output.send = (data, timestamp) => {
    send(data, timestamp);
    if (timestamp > now) activeQueue.push({ data, timestamp });
  };
  output.clear = () => { output.cleared++; activeQueue.length = 0; };
  const service = fixture(async () => ({ outputs: new Map([[output.id, output]]), addEventListener() {}, removeEventListener() {} }),
    undefined, { now: () => now });
  await service.refresh(); await service.select(output.id);
  const bass = { id: 'bass', role: 'bass', midiChannel: 3, mix: { program: 33, volumePercent: 80, panPercent: 0 } };
  const idle = { ...bass, id: 'idle', mix: { ...bass.mix, program: 73, panPercent: -100 } };
  const next = { ...idle, id: 'next' };
  service.schedule(bass, 48, 96, 100, .15);
  service.schedule(next, 72, 96, 260, .1);
  service.schedule({ ...bass, midiChannel: 5 }, 67, 96, 260, .1);
  now = 125;
  const count = output.messages.length;
  service.updateChannelMix([{ track: idle, audible: false }]);
  assert.equal(output.messages.length, count);
  assert.equal(output.cleared, 0);

  service.updateChannelMix([
    { track: { ...bass, mix: { ...bass.mix, panPercent: 100 } } },
    { track: { ...next, mix: { ...next.mix, volumePercent: 50 } } },
  ]);
  assert.deepEqual(output.messages.slice(count).filter(message => message.timestamp === undefined).map(message => message.data),
    [[0xb2, 10, 127]]);
  assert.deepEqual(activeQueue.filter(message => message.timestamp === 260 && (message.data[0] & 15) === 2).map(message => message.data),
    [[0xc2, 73], [0xb2, 7, 64], [0xb2, 10, 0], [0x92, 72, midiVelocity(96, { ...next, mix: { ...next.mix, volumePercent: 50 } })]]);
  assert.ok(activeQueue.some(message => message.timestamp === 250 && message.data[0] === 0x82), 'held note keeps its release');
  assert.ok(activeQueue.some(message => message.timestamp === 260 && message.data[0] === 0x94), 'other channels keep queued notes');

  service.updateChannelMix([{ track: next, audible: false }]);
  assert.ok(activeQueue.every(message => (message.data[0] & 15) !== 2 || message.timestamp < 260),
    'muted queued attacks drop their setup and both note messages');
  service.ngOnDestroy();
});

test('live drum rows share CC7 and apply row edits to the velocity of queued hits', async () => {
  const output = port('kit-mix');
  const service = fixture(async () => ({ outputs: new Map([[output.id, output]]), addEventListener() {}, removeEventListener() {} }),
    undefined, { now: () => 0 });
  await service.refresh(); await service.select(output.id);
  const loud = { id: 'kick', role: 'drums', midiChannel: 10, mix: { program: 0, volumePercent: 100, panPercent: 0 } };
  const quiet = { ...loud, id: 'snare', mix: { ...loud.mix, volumePercent: 50 } };
  service.schedule(loud, 36, 100, 100, .1);
  service.schedule(quiet, 38, 100, 200, .1);
  assert.deepEqual(output.messages.filter(({ data }) => data[0] === 0xb9 && data[1] === 7).map(({ data }) => data[2]), [127]);
  assert.deepEqual(output.messages.filter(({ data }) => data[0] === 0x99).map(({ data }) => data[2]), [100, 50]);
  output.messages.length = 0;
  service.updateVolume(quiet, 25);
  assert.equal(output.cleared, 1);
  assert.deepEqual(output.messages.filter(({ data }) => data[0] === 0x99).map(({ data }) => data[2]), [100, 25]);
  assert.deepEqual(output.messages.filter(({ data }) => data[0] === 0xb9 && data[1] === 7).map(({ data }) => data[2]), [127]);
  service.ngOnDestroy();
});

test('ports without clear send due packets in order and cancel muted or replaced notes locally', async t => {
  const { clear, ...output } = port('chromium');
  let now = 0;
  const service = fixture(async () => ({ outputs: new Map([[output.id, output]]), addEventListener() {}, removeEventListener() {} }),
    undefined, { now: () => now });
  t.after(() => service.ngOnDestroy());
  await service.refresh(); await service.select(output.id);
  const bass = { id: 'bass', role: 'bass', midiChannel: 3, mix: { program: 33, volumePercent: 80, panPercent: 0 } };
  const muted = { ...bass, id: 'muted', midiChannel: 4 };
  service.schedule(bass, 48, 96, 1000, .05);
  service.schedule(bass, 50, 96, 980, .05);
  service.schedule(muted, 72, 96, 990, .10);
  service.scheduleGlide(3, 'volume', 50, 960);
  assert.deepEqual(output.messages, []);

  now = 815;
  service.updateChannelMix([{ track: muted, audible: false }]);
  service.flushPending();
  assert.deepEqual(output.messages.map(({ data }) => data),
    [[0xb2, 11, 50], [0xc2, 33], [0xb2, 7, 102], [0xb2, 10, 64], [0x92, 50, midiVelocity(96, bass)]]);
  assert.deepEqual(output.messages.map(({ timestamp }) => timestamp), [960, 980, 980, 980, 980]);
  now = 855;
  service.flushPending();
  assert.deepEqual(output.messages.slice(-2).map(({ data }) => data), [[0x92, 48, midiVelocity(96, bass)], [0x82, 50, 0]]);
  assert.deepEqual(output.messages.slice(-2).map(({ timestamp }) => timestamp), [1000, 1030]);
  assert.equal(service.selectedOutput(), output);

  service.silence();
  const reset = output.messages.map(({ data }) => data);
  assert.ok(reset.some(data => data[0] === 0xb2 && data[1] === 120));
  assert.ok(reset.some(data => data[0] === 0xb2 && data[1] === 11 && data[2] === 127));
  const length = output.messages.length;
  now = 1100;
  service.flushPending();
  assert.equal(output.messages.length, length);
});

test('ports without clear preserve late drum hits and hand replacement notes directly to Web MIDI after the reset', async t => {
  const { clear, ...output } = port('short-handoff');
  let now = 0;
  const service = fixture(async () => ({ outputs: new Map([[output.id, output]]), addEventListener() {}, removeEventListener() {} }),
    { drumMapping: () => 'general-midi' }, { now: () => now });
  t.after(() => service.ngOnDestroy());
  await service.refresh(); await service.select(output.id);
  const drums = { id: 'drums', role: 'drums', midiChannel: 10, mix: { program: 0, volumePercent: 100, panPercent: 0 } };
  service.schedule(drums, 36, 90, 260, .015);
  now = 300;
  service.flushPending();
  assert.deepEqual(output.messages.slice(-2), [
    { data: [0x99, 36, 90], timestamp: 260 }, { data: [0x89, 36, 0], timestamp: 315 },
  ]);
  service.schedule(drums, 38, 90, 555, .04);
  service.silence();
  service.schedule(drums, 42, 90, 303, .04);
  const reset = output.messages.findIndex(({ data, timestamp }) => data[0] === 0xb9 && data[1] === 120 && timestamp === 315);
  const replacement = output.messages.findIndex(({ data, timestamp }) => data[0] === 0x99 && data[1] === 42 && timestamp === 315);
  assert.ok(reset >= 0 && replacement > reset);
  now = 580;
  service.flushPending();
  assert.ok(output.messages.every(({ data }) => (data[0] !== 0x99 && data[0] !== 0x89) || data[1] !== 38));
  assert.deepEqual(output.messages.at(-1), { data: [0x89, 42, 0], timestamp: 355 });
});

test('a connected port recovers once, clears stale events and falls back on a repeated send failure', async t => {
  t.mock.method(console, 'warn', () => {});
  const { clear, ...output } = port('retry');
  let now = 0, opens = 0, fail = false;
  output.open = async () => { opens++; output.connection = 'open'; };
  const send = output.send.bind(output);
  output.send = (data, timestamp) => {
    if (fail) throw new DOMException('Injected port failure', 'InvalidStateError');
    send(data, timestamp);
  };
  const service = fixture(async () => ({ outputs: new Map([[output.id, output]]), addEventListener() {}, removeEventListener() {} }),
    undefined, { now: () => now });
  t.after(() => service.ngOnDestroy());
  await service.refresh(); await service.select(output.id);
  const track = { id: 'bass', role: 'bass', midiChannel: 3, mix: { program: 33, volumePercent: 80, panPercent: 0 } };
  fail = true;
  service.schedule(track, 48, 96, 100, .05);
  assert.equal(service.selectedOutput(), output);
  assert.match(service.error(), /Recovering/);
  fail = false;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(output.closed, 1);
  assert.equal(opens, 2);
  assert.equal(service.recoveryVersion(), 1);
  assert.equal(service.error(), '');
  assert.ok(output.messages.some(({ data }) => data[0] === 0xb2 && data[1] === 120));
  assert.ok(output.messages.every(({ data }) => data[0] !== 0x82));

  fail = true;
  service.configure(track);
  assert.equal(service.selectedOutput(), null);
  assert.match(service.error(), /Using the internal synth/);
  assert.equal(opens, 2);
});

test('a rejected MIDI packet does not discard an otherwise connected output', async t => {
  t.mock.method(console, 'warn', () => {});
  const output = port('invalid-packet');
  const service = fixture(async () => ({ outputs: new Map([[output.id, output]]), addEventListener() {}, removeEventListener() {} }));
  t.after(() => service.ngOnDestroy());
  await service.refresh(); await service.select(output.id);
  const send = output.send.bind(output);
  output.send = (data, timestamp) => {
    if (data[0] === 0x92 && data[1] > 127) throw new TypeError('Invalid MIDI pitch');
    send(data, timestamp);
  };
  const track = { id: 'bass', role: 'bass', midiChannel: 3, mix: { program: 33, volumePercent: 80, panPercent: 0 } };
  service.schedule(track, 128, 96, performance.now() + 100, .05);
  assert.equal(service.selectedOutput(), output);
  assert.match(service.error(), /message was rejected/);
  assert.equal(service.recoveryVersion(), 0);
  service.schedule(track, 48, 96, performance.now() + 100, .05);
  assert.ok(output.messages.some(({ data }) => data[0] === 0x92 && data[1] === 48));
});

test('a port that never finishes reopening falls back at the recovery deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(console, 'warn', () => {});
  const output = port('hung-reopen');
  const service = fixture(async () => ({ outputs: new Map([[output.id, output]]), addEventListener() {}, removeEventListener() {} }));
  t.after(() => service.ngOnDestroy());
  await service.refresh(); await service.select(output.id);
  output.open = () => new Promise(() => {});
  output.send = () => { throw new Error('Injected port failure'); };
  service.configure({ id: 'bass', role: 'bass', midiChannel: 3, mix: { program: 33, volumePercent: 80, panPercent: 0 } });
  assert.equal(service.selectedOutput(), output);
  t.mock.timers.tick(750);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(service.selectedOutput(), null);
  assert.match(service.error(), /Using the internal synth/);
});

test('channel glides send pitch bend and expression, then reset the touched channel on stop', async () => {
  const output = port('glides');
  const service = fixture(async () => ({ outputs: new Map([[output.id, output]]), addEventListener() {}, removeEventListener() {} }));
  await service.refresh(); await service.select(output.id);
  service.scheduleGlide(3, 'pitch', -4096, 10);
  service.scheduleGlide(3, 'pitch', -4096, 20);
  service.scheduleGlide(3, 'volume', 64, 20);
  assert.deepEqual(output.messages.map(message => message.data), [
    [0xb2, 101, 0], [0xb2, 100, 0], [0xb2, 6, 2], [0xb2, 38, 0], [0xb2, 101, 127], [0xb2, 100, 127],
    [0xe2, 0, 32], [0xb2, 11, 64],
  ]);
  service.silence();
  assert.deepEqual(output.messages.slice(-2).map(message => message.data), [[0xe2, 0, 64], [0xb2, 11, 127]]);
  service.ngOnDestroy();
});

test('phrase export orders one set of shared channel controls before note-on and resets both lanes', () => {
  const { parseMidi } = require('midi-file');
  const { loadMusic } = require('./music-loader.cjs');
  const { generatePhraseMidi } = loadMusic('midi-export.ts');
  const { DEFAULT_PROJECT } = loadMusic('../project/project-defaults.ts');
  const track = { ...DEFAULT_PROJECT.tracks.find(track => track.role === 'bass'), midiChannel: 3 };
  const notes = [{ id: 'hold', midi: 48, startBeat: 0, durationBeats: 4, velocity: 100 }];
  const glides = { pitch: [{ startBeat: 0, endBeat: 2, startValue: -2, endValue: 2 }],
    volume: [{ startBeat: 0, endBeat: 2, startValue: 0, endValue: 1 }] };
  const file = parseMidi(generatePhraseMidi('Glides', 120, [
    { track, notes }, { track: { ...track, id: 'other' }, notes, glides },
  ], 4, 'general-midi', 480));
  assert.equal(file.tracks.length, 3);
  const events = file.tracks[1];
  const firstNote = events.findIndex(event => event.type === 'noteOn');
  const firstPitch = events.findIndex(event => event.type === 'pitchBend');
  const expressions = events.filter(event => event.type === 'controller' && event.controllerType === 11);
  assert.ok(firstPitch < firstNote);
  assert.deepEqual(events.filter(event => event.type === 'controller' && [101, 100, 6, 38].includes(event.controllerType))
    .map(({ controllerType, value }) => [controllerType, value]), [[101, 0], [100, 0], [6, 2], [38, 0], [101, 127], [100, 127]]);
  const bends = events.filter(event => event.type === 'pitchBend').map(event => event.value);
  assert.equal(bends[0], -8192);
  assert.ok(bends.some(value => value >= 4096));
  assert.equal(bends.at(-1), 0);
  assert.equal(expressions[0].value, 0);
  assert.equal(expressions.at(-1).value, 127);
  assert.ok(file.tracks[2].every(event => event.type !== 'pitchBend'));
  assert.ok(file.tracks.slice(1).every(track => track.find(event => event.type === 'noteOn').velocity === 100));
});

test('permission is requested on demand without SysEx, ports update, selection opens and disconnect resets routing', async () => {
  const one = port('one'), two = port('two');
  let changed, calls = 0;
  const service = fixture(async options => {
    calls++;
    assert.deepEqual(options, { sysex: false });
    return { outputs: new Map([[one.id, one], [two.id, two]]),
      addEventListener(type, callback) { assert.equal(type, 'statechange'); changed = callback; },
      removeEventListener() {},
    };
  });
  assert.equal(calls, 0);
  assert.equal(service.label(), 'MIDI Port...');
  await service.refresh();
  await service.refresh();
  assert.equal(calls, 1, 'reuse granted access');
  assert.equal(service.outputs().length, 2);
  await service.select('one');
  assert.equal(service.label(), 'Synth one');
  const track = { midiChannel: 3, role: 'bass', mix: { program: 32, volumePercent: 80, panPercent: 0 } };
  service.schedule(track, 48, 100, 1000, .5);
  assert.deepEqual(one.messages, [
    { data: [0xc2, 32], timestamp: 1000 },
    { data: [0xb2, 7, 102], timestamp: 1000 },
    { data: [0xb2, 10, 64], timestamp: 1000 },
    { data: [0x92, 48, midiVelocity(100, track)], timestamp: 1000 },
    { data: [0x82, 48, 0], timestamp: 1500 },
  ]);
  await service.select('two');
  assert.equal(one.cleared, 1);
  assert.equal(one.closed, 1);
  assert.deepEqual(one.messages.slice(-3).map(message => message.data), [[0xb2, 64, 0], [0xb2, 123, 0], [0xb2, 120, 0]]);
  two.state = 'disconnected'; changed();
  assert.equal(service.outputs().length, 1);
  assert.equal(service.selectedOutput(), null);
  assert.match(service.error(), /disconnected/);
  service.ngOnDestroy();
});

test('Java drum mapping covers the ordered pool, Auto follows routing, and note-on/off and export agree', async () => {
  const { CLASSIC_DRUM_INSTRUMENTS, mapDrumPitch, resolveDrumMapping } = require('./music-loader.cjs').loadMusic('drum-instruments.ts');
  for (const [index, instrument] of CLASSIC_DRUM_INSTRUMENTS.entries()) {
    assert.equal(mapDrumPitch(instrument.midi, 'general-midi'), instrument.midi);
    assert.equal(mapDrumPitch(instrument.midi, 'chromatic'), 36 + index);
  }
  assert.equal(mapDrumPitch(99, 'chromatic'), 99, 'custom pitches outside the pool are preserved');
  assert.equal(resolveDrumMapping('general-midi', true), 'general-midi');
  assert.equal(resolveDrumMapping('chromatic', false), 'chromatic');
  let mode = 'auto';
  const output = port('drums');
  const service = fixture(async () => ({ outputs: new Map([[output.id, output]]), addEventListener() {}, removeEventListener() {} }),
    { drumMapping: () => mode });
  assert.equal(service.drumMapping(), 'general-midi');
  await service.refresh(); await service.select(output.id);
  assert.equal(service.drumMapping(), 'chromatic');
  assert.equal(service.drumLabel(38), 'Snare · 39');
  const track = { midiChannel: 10, role: 'drums', mix: { program: 0, volumePercent: 100, panPercent: 0 } };
  service.schedule(track, 38, 100, 1000, .5);
  assert.deepEqual(output.messages.slice(-2).map(message => message.data), [[0x99, 39, 100], [0x89, 39, 0]]);
  mode = 'general-midi'; service.schedule(track, 38, 100, 2000, .5);
  assert.deepEqual(output.messages.slice(-2).map(message => message.data), [[0x99, 38, 100], [0x89, 38, 0]]);
  mode = 'auto'; await service.select(null);
  assert.equal(service.drumMapping(), 'general-midi');
  service.ngOnDestroy();
  const { Midi } = require('@tonejs/midi');
  const { generateCompositionMidi } = require('./music-loader.cjs').loadMusic('midi-export.ts');
  const { DEFAULT_PROJECT } = require('./music-loader.cjs').loadMusic('../project/project-defaults.ts');
  const original = JSON.stringify(DEFAULT_PROJECT);
  const gm = new Midi(generateCompositionMidi(DEFAULT_PROJECT, 'general-midi'));
  const chromatic = new Midi(generateCompositionMidi(DEFAULT_PROJECT, 'chromatic'));
  for (const [index, exported] of chromatic.tracks.entries()) {
    assert.deepEqual(exported.notes.map(note => note.midi), gm.tracks[index].notes.map(note =>
      exported.channel === 9 ? mapDrumPitch(note.midi, 'chromatic') : note.midi));
  }
  assert.equal(JSON.stringify(DEFAULT_PROJECT), original, 'export preserves stored pitches');
});

test('MIDI volume clamps boosted gain while preserving notes and stored mix', async () => {
  const { loadMusic } = require('./music-loader.cjs');
  const { Midi } = require('@tonejs/midi');
  const { generateCompositionMidi } = loadMusic('midi-export.ts');
  const { DEFAULT_PROJECT } = loadMusic('../project/project-defaults.ts');
  const output = port('volume');
  const service = fixture(async () => ({ outputs: new Map([[output.id, output]]), addEventListener() {}, removeEventListener() {} }));
  await service.refresh();
  await service.select(output.id);
  const baseline = new Midi(generateCompositionMidi(DEFAULT_PROJECT));
  for (const [volumePercent, expected] of [[-10, 0], [0, 0], [50, 64], [100, 127], [100 * 10 ** (6 / 20), 127]]) {
    const project = { ...DEFAULT_PROJECT, tracks: DEFAULT_PROJECT.tracks.map(track => ({
      ...track, mix: { ...track.mix, volumePercent },
    })) };
    const before = JSON.stringify(project);
    output.messages.length = 0;
    service.silence();
    output.messages.length = 0;
    service.configure(project.tracks[0]);
    assert.deepEqual(output.messages.find(message => message.data[1] === 7).data.slice(1), [7, expected]);
    const exported = new Midi(generateCompositionMidi(project));
    const channelGains = exported.tracks.flatMap(track => (track.controlChanges[7] ?? []).map(cc => [track.channel, cc.value]));
    assert.equal(channelGains.length, new Set(exported.tracks.filter(track => track.notes.length).map(track => track.channel)).size);
    assert.ok(channelGains.every(([, value]) => Math.abs(value * 127 - expected) <= 1));
    for (const [index, track] of exported.tracks.entries()) {
      assert.deepEqual(track.notes, baseline.tracks[index].notes);
    }
    assert.equal(JSON.stringify(project), before);
  }
  service.ngOnDestroy();
});

test('live master volume sends only CC7 to the track currently using a shared MIDI channel', async () => {
  const output = port('master');
  const service = fixture(async () => ({ outputs: new Map([[output.id, output]]), addEventListener() {}, removeEventListener() {} }));
  await service.refresh();
  await service.select(output.id);
  const bass = { id: 'bass', midiChannel: 3, role: 'bass', mix: { program: 32, volumePercent: 80, panPercent: 0 } };
  const chords = { ...bass, id: 'chords', role: 'chords', mix: { ...bass.mix, program: 0 } };
  service.configure(bass);
  output.messages.length = 0;
  service.updateVolume(chords, 50);
  service.updateVolume(bass, 40);
  service.configure({ ...bass, mix: { ...bass.mix, volumePercent: 40 } });
  assert.deepEqual(output.messages.map(message => message.data), [[0xb2, 7, 51]]);
  service.ngOnDestroy();
});

test('denial and unsupported browsers report actionable status; retry works and failed opens never select a device', async () => {
  let deny = true;
  const output = port('one');
  const service = fixture(async () => {
    if (deny) throw new DOMException('Denied', 'NotAllowedError');
    return { outputs: new Map([[output.id, output]]), addEventListener() {}, removeEventListener() {} };
  });
  await service.refresh();
  assert.match(service.error(), /site settings/);
  assert.equal(service.busy(), false);
  deny = false;
  await service.refresh();
  assert.equal(service.error(), '');
  output.open = async () => { throw Error('Busy'); };
  await service.select('one');
  assert.equal(service.selectedOutput(), null);
  assert.match(service.error(), /Could not open/);
  service.ngOnDestroy();
  const unsupported = fixture();
  await unsupported.refresh();
  assert.match(unsupported.error(), /unavailable|HTTPS/);
  unsupported.ngOnDestroy();
});
test('phrase MIDI exports draft tracks despite mute/solo and preserves notes beyond phrase bounds', () => {
  const { Midi } = require('@tonejs/midi');
  const { loadMusic } = require('./music-loader.cjs');
  const { generatePhraseMidi } = loadMusic('midi-export.ts');
  const { DEFAULT_PROJECT } = loadMusic('../project/project-defaults.ts');
  const bass = DEFAULT_PROJECT.tracks.find(t => t.role === 'bass');
  const drum = DEFAULT_PROJECT.tracks.find(t => t.role === 'drums');
  const notes = [{ id:'draft', midi:66, startBeat:1, durationBeats:2, velocity:93 },
    { id:'tail', midi:67, startBeat:7, durationBeats:4, velocity:100 },
    { id:'outside', midi:68, startBeat:9, durationBeats:1, velocity:100 }];
  const midi = new Midi(generatePhraseMidi('Draft', 87, [
    { track:{...bass,mix:{...bass.mix,muted:true,solo:false}}, notes },
    { track:drum,notes:[{id:'hit',midi:38,startBeat:0,durationBeats:.25,velocity:100}] },
    { track:{...drum,id:'empty',name:'Empty drum'},notes:[] },
  ], 8, 'chromatic'));
  assert.ok(Math.abs(midi.header.tempos[0].bpm-87)<.001);
  assert.equal(midi.tracks.length,3);
  assert.equal(midi.tracks[0].channel,bass.midiChannel-1);
  assert.equal(midi.tracks[0].instrument.number,bass.mix.program);
  assert.deepEqual(midi.tracks[0].notes.map(n=>[n.midi,n.ticks/midi.header.ppq,n.durationTicks/midi.header.ppq]),[[66,1,2],[67,7,4],[68,9,1]]);
  assert.ok(Math.abs(midi.tracks[0].notes[0].velocity-93/127)<.01);
  assert.equal(midi.tracks[1].channel,drum.midiChannel-1);
  assert.equal(midi.tracks[1].notes[0].midi,39);
});

test('song and phrase MIDI exports use the requested PPQ without changing musical positions', () => {
  const { loadMusic } = require('./music-loader.cjs');
  const { Midi } = require('@tonejs/midi');
  const { generateCompositionMidi, generatePhraseMidi } = loadMusic('midi-export.ts');
  const { DEFAULT_PROJECT } = loadMusic('../project/project-defaults.ts');
  for (const ppq of [96, 480, 960, 1920]) {
    const song = new Midi(generateCompositionMidi(DEFAULT_PROJECT, 'general-midi', ppq));
    assert.equal(song.header.ppq, ppq);
    const phrase = new Midi(generatePhraseMidi('Test', 120, [{ track: DEFAULT_PROJECT.tracks[0], notes: [
      { startBeat: 1.5, durationBeats: .25, midi: 60, velocity: 100 }
    ] }], 4, 'general-midi', ppq));
    assert.equal(phrase.header.ppq, ppq);
    const note = phrase.tracks[0].notes[0];
    assert.equal(note.ticks, 1.5 * ppq);
    assert.equal(note.durationTicks, .25 * ppq);
  }
});

test('song MIDI rounds absolute event positions and keeps silent tracks from configuring shared channels', () => {
  const { parseMidi } = require('midi-file');
  const { loadMusic } = require('./music-loader.cjs');
  const { generateCompositionMidi } = loadMusic('midi-export.ts');
  const { DEFAULT_PROJECT } = loadMusic('../project/project-defaults.ts');
  const base = DEFAULT_PROJECT.tracks.find(track => track.role === 'melody');
  const audible = { ...base, id: 'audible', name: 'Audible', mix: { ...base.mix, program: 10, volumePercent: 100 } };
  const muted = { ...base, id: 'muted', name: 'Muted', mix: { ...base.mix, muted: true, program: 30, volumePercent: 0 } };
  const note = { id: 'note', midi: 65, startBeat: 1.004, durationBeats: 1.004, velocity: 90 };
  const arrangement = [120, 130, 140, 150].map((tempoBpm, index) => ({
    ...DEFAULT_PROJECT.arrangement[0], id: `section-${index}`, measures: 1, customDurations: [4.009], context: { tempoBpm },
    trackPresence: { audible: true, muted: true }, trackPhrases: { audible: [note], muted: [note] },
  }));
  const { tracks } = parseMidi(generateCompositionMidi({ ...DEFAULT_PROJECT, arrangement, tracks: [muted, audible] }, 'general-midi', 96));
  function eventTicks(track, types) {
    let tick = 0;
    return track.flatMap(event => {
      tick += event.deltaTime;
      return types.includes(event.type) ? [tick] : [];
    });
  }
  assert.deepEqual(eventTicks(tracks[0], ['setTempo']), [0, 385, 770, 1155]);
  assert.deepEqual(tracks[1].map(event => event.type), ['trackName', 'endOfTrack']);
  assert.equal(tracks[1][0].text, 'Muted');
  assert.equal(tracks[2].find(event => event.type === 'programChange').programNumber, 10);
  assert.deepEqual(eventTicks(tracks[2], ['noteOn', 'noteOff']).slice(0, 2), [96, 193]);
});
test('held MIDI preview sends note-on immediately and note-off only on release to its original output', async () => {
 const output=port('live');const service=fixture(async()=>({outputs:new Map([[output.id,output]]),addEventListener(){},removeEventListener(){}}));
 await service.refresh();await service.select(output.id);
 const track={midiChannel:2,role:'bass',mix:{program:32,volumePercent:80,panPercent:0}};
 const release=service.hold(track,61,103);
 assert.deepEqual(output.messages.at(-1).data,[0x91,61,midiVelocity(103,track)]);
 assert.equal(output.messages.filter(m=>m.data[0]===0x81).length,0);
 release();assert.deepEqual(output.messages.at(-1).data,[0x81,61,0]);service.ngOnDestroy();
});

function absoluteMidiTracks(bytes) {
  return require('midi-file').parseMidi(bytes).tracks.map(track => {
    let tick = 0;
    return track.map(event => ({ ...event, tick: tick += event.deltaTime }));
  });
}

test('zero-velocity MIDI notes leave a held same-pitch note and its release intact', async () => {
  const { loadMusic } = require('./music-loader.cjs');
  const { generateCompositionMidi, generatePhraseMidi } = loadMusic('midi-export.ts');
  const { resolveProjectTimeline } = loadMusic('project-timeline.ts');
  const { DEFAULT_PROJECT } = loadMusic('../project/project-defaults.ts');
  const track = DEFAULT_PROJECT.tracks.find(track => track.role === 'melody');
  const held = { id: 'held', midi: 60, velocity: 100, startBeat: 3.5, durationBeats: 2 };
  const silent = { ...held, id: 'silent', startBeat: 0, durationBeats: .25 };
  const section = DEFAULT_PROJECT.arrangement[0];
  const arrangement = [
    { ...section, id: 'first', measures: 1, customDurations: [4], trackPresence: { [track.id]: true },
      context: { tempoBpm: 120 }, trackPhrases: { [track.id]: [held] } },
    { ...section, id: 'second', measures: 1, customDurations: [4], trackPresence: { [track.id]: true },
      context: { tempoBpm: 120, velocityPercent: { melody: 0 } }, trackPhrases: { [track.id]: [silent] } },
  ];
  const project = { ...DEFAULT_PROJECT, tracks: [track], arrangement };
  const notes = resolveProjectTimeline(project).notesByTrack[track.id];
  assert.deepEqual(notes.map(({ startBeat, velocity }) => [startBeat, velocity]), [[3.5, 100], [4, 0]]);
  const phrase = generatePhraseMidi('Held', 120, [{ track, notes }], 8, 'general-midi', 96);
  const song = generateCompositionMidi(project, 'general-midi', 96);
  for (const bytes of [phrase, song]) {
    const noteEvents = absoluteMidiTracks(bytes).flat().filter(event => event.type === 'noteOn' || event.type === 'noteOff');
    assert.deepEqual(noteEvents.map(({ type, tick, velocity }) => [type, tick, velocity]),
      [['noteOn', 336, 100], ['noteOff', 528, 0]]);
  }

  const output = port('zero-velocity');
  const service = fixture(async () => ({ outputs: new Map([[output.id, output]]), addEventListener() {}, removeEventListener() {} }),
    undefined, { now: () => 1800 });
  await service.refresh(); await service.select(output.id);
  service.schedule(track, 60, 100, 1750, 1);
  const before = output.messages.slice();
  const sibling = { ...track, id: 'sibling', mix: { ...track.mix, program: (track.mix.program + 1) % 128 } };
  service.schedule(sibling, 60, 0, 2000, .125);
  service.hold(sibling, 60, 0)();
  assert.deepEqual(output.messages, before, 'silent attacks emit neither channel setup nor note messages');
  const channel = track.midiChannel - 1;
  assert.deepEqual(before.slice(-2), [
    { data: [0x90 | channel, 60, 100], timestamp: 1750 },
    { data: [0x80 | channel, 60, 0], timestamp: 2750 },
  ]);
  service.ngOnDestroy();
});

test('composition export schedules shared channel transitions at each nonoverlapping owner attack', () => {
  const { loadMusic } = require('./music-loader.cjs');
  const { exportCompositionMidi } = loadMusic('midi-export.ts');
  const { DEFAULT_PROJECT } = loadMusic('../project/project-defaults.ts');
  const base = DEFAULT_PROJECT.tracks.find(track => track.role === 'melody');
  const bass = { ...base, id: 'a', name: 'First', mix: { ...base.mix, program: 33, volumePercent: 80 } };
  const flute = { ...base, id: 'b', name: 'Second', voiceMode: 'legato', glideMs: 1000,
    mix: { ...base.mix, program: 73, volumePercent: 50, panPercent: 100 } };
  const note = { id: 'note', midi: 60, startBeat: 0, durationBeats: 1, velocity: 100 };
  const arrangement = [{ ...DEFAULT_PROJECT.arrangement[0], measures: 2, trackPresence: { a: true, b: true },
    trackPhrases: { a: [note, { ...note, id: 'return', startBeat: 5 }], b: [{ ...note, startBeat: 3 }] } }];
  const { bytes, warning } = exportCompositionMidi({ ...DEFAULT_PROJECT, tracks: [bass, flute], arrangement }, 'general-midi', 96);
  assert.equal(warning, '');
  const [, first, second] = absoluteMidiTracks(bytes);
  assert.deepEqual(first.filter(event => event.type === 'programChange').map(event => [event.tick, event.programNumber]), [[0, 33], [480, 33]]);
  assert.deepEqual(second.filter(event => event.tick === 288).map(event => [event.type, event.programNumber ?? event.controllerType, event.value]), [
    ['programChange', 73, undefined], ['controller', 7, 63], ['controller', 10, 127],
    ['controller', 126, 1], ['controller', 68, 127], ['controller', 5, 64], ['controller', 65, 127], ['noteOn', undefined, undefined],
  ]);
  assert.ok(first.some(event => event.tick === 480 && event.controllerType === 127), 'returning owner restores poly mode');
  assert.ok([...first, ...second].filter(event => 'channel' in event).every(event => event.channel === base.midiChannel - 1));
});

test('spare-channel export moves incompatible overlaps and their automation while reporting channel exhaustion', () => {
  const { loadMusic } = require('./music-loader.cjs');
  const { exportPhraseMidi } = loadMusic('midi-export.ts');
  const { DEFAULT_PROJECT } = loadMusic('../project/project-defaults.ts');
  const base = DEFAULT_PROJECT.tracks.find(track => track.role === 'melody');
  const notes = [{ id: 'hold', midi: 60, startBeat: 0, durationBeats: 2, velocity: 100 }];
  const a = { track: { ...base, midiChannel: 3, id: 'a', mix: { ...base.mix, program: 33 } }, notes };
  const b = { track: { ...a.track, id: 'b', mix: { ...a.track.mix, program: 73 } },
    notes: [{ ...notes[0], midi: 72 }], glides: { pitch: [{ startBeat: 0, endBeat: 2, startValue: 1, endValue: 2 }], volume: [] } };
  const original = JSON.stringify([a, b]);
  const keep = exportPhraseMidi('Shared', 120, [a, b], 'general-midi', 96);
  assert.match(keep.warning, /channel 3/);
  const [, keptA, keptB] = absoluteMidiTracks(keep.bytes);
  assert.equal(keptB.find(event => event.type === 'noteOn').channel, 2);
  assert.equal(keptA.find(event => event.type === 'programChange').programNumber, 33);
  assert.ok(keptB.every(event => event.type !== 'programChange'));

  const split = exportPhraseMidi('Split', 120, [a, b], 'general-midi', 96, undefined, 'spare-channels');
  assert.equal(split.warning, '');
  const [, splitA, splitB] = absoluteMidiTracks(split.bytes);
  assert.equal(splitA.find(event => event.type === 'noteOn').channel, 2);
  assert.equal(splitB.find(event => event.type === 'noteOn').channel, 0);
  assert.equal(splitB.find(event => event.type === 'programChange').programNumber, 73);
  assert.ok(splitB.find(event => event.type === 'pitchBend' && event.channel === 0 && event.value !== 0));
  assert.ok(splitA.every(event => event.type !== 'pitchBend'));
  assert.equal(JSON.stringify([a, b]), original);

  const sameProgram = { ...a, glides: { pitch: [{ startBeat: 0, endBeat: 2, startValue: 0, endValue: 0 }], volume: [] } };
  const otherGlide = { ...b, track: { ...b.track, mix: a.track.mix } };
  assert.match(exportPhraseMidi('Curves', 120, [sameProgram, otherGlide]).warning, /channel 3/);
  assert.equal(exportPhraseMidi('Curves', 120, [sameProgram, otherGlide], 'general-midi', 96, undefined, 'spare-channels').warning, '');

  const touching = { ...a, notes: [{ ...notes[0], startBeat: 2 }] };
  assert.match(exportPhraseMidi('Touching', 120, [touching, b]).warning, /channel 3/,
    'a same-tick release in a later physical track cannot precede the earlier track setup');
  assert.equal(exportPhraseMidi('Touching', 120, [b, touching]).warning, '');
  assert.equal(exportPhraseMidi('Touching', 120, [touching, b], 'general-midi', 96, undefined, 'spare-channels').warning, '');

  const occupied = Array.from({ length: 16 }, (_, index) => index + 1).filter(channel => channel !== 3 && channel !== 10)
    .map(channel => ({ track: { ...a.track, id: `occupied-${channel}`, midiChannel: channel }, notes }));
  const full = exportPhraseMidi('Full', 120, [a, b, ...occupied], 'general-midi', 96, undefined, 'spare-channels');
  assert.match(full.warning, /available spare channels/);
  assert.equal(absoluteMidiTracks(full.bytes)[2].find(event => event.type === 'noteOn').channel, 2);
});

test('percussion export uses a single channel gain and represents row levels as velocity', () => {
  const { loadMusic } = require('./music-loader.cjs');
  const { exportPhraseMidi } = loadMusic('midi-export.ts');
  const { DEFAULT_PROJECT } = loadMusic('../project/project-defaults.ts');
  const base = DEFAULT_PROJECT.tracks.find(track => track.role === 'drums');
  const rows = [[36, 80], [38, 40]].map(([midi, volumePercent]) => ({
    track: { ...base, id: String(midi), mix: { ...base.mix, volumePercent } },
    notes: [{ midi, startBeat: 0, durationBeats: .25, velocity: 100 }],
  }));
  const { bytes, warning } = exportPhraseMidi('Kit', 120, rows);
  assert.equal(warning, '');
  const [, ...tracks] = absoluteMidiTracks(bytes);
  assert.deepEqual(tracks.flat().filter(event => event.controllerType === 7).map(event => [event.channel, event.value]), [[9, 101]]);
  assert.deepEqual(tracks.flat().filter(event => event.type === 'noteOn').map(event => [event.channel, event.velocity]), [[9, 100], [9, 50]]);
});
