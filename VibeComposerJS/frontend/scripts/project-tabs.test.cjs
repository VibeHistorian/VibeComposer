const assert = require('node:assert/strict');
const test = require('node:test');
const { fixture, projectData } = require('./support/project-fixture.cjs');

test('first portable rename saves the renamed snapshot with the selected export fields only once', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 0, 1, 7, 5).getTime() });
  const { service, uiPreferences, load } = fixture();
  const writes = [];
  global.window = { go: { main: { App: {
    async SavePortableProject(...args) { writes.push(args); return true; },
  } } } };
  t.after(() => { delete global.window; });
  for (const field of ['date', 'key', 'seed']) uiPreferences.toggleExportNameField(field);
  const id = service.activeProjectTabId();
  service.updateSettings({ tempoBpm: 142 });
  service.renameProjectTab(id, ' ');
  service.renameProjectTab(id, '   Portable Song   ');
  service.renameProjectTab(id, 'Second Name');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(writes.length, 1);
  const [name, filename, json] = writes[0];
  assert.equal(name, 'Portable Song');
  assert.equal(filename, '07-05_142_Portable Song');
  assert.equal(JSON.parse(json).name, name);
  assert.equal(JSON.parse(json).tempoBpm, 142);
  await service.flushPersistence();

  const restored = new (load('core/project/project.service.ts').ProjectService)();
  restored.renameProjectTab(id, 'Untitled vibe');
  restored.renameProjectTab(id, 'After Reload');
  assert.equal(restored.project().name, 'After Reload');
  restored.newEmptyProjectTab();
  const inactive = restored.activeProjectTabId();
  restored.switchProjectTab(id);
  restored.renameProjectTab(inactive, 'Background Song');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(writes.map(([name]) => name), ['Portable Song', 'Background Song']);
  assert.equal(restored.project().name, 'After Reload');
});

test('startup and new empty tabs use the four-bar starter with automatic seed and all tracks present', () => {
  const { service, uiPreferences } = fixture();
  const assertStarter = () => {
    const project = service.project();
    assert.equal(project.seed, '0');
    assert.equal(service.seedInput(), '0');
    assert.equal(project.arrangement.length, 1);
    const [section] = project.arrangement;
    assert.equal(section.type, 'CLIMAX');
    assert.equal(section.measures, 4);
    assert.deepEqual(project.tracks.map(track => track.role).sort(),
      ['arpeggio', 'bass', 'chords', 'drums', 'drums', 'drums', 'melody']);
    assert.deepEqual(section.trackPresence, Object.fromEntries(project.tracks.map(track => [track.id, true])));
    assert.deepEqual(project.tracks.filter(track => track.role === 'drums').map(track => track.generatorSettings.pitch), [36, 38, 42]);
    const chord = project.tracks.find(track => track.role === 'chords').generatorSettings;
    assert.equal(chord.rhythm, 'single');
    assert.equal(chord.patternJoinMode, 'EXPAND');
  };
  assertStarter();
  const chances = service.behaviorSettings().sectionTypeChances;
  uiPreferences.updateProjectBehaviorDefaults({
    sectionTypeChances: { ...chances, CLIMAX: { melody: 0, bass: 0, chords: 0, arpeggio: 0, drums: 0 } },
  });
  service.newEmptyProjectTab();
  assertStarter();
  for (const tab of service.openProjects()) service.removeProjectTab(tab.id);
  assertStarter();
});

test('project tabs isolate edits, undo, redo and automatic seed; checkpoints retain both history directions', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 0, 1, 7, 5).getTime() });
  const { service } = fixture();
  const first = service.activeProjectTabId();
  service.updateSettings({ name: 'Original', tempoBpm: 120 });
  service.updateSettings({ tempoBpm: 140 });
  service.undo();
  const position = service.historyPosition();
  service.updateSettings({ seed: '0' });
  service.checkpointProjectTab();
  const copy = service.activeProjectTabId();
  assert.notEqual(first, copy);
  assert.equal(service.project().name, 'Original (07_05)');
  assert.equal(service.historyPosition(), position);
  assert.equal(service.canRedo(), true);
  assert.equal(service.seedInput(), '0');
  service.redo();
  assert.equal(service.project().tempoBpm, 140);
  service.switchProjectTab(first);
  assert.equal(service.project().tempoBpm, 120);
  assert.equal(service.project().name, 'Original');
  assert.equal(service.canRedo(), true);
  service.updateSettings({ name: 'Changed source' });
  service.switchProjectTab(copy);
  assert.equal(service.project().tempoBpm, 140);
  assert.equal(service.canRedo(), false);
  service.undo();
  assert.equal(service.project().tempoBpm, 120);
});

test('tabs and histories restore, inactive removal preserves active state, and final removal starts fresh', () => {
  const { service, load } = fixture();
  const first = service.activeProjectTabId();
  service.updateSettings({ name: 'Keep me', tempoBpm: 110 });
  service.duplicateProjectTab();
  assert.equal(service.project().name, 'Keep me (copy)');
  const second = service.activeProjectTabId();
  service.updateSettings({ tempoBpm: 150 });
  service.undo();
  service.flushPersistence();
  const restored = new (load('core/project/project.service.ts').ProjectService)();
  assert.deepEqual(restored.openProjects(), service.openProjects());
  assert.equal(restored.activeProjectTabId(), second);
  assert.equal(restored.canRedo(), true);
  restored.redo(); assert.equal(restored.project().tempoBpm, 150);
  restored.switchProjectTab(first); assert.equal(restored.project().name, 'Keep me');
  restored.removeProjectTab(second);
  assert.equal(restored.activeProjectTabId(), first);
  restored.removeProjectTab(first);
  assert.equal(restored.openProjects().length, 1);
  assert.notEqual(restored.activeProjectTabId(), first);
  assert.equal(restored.canUndo(), false);
});

test('opening defaults to new tabs; replace preference persists and rejected loads leave tabs and history intact', () => {
  const { service, uiPreferences, load } = fixture();
  const first = service.activeProjectTabId();
  const json = service.exportProjectJson();
  assert.equal(uiPreferences.replaceCurrentProjectTab(), false);
  assert.equal(service.importProjectJson(json), true);
  assert.equal(service.openProjects().length, 2);
  assert.notEqual(service.activeProjectTabId(), first);
  assert.equal(service.canUndo(), false);
  uiPreferences.setReplaceCurrentProjectTab(true);
  assert.equal(new (load('core/ui/ui-preferences.service.ts').UiPreferencesService)().replaceCurrentProjectTab(), true);
  const second = service.activeProjectTabId();
  service.updateSettings({ name: 'Before replacement' });
  assert.equal(service.importProjectJson(json), true);
  assert.equal(service.openProjects().length, 2);
  assert.equal(service.activeProjectTabId(), second);
  assert.equal(service.canUndo(), false);
  const before = JSON.stringify(service.openProjects());
  const warn = console.warn; console.warn = () => {};
  try { assert.equal(service.importProjectJson('{}'), false); } finally { console.warn = warn; }
  assert.equal(JSON.stringify(service.openProjects()), before);
  assert.equal(service.canUndo(), false);
});

test('tab renames commit once, retain selection, isolate history and persist inactive names', () => {
  const { service, load } = fixture();
  const first = service.activeProjectTabId();
  const oldName = service.project().name;
  service.duplicateProjectTab();
  const second = service.activeProjectTabId();
  const activeHistory = service.historyPosition();
  service.renameProjectTab(first, '  Renamed source  ');
  assert.equal(service.activeProjectTabId(), second);
  assert.equal(service.historyPosition(), activeHistory);
  assert.equal(service.projectForTab(first).name, 'Renamed source');
  service.flushPersistence();
  const restored = new (load('core/project/project.service.ts').ProjectService)();
  assert.equal(restored.projectForTab(first).name, 'Renamed source');
  service.switchProjectTab(first);
  assert.equal(service.project().name, 'Renamed source');
  service.undo(); assert.equal(service.project().name, oldName);
  service.redo(); assert.equal(service.project().name, 'Renamed source');
  const position = service.historyPosition();
  service.renameProjectTab(first, 'Renamed source');
  assert.equal(service.historyPosition(), position);
  service.renameProjectTab(first, ' ');
  assert.equal(service.project().name, 'Untitled vibe');
  service.undo(); assert.equal(service.project().name, 'Renamed source');
});

test('new-project defaults are copied once and project settings follow tabs, history and imports', async () => {
  const { service, uiPreferences, load } = fixture();
  const first = service.activeProjectTabId(), original = service.exportProjectJson();
  const history = service.historyPosition();
  const chances = service.behaviorSettings().sectionTypeChances;
  assert.equal(service.behaviorSettings().normalizeInstrumentLoudness, true);
  assert.equal(uiPreferences.preferences().normalizeInstrumentLoudness, true);
  assert.equal(service.behaviorSettings().composeBpmMax, 120);
  assert.equal(service.behaviorSettings().generateArrangementVariations, true);
  assert.equal(service.behaviorSettings().rerollPresenceWithVariations, true);
  assert.equal(service.project().harmonySettings.progressiveVoicing, true);
  const sectionTypeChances = { ...chances, INTRO: { ...chances.INTRO, melody: 90 } };
  uiPreferences.updateProjectBehaviorDefaults({ composeBpmMin: 120, composeBpmMax: 120, sectionTypeChances, drumMapping: 'chromatic',
    normalizeInstrumentLoudness: false });
  uiPreferences.updateProjectSoundDefaults({ harmonySettings: { generation: 'FIFTHS' }, melodyGlobal: { contextualMelody: false },
    humanization: { timingBeats: .05, durationBeats: 0 }, midiPadding: { drums: 3 } });
  assert.equal(service.exportProjectJson(), original);
  assert.equal(service.historyPosition(), history);

  service.newEmptyProjectTab();
  const second = service.activeProjectTabId(), created = service.exportProjectJson();
  assert.equal(service.project().harmonySettings.generation, 'FIFTHS');
  assert.equal(service.project().melodyGlobal.contextualMelody, false);
  assert.equal(service.project().humanization.timingBeats, .05);
  assert.equal(service.project().midiPadding.drums, 3);
  assert.equal(service.behaviorSettings().composeBpmMin, 120);
  assert.equal(service.behaviorSettings().sectionTypeChances.INTRO.melody, 90);
  assert.equal(service.behaviorSettings().drumMapping, 'chromatic');
  assert.equal(service.behaviorSettings().normalizeInstrumentLoudness, false);
  assert.equal(service.canUndo(), false);
  service.updateProjectBehavior({ normalizeInstrumentLoudness: true });
  assert.equal(service.behaviorSettings().normalizeInstrumentLoudness, true);
  service.undo(); assert.equal(service.exportProjectJson(), created);

  service.updateProjectBehavior({ composeBpmMin: 121 });
  assert.equal(service.exportProjectJson(), created, 'invalid bounds leave the project untouched');
  service.updateProjectBehavior({ composeBpmMin: 75, composeBpmMax: 75 });
  assert.equal(service.historyPosition(), 1);
  service.undo(); assert.equal(service.exportProjectJson(), created);
  service.redo(); assert.equal(service.behaviorSettings().composeBpmMax, 75);
  const edited = service.exportProjectJson();
  uiPreferences.updateProjectSoundDefaults({ harmonySettings: { generation: 'MODAL' } });
  assert.equal(service.project().harmonySettings.generation, 'FIFTHS');
  assert.equal(uiPreferences.preferences().composeBpmMin, 120);
  service.switchProjectTab(first);
  assert.equal(service.exportProjectJson(), original);
  assert.equal(service.behaviorSettings().composeBpmMin, 60);

  await service.flushPersistence();
  const restored = new (load('core/project/project.service.ts').ProjectService)();
  assert.deepEqual(projectData(restored.exportProjectJson()), projectData(original));
  restored.switchProjectTab(second);
  assert.equal(restored.behaviorSettings().normalizeInstrumentLoudness, false);
  assert.deepEqual(projectData(restored.exportProjectJson()), projectData(edited));
  assert.equal(restored.importProjectJson(edited), true);
  assert.equal(restored.behaviorSettings().composeBpmMin, 75);
  assert.equal(restored.project().harmonySettings.generation, 'FIFTHS');
  assert.equal(restored.importProjectJson(original), true);
  assert.equal(restored.behaviorSettings().normalizeInstrumentLoudness, true);
  assert.equal(restored.behaviorSettings().composeBpmMin, 60);
  const { DEFAULT_HARMONY_SETTINGS } = load('core/music/harmony-voicing.ts');
  assert.equal(restored.project().harmonySettings?.generation ?? DEFAULT_HARMONY_SETTINGS.generation, 'RANDOM');
});

test('a restored pre-split workspace retains its former generation preferences', async () => {
  const { service, uiPreferences, workspaceStorage, stored, load } = fixture();
  service.updateSettings({ name: 'Existing project' });
  await service.flushPersistence();
  delete workspaceStorage.saved.projectSettingsVersion;
  for (const tab of workspaceStorage.saved.tabs) {
    for (const project of [tab.project, ...tab.past, ...tab.future]) delete project.behaviorSettings;
  }
  stored.delete('vibecomposer.project.v12');
  uiPreferences.updateProjectBehaviorDefaults({ accompanimentFitting: false, drumRerollMode: 'legacy', normalizeInstrumentLoudness: false });
  const restored = new (load('core/project/project.service.ts').ProjectService)();
  assert.equal(restored.project().name, 'Existing project');
  assert.equal(restored.behaviorSettings().drumRerollMode, 'legacy');
  assert.equal(restored.behaviorSettings().accompanimentFitting, false);
  assert.equal(restored.behaviorSettings().normalizeInstrumentLoudness, true);
  restored.undo();
  assert.equal(restored.behaviorSettings().drumRerollMode, 'legacy');
  await restored.flushPersistence();
  uiPreferences.updateProjectBehaviorDefaults({ drumRerollMode: 'kit' });
  const reopened = new (load('core/project/project.service.ts').ProjectService)();
  assert.equal(reopened.behaviorSettings().drumRerollMode, 'legacy');
});
