const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

function fixture() {
  const effects = [];
  const signal = (value) => Object.assign(() => value, { set: (next) => { value = next; } });
  const project = signal({ progression: [1,5,6,4], tracks: [{ id: 'track-bass-1', role: 'bass' }], arrangement: [
    { id: 'a', measures: 2 }, { id: 'b', measures: 4 }, { id: 'c', measures: 1 },
    { id: 'd', measures: 3 }, { id: 'e', measures: 2 },
  ] });
  const input = (value) => signal(value);
  input.required = () => signal(undefined);
  const viewChild = () => () => undefined;
  viewChild.required = () => () => undefined;
  const angular = { Injectable: () => (type) => type, Component: () => (type) => type,
    signal, computed: (read) => read, effect: callback => { effects.push(callback); }, untracked: read => read(), input, viewChild,
    resource: () => ({ hasValue: () => false, value: () => undefined }),
    output: () => ({ values: [], emit(value) { this.values.push(value); } }),
    ChangeDetectionStrategy: { OnPush: 0 },
  };
  const projects = { project, projectWithoutVolumeChanges: project, projectActivation: signal(0),
    beginPhraseHistory() {}, endPhraseHistory() {} };
  const preferences = Object.assign(require('./support/shortcut-preferences.cjs').shortcutPreferences(), { syncScoreMix: signal(false), scoreChordGrid: signal(false),
    scoreNoteShape: signal('classic'), appearance: signal({ progressiveTrackColoring: true }) });
  let ui;
  angular.inject = (type) => type === 'ui' ? ui : type === 'preferences' ? preferences : type === 'audio' ? { setPhrasePreview() {} } : projects;
  const timelineModule = require('./support/timeline-fixture.cjs')(() => []);
  const load = (file, dependencies = {}) => {
    const source = fs.readFileSync(path.join(__dirname, '../src/app', file), 'utf8');
    const compiled = ts.transpileModule(source, { compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, experimentalDecorators: true,
    } }).outputText;
    const module = { exports: {} };
    const defaults = {
      'core/music/project-timeline': timelineModule,
      'core/music/phrase-range-edit': require('./music-loader.cjs').loadMusic('phrase-range-edit.ts'),
      'core/music/phrase-glides': require('./music-loader.cjs').loadMusic('phrase-glides.ts'),
      'core/music/track-voicing': require('./music-loader.cjs').loadMusic('track-voicing.ts'),
      'core/music/phrase-bounds': require('./music-loader.cjs').loadMusic('phrase-bounds.ts'),
      'core/music/phrase': { phraseForTrack: () => [], layOutTrackPhrase: () => [] },
      'core/music/phrase-edit': require('./music-loader.cjs').loadMusic('phrase-edit.ts'),
      'core/music/section-context': require('./music-loader.cjs').loadMusic('section-context.ts'),
      '@angular/core': angular, 'core/project/project.service': { ProjectService: 'project' },
      'core/audio/audio-playback.service': { AudioPlaybackService: 'audio' },
      'core/ui/ui-preferences.service': { UiPreferencesService: 'preferences' },
      'core/ui/workspace-ui.service': { WorkspaceUiService: 'ui' },
      'core/project/arrangement.model': { SECTION_TYPES: [] },
      'core/music/part-role': { ARRANGED_PARTS: ['melody', 'chords', 'arpeggio', 'bass', 'drums'],
        PART_GENERATION_AVAILABLE: { melody: false, bass: true, chords: true, arpeggio: true, drums: true },
        tracksInRoleOrder: (tracks) => [...tracks].sort((left, right) =>
          ['melody', 'chords', 'arpeggio', 'bass', 'drums'].indexOf(left.role) - ['melody', 'chords', 'arpeggio', 'bass', 'drums'].indexOf(right.role)) },
      'core/music/harmony': { KEYS: [] },
    };
    new Function('require', 'module', 'exports', compiled)(
      (name) => name.startsWith('./score-') ? load(path.posix.join(path.posix.dirname(file), name + '.ts'))
        : dependencies[name] ?? defaults[name.startsWith('.')
        ? path.posix.normalize(path.posix.join(path.posix.dirname(file), name)) : name] ?? {}, module, module.exports);
    return module.exports;
  };
  const { WorkspaceUiService } = load('core/ui/workspace-ui.service.ts');
  ui = new WorkspaceUiService();
  const { WorkspaceCanvasComponent } = load('features/workspace/workspace-canvas.component.ts');
  const workspace = new WorkspaceCanvasComponent();
  return { ui, project, workspace, load, flushEffects: () => effects.forEach(callback => callback()) };
}

test('the recording highlight follows whole beats independently of the time grid', () => {
  const { workspace } = fixture();
  let beat = null, step = 0.5;
  workspace.editing = () => true;
  workspace.recording = { phraseBeat: () => beat };
  workspace.editor = () => ({ recordingBeatColumn: () => true, snapBeats: () => step });
  workspace.editStartBeat.set(4.125);
  assert.equal(workspace.scoreRecordingColumnBeat(), null);
  beat = 0;
  assert.equal(workspace.scoreRecordingColumnBeat(), 4);
  beat = 0.875;
  assert.equal(workspace.scoreRecordingColumnBeat(), 5);
  step = 2;
  assert.equal(workspace.scoreRecordingColumnBeat(), 5);
  beat = 3.25;
  assert.equal(workspace.scoreRecordingColumnBeat(), 7);
  beat = 0;
  assert.equal(workspace.scoreRecordingColumnBeat(), 4);
});

test('score projection retains track order, empty-role members, shared drum bounds and detached metadata', () => {
  const { workspace } = fixture();
  const marker = Symbol('source extension'), extension = Object.freeze({ label: 'manual' });
  const track = (id, role, program = 0) => Object.freeze({ id, role, name: id, mix: Object.freeze({ program }) });
  const note = (id, midi, velocity = 90) => Object.freeze({ id, midi, startBeat: 1, durationBeats: 2, velocity,
    sectionId: 'section-a', phraseSource: 'section-edited', extension, [marker]: 'retained' });
  let tracks = [track('silent-bass', 'bass'), track('kick', 'drums'), track('bass', 'bass', 32),
    track('melody', 'melody', 40), track('silent-drums', 'drums'), track('missing-arp', 'arpeggio'),
    track('snare', 'drums'), track('wide-bass', 'bass', 33), track('silent-melody', 'melody')];
  const phrases = Object.freeze({ kick: Object.freeze([note('low-drum', 36), note('high-drum', 42)]),
    bass: Object.freeze([note('low-bass', 40), note('high-bass', 44)]),
    melody: Object.freeze([note('silent-note', 60, 0), note('loud-note', 60, 127)]),
    snare: Object.freeze([note('snare-note', 50)]), 'wide-bass': Object.freeze([note('wide-low', 20), note('wide-high', 80)]),
    'silent-bass': Object.freeze([]), 'silent-drums': Object.freeze([]), 'silent-melody': Object.freeze([]) });
  workspace.tracks = () => tracks;
  workspace.trackPhrases = () => phrases;
  const result = workspace.scoreNotes();
  assert.deepEqual(result.map(note => [note.id, note.part, note.trackOrder, note.trackCount]), [
    ['low-drum', 'kick', 1, 3], ['high-drum', 'kick', 1, 3],
    ['low-bass', 'bass', 2, 3], ['high-bass', 'bass', 2, 3],
    ['silent-note', 'melody', 1, 2], ['loud-note', 'melody', 1, 2],
    ['snare-note', 'snare', 3, 3], ['wide-low', 'wide-bass', 3, 3], ['wide-high', 'wide-bass', 3, 3],
  ]);
  assert.deepEqual(result.map(note => note.topPercent), [89, 8 / 14 * 86 + 3, 4 / 12 * 86 + 3, 3, 3, 3, 3, 89, 3]);
  assert.equal(result[4].opacity, .4);
  assert.equal(result[5].opacity, 1);
  for (const projected of result) {
    const source = phrases[projected.part].find(note => note.id === projected.id);
    assert.notEqual(projected, source);
    assert.equal(projected.sectionId, source.sectionId);
    assert.equal(projected.phraseSource, source.phraseSource);
    assert.equal(projected.extension, extension);
    assert.equal(projected[marker], 'retained');
    assert.equal(projected.trackName, projected.part);
    assert.equal(projected.instrumentProgram, tracks.find(track => track.id === projected.part).mix.program);
    assert.equal(projected.color, tracks.find(track => track.id === projected.part).role);
  }
  result[0].midi = 1;
  assert.equal(phrases.kick[0].midi, 36);
  tracks = [track('snare', 'drums', 10), track('kick', 'drums', 11)];
  const changed = workspace.scoreNotes();
  assert.deepEqual(changed.map(note => [note.part, note.trackOrder, note.trackCount, note.instrumentProgram]),
    [['snare', 1, 2, 10], ['kick', 2, 2, 11], ['kick', 2, 2, 11]]);
  tracks = [track('missing-arp', 'arpeggio')];
  assert.deepEqual(workspace.scoreNotes(), []);
});

test('role settings default collapsed, follow role selection and retain manual toggles until selection changes', () => {
  const { workspace, flushEffects } = fixture();
  const roles = ['melody', 'chords', 'arpeggio', 'bass', 'drums'];
  assert.ok(roles.every(role => workspace.isGroupCollapsed(role)));
  workspace.selectRole('bass'); flushEffects();
  assert.equal(workspace.isGroupCollapsed('bass'), false);
  assert.ok(roles.filter(role => role !== 'bass').every(role => workspace.isGroupCollapsed(role)));
  workspace.toggleGroupCollapsed('bass');
  assert.equal(workspace.isGroupCollapsed('bass'), true);
  workspace.toggleGroupCollapsed('chords');
  assert.equal(workspace.isGroupCollapsed('chords'), false);
  workspace.selectRole('melody'); flushEffects();
  assert.equal(workspace.isGroupCollapsed('melody'), false);
  assert.equal(workspace.isGroupCollapsed('chords'), true);
  workspace.selectTrack('track-bass-1'); flushEffects();
  assert.ok(roles.every(role => workspace.isGroupCollapsed(role)));
});

test('keyboard selection follows role order within the current inspector scope', () => {
  const { project, ui } = fixture();
  project.set({ ...project(), tracks: [
    { id: 'drums', role: 'drums' }, { id: 'melody-2', role: 'melody' },
    { id: 'bass', role: 'bass' }, { id: 'melody-1', role: 'melody' },
  ] });
  ui.setSectionSelection('a');
  for (const sectionId of [null, 'b']) {
    const kind = sectionId ? 'section-track' : 'global-track';
    const scope = sectionId ? { sectionId } : {};
    if (sectionId) ui.selectSectionTrack(sectionId, 'melody-2');
    else ui.selectTrack('melody-2');
    for (const [direction, trackId] of [[-1, 'melody-2'], [1, 'melody-1'], [1, 'bass'],
      [1, 'drums'], [1, 'drums'], [-1, 'bass'], [-1, 'melody-1']]) {
      ui.moveSettingsSelection(direction);
      assert.deepEqual(ui.settingsTarget(), { kind, ...scope, trackId });
      assert.equal(ui.selectedTrackId(), trackId);
    }
    if (sectionId) ui.selectCell(sectionId, 'melody');
    else ui.selectRole('melody');
    for (const [direction, role] of [[1, 'chords'], [1, 'arpeggio'], [-1, 'chords']]) {
      ui.moveSettingsSelection(direction);
      assert.deepEqual(ui.settingsTarget(), { kind: sectionId ? 'section-role' : 'global-role', ...scope, role });
    }
  }
  ui.selectArrangement();
  ui.moveSettingsSelection(1);
  assert.deepEqual(ui.settingsTarget(), { kind: 'arrangement' });
  ui.setSectionSelection('a');
  ui.moveSettingsSelection(-1);
  assert.deepEqual(ui.settingsTarget(), { kind: 'section', sectionId: 'a' });
  assert.deepEqual(ui.selectedSectionIds(), ['a']);
});

test('keyboard seeking uses section grid boundaries or measure starts in the edited section', () => {
  const { workspace, project } = fixture();
  project.set({ ...project(), arrangement: [
    { id: 'intro', measures: 1, customDurations: [2.5] },
    { id: 'edited', measures: 4, customDurations: [1.5, 2.75, 4, 3] },
    { id: 'outro', measures: 1, customDurations: [3] },
  ] });
  const timeline = workspace.timeline();
  workspace.timeline = () => ({ ...timeline, soundingBounds: { startBeat: -2, endBeat: 23 } });
  let position = -1;
  workspace.playback = { beat: () => position, seek: (_project, beat) => { position = beat; } };
  const step = (direction, expected) => {
    workspace.seekAdjacentBoundary(direction);
    assert.equal(position, expected);
  };
  step(1, 0);
  step(1, 2.5);
  step(1, 13.75);
  step(1, 16.75);
  step(1, 16.75);
  position = 21;
  step(-1, 16.75);
  step(-1, 13.75);
  workspace.editing.set(true);
  workspace.editSectionId.set('edited');
  step(-1, 10.75);
  step(1, 10.75);
  step(-1, 6.75);
  step(-1, 4);
  step(-1, 2.5);
  step(-1, 2.5);
  position = 4 - 1e-9;
  step(1, 6.75);
});

test('role heading selects a role, then toggles its settings without changing selection', () => {
  const { workspace, flushEffects } = fixture();
  workspace.selectRoleHeading('bass'); flushEffects();
  assert.equal(workspace.isGroupCollapsed('bass'), false);
  workspace.selectRoleHeading('bass');
  assert.equal(workspace.isGroupCollapsed('bass'), true);
  assert.equal(workspace.selectedRole(), 'bass');
  workspace.selectRoleHeading('bass');
  assert.equal(workspace.isGroupCollapsed('bass'), false);
  workspace.editing.set(true);
  workspace.selectRoleHeading('bass');
  assert.equal(workspace.isGroupCollapsed('bass'), false);
});

test('seeking preserves every inspector scope and the selected independent drum track', () => {
  const { workspace, ui, project } = fixture();
  project.set({ ...project(), tracks: [...project().tracks,
    { id: 'kick', role: 'drums' }, { id: 'snare', role: 'drums' }] });
  const seeks = [];
  workspace.playback.seek = (project, beat) => seeks.push(beat);
  for (const select of [
    () => ui.selectTrack('snare'), () => ui.selectRole('drums'),
    () => ui.selectSectionTrack('b', 'snare'), () => ui.selectCell('b', 'drums'),
    () => ui.setSectionSelection('b'), () => ui.selectArrangement(),
  ]) {
    select();
    const selection = ui.captureSettingsSelection();
    const sections = ui.selectedSectionIds();
    workspace.seek(13);
    assert.deepEqual(ui.captureSettingsSelection(), selection);
    assert.deepEqual(ui.selectedSectionIds(), sections);
  }
  assert.deepEqual(seeks, [13, 13, 13, 13, 13, 13]);
});

test('note removal targets independent track and stored section ownership without changing inspector selection', () => {
  const { workspace, ui } = fixture();
  const calls = [];
  workspace.projects.clearTrackPresence = (...args) => calls.push(args);
  workspace.removeTrack = id => calls.push(['delete', id]);
  ui.selectCell('a', 'bass');
  const before = ui.captureSettingsSelection();
  const note = { part: 'track-bass-1', sectionId: 'b', startBeat: 7 };
  workspace.removeScoreTrack({ note, scope: 'section' });
  workspace.removeScoreTrack({ note, scope: 'global' });
  workspace.removeScoreTrack({ note, scope: 'track' });
  workspace.removeScoreTrack({ note: { ...note, sectionId: 'missing' }, scope: 'section' });
  assert.deepEqual(calls, [['track-bass-1', 'b'], ['track-bass-1', undefined], ['delete', 'track-bass-1']]);
  assert.deepEqual(ui.captureSettingsSelection(), before);
  workspace.editing.set(true);
  workspace.removeScoreTrack({ note, scope: 'section' });
  assert.equal(calls.length, 3);
});

for (const scenario of [
  { name: 'inherited settings', expected: 'global-track' },
  { name: 'empty overrides', section: { trackPartOverrides: { 'track-bass-1': {} }, rolePartOverrides: { bass: {} } }, expected: 'global-track' },
  { name: 'track overrides', section: { trackPartOverrides: { 'track-bass-1': { swingPercent: 60 } } }, expected: 'section-track' },
  { name: 'role overrides', section: { rolePartOverrides: { bass: { swingPercent: 60 } } }, expected: 'section-track' },
  { name: 'another track override', section: { trackPartOverrides: { other: { swingPercent: 60 } } }, expected: 'global-track' },
  { name: 'section manual phrase with overrides', section: { trackPhrases: { 'track-bass-1': [] }, rolePartOverrides: { bass: { swingPercent: 60 } } }, expected: 'section-track' },
  { name: 'global manual phrase with overrides', track: { editedPhrase: [] }, section: { rolePartOverrides: { bass: { swingPercent: 60 } } }, expected: 'section-track' },
  { name: 'generated section bypasses global manual phrase', track: { editedPhrase: [] }, section: { generatedTrackIds: ['track-bass-1'] }, expected: 'global-track' },
  { name: 'generated section retains its custom settings', track: { editedPhrase: [] }, section: { generatedTrackIds: ['track-bass-1'], rolePartOverrides: { bass: { swingPercent: 60 } } }, expected: 'section-track' },
  { name: 'section manual phrase overrides generated marker', section: { generatedTrackIds: ['track-bass-1'], trackPhrases: { 'track-bass-1': [] } }, expected: 'global-track' },
]) {
  test(`score smart selector follows arrangement indicators: ${scenario.name}`, () => {
    const { workspace, ui, project } = fixture();
    project.set({ ...project(), tracks: project().tracks.map(track => ({ ...track, ...scenario.track })),
      arrangement: project().arrangement.map(section => section.id === 'b' ? { ...section, ...scenario.section } : section) });
    ui.selectCell('a', 'bass');
    const note = { id: 'bass-note', part: 'track-bass-1', startBeat: 8 };
    workspace.selectNoteTrack(note);
      assert.equal(workspace.editing(), false);
      assert.deepEqual(ui.settingsTarget(), scenario.expected === 'section-track'
        ? { kind: 'section-track', sectionId: 'b', trackId: note.part }
        : { kind: 'global-track', trackId: note.part });
      workspace.selectNoteTrack({ ...note, startBeat: 0 });
      assert.equal(workspace.editing(), false, 'manual notes select parameters without opening the editor');
        assert.deepEqual(ui.settingsTarget(), { kind: 'global-track', trackId: note.part });
  });
}

for (const kind of ['global-track', 'global-role', 'section-track', 'section-role', 'section']) {
  test(`closing a score phrase restores the previous ${kind} inspector selection`, () => {
    const { workspace, ui, project } = fixture();
    project.set({ ...project(), tracks: [...project().tracks,
      { id: 'melody', role: 'melody' }, { id: 'kick', role: 'drums' }] });
    ui.selectSection('b');
    ui.selectSection('d', { shiftKey: true });
    if (kind === 'global-track') ui.selectTrack('track-bass-1');
    if (kind === 'global-role') ui.selectRole('bass');
    if (kind === 'section-track') ui.selectSectionTrack('b', 'track-bass-1');
    if (kind === 'section-role') ui.selectCell('b', 'bass');
    const before = ui.captureSettingsSelection();
    const range = workspace.scoreSectionFocus();
    workspace.openNoteEditor({ id: 'melody-note', part: 'melody', startBeat: 10 });
    assert.equal(ui.selectedTrackId(), 'melody');
    assert.equal(workspace.editing(), true);
    assert.equal(workspace.editingNoteId(), 'melody-note');
    assert.equal(workspace.partPanelExpanded(), false);
    workspace.closeEditor();
    assert.deepEqual(ui.captureSettingsSelection(), before);
    assert.equal(workspace.partRole(), 'bass');
    assert.deepEqual(workspace.scoreSectionFocus(), range);
    assert.equal(workspace.editing(), false);
    assert.equal(workspace.editingNoteId(), null);
    assert.equal(workspace.partPanelExpanded(), true);
    // Track changes inside an editor must also restore the original settings target.
    workspace.partPanelExpanded.set(false);
    workspace.openTrackEditor('kick');
    assert.equal(workspace.partPanelExpanded(), false);
    workspace.partPanelExpanded.set(true);
    ui.selectTrack('melody');
    workspace.closeEditor();
    assert.deepEqual(ui.captureSettingsSelection(), before);
    assert.equal(workspace.partPanelExpanded(), false);
    ui.selectTrack('melody');
    workspace.closeEditor();
    assert.equal(ui.selectedTrackId(), 'melody', 'closing twice cannot restore a stale selection');
  });
}

test('closing an editor falls back coherently if the previous track was removed', () => {
  const { workspace, ui, project } = fixture();
  project.set({ ...project(), tracks: [...project().tracks, { id: 'melody', role: 'melody' }] });
  workspace.openTrackEditor('melody');
  project.set({ ...project(), tracks: project().tracks.filter(track => track.id === 'melody') });
  workspace.closeEditor();
  assert.equal(ui.selectedTrackId(), 'melody');
  assert.deepEqual(ui.settingsTarget(), { kind: 'global-track', trackId: 'melody' });
  assert.equal(workspace.partRole(), 'melody');
});

test('Ctrl-click fills intervening sections in either direction', () => {
  const { ui } = fixture();
  ui.selectSection('b');
  ui.selectSection('e', { ctrlKey: true });
  assert.deepEqual(ui.selectedSectionIds(), ['b', 'c', 'd', 'e']);
  ui.selectSection('a', { ctrlKey: true });
  assert.deepEqual(ui.selectedSectionIds(), ['a', 'b', 'c', 'd', 'e']);
});

test('Ctrl-click removing an interior section discards everything to its right', () => {
  const { ui } = fixture();
  ui.selectSection('a');
  ui.selectSection('e', { ctrlKey: true });
  ui.selectSection('c', { ctrlKey: true });
  assert.deepEqual(ui.selectedSectionIds(), ['a', 'b']);
  ui.selectSection('a', { ctrlKey: true });
  assert.deepEqual(ui.selectedSectionIds(), ['b'], 'removing the first endpoint leaves the rest');
  ui.selectSection('b', { ctrlKey: true });
  assert.deepEqual(ui.selectedSectionIds(), []);
});

test('Shift-click expands and shrinks around the original selection anchor', () => {
  const { ui } = fixture();
  ui.selectSection('c');
  ui.selectSection('e', { shiftKey: true });
  assert.deepEqual(ui.selectedSectionIds(), ['c', 'd', 'e']);
  ui.selectSection('b', { shiftKey: true });
  assert.deepEqual(ui.selectedSectionIds(), ['b', 'c']);
  ui.selectSection('d', { shiftKey: true });
  assert.deepEqual(ui.selectedSectionIds(), ['c', 'd']);
});

test('plain click replaces a range and clicking the lone selected section clears it', () => {
  const { ui } = fixture();
  ui.selectSection('a');
  ui.selectSection('c', { ctrlKey: true });
  ui.selectSection('b');
  assert.deepEqual(ui.selectedSectionIds(), ['b']);
  ui.selectSection('b');
  assert.deepEqual(ui.selectedSectionIds(), []);
  assert.equal(ui.selectedSectionId(), null);
  assert.equal(ui.sectionRange(), null);
  ui.selectSection('e', { shiftKey: true });
  assert.deepEqual(ui.selectedSectionIds(), ['e'], 'range selection with no anchor starts a new selection');
  ui.clearSectionSelection();
  assert.deepEqual(ui.selectedSectionIds(), []);
});

test('deletion, reordering, and imports cannot leave stale IDs or a gap', () => {
  const { ui, project } = fixture();
  ui.selectSection('b');
  ui.selectSection('c', { ctrlKey: true });
  const original = project();
  project.set({ ...original, arrangement: [original.arrangement[1], original.arrangement[4], original.arrangement[2]] });
  assert.deepEqual(ui.selectedSectionIds(), ['b', 'e', 'c']);
  project.set({ ...original, arrangement: original.arrangement.filter((section) => section.id !== 'b') });
  assert.deepEqual(ui.selectedSectionIds(), ['c']);
  project.set({ ...original, arrangement: [{ id: 'new', measures: 4 }] });
  assert.deepEqual(ui.selectedSectionIds(), []);
  assert.equal(ui.selectedSectionId(), null);
});

test('workspace score focus follows the selection range or the full arrangement when cleared', () => {
  const { ui, workspace, project } = fixture();
  assert.deepEqual(workspace.scoreSectionFocus(), { fullScore: true });
  workspace.selectOverviewSection('b', 'track-bass-1');
  assert.deepEqual(workspace.scoreSectionFocus(), { startBeat: 8, endBeat: 24 });
  workspace.selectOverviewSection('d', 'track-bass-1', { ctrlKey: true });
  assert.deepEqual(workspace.scoreSectionFocus(), { startBeat: 8, endBeat: 40 });
  project.set({ ...project(), arrangement: project().arrangement.map((section) =>
    section.id === 'b' ? { ...section, measures: 2 } : section) });
  assert.deepEqual(workspace.scoreSectionFocus(), { startBeat: 8, endBeat: 32 }, 'section length edits update the range');
  ui.clearSectionSelection();
  assert.deepEqual(workspace.scoreSectionFocus(), { fullScore: true });
});

test('cell and section-track contexts preserve the header range and score focus', () => {
  const { ui, workspace } = fixture();
  assert.equal(workspace.partPanelLabel(), 'Global part settings');
  workspace.selectRole('bass');
  assert.equal(workspace.partPanelLabel(), 'Global Bass settings');
  ui.selectSection('b');
  assert.equal(workspace.partPanelLabel(), 'Quick access settings');
  ui.selectSection('d', { shiftKey: true });
  const range = workspace.scoreSectionFocus();
  workspace.selectCell('e', 'bass');
  assert.equal(workspace.partPanelLabel(), 'Section Bass settings');
  assert.deepEqual(ui.settingsTarget(), { kind: 'section-role', sectionId: 'e', role: 'bass' });
  assert.deepEqual(ui.selectedSectionIds(), ['b', 'c', 'd']);
  assert.deepEqual(workspace.scoreSectionFocus(), range);
  assert.equal(workspace.selectedSection(), null, 'range must not override the active cell inspector');
  workspace.selectSectionTrack('a', 'track-bass-1');
  assert.equal(workspace.partPanelLabel(), 'Section part settings');
  assert.deepEqual(ui.settingsTarget(), { kind: 'section-track', sectionId: 'a', trackId: 'track-bass-1' });
  assert.deepEqual(workspace.scoreSectionFocus(), range);
  ui.selectSection('c');
  assert.equal(workspace.selectedSection().id, 'c');
  assert.equal(workspace.localPartTarget(), null);
});

test('global selection and cell selection do not create header ranges', () => {
  const { ui, workspace } = fixture();
  workspace.selectCell('b', 'bass');
  assert.deepEqual(ui.selectedSectionIds(), []);
  workspace.selectTrack('track-bass-1');
  assert.deepEqual(ui.settingsTarget(), { kind: 'global-track', trackId: 'track-bass-1' });
  workspace.selectRole('bass');
  assert.deepEqual(ui.settingsTarget(), { kind: 'global-role', role: 'bass' });
  assert.equal(ui.selectedRole(), 'bass');
  ui.clearSelection();
  assert.equal(ui.selectedRole(), null);
  assert.deepEqual(ui.selectedSectionIds(), []);
});

test('invalid or deleted part targets fall back safely without retaining a local scope', () => {
  const { ui, project } = fixture();
  ui.selectSectionTrack('b', 'missing-track');
  assert.equal(ui.settingsTarget().kind, 'global-track');
  ui.selectSectionTrack('b', 'track-bass-1');
  project.set({ ...project(), arrangement: project().arrangement.filter((section) => section.id !== 'b') });
  assert.deepEqual(ui.settingsTarget(), { kind: 'global-track', trackId: 'track-bass-1' });
});

test('score canvas fits an unequal section range and restores full-score zoom on clearing', () => {
  const { load, ui, workspace } = fixture();
  const { ScoreCanvasComponent } = load('features/score/score-canvas.component.ts');
  const score = new ScoreCanvasComponent();
  score.model = { tracks: [], notes: [], sections: [], totalBeats: 48, selectedTrackId: '', hiddenTrackIds: new Set() };
  score.app = { render() {}, canvas: { setAttribute() {} } };
  score.width = 800;
  score.height = 300;
  score.staticGraphics = { clear() {}, rect() { return this; }, fill() { return this; },
    moveTo() { return this; }, lineTo() { return this; }, stroke() { return this; } };
  score.colorClass = class { alpha = 1; toNumber() { return 0; } };
  global.document = { documentElement: {} };
  global.getComputedStyle = () => ({ getPropertyValue: () => '#000000' });
  ui.selectSection('b');
  ui.selectSection('d', { ctrlKey: true });
  score.pendingSectionFocus = workspace.scoreSectionFocus();
  score.drawStatic();
  assert.equal(score.horizontalScale, 48 / 32);
  assert.ok(Math.abs(score.scoreX(8)) < 1e-9);
  assert.ok(Math.abs(score.scoreX(40) - 800) < 1e-9);
  ui.clearSectionSelection();
  score.pendingSectionFocus = workspace.scoreSectionFocus();
  score.drawStatic();
  assert.equal(score.horizontalScale, 1);
  assert.equal(score.horizontalOffset, 0);
  assert.equal(score.scoreX(0), 0);
  assert.equal(score.scoreX(48), 800);
  ui.selectSection('a');
  ui.selectSection('e', { ctrlKey: true });
  score.pendingSectionFocus = workspace.scoreSectionFocus();
  score.drawStatic();
  score.horizontalScale = 5; // Manually zoom while every section is selected.
  score.horizontalOffset = 0.2;
  ui.clearSectionSelection();
  score.pendingSectionFocus = workspace.scoreSectionFocus();
  score.drawStatic();
  assert.equal(score.horizontalScale, 1, 'clearing a full-arrangement selection still refits');
  assert.equal(score.horizontalOffset, 0);
});

test('score time grid progressively reveals subdivisions with at least eight pixels between regular lines', () => {
  const { load } = fixture();
  const { ScoreCanvasComponent } = load('features/score/score-canvas.component.ts');
  const score = new ScoreCanvasComponent();
  score.model = { tracks: [], notes: [], sections: [], totalBeats: 512, selectedTrackId: '', hiddenTrackIds: new Set() };
  score.app = { render() {}, canvas: { setAttribute() {} } };
  score.width = 512;
  score.height = 300;
  const lines = [];
  let start, end, rectangle;
  score.staticGraphics = { clear() { lines.length = 0; },
    rect(x, y, width, height) { rectangle = { x, y, width, height }; return this; },
    // Axis-aligned grid lines now render as filled one-pixel rectangles.
    fill(style) {
      if (rectangle.width === 1) lines.push({ start: [rectangle.x + .5, rectangle.y],
        end: [rectangle.x + .5, rectangle.y + rectangle.height], color: style.color, alpha: style.alpha });
      return this;
    },
    moveTo(x, y) { start = [x, y]; return this; }, lineTo(x, y) { end = [x, y]; return this; },
    stroke(style) { lines.push({ start, end, color: style.color, alpha: style.alpha }); return this; } };
  score.colorClass = class { constructor(value) { this.value = value; } alpha = 1; toNumber() { return this.value; } };
  global.document = { documentElement: {} };
  global.getComputedStyle = () => ({ getPropertyValue: (name) => name });
  const gridLines = () => lines.filter((line) => line.start[0] === line.end[0] && line.color.startsWith('--grid-'));
  let previousAlpha = 0;
  for (const [scale, finest] of [[1, '--grid-measure'], [2, '--grid-measure'], [4, '--grid-beat'],
    [8, '--grid-beat'], [16, '--grid-eighth'], [32, '--grid-step'], [64, '--grid-step']]) {
    score.horizontalScale = scale;
    score.horizontalOffset = scale === 1 ? 0 : 0.137;
    score.drawStatic();
    const grid = gridLines();
    const measureAlpha = grid.find((line) => line.color === '--grid-measure').alpha;
    assert.ok(measureAlpha >= previousAlpha, 'the grid brightens progressively as finer divisions become visible');
    assert.ok(measureAlpha >= 0.22 && measureAlpha <= 1);
    if (scale < 32) assert.ok(measureAlpha < 1, 'coarser grids dim their main divisions');
    else assert.equal(measureAlpha, 1, 'full-detail grid retains its normal brightness');
    previousAlpha = measureAlpha;
    assert.ok(grid.some((line) => line.color === finest), `finest level at scale ${scale}`);
    const allowed = ['--grid-measure', '--grid-beat', '--grid-eighth', '--grid-step'];
    assert.ok(grid.every((line) => allowed.indexOf(line.color) <= allowed.indexOf(finest)));
    for (let index = 1; index < grid.length; index++) {
      assert.ok(grid[index].start[0] - grid[index - 1].start[0] >= 8);
    }
    for (const line of grid) {
      const beat = (line.start[0] - 0.5) / scale + score.horizontalOffset * 512;
      assert.ok(Math.abs(beat * 4 - Math.round(beat * 4)) <= 4 / scale + 1e-7, 'grid stays aligned with musical subdivisions while scrolling');
    }
  }
  score.horizontalScale = 1;
  score.horizontalOffset = 0;
  score.model = { ...score.model, sections: [{ startBeat: 3 }, { startBeat: 17 }] };
  score.drawStatic();
  assert.ok(gridLines().some((line) => line.start[0] === 3.5), 'section boundaries remain visible between coarse bar lines');
  assert.ok(gridLines().some((line) => line.start[0] === 17.5));
  assert.ok(gridLines().every((line) => line.alpha < 1), 'section markers also dim at overview scale');
});
