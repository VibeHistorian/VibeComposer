const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

function fixture(request, preferences = { drumMapping: () => 'auto' }, clock = performance) {
  const signal = value => {
    const read = () => value;
    read.set = next => { value = next; };
    read.asReadonly = () => read;
    return read;
  };
  const project = { behaviorSettings: () => ({ drumMapping: preferences.drumMapping() }) };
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
      [0xc2, track.mix.program], [0xb2, 7, track === a ? 127 : 64], [0xb2, 10, track === a ? 64 : 0], [0x92, pitch, 90],
    ]);
  }
  assert.ok(output.messages.every(message => message.timestamp !== undefined));
  assert.deepEqual(output.messages.filter(message => message.timestamp === 1100).map(message => message.data), [[0x92, 62, 90]]);
  now = 1010;
  service.updateVolume(a, 25);
  assert.deepEqual(output.messages.at(-1), { data: [0xb2, 7, 32], timestamp: undefined });
  service.silence();
  output.messages.length = 0;
  service.schedule(b, 63, 90, 1120, .02);
  assert.deepEqual(output.messages[0], { data: [0xc2, 20], timestamp: 1120 });
  service.ngOnDestroy();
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
    { data: [0x92, 48, 100], timestamp: 1000 },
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
    for (const [index, track] of exported.tracks.entries()) {
      assert.ok(Math.abs(track.controlChanges[7][0].value * 127 - expected) <= 1);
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
 assert.deepEqual(output.messages.at(-1).data,[0x91,61,103]);
 assert.equal(output.messages.filter(m=>m.data[0]===0x81).length,0);
 release();assert.deepEqual(output.messages.at(-1).data,[0x81,61,0]);service.ngOnDestroy();
});
