const assert = require('node:assert/strict');
const test = require('node:test');
const { multiSectionFixture } = require('../support/project-fixture.cjs');

function layeredFixture(counts) {
  const context = multiSectionFixture();
  const project = structuredClone(context.service.project());
  for (const [role, count] of Object.entries(counts)) {
    const original = project.tracks.find(track => track.role === role);
    for (let number = 2; number <= count; number++) {
      project.tracks.push({ ...structuredClone(original), id: `track-${role}-${number}`, name: `${original.name[0]}${number}` });
    }
  }
  project.arrangement = [{ id: 'section-1', type: 'CHORUS1', measures: 4,
    trackPresence: Object.fromEntries(project.tracks.map(track => [track.id, true])) }];
  Object.assign(project, { seed: '9007199254740993', randomizeHarmonyOnCompose: false,
    randomizeTempoOnCompose: false, randomizeTransposeOnCompose: false });
  return { ...context, project };
}

const members = (project, role) => project.tracks.filter(track => track.role === role);
const arpGrid = { randomHits: false, fixedHits: 8, maxSplit: 0, randomSpan: false, maxRepeat: 1 };

test('Accompaniment Fitting defaults are saved and independent generation follows the project setting', () => {
  const { service, project, uiPreferences, load } = layeredFixture({ chords: 3, arpeggio: 3 });
  const { UiPreferencesService } = load('core/ui/ui-preferences.service.ts');
  assert.equal(service.importProject(project, 'replace'), true);
  const before = service.exportProjectJson(), history = service.historyPosition();
  assert.equal(uiPreferences.preferences().accompanimentFitting, true);
  uiPreferences.updateProjectBehaviorDefaults({ accompanimentFitting: false });
  const disabled = uiPreferences.exportJson();
  assert.equal(new UiPreferencesService().preferences().accompanimentFitting, false);
  assert.equal(uiPreferences.importJson(JSON.stringify({ ...JSON.parse(disabled), accompanimentFitting: 'false' })), false);
  const older = JSON.parse(disabled);
  delete older.accompanimentFitting;
  assert.equal(uiPreferences.importJson(JSON.stringify(older)), true);
  assert.equal(uiPreferences.preferences().accompanimentFitting, true);
  assert.equal(uiPreferences.importJson(disabled), true);
  assert.equal(uiPreferences.preferences().accompanimentFitting, false);
  assert.equal(service.exportProjectJson(), before);
  assert.equal(service.historyPosition(), history);

  service.updateProjectBehavior({ accompanimentFitting: false });
  const independent = service.exportProjectJson();
  const planner = load('core/project/project-accompaniment-reroll.ts');
  planner.planAccompanimentReroll = () => { throw new Error('Independent generation must skip the planner'); };
  const commands = [
    () => service.generateComposition(),
    () => service.rerollAllTracks(),
    () => service.rerollRoleTracks('arpeggio'),
    () => service.changeOverviewTracks({ kind: 'section-role', sectionId: 'section-1', role: 'chords' }, 'reroll'),
    () => service.generateRoleTracks('arpeggio', 3),
  ];
  for (const command of commands) {
    assert.equal(command(), 'changed');
    service.undo();
    assert.equal(service.exportProjectJson(), independent);
  }
});

test('Compose realizes distinct accompaniment layers with all five roles and replays the entire pass', () => {
  const { service, project, phrase, midi } = layeredFixture({ chords: 3, arpeggio: 3, drums: 3 });
  assert.equal(service.importProject(project, 'replace'), true);
  service.updateTrackGenerationPolicy('arpeggio', arpGrid);
  service.updateInstrumentPolicy('chords', { randomize: false });
  service.updateInstrumentPolicy('arpeggio', { randomize: false });
  const before = service.exportProjectJson();
  assert.equal(service.generateComposition(), 'changed');
  const composed = service.project();
  const notes = track => phrase.resolvedTrackPhrase(composed, track);
  const spans = track => new Set(notes(track).map(note => Math.floor(note.startBeat / 4))).size;
  assert.ok(composed.tracks.every(track => notes(track).length));
  assert.deepEqual(composed.trackRerollCounts, { melody: 1, bass: 1, chords: 1, arpeggio: 1, drums: 1 });

  const chords = members(composed, 'chords');
  const allArrivals = track => [0, 4, 8, 12].every(beat => notes(track).some(note =>
    Math.abs(note.startBeat - beat) < .2 && note.durationBeats > 2));
  assert.equal(chords.filter(allArrivals).length, 1, 'one chord layer sustains the changes');
  assert.ok(chords.some(track => spans(track) < 4), 'a chord layer leaves whole chord spans open');

  const arps = members(composed, 'arpeggio');
  assert.ok(arps.every(track => track.generatorSettings.hitsPerPattern === 8));
  assert.equal(arps.filter(track => spans(track) === 4 && notes(track).length >= 8).length, 1, 'one recurring arp supplies the pulse');
  assert.equal(new Set(arps.map(track => JSON.stringify(notes(track).map(note => note.startBeat)))).size, 3);

  const saved = service.exportProjectJson(), renderedMidi = midi.generateCompositionMidi(composed);
  service.undo(); assert.equal(service.exportProjectJson(), before);
  service.redo(); assert.equal(service.exportProjectJson(), saved);
  assert.equal(service.importProjectJson(saved, 'replace'), true);
  assert.deepEqual(midi.generateCompositionMidi(service.project()), renderedMidi);
  assert.equal(service.importProjectJson(before, 'replace'), true);
  assert.equal(service.generateComposition(), 'changed');
  assert.equal(service.exportProjectJson(), saved);
});

test('Arp group placement follows the space left by a fixed manual melody', () => {
  const { service, project, phrase } = layeredFixture({ arpeggio: 3 });
  const [chords] = members(project, 'chords');
  Object.assign(chords.generatorSettings, { rhythm: 'single', hitsPerPattern: 1 });
  const [melody] = members(project, 'melody');
  const take = phase => {
    melody.editedPhrase = Array.from({ length: 16 }, (_, index) => ({ id: `lead-${index}`, midi: 72,
      startBeat: index + phase, durationBeats: .3, velocity: 105 }));
    melody.rerollLocked = true;
    assert.equal(service.importProject(project, 'replace'), true);
    service.updateTrackGenerationPolicy('arpeggio', arpGrid);
    service.updateInstrumentPolicy('arpeggio', { randomize: false });
    const before = service.project();
    assert.equal(service.rerollRoleTracks('arpeggio'), 'changed');
    const next = service.project();
    for (const track of before.tracks.filter(track => track.role !== 'arpeggio')) {
      assert.equal(next.tracks.find(item => item.id === track.id), track);
    }
    return members(next, 'arpeggio').flatMap(track => phrase.resolvedTrackPhrase(next, track));
  };
  const overlap = (notes, phase) => notes.filter(note =>
    Math.abs(note.startBeat - phase - Math.round(note.startBeat - phase)) < .125).length / notes.length;
  const onBeat = take(0), offBeat = take(.5);
  assert.ok(overlap(onBeat, 0) < overlap(offBeat, 0));
  assert.ok(overlap(offBeat, .5) < overlap(onBeat, .5));
});

test('grouped Compose keeps an inherited flip required by an authored duration lane', () => {
  const { service, project, phrase } = layeredFixture({ arpeggio: 3 });
  const [arp] = members(project, 'arpeggio');
  arp.generatorSettings.patternFlip = true;
  const customDurations = [[-4], ...Array.from({ length: 9 }, () => [])];
  project.arrangement[0].trackPartOverrides = { [arp.id]: { rhythm: 'durations', customDurations } };
  assert.equal(service.importProject(project, 'replace'), true);
  assert.equal(service.generateComposition(), 'changed');
  const composed = service.project(), selected = members(composed, 'arpeggio')[0];
  assert.equal(selected.generatorSettings.patternFlip, true);
  assert.equal(selected.parameterLocks, undefined);
  assert.deepEqual(composed.arrangement[0].trackPartOverrides[arp.id], { rhythm: 'durations', customDurations });
  assert.ok(phrase.resolvedTrackPhrase(composed, selected).length > 0);
});

for (const role of ['chords', 'arpeggio']) {
  test(`${role} groups preserve locks, partial velocity overrides and manual phrase ownership`, () => {
    const { service, project, phrase, settings } = layeredFixture({ [role]: 5 });
    const [grid, velocities, array, frozen, manual] = members(project, role);
    Object.assign(grid.generatorSettings, { rhythm: 'custom', hitsPerPattern: 8, patternShift: 7, patternFlip: true,
      velocityMin: 108, velocityMax: 121 });
    grid.parameterLocks = ['rhythm', 'patternShift', 'patternFlip', 'velocityMin'];
    grid.instrumentLocked = true;
    velocities.generatorSettings.velocityMax = 127;
    Object.assign(array.generatorSettings, { rhythm: 'custom', customPattern: Array.from({ length: 32 }, (_, index) => Number(index % 4 === 1)) });
    array.parameterLocks = ['customPattern', 'transpose'];
    frozen.rerollLocked = true;
    manual.editedPhrase = [{ id: 'authored', midi: 67, startBeat: 0, durationBeats: 1, velocity: 85 }];
    const [section] = project.arrangement;
    section.trackPartOverrides = { [grid.id]: { patternShift: 7, velocityMin: 108 }, [velocities.id]: { velocityMin: 117 } };
    section.trackPhrases = { [manual.id]: [{ ...manual.editedPhrase[0], id: 'local', startBeat: 2 }] };
    assert.equal(service.importProject(project, 'replace'), true);
    const before = service.project(), saved = service.exportProjectJson();
    assert.equal(service.rerollRoleTracks(role), 'changed');
    const rerolled = service.project();
    const changed = id => rerolled.tracks.find(track => track.id === id);
    assert.equal(changed(frozen.id), before.tracks.find(track => track.id === frozen.id));
    assert.equal(changed(manual.id), before.tracks.find(track => track.id === manual.id));
    assert.equal(changed(grid.id).mix.program, grid.mix.program);
    for (const key of grid.parameterLocks) assert.equal(changed(grid.id).generatorSettings[key], grid.generatorSettings[key], key);
    assert.ok(changed(grid.id).generatorSettings.velocityMax >= 108);
    assert.ok(changed(velocities.id).generatorSettings.velocityMax >= 117);
    assert.deepEqual(changed(array.id).generatorSettings.customPattern, array.generatorSettings.customPattern);
    assert.equal(changed(array.id).generatorSettings.rhythm, 'custom');
    assert.equal(Object.hasOwn(changed(array.id).generatorSettings, 'transpose'), false);
    assert.equal(rerolled.arrangement, before.arrangement);
    assert.ok(phrase.resolvedTrackPhrase(rerolled, changed(grid.id)).length > 0, 'the locked shift and flip still allow a fitted pattern');
    const after = service.exportProjectJson();
    service.undo(); assert.equal(service.exportProjectJson(), saved);
    service.redo(); assert.equal(service.exportProjectJson(), after);

    assert.equal(service.changeOverviewTracks({ kind: 'section-role', sectionId: section.id, role }, 'reroll'), 'changed');
    const local = service.project(), [resolvedSection] = local.arrangement;
    assert.equal(local.tracks, rerolled.tracks);
    assert.deepEqual(resolvedSection.trackPhrases, rerolled.arrangement[0].trackPhrases);
    assert.equal(resolvedSection.trackPartOverrides[frozen.id], undefined);
    assert.equal(resolvedSection.trackPartOverrides[manual.id], undefined);
    assert.equal(resolvedSection.trackPartOverrides[grid.id].patternShift, 7);
    const effective = settings.resolvePartTrack(changed(grid.id), resolvedSection).generatorSettings;
    for (const key of grid.parameterLocks) assert.equal(effective[key], grid.generatorSettings[key], key);
    service.undo(); assert.equal(service.exportProjectJson(), after);
  });
}
