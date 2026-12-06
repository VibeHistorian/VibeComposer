const assert = require('node:assert/strict');
const test = require('node:test');
const { Midi } = require('@tonejs/midi');
const { fixture, multiSectionFixture } = require('../support/project-fixture.cjs');

test('instrument tone edits round-trip, retain independent settings and reset with instrument identity', () => {
  const { service, load } = fixture();
  const { resolveProjectTimeline } = load('core/music/project-timeline.ts');
  const { rerollInstruments, DEFAULT_INSTRUMENT_POLICIES } = load('core/music/instrument-generation.ts');
  const initial = service.project();
  const melody = initial.tracks.find(track => track.role === 'melody');
  const drum = initial.tracks.find(track => track.role === 'drums');
  const track = () => service.project().tracks.find(track => track.id === melody.id);
  const edit = (key, value) => service.updateTrackInstrumentTone(melody.id, melody.mix.program, 'synth', key, value);
  edit('releaseMs', 625);
  edit('vibratoCents', 13);
  const saved = { soundbankName: 'synth', releaseMs: 625, vibratoCents: 13 };
  assert.deepEqual(track().instrumentTone, saved);
  assert.equal(resolveProjectTimeline(initial), resolveProjectTimeline(service.project()), 'tone does not change generated notes');
  assert.equal(service.project().tracks.find(track => track.id === drum.id), drum);
  const restored = fixture().service;
  assert.equal(restored.importProjectJson(service.exportProjectJson()), true);
  assert.deepEqual(restored.project().tracks.find(track => track.id === melody.id).instrumentTone, saved);
  const legacy = JSON.parse(service.exportProjectJson());
  legacy.tracks.find(track => track.id === melody.id).instrumentTone.delayMs = 200;
  const bass = legacy.tracks.find(track => track.role === 'bass');
  bass.instrumentTone = { soundbankName: 'synth', delayMs: 60 };
  assert.equal(restored.importProjectJson(JSON.stringify(legacy)), true);
  assert.deepEqual(restored.project().tracks.find(track => track.id === melody.id).instrumentTone, saved);
  assert.equal(restored.project().tracks.find(track => track.id === bass.id).instrumentTone, undefined);
  restored.updateTrackInstrumentTone(melody.id, melody.mix.program, 'synth', 'decayMs', 300);
  assert.equal(JSON.parse(restored.exportProjectJson()).tracks.find(track => track.id === melody.id).instrumentTone.decayMs, 300);

  service.updateTrack(melody.id, { voiceMode: 'legato', mix: { program: melody.mix.program, panPercent: 30 } });
  assert.deepEqual(track().instrumentTone, saved);
  const randomizable = { ...track(), mix: { ...track().mix, program: 127 } };
  const [rerolled] = rerollInstruments(1n, 'melody', DEFAULT_INSTRUMENT_POLICIES.melody, [randomizable]);
  assert.notEqual(rerolled.mix.program, 127);
  assert.equal(rerolled.instrumentTone, undefined);
  service.updateTrack(melody.id, { mix: { program: (melody.mix.program + 1) % 128 } });
  edit('decayMs', 60); // A gesture started on the original program cannot edit the new one.
  assert.equal(track().instrumentTone, undefined);
  service.undo();
  assert.deepEqual(track().instrumentTone, saved);
  service.setSoundbankName('chiptune');
  assert.equal(track().instrumentTone, undefined);
  service.undo();
  assert.deepEqual(track().instrumentTone, saved);
  edit('releaseMs', undefined);
  assert.deepEqual(track().instrumentTone, { soundbankName: 'synth', vibratoCents: 13 });
  edit('vibratoCents', undefined);
  assert.equal(track().instrumentTone, undefined);
});

test('note removal clears track presence in one or all sections with one undo, preserving notes and other tracks', () => {
  for (const local of [true, false]) {
    const { service } = multiSectionFixture();
    const track = service.project().tracks[0];
    // Clearing presence must be a real edit, regardless of randomized initial presence.
    service.setSectionTrackPresence(1, track.id, true);
    service.updateTrackPhrase(track.id, [{ id: 'manual', midi: 60, startBeat: 0, durationBeats: 1, velocity: 90 }]);
    const before = service.project();
    const sectionId = before.arrangement[1].id;
    service.clearTrackPresence(track.id, local ? sectionId : undefined);
    const after = service.project();
    assert.deepEqual(after.tracks, before.tracks);
    after.arrangement.forEach((section, index) => assert.deepEqual(section, !local || section.id === sectionId
      ? { ...before.arrangement[index], trackPresence: { ...before.arrangement[index].trackPresence, [track.id]: false } }
      : before.arrangement[index]));
    service.undo(); assert.deepEqual(service.project(), before);
    service.redo(); assert.deepEqual(service.project(), after);
    service.clearTrackPresence(track.id, 'missing'); assert.deepEqual(service.project(), after);
  }
});

test('role header adds a default track to a populated role using the first free MIDI channel', () => {
  const { service, workspace, load } = fixture({ contextualMelody: false });
  const { DEFAULT_TRACKS } = load('core/project/project-defaults.ts');
  service.updateTrack('track-chords-1', { midiChannel: 6 });
  for (const defaults of DEFAULT_TRACKS) {
    const { id, role } = defaults;
    service.updateTrackGeneratorSettings(id, { velocityMin: 1 });
    service.updateTrack(id, { mix: { volumePercent: 23, panPercent: 45, ...(role === 'drums' ? {} : { program: 127 }) } });
    service.setParameterLocks({ kind: 'global-track', trackId: id }, ['velocityMin'], true);
    assert.equal(service.updateTrackPhrase(id, [{ id: 'manual', midi: role === 'drums' ? 38 : 60,
      startBeat: 0, durationBeats: 1, velocity: 90 }]), true);
    const before = service.exportProjectJson();
    workspace.addTrack(role);
    const added = service.project().tracks.at(-1);
    assert.notEqual(added.id, id);
    assert.equal(added.id, workspace.selectedTrackId());
    assert.equal(added.role, role);
    assert.equal(added.midiChannel, role === 'drums' ? 10 : 2);
    assert.deepEqual(added.generatorSettings, defaults.generatorSettings);
    assert.deepEqual(added.mix, defaults.mix);
    assert.equal(added.parameterLocks, undefined);
    assert.equal(added.editedPhrase, undefined);
    service.undo();
    assert.equal(service.exportProjectJson(), before);
  }
});

test('adding a default drum track to a full kit reuses a retained sound', () => {
  const { service, load } = fixture();
  const { DEFAULT_TRACKS } = load('core/project/project-defaults.ts');
  const { DRUM_INSTRUMENTS, MAX_DRUM_SOUNDS } = load('core/music/drum-instruments.ts');
  const defaults = DEFAULT_TRACKS.find(track => track.role === 'drums');
  const pitches = DRUM_INSTRUMENTS.map(instrument => instrument.midi).filter(pitch => pitch !== defaults.generatorSettings.pitch)
    .slice(0, MAX_DRUM_SOUNDS);
  const kit = pitches.map((pitch, index) => ({ ...defaults, id: 'kit-' + index,
    generatorSettings: { ...defaults.generatorSettings, pitch, velocityMin: 1 } }));
  assert.equal(service.loadTrackPreset('drums', kit, true), 'changed');
  const slots = service.project().drumSlots;
  const id = service.addTrack('drums');
  const added = service.project().tracks.find(track => track.id === id);
  assert.ok(added);
  assert.ok(pitches.includes(added.generatorSettings.pitch));
  assert.deepEqual(added.generatorSettings, { ...defaults.generatorSettings, pitch: added.generatorSettings.pitch });
  assert.deepEqual(service.project().drumSlots, slots);
});

test('score track creation rerolls each role, targets section/global presence and undoes in one step', () => {
  for (const scope of ['section', 'global']) for (const role of ['melody', 'bass', 'chords', 'arpeggio', 'drums']) {
    const { service, load } = multiSectionFixture();
    const sectionId = service.project().arrangement[1].id;
    if (role !== 'drums') service.updatePartSettings({ kind: 'section-role', sectionId, role }, { transpose: -12 });
    const before = service.exportProjectJson();
    const id = service.addTrack(role, { sectionId, midi: 72, scope });
    assert.ok(id, role);
    const project = service.project();
    const track = project.tracks.find(track => track.id === id);
    assert.equal(track.editedPhrase, undefined);
    assert.equal(project.trackRerollCounts[role], 1);
    const expected = multiSectionFixture().service;
    expected.generateRoleTracks(role, 1);
    const withoutTranspose = settings => { const { transpose, ...rest } = settings; return rest; };
    assert.deepEqual(withoutTranspose(track.generatorSettings), withoutTranspose(expected.project().tracks.at(-1).generatorSettings));
    for (const section of project.arrangement) assert.equal(section.trackPresence[id], scope === 'global' || section.id === sectionId);
    if (role !== 'drums') {
      assert.equal(track.generatorSettings.transpose % 12, 0);
      const { layOutTrackPhrase } = load('core/music/phrase.ts');
      const pitches = layOutTrackPhrase(project, track, false, true).filter(note => note.sectionId === sectionId).map(note => note.midi).sort((a, b) => a - b);
      assert.ok(pitches.length);
      assert.equal(Math.floor(pitches[Math.floor(pitches.length / 2)] / 12), 6);
    }
    const after = service.exportProjectJson();
    service.undo(); assert.equal(service.exportProjectJson(), before);
    service.redo(); assert.equal(service.exportProjectJson(), after);
    assert.equal(service.addTrack(role, { sectionId: 'missing', midi: 72 }), undefined);
    assert.equal(service.exportProjectJson(), after);
  }
});

test('arrangement toggles persist, validate and undo; Preview rerolls preserve sections', () => {
  const { service } = fixture();
  const initial = service.exportProjectJson();
  service.updateSettings({ randomizeArrangementOnCompose: true, arrangementPreview: true, arrangementManual: true });
  const enabled = service.exportProjectJson();
  service.undo(); assert.equal(service.exportProjectJson(), initial);
  service.redo(); assert.equal(service.exportProjectJson(), enabled);
  assert.equal(service.importProjectJson(enabled), true);
  assert.equal(service.project().randomizeArrangementOnCompose, true);
  assert.equal(service.project().arrangementPreview, true);
  const restored = service.exportProjectJson();
  service.randomizeArrangementPresence();
  const preview = service.project();
  const structure = project => project.arrangement.map(({ trackPresence, ...section }) => section);
  assert.equal(JSON.stringify(structure(preview)), JSON.stringify(structure(JSON.parse(restored))));
  // A constrained presence reroll may legitimately reproduce the same orchestration.
  if (service.exportProjectJson() !== restored) {
    service.undo(); assert.equal(service.exportProjectJson(), restored);
    service.redo(); assert.deepEqual(service.project(), preview);
  }
  const { load } = fixture();
  const { decodeProject, isProject } = load('core/project/project-codec.ts');
  for (const field of ['randomizeArrangementOnCompose', 'arrangementPreview', 'arrangementManual']) {
    const malformed = { ...JSON.parse(enabled), [field]: 'true' };
    assert.equal(decodeProject(malformed, {}, Math.random), undefined);
    assert.equal(isProject(malformed, {}, Math.random), false);
  }
});

test('Compose timing uses one rare Half/Double choice with an independent exact-seed stream', () => {
  const { service, load } = fixture();
  const commands = load('core/project/project-arrangement-commands.ts');
  const project = service.project(), counts = { '0.5': 0, '1': 0, '2': 0 };
  for (let sample = 0n; sample < 1000n; sample++) {
    const seed = BigInt.asIntN(64, 9007199254740993n + sample * 0x9e3779b97f4a7c15n);
    const next = commands.randomizeArrangementBeatDuration(project, seed);
    const value = next.arrangement[0].context.beatDurationMultiplier;
    counts[value]++;
    assert.ok(next.arrangement.every(section => section.context.beatDurationMultiplier === value));
    assert.deepEqual(next, commands.randomizeArrangementBeatDuration(project, seed));
    assert.deepEqual(next.arrangement.map(({ context, ...section }) => section), project.arrangement.map(({ context, ...section }) => section));
  }
  assert.ok(counts[1] > 800 && counts[1] < 900);
  assert.ok(counts[0.5] > 60 && counts[0.5] < 140);
  assert.ok(counts[2] > 20 && counts[2] < 80);
});

test('Compose shares beat duration in the full inspector, gates it, and restores it atomically', () => {
  for (const arrangementManual of [false, true]) {
    const { service, load } = fixture();
    for (const role of ['melody', 'bass', 'chords', 'arpeggio', 'drums']) service.updateTrackGenerationPolicy(role, { onCompose: false });
    const commands = load('core/project/project-arrangement-commands.ts');
    const seeds = new Map();
    for (let sample = 0n; seeds.size < 3; sample++) {
      const seed = BigInt.asIntN(64, 9007199254740993n + sample * 0x9e3779b97f4a7c15n);
      seeds.set(commands.randomizeArrangementBeatDuration(service.project(), seed).arrangement[0].context.beatDurationMultiplier, seed);
    }
    for (const [value, seed] of seeds) {
      service.updateSettings({ seed: String(seed), arrangementManual, randomizeArrangementOnCompose: true });
      const before = service.exportProjectJson();
      assert.equal(service.generateComposition(), 'changed');
      const after = service.exportProjectJson();
      assert.ok(service.project().arrangement.every(section => section.context.beatDurationMultiplier === value));
      const inspector = new (load('features/arrangement/section-context-editor.component.ts').SectionContextEditorComponent)();
      inspector.section = () => service.project().arrangement[0]; inspector.allSections = () => true;
      assert.equal(inspector.mixedBarDuration(), false);
      assert.equal(inspector.section().context.beatDurationMultiplier, value);
      service.undo(); assert.equal(service.exportProjectJson(), before);
      service.redo(); assert.equal(service.exportProjectJson(), after);
      assert.equal(service.importProjectJson(after), true);
      assert.ok(service.project().arrangement.every(section => section.context.beatDurationMultiplier === value), 'timing survives export/import');
      service.randomizeArrangement();
      assert.ok(service.project().arrangement.every(section => section.context.beatDurationMultiplier === value), 'manual structure reroll retains shared timing');
      service.randomizeArrangementPresence(); service.randomizeArrangementVariations();
      assert.ok(service.project().arrangement.every(section => section.context.beatDurationMultiplier === value), 'manual presence/variation rerolls retain timing');
      service.updateSettings({ randomizeArrangementOnCompose: false });
      const arrangement = service.project().arrangement;
      service.generateComposition(); assert.deepEqual(service.project().arrangement, arrangement);
    }
  }
});

test('manual structure rerolls retain per-slot beat duration and use the first value for new slots', () => {
  const { service } = fixture();
  service.project().arrangement.forEach((section, index) => service.setSectionMusicalState(section.id,
    { context: { beatDurationMultiplier: index % 2 ? 2 : 0.5 } }));
  const values = service.project().arrangement.map(section => section.context.beatDurationMultiplier);
  service.randomizeArrangement();
  service.project().arrangement.forEach((section, index) => assert.equal(section.context.beatDurationMultiplier, values[index] ?? values[0]));
});

test('arrangement On Compose gates rerolls, commits with Compose once', () => {
  const { service } = fixture();
  service.updateSettings({ seed: '42', arrangementPreview: true });
  const original = service.project().arrangement;
  service.generateComposition();
  assert.deepEqual(service.project().arrangement, original, 'Preview alone does not reroll');
  service.updateSettings({ randomizeArrangementOnCompose: true, arrangementManual: true });
  const before = service.exportProjectJson();
  assert.equal(service.generateComposition(), 'changed');
  assert.deepEqual(service.project().arrangement.map(section => [section.id, section.type, section.measures]),
    original.map(section => [section.id, section.type, section.measures]));
  const after = service.exportProjectJson();
  service.undo(); assert.equal(service.exportProjectJson(), before);
  service.redo(); assert.equal(service.exportProjectJson(), after);
  service.updateSettings({ arrangementPreview: false });
  service.generateComposition();
  const rolled = service.project().arrangement;
  service.undo();
  service.generateComposition();
  assert.deepEqual(service.project().arrangement, rolled, 'same seed reproduces presence');
});

test('automatic arrangement Compose replaces sections deterministically and restores them in one undo', () => {
  const { service } = fixture();
  assert.equal(service.project().arrangementManual ?? false, false);
  service.updateSettings({ seed: '9223372036854775807', randomizeArrangementOnCompose: true });
  const original = service.project().arrangement;
  const before = service.exportProjectJson();
  assert.equal(service.generateComposition(), 'changed');
  const rolled = service.project().arrangement;
  assert.notDeepEqual(rolled, original);
  assert.ok(rolled.length > 1);
  for (const section of rolled) {
    assert.equal(section.measures, 4);
    assert.deepEqual(Object.keys(section.trackPresence).sort(), service.project().tracks.map(track => track.id).sort());
  }
  service.undo(); assert.equal(service.exportProjectJson(), before);
  service.generateComposition();
  assert.deepEqual(service.project().arrangement, rolled, 'exact long seed reproduces structure and presence');
  service.updateSettings({ arrangementManual: true });
  const structure = project => project.arrangement.map(({ trackPresence, variations, ...section }) => section);
  const manualStructure = structure(service.project());
  service.generateComposition();
  assert.deepEqual(structure(service.project()), manualStructure);
  service.updateSettings({ randomizeArrangementOnCompose: false, arrangementManual: false });
  const unchanged = service.project().arrangement;
  service.generateComposition();
  assert.deepEqual(service.project().arrangement, unchanged, 'On Compose off gates automatic structure');
});

test('Preview triggers after global Reroll and Compose even with restart disabled, but not local rerolls or failed generation', () => {
  const { service, workspace, load } = fixture();
  service.updateSettings({ arrangementPreview: true, seed: '42' });
  const { TransportDockComponent } = load('features/transport/transport-dock.component.ts');
  const transport = new TransportDockComponent();
  transport.preferences.restartPlaybackOnCompose = () => false;
  const previews = [];
  transport.playback.loopEnabled = () => true;
  workspace.playback.loopEnabled = () => true;
  const recordPreview = project => { previews.push(project); return project.arrangement[1].id; };
  transport.playback.previewArrangement = recordPreview;
  workspace.playback.previewArrangement = recordPreview;
  const melody = service.project().tracks.find(track => track.role === 'melody');
  workspace.workspaceUi.selectTrack(melody.id);
  const selection = workspace.workspaceUi.captureSettingsSelection();
  workspace.randomizeArrangement();
  assert.deepEqual(workspace.workspaceUi.captureSettingsSelection(), selection, 'Preview keeps the global track inspector');
  assert.deepEqual(previews, [service.project()]);
  assert.deepEqual(workspace.workspaceUi.selectedSectionIds(), [service.project().arrangement[1].id]);
  service.randomizeArrangementPresence(service.project().arrangement[0].id);
  assert.equal(previews.length, 1);
  transport.generate();
  assert.equal(previews.length, 2);
  assert.equal(previews[1], service.project(), 'seeks using the composed arrangement');
  assert.deepEqual(transport.workspaceUi.captureSettingsSelection(), selection, 'Compose Preview keeps the global track inspector');
  assert.deepEqual(transport.workspaceUi.captureSettingsSelection(), selection, 'Compose Preview keeps the global track inspector');
  assert.deepEqual(transport.workspaceUi.selectedSectionIds(), [service.project().arrangement[1].id]);
  const focusRevision = transport.workspaceUi.sectionFocusRevision();
  transport.generate();
  assert.equal(transport.workspaceUi.sectionFocusRevision(), focusRevision + 1,
    'repeated Compose requests a score refit even when Preview selects the same loop');
  assert.deepEqual(transport.workspaceUi.selectedSectionIds(), [service.project().arrangement[1].id]);
  service.generateComposition = () => 'invalid';
  transport.generate();
  assert.equal(previews.length, 3);
  service.updateSettings({ arrangementPreview: false });
  workspace.randomizeArrangement();
  assert.equal(previews.length, 3);
});

test('overview role presence clears mixed or full groups and fills empty groups in one undo step', () => {
  const { service } = fixture();
  service.duplicateTrack('track-bass-1');
  const tracks = service.project().tracks.filter(track => track.role === 'bass');
  assert.equal(tracks.length, 2);
  const sectionId = service.project().arrangement[0].id;
  for (const flags of [[true, false], [false, true], [true, true], [false, false]]) {
    tracks.forEach((track, index) => service.setSectionTrackPresence(0, track.id, flags[index]));
    const before = service.exportProjectJson();
    const section = service.project().arrangement[0];
    const otherSections = service.project().arrangement.slice(1);
    service.toggleSectionRolePresence(sectionId, 'bass');
    const updated = service.project().arrangement[0];
    for (const track of service.project().tracks) {
      assert.equal(updated.trackPresence[track.id], track.role === 'bass' ? !flags.some(Boolean) : section.trackPresence[track.id]);
    }
    assert.deepEqual(service.project().arrangement.slice(1), otherSections);
    const after = service.exportProjectJson();
    service.undo(); assert.equal(service.exportProjectJson(), before);
    service.redo(); assert.equal(service.exportProjectJson(), after);
  }
  const unchanged = service.project();
  service.toggleSectionRolePresence('missing-section', 'bass');
  assert.strictEqual(service.project(), unchanged);
});

test('compact history groups same-control bursts while keeping live state, persistence and final redo', (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const { service, stored } = fixture({ compactHistory: true });
  const before = service.exportProjectJson();
  assert.equal(service.compactHistory(), true);
  assert.equal(service.canUndo(), false, 'preference does not create project history');
  for (const tempoBpm of [130, 131, 132]) {
    now += 200;
    service.updateSettings({ tempoBpm });
    assert.equal(service.project().tempoBpm, tempoBpm);
    service.flushPersistence();
    assert.equal(JSON.parse(stored.get('vibecomposer.project.v12')).tempoBpm, tempoBpm);
  }
  const after = service.exportProjectJson();
  service.undo(); assert.equal(service.exportProjectJson(), before); assert.equal(service.canUndo(), false);
  service.redo(); assert.equal(service.exportProjectJson(), after);
  service.updateSettings({ tempoBpm: 133 });
  service.undo(); assert.equal(service.exportProjectJson(), after, 'redo ends a burst');
  service.updateSettings({ tempoBpm: 134 });
  assert.equal(service.canRedo(), false, 'new edits clear the redo branch');
  service.undo(); assert.equal(service.exportProjectJson(), after, 'undo ends a burst');
});

test('phrase history locks both sides of the opening position and breaks compact control bursts', (t) => {
  t.mock.method(performance, 'now', () => 0);
  const { service } = fixture({ compactHistory: true });
  const trackId = service.project().tracks[0].id;
  const pan = panPercent => service.updateTrack(trackId, { mix: { panPercent } });
  pan(20);
  const opening = service.project();
  service.beginPhraseHistory();
  assert.equal(service.canUndo(), false);
  service.goToHistory(0);
  assert.equal(service.project(), opening);
  pan(30);
  pan(40);
  const edited = service.project();
  service.undo(); service.undo();
  assert.equal(service.project(), opening);
  assert.equal(service.canUndo(), false);
  assert.equal(service.canRedo(), true);
  service.redo();
  assert.equal(service.project(), edited);
  service.undo();
  service.endPhraseHistory();

  service.beginPhraseHistory();
  assert.equal(service.canRedo(), false, 'redo from an earlier session is protected');
  service.redo();
  assert.equal(service.project(), opening);
  service.endPhraseHistory();
  assert.equal(service.canUndo(), true);
  assert.equal(service.canRedo(), true);
  service.beginPhraseHistory();
  pan(50);
  service.undo();
  service.redo();
  assert.equal(service.project().tracks[0].mix.panPercent, 50, 'a new edit replaces the old redo branch');
});

test('phrase history follows the opening position as old snapshots are evicted and releases on tab activation', () => {
  const { service } = fixture();
  const originalTab = service.activeProjectTabId();
  for (let i = 0; i < 100; i++) service.updateSettings({ name: 'Project ' + i });
  const opening = service.project();
  service.beginPhraseHistory();
  for (let i = 0; i < 3; i++) service.updateSettings({ name: 'Edit ' + i });
  assert.equal(service.historyPosition(), 100);
  for (let i = 0; i < 4; i++) service.undo();
  assert.equal(service.project(), opening);
  assert.equal(service.canUndo(), false);
  service.newEmptyProjectTab();
  service.switchProjectTab(originalTab);
  assert.equal(service.phraseHistoryActive(), false);
  assert.equal(service.canUndo(), true);
  assert.equal(service.canRedo(), true);
});

test('compact history separates fields, scopes, delayed edits, actions and multi-control patches', (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const { service } = fixture({ compactHistory: true });
  const track = { kind: 'global-track', trackId: 'track-chords-1' };
  const snapshots = [service.exportProjectJson()];
  const step = (edit) => { edit(); snapshots.push(service.exportProjectJson()); };
  step(() => {
    service.updatePartSettings(track, { strum: 100 });
    now += 100; service.updatePartSettings(track, { strum: 200 });
  });
  step(() => service.updatePartSettings(track, { pauseChance: 10 }));
  step(() => service.updatePartSettings({ kind: 'global-role', role: 'chords' }, { pauseChance: 20 }));
  step(() => service.updatePartSettings({ kind: 'section-track', sectionId: service.project().arrangement[0].id,
    trackId: 'track-chords-1' }, { pauseChance: 30 }));
  step(() => service.updateSettings({ tempoBpm: 130 }));
  now += 1000;
  step(() => service.updateSettings({ tempoBpm: 140 }));
  step(() => service.addChord());
  step(() => service.updateSettings({ tempoBpm: 150 }));
  step(() => service.updateSettings({ tempoBpm: 160, transposeSemitones: 1 }));
  step(() => service.updateSettings({ tempoBpm: 170, transposeSemitones: 2 }));
  for (let i = snapshots.length - 2; i >= 0; i--) {
    service.undo(); assert.equal(service.exportProjectJson(), snapshots[i], 'separate undo step ' + i);
  }
  assert.equal(service.canUndo(), false);
  for (const snapshot of snapshots.slice(1)) { service.redo(); assert.equal(service.exportProjectJson(), snapshot); }
});

test('compact history covers mixer and policies and switching it off preserves individual edits', (t) => {
  t.mock.method(performance, 'now', () => 0);
  const { service } = fixture({ compactHistory: true });
  const before = service.exportProjectJson();
  service.updateTrack('track-bass-1', { mix: { volumePercent: 90 } });
  service.updateTrack('track-bass-1', { mix: { volumePercent: 80 } });
  const mixed = service.exportProjectJson();
  assert.equal(service.updateTrackGenerationPolicy('arpeggio', { maxSplit: 10 }), 'changed');
  assert.equal(service.updateTrackGenerationPolicy('arpeggio', { maxSplit: 20 }), 'changed');
  service.undo(); assert.equal(service.exportProjectJson(), mixed);
  service.undo(); assert.equal(service.exportProjectJson(), before);
  service.toggleCompactHistory();
  service.updateSettings({ tempoBpm: 130 });
  service.updateSettings({ tempoBpm: 140 });
  service.undo(); assert.equal(service.project().tempoBpm, 130);
  service.toggleCompactHistory();
  service.updateSettings({ tempoBpm: 150 });
  service.undo(); assert.equal(service.project().tempoBpm, 130, 'toggling starts a fresh burst');
});

test('Chordlet edits follow reorder/add/remove through history, persistence and pitched MIDI', () => {
  const { service, phrase, midi, load } = fixture();
  service.project().tracks.forEach(track => service.project().arrangement.forEach((_, index) => service.setSectionTrackPresence(index, track.id, true)));
  service.setProgression([1]);
  service.updatePartSettings({ kind: 'global-role', role: 'chords' }, { rhythm: 'single', voicing: 'close' });
  service.updatePartSettings({ kind: 'global-role', role: 'arpeggio' }, { pattern: 'up', stretchEnabled: false, octaves: 1 });
  service.updatePartSettings({ kind: 'global-role', role: 'bass' }, { rhythm: 'full', noteVariation: 0 });
  const chord = { root: 1, spice: '7', inversion: 1 };
  const before = service.exportProjectJson();
  service.setProgressionChord(0, chord);
  const after = service.exportProjectJson();
  const byRole = role => service.project().tracks.find(track => track.role === role);
  assert.deepEqual(phrase.phraseForTrack(service.project(), byRole('chords')).slice(0, 4).map(note => note.midi), [65,68,71,73]);
  assert.deepEqual(phrase.phraseForTrack(service.project(), byRole('arpeggio')).slice(0, 4).map(note => note.midi), [41,44,47,49]);
  assert.ok(phrase.phraseForTrack(service.project(), byRole('bass')).every(note => note.midi === 37));
  service.undo(); assert.equal(service.exportProjectJson(), before);
  service.redo(); assert.equal(service.exportProjectJson(), after);
  service.setSectionChordDegree(0, 0, 1);
  assert.ok(service.project().arrangement[0].chordDegrees, 'explicit local degree overrides a custom primary chord');
  assert.deepEqual(phrase.layOutTrackPhrase(service.project(), byRole('chords')).slice(0,3).map(note => note.midi), [60,64,67]);
  service.clearSectionChordOverrides(0);
  service.updateSettings({ transposeSemitones: 5, tempoBpm: 150 });
  const parsed = new Midi(midi.generateCompositionMidi(service.project()));
  assert.deepEqual(parsed.tracks.find(track => track.name === byRole('chords').name).notes.slice(0,4).map(note => note.midi).sort((a,b)=>a-b), [70,73,76,78]);
  const drums = phrase.layOutTrackPhrase(service.project(), byRole('drums'));
  service.updateSettings({ transposeSemitones: -5 });
  assert.deepEqual(phrase.layOutTrackPhrase(service.project(), byRole('drums')), drums);
  service.addChord(); service.addChord();
  service.setProgressionChord(2, { root: 7, spice: 'sus4', inversion: -2 });
  service.moveProgressionChord(0, 2);
  assert.equal(service.project().progressionChords[2].spice, '7');
  assert.equal(service.project().progressionChords[1].spice, 'sus4');
  service.removeChord(1); assert.equal(service.project().progressionChords.length, 2);
  const saved = service.exportProjectJson();
  assert.equal(service.importProjectJson(saved), true);
  service.flushPersistence();
  assert.equal(new (load('core/project/project.service.ts').ProjectService)().project().progressionChords[1].root, 1);
  service.setChordDegree(1, 5); assert.equal(service.project().progressionChords[1], null);
  service.setProgression([1,6,4,5]); assert.equal(service.project().progressionChords, undefined);
});

test('history navigation preserves audition switches, redo branches and abbreviated diffs', () => {
  const { service } = fixture();
  const start = service.project().tempoBpm;
  const track = service.project().tracks[0];
  service.updateTrack(track.id, { mix: { muted: true } });
  assert.equal(service.canUndo(), false);
  service.updateSettings({ tempoBpm: 130 });
  service.updateSettings({ tempoBpm: 140 });
  assert.equal(service.historyEntries().length, 3);
  assert.ok(service.historyEntries()[2].changes.some(diff => diff.includes('Tempo Bpm: 130 → 140')));
  service.undo();
  service.toggleTrackMix([track.id], 'solo', true);
  assert.equal(service.canRedo(), true, 'audition does not discard redo');
  service.redo();
  assert.equal(service.project().tempoBpm, 140);
  assert.equal(service.project().tracks[0].mix.solo, true);
  assert.equal(service.project().tracks[0].mix.muted, false);
  service.goToHistory(0);
  assert.equal(service.project().tempoBpm, start);
  assert.equal(service.project().tracks[0].mix.solo, true);
  assert.equal(service.historyPosition(), 0);
  service.goToHistory(2);
  assert.equal(service.project().tempoBpm, 140);
  service.goToHistory(1);
  service.updateSettings({ tempoBpm: 150 });
  assert.equal(service.canRedo(), false);
  assert.equal(service.historyEntries().length, 3);
  service.goToHistory(-1); service.goToHistory(100); service.goToHistory(0.5);
  assert.equal(service.project().tempoBpm, 150);
  assert.ok(service.historyEntries().every(entry => entry.changes.every(diff => !/muted|solo/i.test(diff))));
  assert.equal(JSON.parse(service.exportProjectJson()).tracks[0].mix.solo, true);
});

test('mixed audition and volume patches undo only volume; compact history shows the final value', (t) => {
  t.mock.method(performance, 'now', () => 0);
  const { service } = fixture({ compactHistory: true });
  const track = service.project().tracks[0];
  const volume = track.mix.volumePercent;
  service.updateTrack(track.id, { mix: { muted: true, volumePercent: 42 } });
  service.undo();
  assert.equal(service.project().tracks[0].mix.volumePercent, volume);
  assert.equal(service.project().tracks[0].mix.muted, true);
  service.redo();
  assert.equal(service.project().tracks[0].mix.volumePercent, 42);
  service.updateSettings({ tempoBpm: 130 });
  service.toggleTrackMix([track.id], 'solo');
  service.updateSettings({ tempoBpm: 140 });
  assert.equal(service.historyEntries().length, 3);
  assert.ok(service.historyEntries()[2].changes.some(diff => diff.endsWith('→ 140')));
  service.goToHistory(0);
  assert.equal(service.project().tracks[0].mix.solo, true);
});

test('mute/solo controls clear the opposite state across track mix updates', () => {
  const { service } = fixture();
  const track = service.project().tracks[0];
  service.updateTrack(track.id, { mix: { muted: true } });
  service.updateTrack(track.id, { mix: { solo: true } });
  assert.equal(service.project().tracks[0].mix.muted, false);
  service.updateTrack(track.id, { mix: { muted: true } });
  assert.equal(service.project().tracks[0].mix.solo, false);
});

test('role/global mute and solo clear partial states without entering undo history', () => {
  const { service } = fixture();
  service.addTrack('bass');
  const ids = service.project().tracks.filter(track => track.role === 'bass').map(track => track.id);
  service.updateTrack(ids[0], { mix: { muted: true } });
  service.toggleTrackMix(ids, 'muted');
  assert.ok(service.project().tracks.filter(track => ids.includes(track.id)).every(track => !track.mix.muted));
  const position = service.historyPosition();
  service.toggleTrackMix(ids, 'solo');
  assert.ok(service.project().tracks.filter(track => ids.includes(track.id)).every(track => track.mix.solo && !track.mix.muted));
  assert.equal(service.historyPosition(), position);
  const all = service.project().tracks.map(track => track.id);
  service.toggleTrackMix(all, 'solo');
  assert.ok(service.project().tracks.every(track => !track.mix.solo));
  service.toggleTrackMix(all, 'muted');
  assert.ok(service.project().tracks.every(track => track.mix.muted && !track.mix.solo));
  service.toggleTrackMix(all, 'solo');
  assert.ok(service.project().tracks.every(track => track.mix.solo && !track.mix.muted));
  const unchanged = service.project();
  service.toggleTrackMix([], 'solo');
  assert.strictEqual(service.project(), unchanged);
});

test('middle-click solos only the selected track/group, unmutes it, and ignores other buttons', () => {
  const { service, load } = fixture();
  service.addTrack('bass');
  const bass = service.project().tracks.filter(track => track.role === 'bass').map(track => track.id);
  service.toggleTrackMix(service.project().tracks.map(track => track.id), 'muted');
  const { MixButtonsComponent } = load('features/tracks/mix-buttons.component.ts');
  const buttons = new MixButtonsComponent();
  buttons.trackIds.set(bass); buttons.label.set('Bass tracks');
  let updates = 0, prevented = 0, stopped = 0;
  buttons.playback = { updateMix: () => updates++ };
  const click = button => ({ button, preventDefault: () => prevented++, stopPropagation: () => stopped++ });
  const before = service.exportProjectJson();
  buttons.exclusiveSolo(click(2)); assert.equal(service.exportProjectJson(), before);
  buttons.exclusiveSolo(click(1));
  assert.ok(service.project().tracks.every(track => track.mix.solo === bass.includes(track.id)));
  assert.ok(service.project().tracks.filter(track => bass.includes(track.id)).every(track => !track.mix.muted));
  assert.equal(buttons.state('solo'), 'true');
  buttons.trackIds.set([bass[0]]); buttons.exclusiveSolo(click(1));
  assert.deepEqual(service.project().tracks.filter(track => track.mix.solo).map(track => track.id), [bass[0]]);
  buttons.trackIds.set(bass); assert.equal(buttons.state('solo'), 'mixed');
  assert.equal(updates, 2); assert.equal(prevented, 2); assert.equal(stopped, 2);
  buttons.allowExclusive.set(false);
  const unchanged = service.project(); buttons.exclusiveSolo(click(1));
  assert.strictEqual(service.project(), unchanged);
});

test('track movement stays within its role and ignores unavailable moves without consuming history', () => {
  const { service, workspace } = multiSectionFixture();
  const original = service.project();
  for (const track of original.tracks) {
    for (const offset of [-1, 1]) {
      assert.equal(workspace.canMoveTrack(track.id, offset), false);
      service.reorderTrack(track.id, offset);
      assert.strictEqual(service.project(), original);
    }
  }
  for (const offset of [-1, 1]) assert.equal(workspace.canMoveTrack('missing', offset), false);

  // New tracks are appended, so other roles separate these two Bass tracks.
  const first = 'track-bass-1', second = service.addTrack('bass');
  const before = service.exportProjectJson(), position = service.historyPosition();
  const otherTracks = service.project().tracks.filter(track => track.role !== 'bass');
  assert.equal(workspace.canMoveTrack(first, -1), false);
  assert.equal(workspace.canMoveTrack(first, 1), true);
  assert.equal(workspace.canMoveTrack(second, -1), true);
  assert.equal(workspace.canMoveTrack(second, 1), false);
  service.reorderTrack(second, -1);
  assert.deepEqual(service.project().tracks.filter(track => track.role === 'bass').map(track => track.id), [second, first]);
  assert.deepEqual(service.project().tracks.filter(track => track.role !== 'bass'), otherTracks);
  assert.equal(service.historyPosition(), position + 1);
  assert.equal(workspace.canMoveTrack(second, -1), false);
  assert.equal(workspace.canMoveTrack(first, 1), false);
  const after = service.exportProjectJson();
  service.undo(); assert.equal(service.exportProjectJson(), before);
  service.reorderTrack(first, -1);
  service.reorderTrack(second, 1);
  service.reorderTrack('missing', 1);
  assert.equal(service.exportProjectJson(), before);
  assert.equal(service.canRedo(), true);
  service.redo(); assert.equal(service.exportProjectJson(), after);
  service.reorderTrack(second, 1);
  assert.equal(service.exportProjectJson(), before);
});

test('role totals shrink highest numbers first, preserve locks and references, and undo atomically', () => {
  const { service } = fixture();
  service.setRoleTrackCount('chords', 5);
  service.setTrackRerollLock('track-chords-4', true);
  const section = service.project().arrangement[0];
  service.updatePartSettings({ kind: 'section-track', sectionId: section.id, trackId: 'track-chords-5' }, { transpose: 12 });
  service.reorderTrack('track-chords-5', -1);
  const before = service.exportProjectJson();
  const locked = service.project().tracks.find(track => track.id === 'track-chords-4');
  assert.equal(service.setRoleTrackCount('chords', 3), 'changed');
  assert.deepEqual(service.project().tracks.filter(track => track.role === 'chords').map(track => track.id),
    ['track-chords-1', 'track-chords-2', 'track-chords-4']);
  for (const section of service.project().arrangement) {
    assert.equal('track-chords-5' in section.trackPresence, false);
    assert.equal('track-chords-5' in (section.trackPartOverrides ?? {}), false);
  }
  service.undo(); assert.equal(service.exportProjectJson(), before);
  assert.equal(service.canRedo(), true);
  assert.equal(service.setRoleTrackCount('chords', 5), 'unchanged');
  assert.equal(service.canRedo(), true);
  service.redo();
  assert.equal(service.setRoleTrackCount('chords', 0), 'changed');
  assert.deepEqual(service.project().tracks.filter(track => track.role === 'chords'), [locked]);
  const unchanged = service.exportProjectJson();
  assert.equal(service.setRoleTrackCount('chords', 0), 'unchanged');
  assert.equal(service.exportProjectJson(), unchanged);
  service.setRoleTrackCount('chords', 2);
  assert.equal(service.project().tracks.at(-1).id, 'track-chords-5');
});

test('role totals preserve the final track and enforce capacity without consuming redo', () => {
  const { service, load } = multiSectionFixture();
  for (const role of ['melody', 'bass', 'chords', 'arpeggio']) assert.equal(service.setRoleTrackCount(role, 0), 'changed');
  const before = service.exportProjectJson();
  assert.equal(service.setRoleTrackCount('drums', 0), 'unchanged');
  assert.equal(service.exportProjectJson(), before);
  assert.equal(service.project().tracks.length, 1);
  assert.equal(service.importProjectJson(before), true);
  service.flushPersistence();
  const restored = new (load('core/project/project.service.ts').ProjectService)();
  assert.equal(restored.project().tracks.length, 1);
  assert.equal(service.setRoleTrackCount('drums', 64), 'changed');
  assert.equal(service.project().tracks.length, 64);
  assert.equal(service.setRoleTrackCount('bass', 1), 'invalid');
  service.undo(); assert.equal(service.project().tracks.length, 1);
  for (const count of [-1, 65, 1.5, NaN]) assert.equal(service.setRoleTrackCount('drums', count), 'invalid');
  assert.equal(service.setRoleTrackCount('drums', 0), 'unchanged');
  assert.equal(service.canRedo(), true);
});

test('the only populated role clamps to one and can be cleared after another role gains tracks', () => {
  for (const role of ['melody', 'bass', 'chords', 'arpeggio', 'drums']) {
    const { service } = fixture();
    for (const other of ['melody', 'bass', 'chords', 'arpeggio', 'drums']) {
      if (other !== role) service.setRoleTrackCount(other, 0);
    }
    service.setRoleTrackCount(role, 3);
    const before = service.exportProjectJson();
    assert.equal(service.setRoleTrackCount(role, 0), 'changed');
    assert.equal(service.project().tracks.length, 1);
    assert.equal(service.project().tracks[0].role, role);
    service.undo(); assert.equal(service.exportProjectJson(), before);
    service.redo();
    assert.equal(service.setRoleTrackCount(role, 0), 'unchanged');
    const other = role === 'bass' ? 'chords' : 'bass';
    assert.equal(service.setRoleTrackCount(other, 1), 'changed');
    assert.equal(service.setRoleTrackCount(role, 0), 'changed');
    assert.equal(service.project().tracks.length, 1);
    assert.equal(service.project().tracks[0].role, other);
  }
});

test('generated tracks append atomically with one history entry for every role', () => {
  for (const role of ['melody', 'bass', 'chords', 'arpeggio', 'drums']) {
    const { service, load } = fixture();
    service.updateTrackPhrase(`track-${role}-1`, [{ id:'manual', midi:60, startBeat:0, durationBeats:1, velocity:80 }]);
    const before = service.exportProjectJson(), existing = service.project().tracks;
    assert.equal(service.generateRoleTracks(role, 3), 'changed');
    const created = service.project().tracks.slice(existing.length);
    assert.equal(created.length, 3); assert.equal(service.project().trackRerollCounts[role], 1);
    assert.deepEqual(service.project().tracks.slice(0, existing.length), existing);
    assert.ok(created.every(track => track.role === role && !track.editedPhrase && track.rerollLocked === false));
    assert.equal(new Set(service.project().tracks.map(track => track.id)).size, service.project().tracks.length);
    if (role === 'drums') assert.ok(created.every(track => track.midiChannel === 10));
    const after = service.exportProjectJson(); service.undo(); assert.equal(service.exportProjectJson(), before);
    service.redo(); assert.equal(service.exportProjectJson(), after);
    service.undo(); service.generateRoleTracks(role, 3); assert.equal(service.exportProjectJson(), after);
    assert.equal(service.importProjectJson(after), true);
    service.flushPersistence();
    const restored = new (load('core/project/project.service.ts').ProjectService)();
    assert.deepEqual(restored.project(), service.project());
    service.updateSettings({ name: 'redo' }); service.undo(); const state = service.exportProjectJson();
    for (const count of [0, 65, 1.5, NaN]) assert.equal(service.generateRoleTracks(role, count), 'invalid');
    assert.equal(service.exportProjectJson(), state); assert.equal(service.canRedo(), true);
  }
});

test('generation handles empty roles, project capacity and no-op rerolls without consuming history', () => {
  const { service, load } = fixture();
  service.updateInstrumentPolicy('chords', { randomize: false });
  service.removeTrack('track-melody-1');
  assert.equal(service.generateRoleTracks('melody', 2), 'changed');
  assert.ok(service.project().tracks.some(track => track.id === 'track-melody-1'));
  service.updateTrackGenerationPolicy('chords', { fills: false, patterns: false, transpose: false, varyLength: false, delay: false,
    voicesMode: 'NONE', strum: false, maxSplit: 0, split: false, expandChance: 0 });
  service.rerollRoleTracks('chords'); service.updateSettings({ name: 'redo' }); service.undo();
  const before = service.exportProjectJson();
  assert.equal(service.rerollRoleTracks('chords'), 'unchanged');
  assert.equal(service.exportProjectJson(), before); assert.equal(service.canRedo(), true);
  const core = load('core/music/track-generation.ts');
  const source = service.project().tracks.find(track => track.role === 'bass');
  for (let seed = 0; seed < 1000; seed++) {
    const [settings] = core.rerollRoleSettings(BigInt(seed), 'bass', {}, [source], [1]);
    assert.ok(settings.velocityMin <= settings.velocityMax, 'Java independently chooses crossing Bass bounds; normalize safely without redrawing');
  }
  const project = JSON.parse(before), original = project.tracks[0];
  project.tracks = [...project.tracks, ...Array.from({ length: 63 - project.tracks.length }, (_, index) => ({
    ...original, id: 'capacity-' + index, name: 'Capacity ' + index,
  }))];
  // New tracks remain absent because their one-based numbers are not listed.
  assert.equal(service.importProjectJson(JSON.stringify(project)), true);
  service.updateSettings({ name: 'redo-capacity' }); service.undo(); const full = service.exportProjectJson();
  assert.equal(service.generateRoleTracks('drums', 2), 'invalid'); assert.equal(service.exportProjectJson(), full);
  assert.equal(service.canRedo(), true); assert.equal(service.generateRoleTracks('drums', 1), 'changed');
  assert.equal(service.project().tracks.length, 64);
});

test('knobs drag vertically, commit once, cancel safely, and scroll with stepped/fine bounds', () => {
  const { load } = fixture();
  const { CompactKnobComponent } = load('shared/compact-knob.component.ts');
  const knob = new CompactKnobComponent();
  knob.value.set(50); knob.minimum.set(0); knob.maximum.set(100); knob.label.set('Length');
  const commits = [], previews = [];
  knob.valueCommit.emit = value => commits.push(value);
  knob.valuePreview.emit = value => previews.push(value);
  const control = { focus() {}, setPointerCapture() {} };
  const event = (y, extra = {}) => ({ pointerId: 1, button: 0, clientY: y, clientX: 0,
    currentTarget: control, preventDefault() {}, stopPropagation() {}, shiftKey: false, ...extra });
  knob.startDrag(event(100));
  knob.moveDrag(event(100, { clientX: 200 }));
  assert.equal(knob.shownValue(), 50, 'horizontal movement cannot change the knob');
  knob.moveDrag(event(25));
  assert.equal(knob.shownValue(), 100);
  assert.deepEqual(commits, []);
  knob.cancelDrag(event(25, { pointerId: 2 }));
  assert.equal(knob.shownValue(), 100, 'losing a second touch does not cancel the active drag');
  knob.finishDrag(event(25));
  assert.deepEqual(commits, [100]);
  knob.startDrag(event(100)); knob.moveDrag(event(175)); knob.cancelDrag();
  assert.equal(knob.shownValue(), 50);
  assert.equal(previews.at(-1), 50, 'cancel restores audio preview');
  knob.finishDrag(event(175));
  assert.deepEqual(commits, [100]);
  knob.startDrag(event(100)); knob.moveDrag(event(25)); knob.value.set(60); knob.finishDrag(event(25));
  assert.deepEqual(commits, [100], 'external changes cancel pending drag');
  knob.onWheel(event(0, { deltaY: -1 }));
  assert.equal(commits.at(-1), 65);
  knob.onWheel(event(0, { deltaY: 1, shiftKey: true }));
  assert.equal(commits.at(-1), 59);
  const count = commits.length;
  knob.onWheel(event(0, { deltaY: 1, ctrlKey: true }));
  assert.equal(commits.length, count, 'browser zoom stays available');
  knob.minimum.set(-36); knob.maximum.set(36); knob.step.set(12); knob.value.set(0);
  knob.onWheel(event(0, { deltaY: -1 }));
  assert.equal(commits.at(-1), 12, 'transpose respects octave steps');
  knob.value.set(36); knob.onWheel(event(0, { deltaY: -1 }));
  assert.equal(commits.at(-1), 12, 'bound does not create another history entry');
});

test('wheel selects remember values without DOM writes or synthetic change events, wrap, and preserve zoom', () => {
  const { load } = fixture();
  const { SelectComponent } = load('shared/select.component.ts');
  const component = new SelectComponent(), changes = [];
  const select = { disabled: false,
    set selectedIndex(value) { assert.fail('wheel must not set selectedIndex'); },
    set value(value) { assert.fail('wheel must not set DOM value'); },
    dispatchEvent() { assert.fail('wheel must not dispatch a synthetic DOM event'); } };
  component.element = { nativeElement: select };
  component.options.set([{ value: '', label: 'Mixed', disabled: true }, 'A', 'B', 'C']);
  component.value.set('A');
  component.valueChange.emit = value => changes.push(value);
  const event = (deltaY, extra = {}) => ({ deltaY, preventDefault() {}, stopPropagation() {}, ...extra });
  component.onWheel(event(1)); assert.equal(component.selectedValue(), 'B');
  component.onWheel(event(1)); assert.equal(component.selectedValue(), 'C');
  component.onWheel(event(1)); assert.equal(component.selectedValue(), 'A');
  component.onWheel(event(-1)); assert.equal(component.selectedValue(), 'C');
  assert.deepEqual(changes, ['B', 'C', 'A', 'C']);
  component.onWheel(event(1, { ctrlKey: true }));
  component.onWheel(event(1, { metaKey: true }));
  component.onWheel(event(0));
  component.combobox.disabled.set(true); component.onWheel(event(1));
  assert.equal(changes.length, 4);
  component.value.set('A'); // Same bound value does not overwrite a remembered gesture.
  assert.equal(component.selectedValue(), 'C');
  component.value.set('B'); component.value.set('A');
  component.restoreValue(); assert.equal(component.selectedValue(), 'A');
});

test('numeric wheel selects increase upward, skip disabled choices, and stop at both bounds', () => {
  const { load } = fixture();
  const { SelectComponent } = load('shared/select.component.ts');
  const component = new SelectComponent();
  component.numericWheel.set(true);
  component.options.set([0, '1/2', { value: 1, label: '1', disabled: true }, '3/2']);
  component.value.set(0);
  const scroll = (deltaY) => component.onWheel({ deltaY, preventDefault() {}, stopPropagation() {} });
  scroll(1);
  scroll(-1);
  scroll(-1);
  scroll(-1);
  scroll(1);
  scroll(1);
  scroll(1);
  assert.deepEqual(component.valueChange.values, ['1/2', '3/2', '1/2', '0']);
});

test('combobox selection commits a remembered draft once and restores one-shot values without DOM writes', () => {
  const { load } = fixture();
  const { SelectComponent } = load('shared/select.component.ts');
  const component = new SelectComponent();
  const select = { disabled: false };
  component.element = { nativeElement: select };
  component.options.set(['', 'A', 'B']); component.value.set('');
  const changes = []; component.valueChange.emit = value => changes.push(value);
  component.combobox.expanded.set(true);
  component.draft.set(['B']);
  assert.deepEqual(changes, [], 'browsing is not a project command');
  component.commit({ type: 'keydown' });
  assert.equal(component.selectedValue(), 'B'); assert.deepEqual(changes, ['B']);
  assert.equal(component.combobox.expanded(), false);
  component.restoreValue(); assert.equal(component.selectedValue(), '');
  assert.deepEqual(changes, ['B'], 'restoring an action placeholder emits no command');
});

test('quick mixer knobs format linear gain and pan, audition without history, and commit one track only', () => {
  const { load, service, workspace } = fixture();
  const { panLabel, volumeDecibels } = load('core/audio/mix-values.ts');
  assert.deepEqual([-100, -50, 0, 50, 100].map(panLabel), ['100% L', '50% L', 'C', '50% R', '100% R']);
  assert.deepEqual([100, 50, 1, 0].map(volumeDecibels), ['-0.0', '-6.0', '-40.0', '-Inf']);
  const heard = [];
  workspace.playback.updateMix = project => heard.push(project);
  const before = service.exportProjectJson();
  workspace.previewTrackPan('track-bass-1', -50);
  assert.equal(service.exportProjectJson(), before);
  assert.equal(heard.at(-1).tracks.find(track => track.id === 'track-bass-1').mix.panPercent, -50);
  workspace.updateTrackPan('track-bass-1', -50);
  assert.equal(service.project().tracks.find(track => track.id === 'track-bass-1').mix.panPercent, -50);
  assert.equal(service.project().tracks.find(track => track.id === 'track-chords-1').mix.panPercent, 0);
  service.undo(); assert.equal(service.exportProjectJson(), before);
  service.redo();
  workspace.playback.updateTrackVolume = (id, volume) => heard.push({ id, volume });
  workspace.playback.updateMix = () => assert.fail('Track volume should use its own audio update');
  workspace.updateTrackVolume('track-bass-1', 50);
  assert.equal(service.project().tracks.find(track => track.role === 'bass').mix.volumePercent, 50);
  assert.deepEqual(heard.at(-1), { id: 'track-bass-1', volume: 50 });
});

test('track gain supports +6 dB, fractional attenuation, history and project round trips', () => {
  const { load, service, workspace, phrase } = fixture();
  const { MAX_VOLUME_PERCENT, volumeDecibels } = load('core/audio/mix-values.ts');
  assert.equal(volumeDecibels(MAX_VOLUME_PERCENT), '+6.0');
  assert.equal(volumeDecibels(100 * 10 ** (-0.1 / 20)), '-0.1');
  const codec = load('core/project/project-codec.ts');
  const validate = codec.isProject, resolve = phrase.resolvedTrackPhrase;
  const unexpected = () => assert.fail('Track volume must skip whole-project validation and phrase resolution');
  codec.isProject = phrase.resolvedTrackPhrase = unexpected;
  workspace.updateTrackVolume('track-bass-1', MAX_VOLUME_PERCENT);
  codec.isProject = validate;
  phrase.resolvedTrackPhrase = resolve;
  const saved = service.exportProjectJson();
  assert.equal(service.project().tracks.find(track => track.id === 'track-bass-1').mix.volumePercent, MAX_VOLUME_PERCENT);
  service.undo();
  assert.equal(service.project().tracks.find(track => track.role === 'bass').mix.volumePercent, 100);
  service.redo();
  assert.equal(service.exportProjectJson(), saved);
  assert.equal(service.importProjectJson(saved), true);
  const imported = service.exportProjectJson();
  for (const value of [MAX_VOLUME_PERCENT + 0.01, -0.1, NaN, Infinity]) {
    workspace.updateTrackVolume('track-bass-1', value);
    assert.equal(service.exportProjectJson(), imported);
  }
});

test('volume rounds displayed zero to unity and scrolls by exact 1% or 10% steps', () => {
  const { load, service } = fixture();
  const { MAX_VOLUME_PERCENT, normalizeVolumePercent, volumeDecibels } = load('core/audio/mix-values.ts');
  const { CompactKnobComponent } = load('shared/compact-knob.component.ts');
  const knob = new CompactKnobComponent();
  knob.mini.set(true); knob.minimum.set(0); knob.maximum.set(MAX_VOLUME_PERCENT);
  knob.step.set(0.1); knob.valueFormat.set('decibels');
  const commits = [], previews = [];
  knob.valueCommit.emit = value => commits.push(value);
  knob.valuePreview.emit = value => previews.push(value);
  for (const value of [99.5, 100, 100.5]) {
    assert.equal(normalizeVolumePercent(value), 100);
    assert.equal(volumeDecibels(value), '-0.0');
    knob.value.set(value);
    assert.equal(knob.shownValue(), 100);
    assert.match(knob.mixAccent(), / 0%,/);
    knob.previewValue({ target: { value: String(value) } });
    assert.equal(previews.at(-1), 100);
    knob.commitValue({ target: { value: String(value) } });
    assert.equal(commits.at(-1), 100);
    service.updateTrack('track-bass-1', { mix: { volumePercent: value } });
    assert.equal(service.project().tracks.find(track => track.role === 'bass').mix.volumePercent, 100);
  }
  assert.equal(volumeDecibels(99.4), '-0.1');
  assert.equal(volumeDecibels(100.6), '+0.1');
  const wheel = (deltaY, shiftKey = false) => ({ deltaY, shiftKey, preventDefault() {}, stopPropagation() {} });
  for (const start of [50, 100, 150]) {
    knob.value.set(start);
    for (const shift of [false, true]) for (const direction of [-1, 1]) {
      knob.onWheel(wheel(-direction, shift));
      assert.equal(commits.at(-1), start + direction * (shift ? 1 : 10));
    }
  }
  knob.value.set(195); knob.onWheel(wheel(-1)); assert.equal(commits.at(-1), MAX_VOLUME_PERCENT);
  knob.value.set(5); knob.onWheel(wheel(1)); assert.equal(commits.at(-1), 0);
});

test('mixer accents mute at defaults, jump for tiny edits, reach both endpoints and use the boost color above unity', () => {
  const { load } = fixture();
  const { MAX_VOLUME_PERCENT } = load('core/audio/mix-values.ts');
  const { CompactKnobComponent } = load('shared/compact-knob.component.ts');
  const knob = new CompactKnobComponent();
  knob.mini.set(true); knob.minimum.set(-100); knob.maximum.set(100); knob.valueFormat.set('pan');
  knob.value.set(0);
  assert.match(knob.mixAccent(), / 0%,/);
  for (const value of [-100, 100]) { knob.value.set(value); assert.match(knob.mixAccent(), / 100%,/); }
  knob.value.set(1); assert.match(knob.mixAccent(), / 32.5%,/);
  knob.minimum.set(0); knob.maximum.set(MAX_VOLUME_PERCENT); knob.valueFormat.set('decibels');
  knob.value.set(100); assert.match(knob.mixAccent(), / 0%,/);
  knob.value.set(100 * 10 ** (-0.1 / 20));
  assert.ok(parseFloat(knob.mixAccent().match(/ ([\d.]+)%,/)[1]) > 25);
  assert.match(knob.mixAccent(), /var\(--accent-primary\)/);
  knob.value.set(0); assert.match(knob.mixAccent(), / 100%,/);
  knob.value.set(MAX_VOLUME_PERCENT);
  assert.match(knob.mixAccent(), /var\(--mix-boost-accent\)/); assert.match(knob.mixAccent(), / 100%,/);
  knob.preview.set(100); assert.match(knob.mixAccent(), / 0%,/);
  knob.mini.set(false); assert.equal(knob.mixAccent(), null);
});

test('popup velocity previews commit once, preserve hidden cells and cancel stale gestures', () => {
  const { service, load } = fixture({ compactHistory: true });
  const { PatternSequencerComponent } = load('features/part-settings/pattern-sequencer.component.ts');
  const id = 'track-chords-1';
  const scope = { kind: 'global-track', trackId: id };
  service.updatePartSettings(scope, { rhythm: 'full', useCustomVelocities: true, velocityMin: 70, velocityMax: 100 });
  const editor = new PatternSequencerComponent();
  const before = service.exportProjectJson();
  const cell = { focus() {}, setPointerCapture() {}, getBoundingClientRect: () => ({ bottom: 127, height: 127 }) };
  const event = { button: 0, pointerId: 9, currentTarget: cell, clientY: 17, preventDefault() {} };
  const chordSettings = () => service.project().tracks.find(track => track.id === id).generatorSettings;
  editor.start(event, id, 1);
  assert.equal(editor.rows()[0].velocities[1], 79);
  editor.move({ ...event, clientY: -20 }, id);
  assert.equal(editor.rows()[0].velocities[1], 110);
  assert.equal(service.exportProjectJson(), before);
  editor.finish(event);
  assert.equal(chordSettings().customVelocities[1], 110);
  assert.equal(chordSettings().customVelocities.length, 32);
  service.undo(); assert.equal(service.exportProjectJson(), before);
  editor.start(event, id, 2); editor.cancelGesture();
  assert.equal(editor.rows()[0].velocities[2], 79);
  editor.start(event, id, 2);
  service.updateSettings({ tempoBpm: 111 });
  const changed = service.exportProjectJson();
  editor.finish(event);
  assert.equal(service.exportProjectJson(), changed);
  editor.wheelVelocity(id, 3, { deltaY: -1, shiftKey: true, preventDefault() {}, stopPropagation() {} });
  assert.equal(chordSettings().customVelocities[3], 80);
  editor.resetVelocity(id, 3);
  assert.equal(chordSettings().customVelocities[3], 85);

  const slot = { ...cell, dataset: { step: '2' } };
  const grid = { ownerDocument: { elementFromPoint: () => ({ closest: () => slot }) }, contains: () => true };
  const hover = y => editor.move({ currentTarget: grid, clientY: y, ctrlKey: true, buttons: 0 }, id);
  const beforeHover = service.exportProjectJson();
  hover(0); assert.equal(editor.rows()[0].velocities[2], 127);
  hover(127); assert.equal(editor.rows()[0].velocities[2], 0);
  assert.equal(service.exportProjectJson(), beforeHover);
  editor.finishHover(); assert.equal(chordSettings().customVelocities[2], 0);
  service.undo(); assert.equal(service.exportProjectJson(), beforeHover);
});

test('popup painting commits one gesture in audible coordinates and rejects stale project state', () => {
  const { service, load } = fixture();
  const { PatternSequencerComponent } = load('features/part-settings/pattern-sequencer.component.ts');
  service.updatePartSettings({ kind: 'global-track', trackId: 'track-chords-1' }, { rhythm: 'custom', patternShift: 3, patternFlip: true });
  const editor = new PatternSequencerComponent();
  const before = service.exportProjectJson();
  const button = { focus() {}, setPointerCapture() {} };
  editor.start({ button: 0, pointerId: 9, currentTarget: button, preventDefault() {} }, 'track-chords-1', 0);
  assert.equal(editor.rows()[0].pattern[0], 1);
  const slot = { dataset: { step: '2' } };
  const grid = { ownerDocument: { elementFromPoint: () => ({ closest: () => slot }) }, contains: () => true };
  editor.move({ pointerId: 9, currentTarget: grid, clientX: 1, clientY: 1 }, 'track-chords-1');
  assert.equal(service.exportProjectJson(), before);
  editor.finish({ pointerId: 9 });
  assert.deepEqual(service.project().tracks.find(track => track.role === 'chords').generatorSettings.customPattern.slice(29), [0, 0, 0]);
  service.undo(); assert.equal(service.exportProjectJson(), before);
  editor.start({ button: 0, pointerId: 10, currentTarget: button, preventDefault() {} }, 'track-chords-1', 0);
  editor.cancel(); editor.finish({ pointerId: 10 });
  assert.equal(service.exportProjectJson(), before);
  editor.start({ button: 0, pointerId: 11, currentTarget: button, preventDefault() {} }, 'track-chords-1', 0);
  service.updateSettings({ tempoBpm: 111 });
  const changed = service.exportProjectJson();
  editor.finish({ pointerId: 11 }); assert.equal(service.exportProjectJson(), changed);
});

test('overview reset restores globals and generated notes locally, preserves siblings, and is one undo entry', () => {
  const { service, settings, phrase, load } = multiSectionFixture();
  const trackId = 'track-bass-1', siblingId = service.duplicateTrack(trackId);
  const sectionId = service.project().arrangement[0].id;
  service.project().arrangement.forEach((_, index) => service.setSectionTrackPresence(index, trackId, true));
  const manual = [{ id: 'manual', midi: 1, startBeat: 0, durationBeats: 1, velocity: 90 }];
  service.updateTrackPhrase(trackId, manual);
  service.updateSectionTrackPhrase(sectionId, trackId, manual);
  service.updatePartSettings({ kind: 'section-role', sectionId, role: 'bass' }, { transpose: 12 });
  const before = service.exportProjectJson();
  const position = service.historyPosition();
  const scope = { kind: 'section-track', sectionId, trackId };
  assert.equal(service.changeOverviewTracks(scope, 'reset'), 'changed');
  assert.equal(service.historyPosition(), position + 1);
  const project = service.project(), section = project.arrangement[0];
  const track = project.tracks.find(t => t.id === trackId);
  assert.deepEqual(track.editedPhrase, manual);
  assert.equal(section.trackPhrases[trackId], undefined);
  assert.deepEqual(section.generatedTrackIds, [trackId]);
  assert.deepEqual(settings.resolvePartTrack(track, section).generatorSettings, track.generatorSettings);
  assert.equal(settings.resolvePartTrack(project.tracks.find(t => t.id === siblingId), section).generatorSettings.transpose, 12);
  const notes = phrase.layOutTrackPhrase(project, track);
  assert.ok(notes.some(n => n.startBeat < section.measures * 4 && n.midi !== 1));
  assert.ok(notes.some(n => n.startBeat >= section.measures * 4 && n.midi === 1));
  const after = service.exportProjectJson();
  service.undo(); assert.equal(service.exportProjectJson(), before);
  service.redo(); assert.equal(service.exportProjectJson(), after);
  assert.equal(service.changeOverviewTracks(scope, 'reset'), 'unchanged');
  assert.equal(service.exportProjectJson(), after);
  const { ProjectService } = load('core/project/project.service.ts');
  service.flushPersistence();
  const restored = new ProjectService();
  assert.equal(restored.importProjectJson(after), true);
  assert.deepEqual(restored.project().arrangement[0].generatedTrackIds, [trackId]);
});

test('overview cell and section rerolls and resets stay local and undo atomically', () => {
  for (const kind of ['section-track', 'section-role', 'section']) {
    const { service } = fixture();
    const sectionId = service.project().arrangement[0].id;
    const scope = { kind, sectionId, ...(kind === 'section-track' ? { trackId: 'track-bass-1' } : kind === 'section-role' ? { role: 'bass' } : {}) };
    const before = service.exportProjectJson(), globals = JSON.stringify(service.project().tracks);
    const other = JSON.stringify(service.project().arrangement.slice(1));
    assert.equal(service.changeOverviewTracks(scope, 'reroll'), 'changed');
    const after = service.exportProjectJson();
    assert.equal(JSON.stringify(service.project().tracks), globals);
    assert.equal(JSON.stringify(service.project().arrangement.slice(1)), other);
    assert.ok(Object.keys(service.project().arrangement[0].trackPartOverrides).length);
    service.undo(); assert.equal(service.exportProjectJson(), before);
    service.redo(); assert.equal(service.exportProjectJson(), after);
    assert.equal(service.changeOverviewTracks(scope, 'reset'), 'changed');
    service.undo(); assert.equal(service.exportProjectJson(), after);
  }
});

test('overview rerolls freeze only differences while preserving effective rerolled values', () => {
  for (const kind of ['section-track', 'section-role', 'section']) {
    const { service, load } = fixture();
    const settings = load('core/music/part-settings.ts');
    const generation = load('core/music/track-generation.ts');
    const sectionId = service.project().arrangement[0].id;
    const tracks = service.project().tracks;
    // Start with full snapshots, including equal array values and defaulted controls.
    for (const track of tracks) {
      service.updatePartSettings({ kind: 'section-role', sectionId, role: track.role }, { transpose: 12 });
      service.freezePartSettings({ kind: 'section-track', sectionId, trackId: track.id });
    }
    const expected = new Map();
    const reroll = generation.rerollRoleSettings;
    generation.rerollRoleSettings = (...args) => {
      const result = reroll(...args);
      args[3].forEach((track, index) => expected.set(track.id, settings.settingsValues(result[index], track.role)));
      return result;
    };
    const kit = load('core/project/project-drum-reroll.ts');
    const rerollKit = kit.rerollDrumKit;
    kit.rerollDrumKit = (...args) => {
      const result = rerollKit(...args);
      for (const track of result.filter(track => args[1].includes(track.id))) {
        expected.set(track.id, settings.settingsValues(track.generatorSettings, 'drums'));
      }
      return result;
    };
    const scope = { kind, sectionId, ...(kind === 'section-track' ? { trackId: 'track-bass-1' }
      : kind === 'section-role' ? { role: 'bass' } : {}) };
    const before = service.exportProjectJson();
    assert.equal(service.changeOverviewTracks(scope, 'reroll'), 'changed');
    const section = service.project().arrangement[0];
    for (const track of tracks) {
      if (!expected.has(track.id)) {
        assert.deepEqual(section.trackPartOverrides[track.id], JSON.parse(before).arrangement[0].trackPartOverrides[track.id]);
        continue;
      }
      const inherited = settings.settingsValues(settings.resolvePartTrack(track,
        { ...section, trackPartOverrides: undefined }, service.project().melodyGlobal).generatorSettings, track.role);
      const differences = Object.fromEntries(Object.entries(expected.get(track.id))
        .filter(([field, value]) => !settings.partValuesEqual(value, inherited[field])));
      assert.deepEqual(section.trackPartOverrides[track.id] ?? {}, differences);
      assert.deepEqual(settings.settingsValues(settings.resolvePartTrack(track, section).generatorSettings, track.role), expected.get(track.id));
      assert.ok(Object.keys(differences).length < Object.keys(inherited).length);
    }
    const after = service.exportProjectJson();
    service.undo(); assert.equal(service.exportProjectJson(), before);
    service.redo(); assert.equal(service.exportProjectJson(), after);
    // An unchanged parameter must continue following subsequent global edits.
    const bass = tracks.find(track => track.id === 'track-bass-1');
    assert.equal(section.trackPartOverrides[bass.id]?.offset, undefined);
    service.updateTrackGeneratorSettings(bass.id, { offset: 125 });
    assert.equal(settings.resolvePartTrack(service.project().tracks.find(track => track.id === bass.id),
      service.project().arrangement[0]).generatorSettings.offset, 125);
  }
});

test('overview reroll removes an empty track override instead of retaining a frozen snapshot', () => {
  const { service, load } = fixture();
  const trackId = 'track-bass-1', sectionId = service.project().arrangement[0].id;
  const scope = { kind: 'section-track', sectionId, trackId };
  service.freezePartSettings(scope);
  load('core/music/track-generation.ts').rerollRoleSettings = (_seed, _role, _policy, tracks) => tracks.map(track => track.generatorSettings);
  assert.equal(service.changeOverviewTracks(scope, 'reroll'), 'changed');
  assert.equal(service.project().arrangement[0].trackPartOverrides[trackId], undefined);
});

test('overview header shortcuts edit the clicked section and undo duplication/removal individually', () => {
  const { service, workspace } = multiSectionFixture();
  const clicked = service.project().arrangement[1].id;
  const before = service.exportProjectJson();
  workspace.duplicateSection(clicked);
  const duplicated = service.exportProjectJson();
  assert.equal(service.project().arrangement[2].type, service.project().arrangement[1].type);
  service.undo(); assert.equal(service.exportProjectJson(), before);
  service.redo(); assert.equal(service.exportProjectJson(), duplicated);
  workspace.removeSection(clicked);
  assert.ok(!service.project().arrangement.some(section => section.id === clicked));
  const removed = service.exportProjectJson();
  service.undo(); assert.equal(service.exportProjectJson(), duplicated);
  service.redo(); assert.equal(service.exportProjectJson(), removed);
});

test('overview section reset clears every role and manual phrase; rerolls preserve locks and manual notes', () => {
  const { service, workspace, ui } = fixture();
  const sectionId = service.project().arrangement[0].id;
  const manual = [{ id: 'manual', midi: 60, startBeat: 0, durationBeats: 1, velocity: 90 }];
  for (const track of service.project().tracks) {
    service.updateTrackPhrase(track.id, manual);
    service.updateSectionTrackPhrase(sectionId, track.id, manual);
    service.updatePartSettings({ kind: 'section-role', sectionId, role: track.role }, { transpose: 12 });
    service.updatePartSettings({ kind: 'section-track', sectionId, trackId: track.id }, { transpose: -12 });
  }
  const scope = { kind: 'section', sectionId };
  service.setTrackRerollLock('track-bass-1', true);
  const locked = JSON.stringify(service.project().arrangement[0].trackPartOverrides['track-bass-1']);
  assert.equal(service.changeOverviewTracks(scope, 'reroll'), 'changed');
  assert.equal(JSON.stringify(service.project().arrangement[0].trackPartOverrides['track-bass-1']), locked);
  assert.deepEqual(service.project().arrangement[0].trackPhrases['track-bass-1'], manual);
  const before = service.exportProjectJson();
  assert.equal(service.changeOverviewTracks(scope, 'reset'), 'changed');
  const section = service.project().arrangement[0];
  assert.deepEqual(section.rolePartOverrides, {});
  assert.deepEqual(section.trackPartOverrides, {});
  assert.deepEqual(section.trackPhrases, {});
  assert.deepEqual(new Set(section.generatedTrackIds), new Set(service.project().tracks.map(track => track.id)));
  ui.selectSectionTrack(sectionId, 'track-bass-1');
  assert.equal(workspace.manualTrackNames(), '');
  const after = service.exportProjectJson();
  service.undo(); assert.equal(service.exportProjectJson(), before);
  service.redo(); assert.equal(service.exportProjectJson(), after);
  service.duplicateSection(0);
  assert.deepEqual(service.project().arrangement[1].generatedTrackIds, section.generatedTrackIds);
  service.removeTrack('track-bass-1');
  assert.ok(service.project().arrangement.every(item => !item.generatedTrackIds?.includes('track-bass-1')));
});

test('toolbar reroll replaces structure and presence in one undo, independent of Compose switches', () => {
  const { service, workspace, load } = fixture();
  service.updateSettings({ arrangementManual: true, randomizeArrangementOnCompose: false, seed: '9223372036854775807' });
  const before = service.exportProjectJson();
  const project = service.project();
  const { randomizeArrangement } = load('core/project/project-arrangement-commands.ts');
  const { DEFAULT_SECTION_TYPE_CHANCES } = load('core/project/section-type-chances.ts');
  const originalRandom = Math.random;
  try {
    Math.random = () => .25;
    workspace.randomizeArrangement();
  } finally { Math.random = originalRandom; }
  const rolled = service.exportProjectJson();
  assert.notEqual(rolled, before);
  assert.deepEqual(service.project().arrangement,
    randomizeArrangement(project, DEFAULT_SECTION_TYPE_CHANCES, BigInt(0x1000000000000 / 4),
      service.behaviorSettings().generateArrangementVariations, service.behaviorSettings().variationRerolls).arrangement);
  assert.notEqual(service.project().arrangement.length, project.arrangement.length);
  assert.deepEqual(service.project().tracks, project.tracks);
  assert.equal(service.project().seed, project.seed);
  service.undo(); assert.equal(service.exportProjectJson(), before);
  service.redo(); assert.equal(service.exportProjectJson(), rolled);
});


test('arrangement inspector shares values, preserves other section fields and commits once', () => {
  const { service, load, ui } = multiSectionFixture();
  const { SectionContextEditorComponent } = load('features/arrangement/section-context-editor.component.ts');
  const editor = new SectionContextEditorComponent();
  editor.allSections.set(true);
  editor.section.set(service.project().arrangement[0]);
  const sections = service.project().arrangement;
  service.updateSectionContext(sections[1].id, { swingPercent: 31, keyChange: 2 });
  editor.section.set(service.project().arrangement[0]);
  const swing = () => editor.timingFields().find(field => field.key === 'swingPercent');
  assert.equal(swing().mixed, true);
  const before = service.exportProjectJson();
  editor.choose('swingPercent', '58', true);
  assert.ok(service.project().arrangement.every(section => section.context.swingPercent === 58));
  assert.equal(service.project().arrangement[1].context.keyChange, 2);
  editor.section.set(service.project().arrangement[0]);
  assert.equal(swing().mixed, false);
  service.undo(); assert.equal(service.exportProjectJson(), before);
  service.redo();
  const shared = service.exportProjectJson();
  editor.section.set(service.project().arrangement[0]);
  editor.setDuration(0, { target: { value: '3' } });
  assert.ok(service.project().arrangement.every(section => section.customDurations[0] === 3));
  assert.deepEqual(editor.durationRows()[0], { value: 3, mixed: false });
  service.undo(); assert.equal(service.exportProjectJson(), shared);
  assert.equal(service.editAllSectionMusic(section => ({ ...section, context: { swingPercent: 999 } })), 'invalid');
  assert.equal(service.exportProjectJson(), shared);
});


test('consecutive section inspector edits preserve current state before its input refreshes', () => {
  const { service, load } = fixture();
  const editor = new (load('features/arrangement/section-context-editor.component.ts').SectionContextEditorComponent)();
  const rendered = service.project().arrangement[0];
  editor.section.set(rendered);
  const section = () => service.project().arrangement.find(s => s.id === rendered.id);
  const otherSections = JSON.stringify(service.project().arrangement.slice(1));
  const snapshots = [service.exportProjectJson()];
  const edit = action => { action(); snapshots.push(service.exportProjectJson()); };
  // Deliberately retain the original input for every event, as before Angular renders again.
  edit(() => editor.setVelocity('melody', 50));
  edit(() => editor.setVelocity('melody', 100));
  edit(() => editor.choose('tempoBpm', '87', true));
  edit(() => editor.choose('swingPercent', '67', true));
  edit(() => editor.setDuration(0, { target: { value: '2' } }));
  edit(() => service.setSectionChord(rendered.id, 0, { root: 2, spice: 'm', inversion: 1 }));
  const chords = structuredClone(section().customChords);
  edit(() => editor.choose('keyChange', '7', true));
  assert.deepEqual(section().context, { tempoBpm: 87, swingPercent: 67, keyChange: 7 });
  assert.equal(section().customDurations[0], 2);
  assert.deepEqual(section().customChords, chords, 'later inspector edits preserve external chord edits');
  assert.equal(JSON.stringify(service.project().arrangement.slice(1)), otherSections);
  assert.equal(editor.section(), rendered, 'the input was never refreshed');
  for (let index = snapshots.length - 2; index >= 0; index--) {
    service.undo(); assert.equal(service.exportProjectJson(), snapshots[index], 'one undo per edit');
  }
  for (let index = 1; index < snapshots.length; index++) {
    service.redo(); assert.equal(service.exportProjectJson(), snapshots[index]);
  }
});

test('section inspector ignores edits to a removed section while its input is stale', () => {
  const { service, load } = multiSectionFixture();
  const editor = new (load('features/arrangement/section-context-editor.component.ts').SectionContextEditorComponent)();
  editor.section.set(service.project().arrangement[0]);
  service.removeSection(0);
  const before = service.exportProjectJson();
  let transformed = false;
  editor.apply(section => { transformed = true; return { ...section, context: { tempoBpm: 87 } }; });
  assert.equal(transformed, false);
  assert.equal(service.exportProjectJson(), before);
});

test('arrangement combined section controls and chord edits update all destinations atomically', () => {
  const { service, load } = fixture();
  const editor = new (load('features/arrangement/section-context-editor.component.ts').SectionContextEditorComponent)();
  editor.allSections.set(true); editor.section.set(service.project().arrangement[0]);
  editor.setAllType('VERSE1');
  assert.ok(service.project().arrangement.every(section => section.type === 'VERSE1'));
  // The following false gesture must change presence, regardless of initial orchestration.
  editor.setPresence(service.project().tracks[0].id, { target: { checked: true } });
  const before = service.exportProjectJson();
  editor.setAllMeasures({ target: { value: '128' } });
  assert.equal(service.exportProjectJson(), before);
  editor.setPresence(service.project().tracks[0].id, { target: { checked: false } });
  assert.ok(service.project().arrangement.every(section => section.trackPresence[service.project().tracks[0].id] === false));
  service.undo(); assert.equal(service.exportProjectJson(), before);
  const chords = new (load('features/harmony/chordlet-editor.component.ts').ChordletEditorComponent)();
  chords.allSections.set(true); chords.section.set(service.project().arrangement[0]);
  chords.setChord(0, { root: 2, spice: 'm', inversion: 0 });
  assert.ok(service.project().arrangement.every(section => section.customChords[0].root === 2));
  service.undo(); assert.equal(service.exportProjectJson(), before);
});

test('section range chord edits and rerolls target only the inspector selection', () => {
  const { service, load, ui } = multiSectionFixture();
  const [outside, first, last] = service.project().arrangement;
  ui.selectSection(last.id);
  ui.selectSection(first.id, { shiftKey: true });
  ui.setSectionSelection(outside.id, true);
  assert.deepEqual(ui.selectedSectionIds(), [outside.id]);
  assert.deepEqual(ui.settingsTarget().sectionIds, [first.id, last.id]);

  const editor = new (load('features/harmony/chordlet-editor.component.ts').ChordletEditorComponent)();
  editor.section.set(first);
  editor.sectionIds.set(ui.settingsTarget().sectionIds);
  const otherSections = () => service.project().arrangement.filter(section => !editor.sectionIds().includes(section.id));
  const untouched = structuredClone(otherSections());
  const before = service.exportProjectJson();
  editor.setChord(0, { root: 2, spice: 'm', inversion: 0 });
  assert.ok(service.project().arrangement.slice(1, 3).every(section => section.customChords[0].root === 2));
  assert.deepEqual(otherSections(), untouched);
  service.undo();
  assert.equal(service.exportProjectJson(), before);

  editor.generate({ shiftKey: true });
  assert.ok(service.project().arrangement.slice(1, 3).every(section => section.chordDegrees?.length));
  assert.deepEqual(otherSections(), untouched);
  service.undo();
  assert.equal(service.exportProjectJson(), before);
});


test('section velocity knobs reset the last override to 0 dB with RMB in single and all-section scopes', () => {
  for (const all of [false, true]) {
    const { service, load } = fixture();
    const editor = new (load('features/arrangement/section-context-editor.component.ts').SectionContextEditorComponent)();
    editor.allSections.set(all);
    editor.section.set(service.project().arrangement[0]);
    editor.setVelocity('melody', 140);
    editor.section.set(service.project().arrangement[0]);
    const before = service.exportProjectJson();
    const knob = new (load('shared/compact-knob.component.ts').CompactKnobComponent)();
    knob.value.set(140); knob.minimum.set(0); knob.maximum.set(editor.maximumVelocity);
    knob.defaultValue.set(100); knob.step.set(0.1); knob.valueFormat.set('decibels');
    knob.valueCommit.emit = value => editor.setVelocity('melody', value);
    knob.resetDefault({ button: 2, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, preventDefault() {}, stopPropagation() {} });
    const targets = all ? service.project().arrangement : [service.project().arrangement[0]];
    assert.ok(targets.every(section => section.context?.velocityPercent === undefined));
    assert.notEqual(service.exportProjectJson(), before);
    service.undo(); assert.equal(service.exportProjectJson(), before);
  }
});

test('settings generation failures preserve project, storage and redo until a valid edit', () => {
  for (const pipeline of ['phraseForTrack', 'resolvedTrackPhrase']) {
    const { service, phrase, stored } = fixture({ contextualMelody: false });
    service.updateSettings({ name: 'Redo target' });
    service.undo();
    const previous = service.project(), storage = [...stored];
    const history = JSON.stringify(service.historyEntries());
    const original = phrase[pipeline];
    phrase[pipeline] = () => { throw new RangeError('Impossible melody constraints'); };
    try {
      service.updateTrackGeneratorSettings('track-melody-1', { maxBlockChange: 1 });
      assert.equal(service.project(), previous);
      assert.deepEqual([...stored], storage);
      assert.equal(JSON.stringify(service.historyEntries()), history);
      assert.equal(service.canRedo(), true);
      assert.match(service.generationError(), /Impossible melody/);
    } finally { phrase[pipeline] = original; }
    service.dismissGenerationError();
    assert.equal(service.generationError(), null);
    service.redo();
    assert.equal(service.project().name, 'Redo target');
  }
});


test('appended duplicates selectively copy track-owned events in one transaction', () => {
  for (let mask = 0; mask < 16; mask++) {
    const { service } = fixture({ contextualMelody: false });
    const sourceId = 'track-melody-1';
    const project = structuredClone(service.project());
    const source = project.tracks.find(track => track.id === sourceId);
    const notes = [{ id: 'manual', midi: 60, startBeat: 0, durationBeats: 1, velocity: 90 }];
    source.editedPhrase = notes;
    project.arrangement[0] = { ...project.arrangement[0], trackPresence: { ...project.arrangement[0].trackPresence, [sourceId]: true },
      trackPhrases: { [sourceId]: notes }, trackPartOverrides: { [sourceId]: { transpose: 12 } },
      variations: { seed: '42', policy: { chance: 100, maxChanges: 2 },
        choices: [{ trackId: sourceId, kind: 'melody-register', amount: 1, enabled: true }] } };
    assert.equal(service.importProjectJson(JSON.stringify(project)), true);
    const before = service.exportProjectJson();
    const options = { manualNotes: !!(mask & 1), presences: !!(mask & 2), overrides: !!(mask & 4), variations: !!(mask & 8) };
    const id = service.duplicateTrack(sourceId, options);
    assert.ok(id);
    const after = service.exportProjectJson(), next = service.project(), copy = next.tracks.at(-1), section = next.arrangement[0];
    assert.equal(copy.id, id);
    assert.deepEqual(copy.generatorSettings, source.generatorSettings);
    assert.notEqual(copy.generatorSettings, source.generatorSettings);
    assert.equal(!!copy.editedPhrase, options.manualNotes);
    assert.equal(!!section.trackPhrases[id], options.manualNotes);
    assert.equal(section.trackPresence[id], options.presences);
    assert.equal(!!section.trackPartOverrides[id], options.presences && options.overrides);
    assert.equal(section.variations.choices.some(choice => choice.trackId === id), options.presences && options.variations);
    assert.deepEqual(next.tracks.find(track => track.id === sourceId), source);
    service.undo(); assert.equal(service.exportProjectJson(), before);
    service.redo(); assert.equal(service.exportProjectJson(), after);
    assert.equal(service.importProjectJson(after), true);
  }
});

test('duplicating a 48-unit track name preserves the suffix and whole Unicode characters', () => {
  const { service, load } = fixture();
  const { MAX_TRACK_NAME_LENGTH } = load('core/project/project-limits.ts');
  const id = service.project().tracks[0].id;
  const prefix = 'a'.repeat(MAX_TRACK_NAME_LENGTH - ' copy'.length - 1);
  const name = prefix + '🎵abcd';
  assert.equal(name.length, MAX_TRACK_NAME_LENGTH);
  service.updateTrack(id, { name });
  const before = service.exportProjectJson();
  const copyId = service.duplicateTrack(id);
  assert.ok(copyId);
  assert.equal(service.project().tracks.find(track => track.id === copyId).name, prefix + ' copy');
  assert.equal(service.project().tracks.find(track => track.id === id).name, name);
  service.undo();
  assert.equal(service.exportProjectJson(), before);
});

test('preview loop selection preserves inspector scopes and tolerates removed sections', () => {
  const { service, workspace } = multiSectionFixture();
  const ui = workspace.workspaceUi;
  const [first, second] = service.project().arrangement;
  const track = service.project().tracks[0];
  for (const select of [
    () => ui.selectArrangement(),
    () => ui.selectRole(track.role),
    () => ui.selectTrack(track.id),
    () => ui.setSectionSelection(first.id),
    () => ui.selectCell(first.id, track.role),
    () => ui.selectSectionTrack(first.id, track.id),
  ]) {
    select();
    const before = ui.captureSettingsSelection();
    ui.setSectionSelection(second.id, true);
    assert.deepEqual(ui.captureSettingsSelection(), before);
    assert.deepEqual(ui.selectedSectionIds(), [second.id]);
  }
  service.removeSection(0);
  ui.setSectionSelection(second.id, true);
  assert.ok(!('sectionId' in ui.settingsTarget()), 'removed cell falls back to a valid inspector target');
  ui.setSectionSelection(second.id);
  assert.deepEqual(ui.settingsTarget(), { kind: 'section', sectionId: second.id }, 'explicit section clicks still select the inspector');
});


test('parameter locks persist and undo, preserve rerolls and Compose, and permit role edits', () => {
  const { service } = fixture();
  const track = service.project().tracks.find(track => track.role === 'bass');
  const scope = { kind: 'global-track', trackId: track.id };
  const read = () => service.project().tracks.find(item => item.id === track.id);
  service.updatePartSettings(scope, { noteVariation: 89 });
  const before = service.exportProjectJson();
  service.setParameterLocks(scope, ['noteVariation'], true);
  const locked = service.exportProjectJson();
  service.undo(); assert.equal(service.exportProjectJson(), before);
  service.redo(); assert.equal(service.exportProjectJson(), locked);
  assert.equal(service.importProjectJson(locked), true);
  assert.deepEqual(read().parameterLocks, ['noteVariation']);
  assert.notEqual(service.rerollRoleTracks('bass', track.id), 'invalid');
  assert.equal(read().generatorSettings.noteVariation, 89);
  assert.notEqual(service.generateComposition(), 'invalid');
  assert.equal(read().generatorSettings.noteVariation, 89);
  service.updatePartSettings({ kind: 'global-role', role: 'bass' }, { noteVariation: 91 });
  assert.equal(read().generatorSettings.noteVariation, 91);
  service.rerollRoleTracks('bass', track.id);
  assert.equal(read().generatorSettings.noteVariation, 91);
  service.setParameterLocks(scope, ['noteVariation'], false);
  service.rerollRoleTracks('bass', track.id);
  assert.ok(read().generatorSettings.noteVariation <= 50);
  const json = JSON.parse(service.exportProjectJson());
  const raw = json.tracks.find(item => item.id === track.id);
  for (const locks of [['invalidParameter'], ['noteVariation', 'noteVariation'], 'noteVariation']) {
    raw.parameterLocks = locks;
    assert.equal(service.importProjectJson(JSON.stringify(json)), false);
  }
});


test('Compose preserves locked Melody seeds, ranges and automatic pattern/target arrays', () => {
  const { service } = fixture();
  const track = service.project().tracks.find(track => track.role === 'melody');
  const scope = { kind: 'global-track', trackId: track.id };
  const keys = ['patternSeed', 'rangeMin', 'rangeMax', 'melodyPatternOffsets', 'chordNoteChoices'];
  service.setParameterLocks(scope, keys, true);
  const original = service.project().tracks.find(item => item.id === track.id).generatorSettings;
  assert.notEqual(service.generateComposition(), 'invalid');
  const actual = service.project().tracks.find(item => item.id === track.id).generatorSettings;
  for (const key of keys) assert.deepEqual(actual[key], original[key], key);
});


test('explicit inversion zero protects voicing and survives history and JSON', () => {
  const { service, load } = fixture();
  const { baseGenerationHarmony } = load('core/music/project-harmony.ts');
  const { stepChordInversion, inversionSuffix, validProgressionChords } = load('core/music/harmony.ts');
  let chord = { root: 0, spice: '', inversion: 0 };
  const labels = ['.0','.1','.2','.3','.4','.5',''];
  for (const label of labels) { chord = stepChordInversion(chord, 1); assert.equal(inversionSuffix(chord), label); }
  for (const label of ['.-1','.-2','.-3','.-4','.-5','']) {
    chord = stepChordInversion(chord, -1); assert.equal(inversionSuffix(chord), label);
  }
  chord = stepChordInversion(chord, 1);
  assert.equal(inversionSuffix(stepChordInversion(chord, -1)), '');
  assert.ok(validProgressionChords([chord],1));
  assert.equal(validProgressionChords([{ ...chord, inversion:1 }],1),false);
  service.setProgression([1,5,6,4]);
  service.updateHarmonySettings({ flattenVoicingChance:100, progressiveVoicing: false });
  service.setProgressionChord(0, { root:0, spice:'', inversion:0 });
  const automatic = baseGenerationHarmony(service.project()).soundingVoicings[0];
  service.setProgressionChord(0,chord);
  assert.deepEqual(baseGenerationHarmony(service.project()).soundingVoicings[0],[60,64,67]);
  assert.notDeepEqual(automatic,[60,64,67]);
  const saved = service.exportProjectJson();
  service.undo(); assert.equal(service.project().progressionChords[0].explicitZeroInversion,undefined);
  service.redo(); assert.equal(service.project().progressionChords[0].explicitZeroInversion,true);
  assert.equal(service.importProjectJson(saved),true);
  assert.equal(service.project().progressionChords[0].explicitZeroInversion,true);
});


test('all-role factory and user presets load atomically, preserve locks and reject overflow', () => {
  const { service, load } = fixture();
  const { BUILTIN_MULTI_ROLE_PRESETS } = load('core/project/builtin-track-presets.ts');
  const { decodeTrackPresets } = load('core/project/track-presets.ts');
  const samba = BUILTIN_MULTI_ROLE_PRESETS.find(p => p.name.startsWith('Samba'));
  assert.ok(samba);
  assert.equal(new Set(samba.tracks.map(t => t.role)).size, 5);
  assert.ok(decodeTrackPresets([samba]));
  const locked = service.project().tracks[0];
  service.setTrackRerollLock(locked.id, true);
  const before = service.project();
  assert.equal(service.loadTrackPreset('all', samba.tracks, true), 'changed');
  const after = service.project();
  assert.deepEqual(after.tracks.find(t => t.id === locked.id), before.tracks[0]);
  assert.equal(after.tracks.length, samba.tracks.length + 1);
  service.undo(); assert.deepEqual(service.project(), before);
  service.redo(); assert.deepEqual(service.project(), after);
  const tooMany = Array.from({ length: 64 }, (_, i) => ({ ...samba.tracks[0], id: 'extra-' + i }));
  assert.equal(service.loadTrackPreset('all', tooMany, false), 'invalid');
  assert.deepEqual(service.project(), after);
});

test('all-role rerolls preserve locks and undo as one command', () => {
  for (const instrumentsOnly of [false, true]) {
    const { service } = fixture();
    const locked = service.project().tracks[0];
    service.setTrackRerollLock(locked.id, true);
    const before = service.project();
    assert.equal(service.rerollAllTracks(instrumentsOnly), 'changed');
    const after = service.project();
    assert.deepEqual(after.tracks.find(t => t.id === locked.id), before.tracks[0]);
    if (instrumentsOnly) after.tracks.forEach((t, i) => {
      const { pitch: nextPitch, ...next } = t.generatorSettings;
      const { pitch: oldPitch, ...old } = before.tracks[i].generatorSettings;
      assert.deepEqual(next, old);
    });
    service.undo(); assert.deepEqual(service.project(), before);
    service.redo(); assert.deepEqual(service.project(), after);
  }
});

test('master volume persists, validates, exports MIDI levels and undoes independently of track mix', () => {
  const { service, load, phrase } = fixture();
  assert.equal(service.behaviorSettings().harmonyFollowsMode, 'all');
  const before = service.project();
  const generationFailure = 'Previous generation failed';
  service.generationFailure.set(generationFailure);
  const originalGlobal = phrase.phraseForTrack, originalResolved = phrase.resolvedTrackPhrase;
  const codec = load('core/project/project-codec.ts');
  const originalValidation = codec.isProject;
  const unexpected = () => { assert.fail('Master volume must skip full validation and phrase resolution'); };
  phrase.phraseForTrack = phrase.resolvedTrackPhrase = codec.isProject = unexpected;
  service.updateSettings({ masterVolumePercent: 50 });
  const after = service.project();
  assert.equal(after.tracks, before.tracks);
  assert.equal(after.arrangement, before.arrangement);
  assert.equal(service.generationError(), generationFailure);
  phrase.phraseForTrack = originalGlobal;
  phrase.resolvedTrackPhrase = originalResolved;
  codec.isProject = originalValidation;
  const { decodeProject } = codec;
  // Round-trip the saved master level through the project decoder.
  const json = service.exportProjectJson();
  assert.equal(JSON.parse(json).masterVolumePercent, 50);
  const { DEFAULT_SECTION_TYPE_CHANCES } = load('core/project/section-type-chances.ts');
  assert.equal(decodeProject(JSON.parse(json), DEFAULT_SECTION_TYPE_CHANCES, () => 0.5).masterVolumePercent, 50);
  service.updateSettings({ masterVolumePercent: -1 });
  assert.deepEqual(service.project(), after);
  const { generateCompositionMidi } = load('core/music/midi-export.ts');
  const midi = new Midi(generateCompositionMidi(after));
  const sounding = midi.tracks.find(t => t.controlChanges[7]?.length);
  assert.ok(sounding.controlChanges[7][0].value <= 0.5);
  service.undo(); assert.deepEqual(service.project(), before);
  service.redo(); assert.deepEqual(service.project(), after);
});


test('global rerolls honor the matching role toggle; override bypasses toggles but preserves locks', () => {
  for (const instrumentsOnly of [false, true]) {
    const { service } = fixture();
    const roles = ['melody', 'bass', 'chords', 'arpeggio', 'drums'];
    for (const role of roles) {
      service.updateTrackGenerationPolicy(role, { onCompose: false });
      service.updateInstrumentPolicy(role, { randomize: false });
    }
    const disabled = service.project();
    assert.equal(service.rerollAllTracks(instrumentsOnly), 'unchanged');
    assert.deepEqual(service.project(), disabled);
    if (instrumentsOnly) service.updateInstrumentPolicy('bass', { randomize: true });
    else service.updateTrackGenerationPolicy('bass', { onCompose: true });
    const before = service.project();
    assert.equal(service.rerollAllTracks(instrumentsOnly), 'changed');
    const after = service.project();
    for (const role of roles.filter(r => r !== 'bass')) {
      assert.deepEqual(after.tracks.filter(t => t.role === role), before.tracks.filter(t => t.role === role));
      assert.equal(after.trackRerollCounts?.[role], before.trackRerollCounts?.[role]);
    }
    service.undo(); assert.deepEqual(service.project(), before);
    // Whole-track and instrument locks still win over the Shift override.
    const melody = before.tracks.find(t => t.role === 'melody');
    const chord = before.tracks.find(t => t.role === 'chords');
    service.setTrackRerollLock(melody.id, true);
    service.setTrackInstrumentLock(chord.id, true);
    const locked = service.project();
    assert.equal(service.rerollAllTracks(instrumentsOnly, true), 'changed');
    assert.deepEqual(service.project().tracks.find(t => t.id === melody.id), locked.tracks.find(t => t.id === melody.id));
    assert.equal(service.project().tracks.find(t => t.id === chord.id).mix.program, chord.mix.program);
    for (const role of ['bass', 'arpeggio', 'drums']) assert.ok(service.project().trackRerollCounts[role] > (locked.trackRerollCounts?.[role] ?? 0));
    service.undo(); assert.deepEqual(service.project(), locked);
  }
});
