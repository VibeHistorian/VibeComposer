const test = require('node:test');
const assert = require('node:assert/strict');
const { Midi } = require('@tonejs/midi');
const { fixture, multiSectionFixture } = require('./support/project-fixture.cjs');

test('note processing preserves enumerable extension fields and detaches frozen inputs', () => {
  const f = fixture(), project = f.service.project();
  const { mapChordNotes } = f.load('core/music/section-context.ts');
  const { applyPartTiming } = f.load('core/music/part-processing.ts');
  const { processOutputNotes } = f.load('core/music/output-processing.ts');
  const marker = Symbol('note extension'), extension = Object.freeze({ owner: 'manual' });
  const note = Object.freeze({ id: 'pickup', midi: 60, startBeat: -1, durationBeats: 6, velocity: 90,
    sectionId: project.arrangement[0].id, phraseSource: 'section-edited', extension, [marker]: 'retained',
    ...JSON.parse('{"__proto__":{"retained":true}}') });
  const mapped = mapChordNotes([note], [2, 6, 3, 5]);
  const delayed = applyPartTiming(mapped, { offset: 100, feedbackCount: 2, feedbackDuration: 750, feedbackVol: 65 });
  const processed = processOutputNotes(project, 'track-test', 'melody', delayed);
  assert.equal(mapped[0].startBeat, -.5);
  assert.equal(mapped[0].durationBeats, 4);
  assert.equal(processed.length, 3);
  for (const output of [...mapped, ...delayed, ...processed]) {
    assert.notEqual(output, note);
    assert.equal(output.extension, extension);
    assert.equal(output[marker], 'retained');
    assert.equal(output.sectionId, note.sectionId);
    assert.equal(output.phraseSource, note.phraseSource);
    assert.ok(Object.hasOwn(output, '__proto__'));
    assert.equal(Object.getPrototypeOf(output), Object.prototype);
  }
  assert.deepEqual(delayed.map(n => [n.startBeat, n.velocity]), [[0, 90], [.35, 58], [1.1, 38]]);
  assert.equal(note.startBeat, -1);
  assert.equal(note.durationBeats, 6);
  assert.notEqual(processed[0], delayed[0]);
});

test('arranged manual notes retain metadata through ownership tagging and section and project transpose', () => {
  const f = multiSectionFixture(), base = f.service.project();
  const { resolvedTrackPhrase } = f.load('core/music/phrase.ts');
  const marker = Symbol('manual extension'), extension = Object.freeze({ label: 'source' });
  const note = Object.freeze({ id: 'manual', midi: 60, startBeat: 1, durationBeats: 2, velocity: 90, extension, [marker]: true });
  const track = { ...base.tracks.find(track => track.role === 'bass'), editedPhrase: [note] };
  const project = { ...base, transposeSemitones: 7, tracks: [track], arrangement: base.arrangement.slice(0, 2).map((section, index) => ({
    ...section, measures: 1, trackPresence: { [track.id]: true }, context: { keyChange: 3 },
    ...(index === 0 ? { trackPhrases: { [track.id]: [note] } } : {}),
  })) };
  const notes = resolvedTrackPhrase(project, track);
  assert.deepEqual(notes.map(note => [note.midi, note.startBeat, note.phraseSource]), [[70, 1, 'section-edited'], [70, 5, 'global-edited']]);
  for (const [index, output] of notes.entries()) {
    assert.equal(output.sectionId, project.arrangement[index].id);
    assert.equal(output.extension, extension);
    assert.equal(output[marker], true);
    assert.ok(Object.isFrozen(output));
    assert.notEqual(output, note);
  }
  assert.equal(note.midi, 60);
  assert.equal(note.startBeat, 1);
});

test('output processing is deterministic, bounded, preserves silence and section ownership', () => {
  const f = fixture(), p = f.service.project();
  const process = f.load('core/music/output-processing.ts').processOutputNotes;
  const section = p.arrangement[0];
  const project = { ...p, humanization: { timingBeats: .1, durationBeats: .2 }, arrangement: [
    { ...section, context: { velocityPercent: { melody: 50 } } }, { ...section, id: 'other', context: { velocityPercent: { melody: 199 } } } ] };
  const sections = [section.id, 'other', undefined, 'missing'];
  const notes = [0, 1, 64, 127].flatMap(velocity => sections.map(sectionId =>
    ({ id: String(velocity), midi: 60, velocity, startBeat: 0, durationBeats: .01, sectionId })));
  const result = process(project, 'track', 'melody', notes);
  assert.deepEqual(result, process(project, 'track', 'melody', notes));
  assert.notDeepEqual(result, process(project, 'another', 'melody', notes));
  result.forEach((note, i) => {
    assert.ok(Math.abs(note.startBeat) <= .1);
    assert.ok(note.durationBeats >= 1 / 960 && note.durationBeats <= .21);
    assert.equal(note.sectionId, notes[i].sectionId);
    assert.equal(note.velocity, notes[i].velocity === 0 ? 0 : Math.max(1, Math.min(127,
      Math.round(notes[i].velocity * [50, 199, 100, 100][i % sections.length] / 100))));
  });
  assert.equal(notes[0].startBeat, 0);
});

test('manual arranged notes share scaling, humanization and MIDI output; padding preserves role order', () => {
  const f = fixture(), p = f.service.project(), source = p.tracks[0], section = p.arrangement[0];
  const project = { ...p, humanization: { timingBeats: .05, durationBeats: .03 },
    tracks: [source], midiPadding: { melody: 3, bass: 2, drums: 1 }, arrangement: [
      { ...section, trackPresence: { [source.id]: true }, context: { velocityPercent: { melody: 50 } },
        trackPhrases: { [source.id]: [{ id: 'manual', midi: 60, startBeat: 1, durationBeats: 1, velocity: 100 }] } } ] };
  const notes = f.phrase.layOutTrackPhrase(project, source);
  assert.equal(notes[0].velocity, 50);
  assert.deepEqual(notes, f.phrase.layOutTrackPhrase(project, source));
  const midi = new Midi(f.midi.generateCompositionMidi(project));
  assert.equal(midi.tracks.length, 6);
  assert.equal(midi.tracks[0].notes.length, 1);
  assert.equal(Math.round(midi.tracks[0].notes[0].velocity * 127), 50);
  assert.equal(midi.tracks[0].notes[0].ticks, Math.round(notes[0].startBeat * midi.header.ppq));
  assert.ok(midi.tracks.slice(1).every(track => track.notes.length === 0));
  assert.match(midi.tracks[3].name, /bass padding/);
  const over = new Midi(f.midi.generateCompositionMidi({ ...project, midiPadding: { melody: 0 } }));
  assert.equal(over.tracks.length, 1);
});

test('output settings validate and round trip; BPM bounds are preferences independent of project history', () => {
  const f = fixture();
  f.service.updateSettings({ humanization: { timingBeats: .05, durationBeats: .1 }, midiPadding: { bass: 3 } });
  const saved = f.service.exportProjectJson();
  assert.ok(saved.includes('timingBeats'));
  const p = f.service.project();
  const valid = f.load('core/music/output-processing.ts').validOutputSettings;
  assert.ok(valid(p));
  assert.equal(valid({ humanization: { timingBeats: NaN, durationBeats: 0 } }), false);
  assert.equal(valid({ midiPadding: { bass: -1 } }), false);
  const history = f.service.historyEntries().length;
  f.uiPreferences.updateProjectBehaviorDefaults({ composeBpmMax: 140 });
  f.uiPreferences.updateProjectBehaviorDefaults({ composeBpmMin: 140 });
  assert.equal(f.service.historyEntries().length, history);
  assert.equal(f.service.project().tempoBpm, p.tempoBpm);
  assert.ok(f.uiPreferences.importJson(f.uiPreferences.exportJson()));
  assert.equal(f.uiPreferences.preferences().composeBpmMin, 140);
  f.uiPreferences.updateProjectBehaviorDefaults({ composeBpmMax: 139 });
  assert.equal(f.uiPreferences.preferences().composeBpmMax, 140);
});

test('Compose uses equal inclusive bounds and preserves disabled explicit tempo', () => {
  const f = fixture();
  f.service.updateProjectBehavior({ composeBpmMax: 140, composeBpmMin: 140 });
  assert.equal(f.service.generateComposition(), 'changed');
  assert.equal(f.service.project().tempoBpm, 140);
  f.service.updateSettings({ tempoBpm: 95, randomizeTempoOnCompose: false });
  f.service.generateComposition();
  assert.equal(f.service.project().tempoBpm, 95);
});

test('section role velocity edits isolate roles, reject invalid maps and persist through history', () => {
  const f = fixture(), p = f.service.project(), section = p.arrangement[0];
  assert.equal(f.service.updateSectionContext(section.id, { velocityPercent: { melody: 50, bass: 199 } }), 'changed');
  const process = f.load('core/music/output-processing.ts').processOutputNotes;
  const note = [{ id: 'n', midi: 60, velocity: 64, startBeat: 1, durationBeats: 1, sectionId: section.id }];
  const project = f.service.project();
  assert.equal(process(project, 't', 'melody', note)[0].velocity, 32);
  assert.equal(process(project, 't', 'bass', note)[0].velocity, 127);
  assert.equal(process(project, 't', 'drums', note)[0].velocity, 64);
  const silent = { ...project, arrangement: [{ ...project.arrangement[0], context: { velocityPercent: { melody: 0 } } }] };
  assert.equal(process(silent, 't', 'melody', note)[0].velocity, 0);
  const valid = f.load('core/music/section-context.ts').validSectionContext;
  assert.equal(valid({ velocityPercent: -6 }), false);
  assert.equal(valid({ velocityPercent: { unknown: 0 } }), false);
  assert.equal(valid({ velocityPercent: { melody: 201 } }), false);
  assert.equal(valid({ velocityPercent: { melody: NaN } }), false);
  const codec = f.load('core/project/project-codec.ts');
  const chances = f.load('core/project/section-type-chances.ts').DEFAULT_SECTION_TYPE_CHANCES;
  const restored = codec.decodeProject(JSON.parse(f.service.exportProjectJson()), chances, () => .5);
  assert.deepEqual(restored.arrangement[0].context.velocityPercent, { melody: 50, bass: 199 });
});
