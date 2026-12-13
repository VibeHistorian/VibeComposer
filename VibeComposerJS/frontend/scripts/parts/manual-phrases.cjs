const assert = require('node:assert/strict');
const test = require('node:test');
const { Midi } = require('@tonejs/midi');
const { fixture, multiSectionFixture, projectData } = require('../support/project-fixture.cjs');
const { assertRejectedProjectImport } = require('../support/project-import-assertions.cjs');

test('placement audition uses the draft destination and release adds the note without replaying it', () => {
  const { workspace, ui, load } = fixture();
  ui.selectedTrackId.set('track-bass-1');
  const { EditWorkspaceComponent } = load('features/edit/edit-workspace.component.ts');
  const editor = new EditWorkspaceComponent();
  editor.ngOnInit();
  workspace.editor = () => editor;
  workspace.editStartBeat = () => 16;
  const events = [];
  workspace.playback = {
    holdAudition(track, [note]) {
      events.push(['start', track.id, note.midi, note.startBeat]);
      return { release: () => events.push(['release']) };
    },
  };
  const placement = { midi: 60, startBeat: 17 };
  const count = editor.notes().length;
  workspace.auditionCanvasNotes({ placement });
  assert.equal(editor.notes().length, count);
  assert.equal(events.length, 1);
  workspace.auditionCanvasNotes('release');
  workspace.canvasNoteAdded({ ...placement, durationBeats: 1 });
  const note = editor.selectedNote();
  assert.equal(editor.notes().length, count + 1);
  assert.equal(note.durationBeats, 1);
  assert.deepEqual(events, [['start', 'track-bass-1', note.midi, 1], ['release']]);
});

test('phrase timing moves only selected onsets and records one draft entry per Apply', () => {
  const { service, ui, load } = fixture();
  const trackId = 'track-bass-1';
  service.updateSection(0, { measures: 1 });
  service.setSectionTrackPresence(0, trackId, true);
  const sectionId = service.project().arrangement[0].id;
  const original = [
    { id: 'pickup', midi: 50, startBeat: -.5, durationBeats: .25, velocity: 78 },
    { id: 'offbeat', midi: 52, startBeat: .5, durationBeats: .75, velocity: 95 },
    { id: 'unselected', midi: 51, startBeat: 1.125, durationBeats: .5, velocity: 81 },
    { id: 'tail', midi: 48, startBeat: 7.375, durationBeats: .625, velocity: 100 },
  ];
  assert.equal(service.updateSectionTrackPhrase(sectionId, trackId, original), true);
  ui.selectedTrackId.set(trackId);
  const { EditWorkspaceComponent } = load('features/edit/edit-workspace.component.ts');
  const editor = new EditWorkspaceComponent();
  editor.sectionId.set(sectionId);
  editor.ngOnInit();
  const before = service.exportProjectJson();
  const draft = editor.draftNotes();
  const starts = () => editor.draftNotes().map(note => note.startBeat);
  const selected = ['pickup', 'offbeat', 'tail'];

  editor.applyTiming('quantize');
  assert.equal(editor.canUndo(), false);
  editor.selectNotes(selected);
  editor.swingPercent.set(75);
  editor.applyTiming('swing');
  assert.deepEqual(starts(), [-.25, .75, 1.125, 7]);
  assert.deepEqual(editor.selectedNoteIds(), selected);
  editor.applyTiming('swing');
  editor.undo();
  assert.deepEqual(editor.draftNotes(), draft, 'reapplying an aligned grid creates no undo entry');
  editor.redo();
  assert.deepEqual(starts(), [-.25, .75, 1.125, 7]);

  editor.setTimingGrid('0.25');
  editor.selectNotes(['pickup', 'offbeat']);
  editor.swingPercent.set(75);
  editor.applyTiming('swing');
  assert.deepEqual(starts(), [-.125, .875, 1.125, 7]);
  editor.quantizeStrength.set(50);
  editor.applyTiming('quantize');
  assert.deepEqual(starts(), [-.0625, .9375, 1.125, 7]);
  editor.quantizeStrength.set(100);
  editor.applyTiming('quantize');
  const aligned = [0, 1, 1.125, 7];
  assert.deepEqual(editor.draftNotes(), draft.map((note, index) => ({ ...note, startBeat: aligned[index] })));
  assert.equal(service.exportProjectJson(), before);
  editor.applyLocalChanges();
  assert.equal(editor.applyError(), null);
  assert.deepEqual(service.project().arrangement[0].trackPhrases[trackId],
    original.map((note, index) => ({ ...note, startBeat: aligned[index] })));
});

test('workspace publishes sounding draft notes at song positions and clears them when editing ends', () => {
  const { service, workspace, ui, load, flushEffects } = fixture();
  const previews = [];
  workspace.playback = { setPhrasePreview: (project, preview) => previews.push(preview) };
  const bassId = 'track-bass-1', chordsId = 'track-chords-1';
  const channel = service.project().tracks.find(track => track.id === bassId).midiChannel;
  service.state.update(project => ({ ...project, tracks: project.tracks.map(track => track.id === chordsId
    ? { ...track, midiChannel: channel } : track) }));
  ui.selectedTrackId.set(bassId);
  const Editor = load('features/edit/edit-workspace.component.ts').EditWorkspaceComponent;
  const editor = new Editor(); editor.ngOnInit();
  workspace.editor = () => editor;
  workspace.editing.set(true);
  workspace.editStartBeat.set(16);
  const before = service.exportProjectJson();
  flushEffects();
  assert.deepEqual(previews.at(-1).notes, editor.notes().map(note => ({ ...note, startBeat: note.startBeat + 16 })));
  assert.deepEqual(previews.at(-1).trackIds, [bassId]);
  const first = editor.notes()[0]; editor.selectNote(first.id);
  editor.replaceNotes([{ ...editor.selectedNote(), velocity: 117 }]); flushEffects();
  assert.equal(previews.at(-1).notes.find(n => n.id === first.id).velocity, 117);
  editor.undo(); flushEffects();
  assert.equal(previews.at(-1).notes.find(n => n.id === first.id).velocity, first.velocity);
  const segment = { startBeat: 0, endBeat: 1, startValue: .25, endValue: .75 };
  editor.setLane('volume'); editor.drawGlide([segment]); flushEffects();
  const scoreGlides = workspace.scoreTrackGlides();
  assert.deepEqual(scoreGlides.get(bassId).volume, [{ ...segment, startBeat: 16, endBeat: 17 }]);
  assert.equal(scoreGlides.get(chordsId), scoreGlides.get(bassId), 'shared channels use the same draft curve');
  assert.equal(workspace.channelGlides().size, 0, 'draft changes do not reach the channel indicators');
  workspace.editing.set(false); flushEffects();
  assert.equal(previews.at(-1), null);
  assert.equal(workspace.scoreTrackGlides().size, 0);
  assert.equal(service.exportProjectJson(), before);
});

test('glide-only Apply preserves generated notes, and a local clear masks the inherited curve in one section', () => {
  const { service, ui, load, midi } = multiSectionFixture();
  const id = 'track-bass-1';
  service.updateSection(0, { measures: 1 });
  service.updateSection(1, { measures: 1 });
  service.setSectionTrackPresence(0, id, true);
  service.setSectionTrackPresence(1, id, true);
  const { resolveProjectTimeline } = load('core/music/project-timeline.ts');
  const Editor = load('features/edit/edit-workspace.component.ts').EditWorkspaceComponent;
  const open = index => {
    ui.selectedTrackId.set(id);
    const editor = new Editor();
    editor.sectionId.set(service.project().arrangement[index].id);
    editor.ngOnInit(); editor.setLane('pitch');
    return editor;
  };
  const editor = open(0);
  const before = service.exportProjectJson();
  const originalNotes = resolveProjectTimeline(service.project()).notesByTrack[id];
  editor.drawGlide([{ startBeat: 1, endBeat: 3, startValue: 0, endValue: 2 }]);
  assert.ok(editor.hasChanges());
  assert.equal(editor.changedTracks().length, 0);
  editor.undo(); assert.equal(editor.hasChanges(), false);
  editor.redo(); assert.equal(editor.hasChanges(), true);
  assert.equal(service.exportProjectJson(), before);
  editor.applyChanges(); assert.equal(editor.applyError(), null);
  const global = service.exportProjectJson();
  const timeline = () => resolveProjectTimeline(service.project());
  assert.deepEqual(timeline().notesByTrack[id], originalNotes);
  const globalStarts = timeline().glidesByTrack[id].pitch.map(segment => segment.startBeat);
  assert.deepEqual(globalStarts.slice(0, 2), [1, 5]);
  const local = open(0);
  local.clearGlideLane();
  local.applyLocalChanges(); assert.equal(local.applyError(), null);
  assert.deepEqual(timeline().glidesByTrack[id].pitch.map(segment => segment.startBeat), globalStarts.slice(1));
  const saved = service.exportProjectJson();
  service.undo(); assert.equal(service.exportProjectJson(), global);
  service.redo(); assert.equal(service.exportProjectJson(), saved);
  assert.ok(service.importProjectJson(saved));
  const project = service.project();
  const padded = { ...project, midiPadding: { melody: project.tracks.filter(track => track.role === 'melody').length + 1 } };
  assert.ok(new Midi(midi.generateCompositionMidi(padded)).tracks.find(track => track.name === 'B1').pitchBends.length,
    'pitch automation uses the instrument track even when an earlier padding track shares its channel');
  assert.deepEqual(timeline().notesByTrack[id], originalNotes);
});

test('global range Apply from a short section preserves each longer section continuation through history, reload and MIDI', () => {
  const { service, ui, phrase, midi, load } = multiSectionFixture();
  const id = 'track-bass-1';
  service.updateSection(0, { measures: 1 });
  service.updateSection(1, { measures: 8 });
  service.setSectionTrackPresence(0, id, true);
  service.setSectionTrackPresence(1, id, true);
  const sectionId = service.project().arrangement[0].id;
  const track = () => service.project().tracks.find(track => track.id === id);
  const layout = index => phrase.layOutTrackPhrase({ ...service.project(), arrangement: [service.project().arrangement[index]] }, track());
  const continuation = layout(1).filter(note => note.startBeat >= 4 && note.startBeat < 32);
  assert.ok(continuation.length > 0);
  const before = service.exportProjectJson();
  ui.selectedTrackId.set(id);
  const Editor = load('features/edit/edit-workspace.component.ts').EditWorkspaceComponent;
  const editor = new Editor(); editor.sectionId.set(sectionId); editor.phraseLength.set(4); editor.ngOnInit();
  const first = editor.notes().find(note => note.startBeat >= 0);
  editor.selectNote(first.id); editor.replaceNotes([{ ...editor.selectedNote(), velocity: 117 }]);
  editor.applyChanges();
  assert.equal(editor.applyError(), null);
  assert.equal(layout(0).find(note => note.id === first.id).velocity, 117);
  assert.equal(layout(1).find(note => note.startBeat === first.startBeat).velocity, 117);
  assert.deepEqual(layout(1).filter(note => note.startBeat >= 4 && note.startBeat < 32), continuation,
    'later notes preserve pitches, timing, velocity and duration, including later phrase cycles');
  const after = service.exportProjectJson();
  service.undo(); assert.equal(service.exportProjectJson(), before);
  service.redo(); assert.equal(service.exportProjectJson(), after);
  assert.equal(service.importProjectJson(after), true);
  assert.deepEqual(layout(1).filter(note => note.startBeat >= 4 && note.startBeat < 32), continuation);
  const isolated = { ...service.project(), arrangement: [service.project().arrangement[1]] };
  const parsed = new Midi(midi.generateCompositionMidi(isolated));
  const exported = parsed.tracks.find(t => t.name === track().name);
  assert.ok(exported.notes.some(note => note.ticks / parsed.header.ppq >= 16), 'export retains the continuation too');
});

test('global range Apply from a long section excludes later body notes from short sections but retains explicit tails and sustains', () => {
  const { service, ui, phrase, load } = multiSectionFixture();
  const id = 'track-bass-1';
  service.updateSection(0, { measures: 4 });
  service.updateSection(1, { measures: 1 });
  service.setSectionTrackPresence(0, id, true); service.setSectionTrackPresence(1, id, true);
  service.updateTrackPhrase(id, [
    { id: 'first', midi: 48, startBeat: 0, durationBeats: 1, velocity: 90 },
    { id: 'sustain', midi: 50, startBeat: 3, durationBeats: 3, velocity: 90 },
    { id: 'later-bar', midi: 52, startBeat: 4, durationBeats: 1, velocity: 90 },
    { id: 'later-still', midi: 53, startBeat: 7, durationBeats: 1, velocity: 90 },
  ]);
  ui.selectedTrackId.set(id);
  const Editor = load('features/edit/edit-workspace.component.ts').EditWorkspaceComponent;
  const editor = new Editor(); editor.sectionId.set(service.project().arrangement[0].id); editor.phraseLength.set(16); editor.ngOnInit();
  editor.selectNote('first'); editor.replaceNotes([{ ...editor.selectedNote(), velocity: 111 }]);
  editor.addNoteAt({ midi: 55, startBeat: 17, durationBeats: 1 });
  editor.applyChanges(); assert.equal(editor.applyError(), null);
  const track = service.project().tracks.find(track => track.id === id);
  const short = phrase.layOutTrackPhrase({ ...service.project(), arrangement: [service.project().arrangement[1]] }, track);
  assert.deepEqual(short.map(note => [note.midi, note.startBeat, note.durationBeats]), [[48, 0, 1], [50, 3, 3], [55, 5, 1]]);
  assert.equal(short[0].velocity, 111);
});

test('empty global ranges suppress notes and later windows preserve previous edits without implicit repetition', () => {
  const { service, ui, phrase, load } = fixture();
  const id = 'track-bass-1';
  service.updateSection(0, { measures: 8 }); service.setSectionTrackPresence(0, id, true);
  const sectionId = service.project().arrangement[0].id;
  const track = () => service.project().tracks.find(track => track.id === id);
  const layout = () => phrase.layOutTrackPhrase({ ...service.project(), arrangement: [service.project().arrangement[0]] }, track());
  const continuation = layout().filter(note => note.startBeat >= 4);
  ui.selectedTrackId.set(id);
  const Editor = load('features/edit/edit-workspace.component.ts').EditWorkspaceComponent;
  const first = new Editor(); first.sectionId.set(sectionId); first.phraseLength.set(4); first.ngOnInit();
  first.selectAll(); first.deleteSelected(); first.applyChanges();
  assert.equal(first.applyError(), null);
  assert.equal(layout().some(note => note.startBeat < 4), false);
  assert.deepEqual(layout(), continuation);
  const later = new Editor(); later.sectionId.set(sectionId); later.phraseStartBeat.set(16); later.phraseLength.set(4); later.ngOnInit();
  later.selectAll(); later.deleteSelected(); later.addNoteAt({ midi: 72, startBeat: 1, durationBeats: 1 });
  later.applyChanges(); assert.equal(later.applyError(), null);
  assert.equal(layout().some(note => note.startBeat < 4), false, 'earlier silence remains owned');
  assert.ok(layout().some(note => note.midi === 72 && note.startBeat === 17));
  assert.deepEqual(layout().filter(note => note.startBeat >= 4 && note.startBeat < 16), continuation.filter(note => note.startBeat < 16));
  assert.equal(service.importProjectJson(service.exportProjectJson()), true);
  assert.equal(layout().some(note => note.startBeat < 4), false, 'empty replacement survives reload');
});

test('range edits respect local and generated ownership, absence, duplication, restore and Mode conversion', () => {
  const { service, phrase } = fixture();
  const id = 'track-bass-1';
  const notes = [{ id: 'range', midi: 64, startBeat: 0, durationBeats: 1, velocity: 111 }];
  const sectionId = service.project().arrangement[0].id;
  assert.equal(service.applyPhraseEdits([{ trackId: id, notes, range: { startBeat: 0, endBeat: 4 } }]), true);
  const track = () => service.project().tracks.find(track => track.id === id);
  const section = { ...service.project().arrangement[0], measures: 1, trackPresence: { [id]: true } };
  const layout = overrides => phrase.layOutTrackPhrase({ ...service.project(), arrangement: [{ ...section, ...overrides }] }, track());
  assert.deepEqual(layout({}), notes);
  assert.deepEqual(layout({ trackPresence: { [id]: false } }), []);
  assert.deepEqual(layout({ trackPhrases: { [id]: [] } }), []);
  assert.equal(layout({ generatedTrackIds: [id] }).some(note => note.id === 'range'), false);
  const copy = service.duplicateTrack(id);
  assert.deepEqual(service.project().tracks.find(track => track.id === copy).phraseEdits, track().phraseEdits);
  assert.notStrictEqual(service.project().tracks.find(track => track.id === copy).phraseEdits[0].notes, track().phraseEdits[0].notes);
  assert.equal(service.behaviorSettings().manualPhrasesFollowMode, true);
  service.updateSettings({ scale: 'natural-minor' });
  assert.equal(track().phraseEdits[0].notes[0].midi, 63);
  service.clearTrackPhrase(id);
  assert.equal(track().phraseEdits, undefined);
  service.undo(); assert.equal(track().phraseEdits[0].notes[0].midi, 63);
  service.clearEditedPhrase('bass'); assert.equal(track().phraseEdits, undefined);
  assert.equal(service.project().arrangement[0].id, sectionId);
});

test('range windows validate atomically and preserve notes sustaining past an interior edit boundary', () => {
  const { service, phrase } = fixture();
  const id = 'track-bass-1';
  const note = { id: 'crossing', midi: 50, startBeat: 3, durationBeats: 5, velocity: 90 };
  assert.equal(service.applyPhraseEdits([{ trackId: id, notes: [note], range: { startBeat: 0, endBeat: 4 } }]), true);
  const track = () => service.project().tracks.find(track => track.id === id);
  assert.equal(phrase.phraseForTrack(service.project(), track()).find(n => n.id === note.id).durationBeats, 5);
  const saved = service.exportProjectJson();
  for (const range of [{ startBeat: 4, endBeat: 4 }, { startBeat: -1, endBeat: 4 }, { startBeat: 0, endBeat: Infinity },
    { startBeat: 1, endBeat: 4, pickupBeats: 4 }, { startBeat: 0, endBeat: 4, tailBeats: -1 }]) {
    assert.equal(service.applyPhraseEdits([{ trackId: id, notes: [], range }]), false);
    assert.equal(service.exportProjectJson(), saved);
  }
  const invalid = JSON.parse(saved); invalid.tracks.find(track => track.id === id).phraseEdits[0].endBeat = 0;
  assertRejectedProjectImport(service, JSON.stringify(invalid));
  assert.equal(service.applyPhraseEdits([{ trackId: id, notes: [], range: { startBeat: 0, endBeat: 4 } }]), true);
  assert.equal(track().phraseEdits.length, 1, 'resaving the same window replaces its old data');
});

test('custom-duration range edits use actual beats and anchor explicit margins to each destination boundary', () => {
  const { service, ui, phrase, load } = multiSectionFixture();
  const id = 'track-bass-1';
  service.updateSection(0, { measures: 1 }); service.updateSection(1, { measures: 4 });
  service.setSectionMusicalState(service.project().arrangement[0].id, { customDurations: [2] });
  service.setSectionTrackPresence(0, id, true); service.setSectionTrackPresence(1, id, true);
  const track = () => service.project().tracks.find(track => track.id === id);
  const layout = index => phrase.layOutTrackPhrase({ ...service.project(), arrangement: [service.project().arrangement[index]] }, track());
  const continuation = layout(1).filter(note => note.startBeat >= 2 && note.startBeat < 16);
  ui.selectedTrackId.set(id);
  const Editor = load('features/edit/edit-workspace.component.ts').EditWorkspaceComponent;
  const editor = new Editor(); editor.sectionId.set(service.project().arrangement[0].id); editor.phraseLength.set(2); editor.ngOnInit();
  editor.selectAll(); editor.deleteSelected();
  for (const startBeat of [-1, 1, 3]) editor.addNoteAt({ midi: 60, startBeat, durationBeats: .5 });
  editor.applyChanges(); assert.equal(editor.applyError(), null);
  assert.deepEqual(layout(0).map(note => note.startBeat), [-1, 1, 3]);
  assert.deepEqual(layout(1).filter(note => note.startBeat >= 2 && note.startBeat < 16), continuation);
  assert.deepEqual(layout(1).filter(note => note.midi === 60).map(note => note.startBeat), [-1, 1, 17]);
});

test('melody consumers resolve global replacement windows even when the melody track is absent', () => {
  const { service, phrase } = fixture();
  const id = 'track-melody-1';
  const original = phrase.sectionMelodyContext(service.project(), service.project().arrangement[0]);
  const notes = [{ id: 'lead-edit', midi: 79, startBeat: 0, durationBeats: 1, velocity: 111 }];
  assert.equal(service.applyPhraseEdits([{ trackId: id, notes, range: { startBeat: 0, endBeat: 4 } }]), true);
  service.setSectionTrackPresence(0, id, false);
  const project = service.project(), section = project.arrangement[0];
  const context = phrase.sectionMelodyContext(project, section);
  assert.equal(context.pitches[0][0], 79);
  assert.deepEqual(context.pitches.slice(1), original.pitches.slice(1), 'outside the window the dependency keeps generated notes');
  const forced = phrase.sectionMelodyContext(project, { ...section, generatedTrackIds: [id] });
  assert.deepEqual(forced, original);
  const local = phrase.sectionMelodyContext(project, { ...section, trackPhrases: { [id]: [{ ...notes[0], midi: 57 }] } });
  assert.equal(local.pitches[0][0], 57, 'local replacement takes precedence over track-owned ranges');
  service.setSectionMusicalState(section.id, { customDurations: [2, 6, 3, 5] });
  assert.equal(service.applyPhraseEdits([{ trackId: id, notes: [
    { ...notes[0], startBeat: 3 }, { ...notes[0], id: 'late-lead-edit', startBeat: 7.25, midi: 76 }],
    range: { startBeat: 2, endBeat: 8 } }]), true);
  const custom = phrase.sectionMelodyContext(service.project(), service.project().arrangement[0]);
  assert.equal(custom.pitches[1][4], 79, 'a one-beat offset in the chord stays one beat on the dependent part grid');
  assert.equal(custom.repeats[0].pitches[1][5], 76, 'a late authored onset belongs to the second pass');
  const arpeggioId = 'track-arpeggio-1';
  service.setSectionTrackPresence(0, arpeggioId, true);
  service.updatePartSettings({ kind: 'global-track', trackId: arpeggioId }, {
    rhythm: 'melody', swingPercent: 50, pauseChance: 0, exceptionChance: 0, chordSpanFill: 'ALL', patternFlip: false });
  const arranged = service.project();
  const arpeggio = arranged.tracks.find(track => track.id === arpeggioId);
  assert.deepEqual(phrase.layOutTrackPhrase(arranged, arpeggio)
    .filter(note => note.startBeat >= 2 && note.startBeat < 8).map(note => note.startBeat), [3, 7.25]);
});

test('section pickups and late notes survive editing, local apply, history, reload and MIDI export', () => {
  const { service, phrase, midi, ui, workspace, load } = fixture();
  const id = 'track-bass-1';
  service.updateSection(0, { measures: 1 });
  const section = service.project().arrangement[0];
  service.setSectionTrackPresence(0, id, true);
  const original = [
    { id: 'pickup', midi: 48, startBeat: -4, durationBeats: 1, velocity: 90 },
    { id: 'crossing', midi: 50, startBeat: 3, durationBeats: 3, velocity: 90 },
    { id: 'late', midi: 52, startBeat: 7, durationBeats: 1, velocity: 90 },
  ];
  assert.equal(service.updateSectionTrackPhrase(section.id, id, original), true);
  ui.selectedTrackId.set(id);
  const Editor = load('features/edit/edit-workspace.component.ts').EditWorkspaceComponent;
  const editor = new Editor(); editor.sectionId.set(section.id); editor.phraseLength.set(4); editor.ngOnInit();
  assert.deepEqual(editor.editBounds(), { startBeat: -4, endBeat: 8 });
  assert.deepEqual(editor.draftNotes().map(({ trackId, ...note }) => note), original);
  editor.selectNote('pickup');
  editor.replaceNotes([{ ...editor.selectedNote(), velocity: 111 }]);
  const before = service.exportProjectJson();
  editor.applyLocalChanges();
  assert.equal(editor.applyError(), null);
  const saved = service.project().arrangement[0].trackPhrases[id];
  assert.equal(saved.length, 3, 'saving does not duplicate pickups or late notes');
  assert.equal(saved.find(note => note.id === 'pickup').velocity, 111);
  assert.equal(saved.find(note => note.id === 'crossing').durationBeats, 3);
  const after = service.exportProjectJson();
  service.undo(); assert.equal(service.exportProjectJson(), before);
  service.redo(); assert.equal(service.exportProjectJson(), after);
  assert.equal(service.importProjectJson(after), true);
  const track = service.project().tracks.find(track => track.id === id);
  const owned = phrase.layOutTrackPhrase(service.project(), track, true, true).find(note => note.id === 'late');
  assert.equal(owned.sectionId, section.id);
  workspace.openNoteEditor({ ...owned, part: id, color: 'bass', opacity: 1, topPercent: 0 });
  assert.equal(workspace.editSectionId(), section.id, 'late onset still opens its owning section');
  assert.equal(workspace.editStartBeat(), 0);
  const parsed = new Midi(midi.generateCompositionMidi(service.project()));
  const exported = parsed.tracks.find(t => t.name === track.name).notes;
  assert.ok(exported.some(note => note.midi === 48 && note.ticks === 0));
  assert.ok(exported.some(note => note.midi === 52 && note.ticks / parsed.header.ppq === 11));
});

test('shortening a section keeps its existing pickups, sustains and late onsets editable', () => {
  const { service, ui, load } = fixture();
  const trackId = 'track-bass-1';
  service.updateSection(0, { measures: 2 });
  const sectionId = service.project().arrangement[0].id;
  service.setSectionTrackPresence(0, trackId, true);
  const notes = [
    { id: 'pickup', midi: 48, startBeat: -4, durationBeats: 1, velocity: 90 },
    { id: 'sustain', midi: 50, startBeat: 8.5, durationBeats: 2, velocity: 90 },
    { id: 'late', midi: 52, startBeat: 10.5, durationBeats: 1.5, velocity: 90 },
  ];
  assert.equal(service.updateSectionTrackPhrase(sectionId, trackId, notes), true);
  service.setSectionMusicalState(sectionId, { customDurations: [3] });
  ui.selectedTrackId.set(trackId);
  const Editor = load('features/edit/edit-workspace.component.ts').EditWorkspaceComponent;
  const editor = new Editor();
  editor.sectionId.set(sectionId);
  editor.initialNoteId.set('late');
  editor.ngOnInit();

  assert.deepEqual(editor.editBounds(), { startBeat: -3, endBeat: 9 });
  assert.deepEqual(editor.draftBounds(), { startBeat: -4, endBeat: 12 });
  const draft = () => editor.draftNotes().map(({ trackId, ...note }) => note);
  assert.deepEqual(draft(), notes);
  assert.equal(editor.selectedNote().id, 'late');

  editor.addNoteAt({ midi: 54, startBeat: 9 });
  editor.addNoteAt({ midi: 54, startBeat: -3.5 });
  editor.replaceNotes([editor.selectedNote()], true);
  editor.splitNotes({ id: 'late', beat: 11 });
  assert.deepEqual(draft(), notes);
  editor.addNoteAt({ midi: 54, startBeat: 8.75, durationBeats: 1 });
  assert.equal(editor.selectedNote().durationBeats, .25);
  editor.deleteSelected();

  editor.selectNote('late');
  editor.deleteSelected();
  editor.undo();
  assert.deepEqual(draft(), notes);
  editor.redo();
  editor.selectNote('sustain');
  editor.replaceNotes([{ ...editor.selectedNote(), durationBeats: 1.75 }]);
  editor.applyLocalChanges();
  assert.equal(editor.applyError(), null);
  assert.deepEqual(service.project().arrangement[0].trackPhrases[trackId],
    [notes[0], { ...notes[1], durationBeats: 1.75 }]);
  service.undo();
  assert.deepEqual(service.project().arrangement[0].trackPhrases[trackId], notes);
});

test('global Apply can change and remove an existing overflow note from its track phrase', () => {
  const { service, ui, phrase, load } = fixture();
  const trackId = 'track-bass-1';
  service.updateSection(0, { measures: 1 });
  const sectionId = service.project().arrangement[0].id;
  service.setSectionTrackPresence(0, trackId, true);
  service.updateTrackPhrase(trackId, [{ id: 'late', midi: 48, startBeat: 7, durationBeats: 1, velocity: 90 }]);
  service.setSectionMusicalState(sectionId, { customDurations: [3] });
  ui.selectedTrackId.set(trackId);
  const Editor = load('features/edit/edit-workspace.component.ts').EditWorkspaceComponent;
  const open = () => {
    const editor = new Editor();
    editor.sectionId.set(sectionId);
    editor.initialNoteId.set('late');
    editor.ngOnInit();
    return editor;
  };
  const layout = () => {
    const project = service.project();
    return phrase.layOutTrackPhrase({ ...project, arrangement: [project.arrangement[0]] },
      project.tracks.find(track => track.id === trackId));
  };
  const editor = open();
  assert.equal(editor.selectedNote().startBeat, 7);
  editor.replaceNotes([{ ...editor.selectedNote(), velocity: 110 }]);
  editor.applyChanges();
  assert.equal(editor.applyError(), null);
  assert.equal(layout()[0].velocity, 110);
  const reopened = open();
  reopened.deleteSelected();
  reopened.applyChanges();
  assert.equal(reopened.applyError(), null);
  assert.deepEqual(layout(), []);
});

test('section allowance follows the first and last custom measure durations', () => {
  const { service, ui, load } = fixture();
  service.updateSection(0, { measures: 2 });
  const section = service.project().arrangement[0];
  service.setSectionMusicalState(section.id, { customDurations: [2, 6] });
  ui.selectedTrackId.set('track-bass-1');
  const Editor = load('features/edit/edit-workspace.component.ts').EditWorkspaceComponent;
  const editor = new Editor(); editor.sectionId.set(section.id); editor.phraseLength.set(8); editor.ngOnInit();
  assert.deepEqual(editor.editBounds(), { startBeat: -2, endBeat: 14 });
  editor.addNoteAt({ midi: 48, startBeat: -2, durationBeats: 1 });
  editor.addNoteAt({ midi: 48, startBeat: 13, durationBeats: 2 });
  assert.equal(editor.selectedNote().durationBeats, 1);
  const count = editor.notes().length;
  editor.addNoteAt({ midi: 48, startBeat: -2.25 });
  editor.addNoteAt({ midi: 48, startBeat: 14 });
  assert.equal(editor.notes().length, count);
});

test('Double and Half open the same complete section from either end or Edit notes', () => {
  const { service, workspace, ui, load } = multiSectionFixture();
  const { EditWorkspaceComponent } = load('features/edit/edit-workspace.component.ts');
  const trackId = 'track-bass-1', sectionId = service.project().arrangement[1].id;
  service.updateSection(1, { measures: 4 });
  service.setSectionTrackPresence(1, trackId, true);
  ui.selectSectionTrack(sectionId, trackId);

  for (const multiplier of [2, 0.5]) {
    service.setSectionMusicalState(sectionId, { customDurations: [3, 5], context: { beatDurationMultiplier: multiplier } });
    const { startBeat, endBeat } = workspace.timeline().sections[1];
    const length = 16 * multiplier;
    const relativeBounds = { startBeat: -3 * multiplier, endBeat: length + 5 * multiplier };
    const scoreBounds = { startBeat: startBeat + relativeBounds.startBeat, endBeat: endBeat + 5 * multiplier };
    const original = [-multiplier, 0, length - multiplier, length + multiplier].map((beat, index) =>
      ({ id: 'scaled-' + index, midi: 48 + index, startBeat: beat, durationBeats: multiplier, velocity: 90 }));
    assert.equal(service.updateSectionTrackPhrase(sectionId, trackId, original), true);
    const scoreNotes = workspace.scoreNotes().filter(note => note.part === trackId && note.sectionId === sectionId);

    for (const clicked of [scoreNotes[0], scoreNotes.at(-1), null]) {
      if (clicked) workspace.openNoteEditor(clicked);
      else workspace.openTrackEditor(trackId);
      assert.equal(workspace.editSectionId(), sectionId);
      assert.equal(workspace.editStartBeat(), startBeat);
      assert.equal(workspace.editPhraseLength(), length);
      assert.deepEqual(workspace.scoreSectionFocus(), scoreBounds);
      const editor = new EditWorkspaceComponent();
      editor.sectionId.set(workspace.editSectionId());
      editor.phraseLength.set(workspace.editPhraseLength());
      editor.initialNoteId.set(workspace.editingNoteId());
      editor.initialNoteBeat.set(workspace.editNoteBeat());
      editor.ngOnInit();
      assert.deepEqual(editor.editBounds(), relativeBounds);
      assert.deepEqual(editor.draftNotes().map(({ trackId, ...note }) => note), original);
      assert.equal(editor.selectedNote()?.id ?? null, clicked?.id ?? null);
      workspace.closeEditor();
    }
  }
});

test('opening a later repeat selects that occurrence of a legacy track-owned note', () => {
  const { service, workspace, load } = fixture();
  const { EditWorkspaceComponent } = load('features/edit/edit-workspace.component.ts');
  const trackId = 'track-bass-1', sectionId = service.project().arrangement[0].id;
  service.updateSection(0, { measures: 8 });
  service.setSectionMusicalState(sectionId, { context: { beatDurationMultiplier: 2 } });
  service.setSectionTrackPresence(0, trackId, true);
  service.updateTrackPhrase(trackId, [{ id: 'repeating', midi: 48, startBeat: 1, durationBeats: 1, velocity: 90 }]);
  const notes = workspace.scoreNotes().filter(note => note.part === trackId && note.sectionId === sectionId);
  assert.deepEqual(notes.map(note => note.startBeat), [1, 33]);
  workspace.openNoteEditor(notes[1]);

  const editor = new EditWorkspaceComponent();
  editor.sectionId.set(workspace.editSectionId());
  editor.phraseLength.set(workspace.editPhraseLength());
  editor.initialNoteId.set(workspace.editingNoteId());
  editor.initialNoteBeat.set(workspace.editNoteBeat());
  editor.ngOnInit();
  assert.deepEqual(editor.draftNotes().map(note => note.startBeat), [1, 33]);
  assert.equal(editor.selectedNote().startBeat, 33);
  editor.replaceNotes([{ ...editor.selectedNote(), velocity: 105 }]);
  editor.applyChanges();
  assert.equal(editor.applyError(), null);
  const track = service.project().tracks.find(track => track.id === trackId);
  assert.equal(track.phraseEdits[0].endBeat, 64);
  assert.deepEqual(track.phraseEdits[0].notes.map(note => [note.startBeat, note.velocity]), [[1, 90], [33, 105]]);
});

test('global Apply retains pickups and the extra measure when a section is shorter than the global phrase', () => {
  const { service, ui, phrase, load } = fixture();
  const id = 'track-bass-1';
  service.updateSection(0, { measures: 1 });
  const section = service.project().arrangement[0];
  service.setSectionTrackPresence(0, id, true);
  service.updateTrackPhrase(id, []);
  ui.selectedTrackId.set(id);
  const Editor = load('features/edit/edit-workspace.component.ts').EditWorkspaceComponent;
  const editor = new Editor(); editor.sectionId.set(section.id); editor.phraseLength.set(4); editor.ngOnInit();
  editor.addNoteAt({ midi: 48, startBeat: -4, durationBeats: 1 });
  editor.addNoteAt({ midi: 50, startBeat: 7, durationBeats: 1 });
  editor.applyChanges();
  assert.equal(editor.applyError(), null);
  const track = service.project().tracks.find(track => track.id === id);
  assert.deepEqual(track.phraseEdits[0].notes.map(note => note.startBeat), [-4, 7]);
  const arranged = phrase.layOutTrackPhrase({ ...service.project(), arrangement: [service.project().arrangement[0]] }, track);
  assert.deepEqual(arranged.map(note => note.startBeat), [-4, 7]);
});

test('global generated notes mark differing section harmony without claiming section track settings', () => {
  const { service, phrase } = fixture();
  const project = service.project(), track = project.tracks.find(track => track.role === 'bass');
  const section = { ...project.arrangement[0], measures: 1, chordDegrees: [2], customDurations: [2], trackPresence: { [track.id]: true } };
  assert.equal(phrase.trackPhraseSource(track, section, project), 'global-section-harmony-rhythm');
  assert.equal(phrase.trackPhraseSource(track, { ...section, trackPartOverrides: { [track.id]: { transpose: 12 } } }, project), 'section-generated');
  assert.equal(phrase.trackPhraseSource({ ...track, editedPhrase: [] }, section, project), 'global-edited');
  assert.equal(phrase.trackPhraseSource(track, { ...section, trackPhrases: { [track.id]: [] } }, project), 'section-edited');
  const notes = phrase.layOutTrackPhrase({ ...project, arrangement: [section] }, track, true);
  assert.ok(notes.length > 0); assert.ok(notes.every(note => note.phraseSource === 'global-section-harmony-rhythm'));
});

test('section source qualifiers classify harmony, rhythm and neutral modifiers by their effective role', () => {
  const { service, phrase } = fixture();
  const project = { ...service.project(), scale: 'major', progression: [1,4,5,1], progressionChords: undefined };
  const section = { ...project.arrangement[0], context: undefined };
  for (const role of ['melody', 'bass', 'chords', 'arpeggio', 'drums']) {
    const track = { ...project.tracks.find(track => track.role === role), generatorSettings: {
      ...project.tracks.find(track => track.role === role).generatorSettings, swingPercent: 50 } };
    const source = patch => phrase.trackPhraseSource(track, { ...section, ...patch }, project);
    for (const patch of [
      { customDurations: [2,6,2,6] }, { context: { beatDurationMultiplier: 0.5 } },
      { context: { beatDurationMultiplier: 2 } }, { context: { tempoBpm: project.tempoBpm + 10 } },
    ]) assert.equal(source(patch), 'global-section-rhythm', role);
    assert.equal(source({ context: { swingPercent: 65 } }), role === 'bass' ? 'global-generated' : 'global-section-rhythm');
    for (const context of [{ scale: 'natural-minor' }, { keyChange: 2 }, { keyChangeType: 'two-five-one' }]) {
      assert.equal(source({ context }), role === 'drums' ? 'global-generated' : 'global-section-harmony');
    }
    assert.equal(source({ chordDegrees: [2,5,2,5] }), role === 'drums' ? 'global-generated' : 'global-section-harmony');
    for (const patch of [{ customDurations: [4,4,4,4] }, { context: { beatDurationMultiplier: 1, tempoBpm: project.tempoBpm,
      swingPercent: 50, scale: project.scale, keyChange: 0, velocityPercent: { [role]: 50 } } }]) {
      assert.equal(source(patch), 'global-generated', 'explicit matching values and dynamics do not imply harmony/rhythm');
    }
  }
});

test('score phrase sources follow local edits, forced generation and inherited global edits without changing layout output', () => {
  const { service, phrase } = fixture();
  const project = service.project(), track = project.tracks.find(track => track.role === 'bass');
  const note = { id: 'source-note', midi: 48, startBeat: 0, durationBeats: 1, velocity: 90 };
  const edited = { ...track, editedPhrase: [note] };
  const section = { ...project.arrangement[0], measures: 1, trackPresence: { [track.id]: true } };
  assert.equal(phrase.trackPhraseSource(track, section), 'global-generated');
  assert.equal(phrase.trackPhraseSource(edited, section), 'global-edited');
  assert.equal(phrase.trackPhraseSource(edited, { ...section, generatedTrackIds: [track.id] }), 'global-generated');
  assert.equal(phrase.trackPhraseSource(track, { ...section, trackPartOverrides: { [track.id]: { transpose: 12 } } }), 'section-generated');
  assert.equal(phrase.trackPhraseSource(track, { ...section, rolePartOverrides: { bass: { transpose: 12 } } }), 'section-generated');
  assert.equal(phrase.trackPhraseSource(edited, { ...section, generatedTrackIds: [track.id],
    trackPartOverrides: { [track.id]: { transpose: 12 } } }), 'section-generated');
  for (const context of [
    { context: { keyChange: 2, swingPercent: 60 } }, { chordDegrees: [1, 4] },
    { customChords: [null] }, { customDurations: [2] }, { useMelodyHarmony: true },
    { trackPartOverrides: { [track.id]: {} }, rolePartOverrides: { bass: {} } },
    { trackPartOverrides: { 'another-track': { transpose: 12 } }, rolePartOverrides: { melody: { transpose: 12 } } },
  ]) {
    assert.equal(phrase.trackPhraseSource(track, { ...section, ...context }), 'global-generated', JSON.stringify(context));
    assert.equal(phrase.trackPhraseSource(edited, { ...section, ...context }), 'global-edited', JSON.stringify(context));
  }
  assert.equal(phrase.trackPhraseSource(edited, { ...section, trackPhrases: { [track.id]: [note] }, generatedTrackIds: [track.id] }), 'section-edited');
  const p = { ...project, arrangement: [section, { ...section, id: 'local', trackPhrases: { [track.id]: [note] } }] };
  const labeled = phrase.layOutTrackPhrase(p, edited, true);
  assert.deepEqual(labeled.map(note => note.phraseSource), ['global-edited', 'section-edited']);
  assert.deepEqual(labeled.map(({ phraseSource, ...note }) => note), phrase.layOutTrackPhrase(p, edited));
});

test('score combines drums on a shared pitch axis while preserving note ownership and individual visibility', () => {
  const { service, workspace, ui, load, uiPreferences } = multiSectionFixture();
  uiPreferences.toggleScoreMixSync();
  const kick = 'track-drums-1', snare = service.addTrack('drums'), otherKick = service.addTrack('drums');
  service.updateTrackGeneratorSettings(snare, { pitch: 38 });
  for (const id of [kick, snare, otherKick]) service.setSectionTrackPresence(1, id, true);
  const rows = workspace.scoreTracks(), drumRows = rows.filter(row => row.color === 'drums');
  const drumRow = { id: 'role:drums', name: 'Drums', color: 'drums', trackIds: [kick, snare, otherKick] };
  assert.equal(rows.length, 7);
  assert.deepEqual(drumRows.map(row => row.id), [kick, snare, otherKick]);
  assert.equal(workspace.arrangedTracks().length, 7, 'arrangement and independent tracks stay intact');
  const notes = workspace.scoreNotes();
  const kickNote = notes.find(note => note.part === kick), snareNote = notes.find(note => note.part === snare);
  assert.ok(kickNote.topPercent > snareNote.topPercent);
  assert.equal(notes.find(note => note.part === otherKick).topPercent, kickNote.topPercent);
  ui.selectTrack(snare); assert.equal(workspace.isScoreTrackSelected(drumRow), true);
  workspace.toggleVisibility(kick); assert.equal(workspace.isScoreTrackVisible(drumRow), true);
  workspace.toggleVisibility(snare); workspace.toggleVisibility(otherKick);
  assert.equal(workspace.isScoreTrackVisible(drumRow), false);
  workspace.toggleVisibility(snare);
  const { ScoreCanvasComponent } = load('features/score/score-canvas.component.ts');
  const score = new ScoreCanvasComponent();
  score.model = { tracks: rows, notes, sections: [], totalBeats: workspace.totalBeats(),
    selectedTrackId: snare, hiddenTrackIds: workspace.hiddenTracks() };
  score.width = 800; score.height = 400;
  score.app = { render() {}, canvas: { style: {}, setAttribute() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 400 }) } };
  score.staticGraphics = { clear() {}, rect() { return this; }, poly() { return this; }, fill() { return this; },
    moveTo() { return this; }, lineTo() { return this; }, stroke() { return this; }, roundRect() { return this; } };
  score.colorClass = class { alpha = 1; toNumber() { return 0; } };
  const savedStyle = global.getComputedStyle, savedDocument = global.document;
  global.getComputedStyle = () => ({ getPropertyValue: () => '#000000' });
  global.document = { documentElement: {} };
  try {
    score.drawStatic();
    const drumHits = score.hitAreas.filter(area => area.note.color === 'drums');
    assert.ok(drumHits.length > 0);
    assert.ok(drumHits.every(area => area.trackIndex === 1 && area.note.part === snare));
    const area = drumHits[0];
    let selected;
    score.noteSelected.emit = note => { selected = note; workspace.openNoteEditor(note); };
    score.onCanvasClick({ button: 0, clientX: area.x + 1, clientY: area.y + area.height / 2 });
    assert.equal(selected.part, snare);
    assert.equal(workspace.selectedTrackId(), snare);
    assert.equal(workspace.editingNoteId(), selected.id);
    score.model.hiddenTrackIds = new Set(); score.drawStatic();
    assert.ok(score.hitAreas.filter(area => area.note.color === 'drums').every(area => area.trackIndex === 1));
  } finally { global.getComputedStyle = savedStyle; global.document = savedDocument; }
  for (const id of [kick, snare, otherKick]) service.removeTrack(id);
  assert.equal(workspace.scoreTracks().some(row => row.color === 'drums'), false);
});

test('drum identities are independent, named, fixed to channel 10 and preserved by history and manual editing', () => {
  const { service, phrase, workspace, ui, load, settings } = multiSectionFixture();
  const first = 'track-drums-1', track = id => service.project().tracks.find(track => track.id === id);
  assert.equal(track(first).generatorSettings.pitch, 36);
  assert.ok(phrase.phraseForTrack(service.project(), track(first)).every(note => note.midi === 36));
  const before = service.exportProjectJson();
  service.updateTrackGeneratorSettings(first, { pitch: 38 });
  assert.equal(workspace.instrumentName(track(first)), 'Snare · 38');
  assert.ok(phrase.phraseForTrack(service.project(), track(first)).every(note => note.midi === 38));
  const after = service.exportProjectJson();
  service.undo(); assert.equal(service.exportProjectJson(), before);
  service.redo(); assert.equal(service.exportProjectJson(), after);
  const manual = [{ id: 'manual', midi: 39, startBeat: 0, durationBeats: 0.2, velocity: 95 }];
  service.updateTrackPhrase(first, manual);
  service.updateTrackGeneratorSettings(first, { pitch: 42 });
  assert.deepEqual(phrase.phraseForTrack(service.project(), track(first)), manual);
  const added = service.addTrack('drums');
  assert.equal(track(added).generatorSettings.pitch, 36);
  assert.equal(track(added).editedPhrase, undefined);
  const duplicate = service.duplicateTrack(first);
  assert.equal(track(duplicate).generatorSettings.pitch, 42);
  assert.notStrictEqual(track(duplicate).editedPhrase, track(first).editedPhrase);
  assert.ok(service.project().tracks.filter(track => track.role === 'drums').every(track => track.midiChannel === 10));
  ui.selectTrack(first);
  assert.equal(workspace.hasChannelCollision(), false);
  const { EditWorkspaceComponent } = load('features/edit/edit-workspace.component.ts');
  const editor = new EditWorkspaceComponent(); editor.ngOnInit();
  assert.deepEqual(editor.drumVoices(), [{ midi: 36, label: 'Kick · 36' }, { midi: 39, label: 'Clap · 39' }, { midi: 42, label: 'Closed hi-hat · 42' }]);
  const saved = service.exportProjectJson();
  service.updateTrack(first, { midiChannel: 1 }); service.updateTrack(first, { mix: { program: 5 } });
  service.updateRoleGeneratorSettings('drums', { pitch: 38 });
  assert.equal(service.exportProjectJson(), saved);
  assert.equal(settings.PART_CONTROLS.drums.some(control => ['pitch', 'groove', 'transpose', 'accents'].includes(control.key)), false);
  assert.equal(service.importProjectJson(saved), true);
  const { ProjectService } = load('core/project/project.service.ts');
  service.flushPersistence();
  assert.deepEqual(projectData(new ProjectService().exportProjectJson()), projectData(saved));
});

test('restoring generated melody in the note editor is a draft until Apply and is one undo action', () => {
  const { service, workspace, phrase, load } = fixture();
  const trackId = 'track-melody-1';
  const manual = [{ id: 'manual', midi: 72, startBeat: 0, durationBeats: 1, velocity: 90 }];
  service.updateTrackPhrase(trackId, manual);
  service.updatePartSettings({ kind: 'global-track', trackId }, { speed: 100 });
  workspace.openTrackEditor(trackId);
  const { EditWorkspaceComponent } = load('features/edit/edit-workspace.component.ts');
  const editor = new EditWorkspaceComponent(); editor.ngOnInit();
  const before = service.exportProjectJson();
  editor.restoreGenerated();
  assert.notDeepEqual(editor.draftNotes(), manual);
  assert.equal(service.exportProjectJson(), before);
  editor.applyChanges();
  const track = service.project().tracks.find(track => track.id === trackId);
  assert.equal(track.editedPhrase, undefined);
  assert.deepEqual(phrase.phraseForTrack(service.project(), track), editor.draftNotes().map(({ trackId, ...note }) => note));
  service.undo(); assert.equal(service.exportProjectJson(), before);
});

test('manual note edits remain explicit replacements and are not discarded by generator patches', () => {
  const { service, phrase } = multiSectionFixture();
  const id = 'track-bass-1';
  const manual = [{ id: 'manual', midi: 40, startBeat: 0, durationBeats: 1, velocity: 91 }];
  service.updateTrackPhrase(id, manual);
  service.setSectionTrackPresence(1, id, true);
  const track = () => service.project().tracks.find((candidate) => candidate.id === id);
  const before = phrase.layOutTrackPhrase(service.project(), track());
  service.updatePartSettings({ kind: 'section-track', sectionId: service.project().arrangement[1].id, trackId: id },
    { transpose: 24, octaveInterval: true, noteLengthMultiplier: 50 });
  assert.deepEqual(phrase.layOutTrackPhrase(service.project(), track()), before);
  assert.deepEqual(track().editedPhrase, manual);
});

test('manual phrases follow global Mode by degree only when the entire phrase matches, with atomic undo', () => {
  const { service } = fixture();
  const bass = 'track-bass-1', chords = 'track-chords-1', drums = 'track-drums-1';
  const notes = pitches => pitches.map((midi, index) => ({ id: 'mode-' + index, midi, startBeat: index, durationBeats: .5, velocity: 90 + index }));
  service.updateTrackPhrase(bass, notes([60,64,67,71]));
  service.updateTrackPhrase(chords, notes([60,61,64]));
  service.updateTrackPhrase(drums, notes([60,64]));
  service.updateSettings({ transposeSemitones: 7 });
  const before = service.exportProjectJson();
  assert.equal(service.behaviorSettings().manualPhrasesFollowMode, true);
  service.updateSettings({ scale: 'natural-minor' });
  const track = id => service.project().tracks.find(track => track.id === id);
  assert.deepEqual(track(bass).editedPhrase.map(note => note.midi), [60,63,67,70]);
  assert.deepEqual(track(chords).editedPhrase, notes([60,61,64]), 'one chromatic note preserves the whole phrase');
  assert.deepEqual(track(drums).editedPhrase, notes([60,64]), 'drums remain unchanged');
  assert.deepEqual(track(bass).editedPhrase.map(({ midi, ...note }) => note), notes([60,64,67,71]).map(({ midi, ...note }) => note));
  assert.deepEqual(service.project().editedPhrases.bass, track(bass).editedPhrase, 'primary role cache follows its track');
  const after = service.exportProjectJson();
  service.undo(); assert.equal(service.exportProjectJson(), before);
  service.redo(); assert.equal(service.exportProjectJson(), after);
  service.updateProjectBehavior({ manualPhrasesFollowMode: false });
  service.updateSettings({ scale: 'major' });
  assert.deepEqual(track(bass).editedPhrase.map(note => note.midi), [60,63,67,70], 'disabled setting preserves manual pitches');
});

test('manual section phrases inherit Mode while explicit section modes and chromatic phrases retain ownership', () => {
  const { service } = multiSectionFixture();
  const notes = (midi, id = 'section-mode') => [{ id, midi, startBeat: 0, durationBeats: 1, velocity: 90 }];
  const [a,b,c] = service.project().arrangement;
  service.updateSectionTrackPhrase(a.id, 'track-bass-1', notes(64));
  service.updateSectionTrackPhrase(a.id, 'track-chords-1', notes(61));
  service.updateSectionTrackPhrase(a.id, 'track-drums-1', notes(64));
  service.updateSectionContext(b.id, { scale: 'major' });
  service.updateSectionTrackPhrase(b.id, 'track-bass-1', notes(64));
  service.updateSectionContext(c.id, { keyChange: 2 });
  service.updateSectionTrackPhrase(c.id, 'track-bass-1', notes(66));
  service.updateSettings({ scale: 'natural-minor' });
  const [first, fixed, transposedSection] = service.project().arrangement;
  assert.equal(first.trackPhrases['track-bass-1'][0].midi, 63);
  assert.equal(first.trackPhrases['track-chords-1'][0].midi, 61);
  assert.equal(first.trackPhrases['track-drums-1'][0].midi, 64);
  assert.equal(fixed.trackPhrases['track-bass-1'][0].midi, 64);
  assert.equal(transposedSection.trackPhrases['track-bass-1'][0].midi, 66);
});

test('section Mode and transpose reach local and shared manual phrases, editor and MIDI', () => {
  const { service, ui, phrase, midi, load } = multiSectionFixture();
  const bass = 'track-bass-1', chords = 'track-chords-1', drums = 'track-drums-1';
  const notes = (pitch, id = 'manual') => [{ id, midi: pitch, startBeat: 0, durationBeats: 1, velocity: 90 }];
  const [section, other] = service.project().arrangement;
  for (const id of [bass, chords, drums]) service.setSectionTrackPresence(0, id, true);
  service.setSectionTrackPresence(1, bass, true);
  service.updateTrackPhrase(bass, notes(64));
  service.updateSectionTrackPhrase(section.id, chords, notes(64));
  service.updateSectionTrackPhrase(section.id, drums, notes(36));
  service.updateSettings({ transposeSemitones: 2 });
  const track = id => service.project().tracks.find(track => track.id === id);
  const sectionNotes = (id, sectionId = section.id) => phrase.layOutTrackPhrase(service.project(), track(id), false, true)
    .filter(note => note.sectionId === sectionId);
  const before = service.exportProjectJson();
  assert.equal(service.updateSectionContext(section.id, { scale: 'natural-minor', keyChange: 3 }), 'changed');
  const shifted = service.exportProjectJson();
  assert.equal(track(bass).editedPhrase[0].midi, 64);
  assert.equal(sectionNotes(bass)[0].midi, 68);
  assert.equal(sectionNotes(bass, other.id)[0].midi, 66);
  assert.equal(sectionNotes(chords)[0].midi, 68);
  assert.equal(sectionNotes(drums)[0].midi, 36);
  const exported = new Midi(midi.generateCompositionMidi(service.project()));
  assert.deepEqual(exported.tracks.find(item => item.name === track(bass).name).notes.map(note => note.midi),
    phrase.layOutTrackPhrase(service.project(), track(bass)).map(note => note.midi));
  service.undo(); assert.equal(service.exportProjectJson(), before);
  service.redo(); assert.equal(service.exportProjectJson(), shifted);
  assert.equal(service.importProjectJson(shifted), true);

  ui.selectedTrackId.set(bass);
  const Editor = load('features/edit/edit-workspace.component.ts').EditWorkspaceComponent;
  const editor = new Editor(); editor.sectionId.set(section.id); editor.phraseLength.set(4); editor.ngOnInit();
  assert.equal(editor.notes()[0].midi, 68);
  editor.setHarmonySnapping('global');
  assert.ok(!editor.scalePitchClasses().includes(68 % 12));
  editor.setHarmonySnapping('section');
  assert.ok(editor.scalePitchClasses().includes(68 % 12));
  assert.equal(editor.snapToScale(), true);
  editor.setHarmonySnapping('off');
  assert.equal(editor.snapToScale(), false);
  assert.equal(editor.hasChanges(), false);
  editor.selectNote(editor.notes()[0].id);
  editor.replaceNotes([{ ...editor.selectedNote(), velocity: 97 }]);
  editor.applyChanges();
  assert.equal(track(bass).phraseEdits.at(-1).notes[0].midi, 64);
  assert.equal(sectionNotes(bass)[0].midi, 68);
  assert.equal(sectionNotes(bass, other.id)[0].midi, 66);

  const reopened = new Editor(); reopened.sectionId.set(section.id); reopened.phraseLength.set(4); reopened.ngOnInit();
  reopened.selectNote(reopened.notes()[0].id);
  reopened.replaceNotes([{ ...reopened.selectedNote(), velocity: 98 }]);
  reopened.applyLocalChanges();
  assert.equal(service.project().arrangement[0].trackPhrases[bass][0].midi, 63);
  assert.equal(sectionNotes(bass)[0].midi, 68);
  service.updateProjectBehavior({ manualPhrasesFollowMode: false });
  service.updateSectionContext(section.id, { scale: null, keyChange: 5 });
  assert.equal(sectionNotes(bass)[0].midi, 70);
  assert.equal(sectionNotes(chords)[0].midi, 70);
});

test('free phrase transpose accepts semitones, ignores scale snapping, records once and resets on reopening', () => {
  const { service, ui, load } = fixture();
  const id = 'track-bass-1';
  service.updateTrackPhrase(id, [{ id: 'free', midi: 48, startBeat: 0, durationBeats: 1, velocity: 90 }]);
  service.updateSettings({ transposeSemitones: 7 });
  ui.selectedTrackId.set(id);
  const Editor = load('features/edit/edit-workspace.component.ts').EditWorkspaceComponent;
  const editor = new Editor(); editor.ngOnInit();
  assert.equal(editor.freeTranspose(), 0);
  assert.equal(editor.notes()[0].midi, 55);
  editor.transposePhrase(5);
  assert.equal(editor.draftNotes()[0].midi, 53);
  assert.equal(editor.notes()[0].midi, 60);
  editor.undo();
  assert.equal(editor.freeTranspose(), 0);
  assert.equal(editor.draftNotes()[0].midi, 48);
  assert.equal(editor.canUndo(), false);
  editor.redo();
  assert.equal(editor.freeTranspose(), 5);
  editor.transposePhrase(6);
  assert.equal(editor.draftNotes()[0].midi, 54, 'each edit applies only the knob delta');
  editor.transposePhrase(-36);
  assert.equal(editor.draftNotes()[0].midi, 12);
  editor.transposePhrase(36);
  assert.equal(editor.draftNotes()[0].midi, 84);
  editor.applyChanges();
  const reopened = new Editor(); reopened.ngOnInit();
  assert.equal(reopened.freeTranspose(), 0);
  assert.equal(reopened.draftNotes()[0].midi, 84);
});

test('manual melody notes work through the editor, scoped presence, history, persistence, and parsed MIDI', () => {
  const { service, ui, workspace, phrase, midi, stored, load } = fixture();
  const id = 'track-melody-1';
  service.updateSettings({ seed: '9223372036854775807' });
  service.project().arrangement.forEach((_, index) => service.setSectionTrackPresence(index, id, index === 0));
  workspace.openTrackEditor(id);
  assert.equal(workspace.editing(), true);
  assert.equal(ui.selectedTrackId(), id);
  const { EditWorkspaceComponent } = load('features/edit/edit-workspace.component.ts');
  const editor = new EditWorkspaceComponent();
  editor.ngOnInit();
  assert.equal(editor.generationAvailable(), true);
  assert.equal(editor.tracks()[0].role, 'melody');
  const before = service.exportProjectJson();
  editor.addNoteAt({ midi: 60, startBeat: 15.5 });
  assert.ok(editor.noteCount() > 0);
  assert.equal(service.exportProjectJson(), before, 'draft edits do not write project history');
  const draft = editor.notes().map(({ trackId, ...note }) => note);
  editor.applyChanges();
  workspace.closeEditor();
  const track = () => service.project().tracks.find((candidate) => candidate.id === id);
  assert.deepEqual(phrase.phraseForTrack(service.project(), track()), draft);
  const laidOut = phrase.layOutTrackPhrase(service.project(), track());
  assert.ok(laidOut.length > 0);
  const exported = new Midi(midi.generateCompositionMidi(service.project()));
  assert.equal(exported.tracks[0].name, 'M1');
  assert.equal(exported.tracks[0].channel, 3);
  assert.equal(exported.tracks[0].instrument.number, 73);
  assert.equal(exported.tracks[0].notes[0].midi, draft[0].midi);
  assert.equal(exported.tracks[0].notes.length, laidOut.length);
  service.undo();
  assert.equal(service.exportProjectJson(), before, 'Apply writes exactly one history entry');
  service.redo();
  assert.deepEqual(phrase.phraseForTrack(service.project(), track()), draft);
  const saved = service.exportProjectJson();
  assert.equal(service.importProjectJson(saved), true);
  const { ProjectService } = load('core/project/project.service.ts');
  service.flushPersistence();
  const restored = new ProjectService();
  assert.deepEqual(restored.project(), service.project());
  assert.equal(restored.project().seed, '9223372036854775807');
  assert.ok([...stored.values()].some((value) => value.includes('track-melody-1')));
});

test('melody duplication keeps independent notes/mix and removing its final role member is undoable', () => {
  const { service, workspace, ui } = fixture();
  const id = 'track-melody-1';
  const notes = [{ id: 'melody-note', midi: 72, startBeat: 1, durationBeats: 0.5, velocity: 90 }];
  service.updateTrackPhrase(id, notes);
  service.updateTrack(id, { mix: { program: 40, panPercent: -20 } });
  const copy = service.duplicateTrack(id);
  const duplicate = service.project().tracks.find((track) => track.id === copy);
  assert.deepEqual(duplicate.editedPhrase, notes);
  assert.equal(duplicate.mix.program, 40);
  assert.notEqual(duplicate.midiChannel, 10);
  assert.notEqual(duplicate.midiChannel, 4);
  service.updateTrack(copy, { mix: { panPercent: 50 } });
  assert.equal(service.project().tracks.find((track) => track.id === id).mix.panPercent, -20);
  ui.selectTrack(copy);
  workspace.restoreTrackPhrase();
  assert.equal(service.project().tracks.find((track) => track.id === copy).editedPhrase, undefined);
  service.undo();
  service.removeTrack(copy);
  service.removeTrack(id);
  assert.equal(service.project().tracks.some((track) => track.role === 'melody'), false);
  assert.equal(ui.settingsTarget().kind, 'global-track');
  service.undo();
  assert.deepEqual(service.project().tracks.find((track) => track.id === id).editedPhrase, notes);
});

test('section phrase edits retain independent ownership through export, playback layout, undo and reload', () => {
  const { service, phrase, midi, load } = multiSectionFixture();
  const id = 'track-bass-1';
  const section = service.project().arrangement[1];
  service.setSectionTrackPresence(1, id, true);
  service.setSectionTrackPresence(2, id, true);
  const track = () => service.project().tracks.find(track => track.id === id);
  const before = service.exportProjectJson();
  const global = phrase.phraseForTrack(service.project(), track());
  const local = [{ id: 'local-edit', midi: 51, startBeat: 1.25, durationBeats: .7, velocity: 113 }];
  service.updateSectionTrackPhrase(section.id, id, local);
  const after = service.exportProjectJson();
  assert.deepEqual(phrase.phraseForTrack(service.project(), track()), global);
  assert.deepEqual(phrase.layOutTrackPhrase({ ...service.project(), arrangement: [service.project().arrangement[1]] }, track()), local);
  assert.ok(new Midi(midi.generateCompositionMidi(service.project())).tracks.find(track => track.name === 'B1').notes.some(note => note.midi === 51));
  service.undo(); assert.equal(service.exportProjectJson(), before);
  service.redo(); assert.equal(service.exportProjectJson(), after);
  assert.equal(service.importProjectJson(after), true);
  assert.deepEqual(service.project().arrangement[1].trackPhrases[id], local);
  const invalid = JSON.parse(after); invalid.arrangement[1].trackPhrases[id][0].midi = 128;
  assertRejectedProjectImport(service, JSON.stringify(invalid));
  const duplicate = service.duplicateTrack(id);
  service.removeTrack(id);
  assert.equal(service.importProjectJson(service.exportProjectJson()), true, 'deleting a track removes its section phrases');
});

test('contextual Local Apply preserves other phrase cycles and leaves the global track untouched', () => {
  const { service, ui, phrase, load } = multiSectionFixture();
  const id = 'track-drums-1';
  const section = service.project().arrangement[1];
  service.setSectionTrackPresence(1, id, true);
  service.updateTrackPhrase(id, [{ id: 'kick', midi: 36, startBeat: 0, durationBeats: .2, velocity: 90 }]);
  ui.selectedTrackId.set(id);
  const track = service.project().tracks.find(track => track.id === id);
  const before = phrase.layOutTrackPhrase({ ...service.project(), arrangement: [service.project().arrangement[1]] }, track);
  const Editor = load('features/edit/edit-workspace.component.ts').EditWorkspaceComponent;
  const editor = new Editor();
  editor.sectionId.set(section.id);
  editor.phraseStartBeat.set(0);
  editor.phraseLength.set(4);
  editor.ngOnInit();
  const history = service.exportProjectJson();
  editor.selectNote('kick'); editor.replaceNotes([{ ...editor.selectedNote(), velocity: 117 }]);
  assert.equal(service.exportProjectJson(), history);
  editor.applyLocalChanges();
  assert.deepEqual(service.project().tracks.find(track => track.id === id).editedPhrase, track.editedPhrase);
  const after = phrase.layOutTrackPhrase({ ...service.project(), arrangement: [service.project().arrangement[1]] }, track);
  assert.equal(after.find(note => note.startBeat === 0).velocity, 117);
  assert.deepEqual(after.filter(note => note.startBeat >= 4).map(({ id, ...note }) => note), before.filter(note => note.startBeat >= 4).map(({ id, ...note }) => note));
  service.undo(); assert.equal(service.exportProjectJson(), history, 'Local Apply is one undo entry');
});

test('multi-drum drafts keep ownership, smart-exit destinations and one atomic undo', () => {
  const { service, ui, load } = fixture();
  service.setRoleTrackCount('drums', 3);
  const tracks = service.project().tracks.filter(track => track.role === 'drums');
  const sectionId = service.project().arrangement[0].id;
  tracks.forEach((track, index) => service.updateTrackGeneratorSettings(track.id, { pitch: [36, 38, 42][index] }));
  const phrase = (midi, velocity) => [{ id: 'shared', midi, startBeat: 0, durationBeats: 1, velocity }];
  assert.equal(service.applyPhraseEdits([
    ...tracks.map((track, index) => ({ trackId: track.id, notes: phrase([36,38,42][index], 90) })),
    { trackId: tracks[1].id, sectionId, notes: phrase(38, 100) },
  ]), true);
  const before = service.exportProjectJson();
  const { EditWorkspaceComponent } = load('features/edit/edit-workspace.component.ts');
  ui.selectedTrackId.set(tracks[0].id);
  const editor = new EditWorkspaceComponent(); editor.sectionId.set(sectionId); editor.phraseLength.set(16); editor.ngOnInit();
  assert.equal(editor.editedTracks().length, 3);
  assert.equal(new Set(editor.notes().map(note => note.id)).size, editor.notes().length, 'editor IDs are unique across tracks');
  assert.equal(editor.hasChanges(), false);
  editor.smartExit(); assert.equal(editor.cancelled.values.length, 1);
  assert.equal(service.exportProjectJson(), before, 'unchanged smart exit does not save');
  editor.selectAll();
  editor.replaceNotes(editor.notes().map(note => ({ ...note, velocity: note.velocity + 5 })));
  editor.undo(); assert.equal(editor.hasChanges(), false);
  editor.redo(); assert.equal(editor.hasChanges(), true);
  editor.smartExit(); assert.equal(editor.applied.values.length, 1);
  assert.equal(service.project().tracks.find(track => track.id === tracks[0].id).phraseEdits[0].notes[0].velocity, 95);
  assert.equal(service.project().tracks.find(track => track.id === tracks[1].id).editedPhrase[0].velocity, 90);
  assert.equal(service.project().tracks.find(track => track.id === tracks[2].id).phraseEdits[0].notes[0].velocity, 95);
  assert.equal(service.project().arrangement[0].trackPhrases[tracks[1].id][0].velocity, 105);
  service.undo(); assert.equal(service.exportProjectJson(), before, 'one project undo restores all drum phrases');
  const invalidBefore = service.exportProjectJson();
  assert.equal(service.applyPhraseEdits([{ trackId: tracks[0].id, notes: phrase(36, 110) },
    { trackId: tracks[2].id, notes: phrase(42, 200) }]), false);
  assert.equal(service.exportProjectJson(), invalidBefore, 'an invalid phrase aborts the whole batch');
});

test('manual adjustments resolve global and section inheritance without mutating notes, persist and transfer on restore', () => {
  const { service, phrase, midi, load } = fixture();
  const id = 'track-bass-1';
  const notes = [{ id: 'manual-adjust', midi: 60, startBeat: 0, durationBeats: 1, velocity: 100 }];
  service.updateTrackPhrase(id, notes);
  const section = service.project().arrangement[0];
  service.setSectionTrackPresence(0, id, true);
  const global = { kind: 'global-track', trackId: id };
  const local = { kind: 'section-track', trackId: id, sectionId: section.id };
  service.updatePartSettings(global, { manualTranspose: 12, manualLength: 150, manualOffset: -250,
    manualDelayCount: 1, manualDelayDuration: 500, manualDelayVelocity: 50 });
  service.updatePartSettings(local, { manualTranspose: 24 });
  const track = () => service.project().tracks.find(t => t.id === id);
  const layout = () => phrase.layOutTrackPhrase({ ...service.project(), transposeSemitones: 0,
    arrangement: [service.project().arrangement[0]] }, track());
  const output = layout();
  assert.equal(output[0].midi, 84);
  assert.equal(output[0].startBeat, -.25);
  assert.equal(output[0].durationBeats, 1.5);
  assert.equal(output[1].startBeat, .25);
  assert.equal(output[1].velocity, 50);
  assert.deepEqual(track().editedPhrase, notes);
  const parsed = new Midi(midi.generateCompositionMidi({ ...service.project(), transposeSemitones: 0,
    arrangement: [service.project().arrangement[0]] }));
  const exported = parsed.tracks.find(t => t.name === track().name);
  assert.ok(exported.notes.some(note => note.midi === 84 && note.durationTicks / parsed.header.ppq === 1.5));
  const saved = service.exportProjectJson();
  assert.equal(service.importProjectJson(saved), true);
  assert.deepEqual(layout(), output);
  service.clearTrackPhrase(id);
  assert.equal(track().generatorSettings.transpose, 12);
  assert.equal(track().generatorSettings.noteLengthMultiplier, 150);
  assert.equal(service.project().arrangement[0].trackPartOverrides[id].transpose, 24);
  service.undo(); assert.deepEqual(layout(), output);
  service.redo(); assert.equal(track().editedPhrase, undefined);
});

test('manual controls follow effective phrase ownership and drafts edit unadjusted source notes', () => {
  const { service, ui, load } = fixture();
  const id = 'track-bass-1';
  service.updateTrackPhrase(id, [{ id: 'source', midi: 60, startBeat: 0, durationBeats: 1, velocity: 90 }]);
  service.updatePartSettings({ kind: 'global-track', trackId: id }, { manualTranspose: 12, manualLength: 150, manualDelayCount: 1 });
  const Controls = load('features/part-settings/part-settings-editor.component.ts').PartSettingsEditorComponent;
  const controls = new Controls(); controls.scope = () => ({ kind: 'global-track', trackId: id }); controls.role = () => 'bass'; controls.values = () => ({});
  assert.ok(controls.controls().some(c => c.key === 'manualTranspose'));
  assert.ok(!controls.controls().some(c => c.key === 'rhythm'));
  ui.selectedTrackId.set(id);
  const Editor = load('features/edit/edit-workspace.component.ts').EditWorkspaceComponent;
  const editor = new Editor(); editor.ngOnInit();
  assert.equal(editor.notes()[0].midi, 60);
  assert.equal(editor.notes()[0].durationBeats, 1);
  assert.equal(editor.notes().length, 1);
  service.clearTrackPhrase(id);
  assert.ok(!controls.controls().some(c => c.key.startsWith('manual')));
  assert.ok(controls.controls().some(c => c.key === 'rhythm'));
});

test('local and range manual adjustments preserve ownership, generated continuations and source editor notes', () => {
  const { service, phrase, ui, load } = fixture();
  const id = 'track-bass-1', section = service.project().arrangement[0];
  service.setSectionTrackPresence(0, id, true);
  const track = () => service.project().tracks.find(t => t.id === id);
  const layout = () => phrase.layOutTrackPhrase({ ...service.project(), transposeSemitones: 0,
    arrangement: [service.project().arrangement[0]] }, track());
  const before = layout().filter(n => n.startBeat >= 4);
  const notes = [{ id: 'range-note', midi: 60, startBeat: 0, durationBeats: 1, velocity: 100 }];
  service.applyPhraseEdits([{ trackId: id, range: { startBeat: 0, endBeat: 4 }, notes }]);
  service.updatePartSettings({ kind: 'global-track', trackId: id }, { manualTranspose: 12, manualLength: 150, manualOffset: -250 });
  assert.equal(layout().find(n => n.id === 'range-note').startBeat, -.25);
  assert.equal(layout().find(n => n.id === 'range-note').midi, 72);
  assert.deepEqual(layout().filter(n => n.startBeat >= 4), before);
  service.updateSectionTrackPhrase(section.id, id, notes);
  service.updatePartSettings({ kind: 'section-role', sectionId: section.id, role: 'bass' }, { manualTranspose: 24 });
  assert.equal(layout()[0].midi, 84);
  ui.selectedTrackId.set(id);
  const Editor = load('features/edit/edit-workspace.component.ts').EditWorkspaceComponent;
  const editor = new Editor(); editor.sectionId.set(section.id); editor.ngOnInit();
  assert.equal(editor.notes()[0].midi, 60);
  assert.equal(editor.notes()[0].startBeat, 0);
  assert.equal(editor.notes()[0].durationBeats, 1);
});

test('restoring generated notes adds manual deltas to original global and effective section settings', () => {
  for (const draftRestore of [false, true]) {
    const { service, load } = multiSectionFixture();
    const id = 'track-bass-1';
    const sections = service.project().arrangement;
    const global = { kind: 'global-track', trackId: id };
    const local = index => ({ kind: 'section-track', sectionId: sections[index].id, trackId: id });
    service.updatePartSettings(global, { transpose: -12, noteLengthMultiplier: 125, offset: 100,
      feedbackCount: 1, feedbackDuration: 500, feedbackVol: 80 });
    service.updatePartSettings(local(1), { transpose: -24 });
    service.updateTrackPhrase(id, [{ id: 'source', midi: 60, startBeat: 0, durationBeats: 1, velocity: 90 }]);
    service.updatePartSettings(local(0), { manualTranspose: 12 });
    service.updatePartSettings(global, { manualLength: 125, manualOffset: 200, manualDelayCount: 1,
      manualDelayDuration: 1000, manualDelayVelocity: 75 });
    const saved = service.exportProjectJson();
    assert.equal(service.importProjectJson(saved), true);
    const beforeRestore = service.exportProjectJson();
    if (draftRestore) assert.equal(service.applyPhraseEdits([{ trackId: id, notes: null }]), true);
    else service.clearTrackPhrase(id);
    const track = service.project().tracks.find(t => t.id === id);
    const resolve = load('core/music/part-settings.ts').resolvePartTrack;
    assert.equal(track.generatorSettings.transpose, -12);
    assert.equal(resolve(track, service.project().arrangement[0]).generatorSettings.transpose, 0);
    assert.equal(resolve(track, service.project().arrangement[1]).generatorSettings.transpose, -24);
    assert.equal(track.generatorSettings.noteLengthMultiplier, 150);
    assert.equal(track.generatorSettings.offset, 300);
    assert.equal(track.generatorSettings.feedbackCount, 2);
    assert.equal(track.generatorSettings.feedbackDuration, 750);
    assert.equal(track.generatorSettings.feedbackVol, 90);
    service.undo(); assert.equal(service.exportProjectJson(), beforeRestore);
    service.redo(); assert.equal(resolve(service.project().tracks.find(t => t.id === id), service.project().arrangement[0]).generatorSettings.transpose, 0);
  }
});

test('inherited manual deltas use section generator baselines and neutral values preserve originals', () => {
  const { service, load } = fixture();
  const id = 'track-bass-1', section = service.project().arrangement[0];
  const global = { kind: 'global-track', trackId: id };
  const local = { kind: 'section-track', sectionId: section.id, trackId: id };
  service.updatePartSettings(global, { transpose: -12, noteLengthMultiplier: 125 });
  service.updatePartSettings(local, { transpose: -24, noteLengthMultiplier: 75 });
  service.updateTrackPhrase(id, [{ id: 'source', midi: 60, startBeat: 0, durationBeats: 1, velocity: 90 }]);
  service.updatePartSettings(global, { manualTranspose: 12, manualLength: 125 });
  service.clearTrackPhrase(id);
  const resolve = load('core/music/part-settings.ts').resolvePartTrack;
  const track = () => service.project().tracks.find(t => t.id === id);
  assert.equal(track().generatorSettings.transpose, 0);
  assert.equal(track().generatorSettings.noteLengthMultiplier, 150);
  assert.equal(resolve(track(), service.project().arrangement[0]).generatorSettings.transpose, -12);
  assert.equal(resolve(track(), service.project().arrangement[0]).generatorSettings.noteLengthMultiplier, 100);
  service.updateTrackPhrase(id, [{ id: 'source', midi: 60, startBeat: 0, durationBeats: 1, velocity: 90 }]);
  service.updatePartSettings(global, { manualTranspose: 0, manualLength: 100 });
  service.clearTrackPhrase(id);
  assert.equal(track().generatorSettings.transpose, 0);
  assert.equal(track().generatorSettings.noteLengthMultiplier, 150);
  assert.equal(resolve(track(), service.project().arrangement[0]).generatorSettings.transpose, -12);
});
