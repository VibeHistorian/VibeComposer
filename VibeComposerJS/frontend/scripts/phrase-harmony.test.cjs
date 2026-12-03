const assert = require('node:assert/strict');
const test = require('node:test');
const { loadMusic } = require('./music-loader.cjs');
const { fixture } = require('./support/project-fixture.cjs');

const { inferPhraseHarmony } = loadMusic('phrase-harmony-inference.ts');
const notes = (beat, duration, pitches) => pitches.map(midi => ({
  id: `${beat}-${midi}`, startBeat: beat, durationBeats: duration, midi, velocity: 100,
}));

test('harmony inference uses held and accented draft notes and can split a chord slot', () => {
  const phrase = [
    ...notes(0, 4, [60, 64, 67]), ...notes(4, 4, [65, 69, 72]), ...notes(8, 4, [57, 60, 64]),
    ...notes(12, 2, [62, 65, 69]), ...notes(14, 2, [59, 62, 67]),
  ].map(note => ({ ...note, midi: note.midi + 5 }));
  const options = { scale: 'major', transpose: 5, multiplier: 1, maxSlots: 32, bass: false };
  const current = [0, 7, 9, 5].map(root => ({ chord: { root, spice: root === 9 ? 'm' : '', inversion: 0 }, durationBeats: 4 }));
  const suggestions = inferPhraseHarmony(phrase, current, options);
  assert.ok(suggestions.length > 1);
  assert.deepEqual(suggestions[0].map(slot => [slot.chord.root, slot.durationBeats]), [[0, 4], [5, 4], [9, 4], [2, 2], [7, 2]]);
  for (const candidate of suggestions) assert.equal(candidate.reduce((total, slot) => total + slot.durationBeats, 0), 16);
  assert.equal(new Set(suggestions.map(candidate => JSON.stringify(candidate))).size, suggestions.length);
  const existing = suggestions[0];
  const replacements = inferPhraseHarmony(phrase, existing, options);
  assert.equal(replacements.length, 4);
  assert.ok(replacements.every(candidate => JSON.stringify(candidate) !== JSON.stringify(existing)));
  const limited = inferPhraseHarmony(phrase, current, { ...options, maxSlots: 4 });
  assert.ok(limited.length && limited.every(candidate => candidate.length <= 4));
  assert.deepEqual(inferPhraseHarmony(notes(16, 1, [60]), current, options), []);
  assert.deepEqual(inferPhraseHarmony(phrase.map(note => ({ ...note, velocity: 0 })), current, options), []);
});

test('applying section harmony repartitions beats in one bounded history step', () => {
  const { service, load } = fixture();
  const { sectionHarmonySlots, sectionHarmonyState, harmonyStateFromSlots } = load('core/music/section-harmony-slots.ts');
  const { resolveProjectTimeline } = load('core/music/project-timeline.ts');
  const project = service.project(), track = project.tracks.find(track => track.role === 'melody');
  const first = { ...project.arrangement[0], measures: 4, context: { beatDurationMultiplier: 0.5, tempoBpm: 120 },
    trackPresence: { ...project.arrangement[0].trackPresence, [track.id]: true },
    trackPhrases: { [track.id]: notes(6, 1.5, [68]) }, useMelodyHarmony: true };
  const second = { ...first, id: 'later', useMelodyHarmony: undefined };
  assert.equal(service.importProject({ ...project, arrangement: [first, second] }, 'replace'), true);
  service.updateSettings({ name: 'Before opening' });
  const opening = service.project(), section = opening.arrangement[0];
  const initialSlots = sectionHarmonySlots(opening, section);
  assert.deepEqual(initialSlots.map(slot => slot.durationBeats), [2, 2, 2, 2]);
  const slice = { ...initialSlots[3], durationBeats: 1 };
  const slots = [...initialSlots.slice(0, 3), slice, { ...slice, chord: { root: 7, spice: '7', inversion: 0 } }];
  const proposed = harmonyStateFromSlots(opening, section, slots);
  service.beginPhraseHistory();
  assert.equal(service.applyPhraseSectionHarmony(first.id, { ...proposed, customDurations: [4, 4, 4, 4, 4] }), 'invalid');
  assert.equal(service.project(), opening);
  assert.equal(service.canUndo(), false);
  assert.equal(service.applyPhraseSectionHarmony(first.id, proposed), 'changed');
  const committed = service.project();
  const timeline = resolveProjectTimeline(committed);
  assert.deepEqual(timeline.sections[0].slots.map(slot => slot.endBeat), [2, 4, 6, 7, 8]);
  assert.deepEqual(timeline.sections[1], { ...resolveProjectTimeline(opening).sections[1], startMeasure: 6,
    slots: resolveProjectTimeline(opening).sections[1].slots.map(slot => ({ ...slot, measure: slot.measure + 1 })) });
  assert.deepEqual(timeline.notesByTrack[track.id], resolveProjectTimeline(opening).notesByTrack[track.id]);
  assert.equal(committed.arrangement[1], opening.arrangement[1]);
  assert.deepEqual(committed.arrangement[0].customDurations, [4, 4, 4, 2, 2]);
  assert.equal(committed.arrangement[0].useMelodyHarmony, undefined);
  assert.equal(service.applyPhraseSectionHarmony(first.id, proposed), 'unchanged');
  service.undo();
  assert.equal(service.project(), opening);
  assert.equal(service.canUndo(), false);
  service.redo();
  assert.equal(service.project(), committed);
  assert.equal(service.applyPhraseSectionHarmony(first.id, sectionHarmonyState(section)), 'changed');
  assert.deepEqual(sectionHarmonyState(service.project().arrangement[0]), sectionHarmonyState(section));
});
