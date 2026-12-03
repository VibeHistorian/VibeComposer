const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { multiSectionProject } = require('./multi-section-project.cjs');

// Cache immutable compiled text only. Evaluated exports, signals, services and storage
// belong to each fixture, including modules monkey-patched by individual tests.
const compiledModules = new Map();

function fixture({ compactHistory = false, dialogData = null, reactivity, contextualMelody, initialProject } = {}) {
  const cache = new Map();
  const effects = [];
  // Tests that exercise effect-driven behavior flush callbacks after changing state.
  const flushEffects = () => { for (const callback of effects) callback(); };
  const signal = reactivity?.signal ?? ((value) => {
    const read = () => value;
    read.set = (next) => { value = next; };
    read.update = updater => { value = updater(value); };
    read.asReadonly = () => read;
    return read;
  });
  const input = (value) => signal(value);
  input.required = () => signal(undefined);
  const linkedSignal = definition => {
    const source = typeof definition === 'function' ? definition : definition.source;
    const compute = typeof definition === 'function' ? value => value : definition.computation;
    let previous = source(), current = compute(previous);
    const read = () => {
      const next = source();
      if (!Object.is(next, previous)) { previous = next; current = compute(next); }
      return current;
    };
    read.set = next => { read(); current = next; };
    return read;
  };
  let service, ui, uiPreferences, clipboard, trackPresets;
  const fallback = {};
  const angular = { Injectable: () => (type) => type, Component: () => (type) => type, Directive: () => (type) => type,
    HostListener: () => () => {}, Injector: class Injector {}, afterNextRender: () => {}, Input: () => () => {}, Output: () => () => {}, EventEmitter: class { values = []; emit(value) { this.values.push(value); } },
    signal, linkedSignal, afterRenderEffect: () => {}, computed: reactivity?.computed ?? ((read) => read), effect: callback => { effects.push(callback); }, untracked: read => read(), input, model: input,
    resource: () => ({ hasValue: () => false, value: () => undefined }),
    output: () => ({ values: [], emit(value) { this.values.push(value); } }), ElementRef: class ElementRef {}, ChangeDetectorRef: class ChangeDetectorRef {}, ChangeDetectionStrategy: { OnPush: 0 },
    viewChild: Object.assign(() => () => undefined, { required: () => () => undefined }),
    inject: (type) => type === 'sequencer-data' ? dialogData ?? { scope: { kind: 'global-track', trackId: 'track-chords-1' }, role: 'chords', melodyHits: 16 } : type?.name === 'ProjectService' ? service : type?.name === 'WorkspaceUiService' ? ui
      : type?.name === 'WorkspaceStorage' ? workspaceStorage
      : type?.name === 'SettingsStorage' ? settingsStorage
      : type?.name === 'TrackPresetStorage' ? trackPresets
      : type?.name === 'ContextClipboardService' ? clipboard
      : type?.name === 'AudioPlaybackService' ? { setPhrasePreview() {}, updateMasterVolume() {}, updateTrackVolume() {}, syncTrackVolumes() {} } : type?.name === 'MidiOutputService' ? { drumMapping: () => 'general-midi', drumLabel: pitch => load('core/music/drum-instruments.ts').drumInstrumentLabel(pitch, 'general-midi') }
      : type?.name === 'ChangeDetectorRef' ? { detectChanges() {} }
      : type?.name === 'Combobox' ? { expanded: signal(false), disabled: signal(false) }
      : type?.name === 'UiPreferencesService' ? uiPreferences : fallback,
  };
  const root = path.join(__dirname, '../../src/app');
  function load(file) {
    const absolute = path.resolve(root, file);
    if (absolute.endsWith('tooltip.directive.ts')) return {};
    // Workspace state is real; child rendering components are covered by the Angular build and overview tests.
    if (absolute.endsWith('.component.ts') && !['workspace-canvas.component.ts', 'transport-dock.component.ts', 'score-canvas.component.ts', 'edit-workspace.component.ts', 'mix-buttons.component.ts', 'part-settings-editor.component.ts', 'pattern-sequencer.component.ts', 'durations-dialog.component.ts', 'compact-knob.component.ts', 'select.component.ts', 'melody-global-settings.component.ts', 'section-context-editor.component.ts', 'arrangement-variations-dialog.component.ts', 'chordlet-editor.component.ts']
      .some((name) => absolute.endsWith(name)) && !absolute.endsWith('numeric-sequence-dialog.component.ts')) return {};
    if (cache.has(absolute)) return cache.get(absolute).exports;
    const module = { exports: {} };
    cache.set(absolute, module);
    let compiled = compiledModules.get(absolute);
    if (compiled === undefined) {
      compiled = ts.transpileModule(fs.readFileSync(absolute, 'utf8'), { compilerOptions: {
        target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, experimentalDecorators: true,
      } }).outputText;
      compiledModules.set(absolute, compiled);
    }
    new Function('require', 'module', 'exports', compiled)((name) => name === '@angular/core' ? angular
      : name === '@angular/cdk/menu' ? { CdkMenuModule: class {} }
      : name === '@angular/cdk/dialog' ? { Dialog: class Dialog {}, DialogModule: class {}, DialogRef: class {}, DIALOG_DATA: 'sequencer-data' }
      : name === '@angular/common' ? { TitleCasePipe: class {} }
      : name === '@angular/aria/combobox' ? { Combobox: class Combobox {}, ComboboxPopup: class {}, ComboboxWidget: class {} }
      : name === '@angular/aria/listbox' ? { Listbox: class {}, Option: class {} }
      : name === '@angular/cdk/overlay' ? { CdkConnectedOverlay: class {} }
      : name === '@angular/cdk/scrolling' ? { CdkScrollable: class {} }
      : name.startsWith('.') ? load(path.resolve(path.dirname(absolute), name + '.ts')) : require(name), module, module.exports);
    return module.exports;
  }
  const stored = new Map();
  global.sessionStorage = { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) };
  const uiStored = new Map();
  const localStored = new Map();
  global.localStorage = { getItem: key => localStored.get(key) ?? null, setItem: (key, value) => localStored.set(key, value) };
  const settingsStorage = {
    read(key) { return uiStored.has(key) ? JSON.parse(uiStored.get(key)) : undefined; },
    async write(key, value) { uiStored.set(key, JSON.stringify(value)); },
  };
  const workspaceStorage = {
    saved: undefined,
    takeInitialWorkspace() { return structuredClone(this.saved); },
    snapshotKey() { return undefined; },
    async write(workspace) { this.saved = structuredClone(workspace); },
  };
  // Persistence uses a fixture-owned clock and lifecycle, never timers that can
  // write into a later fixture's browser-storage stand-ins.
  let persistenceTime = 0, nextTimer = 0;
  const persistenceTimers = new Map();
  const persistencePage = new EventTarget(), persistenceDocument = new EventTarget();
  persistenceDocument.visibilityState = 'visible';
  const persistenceEnvironment = {
    setTimeout: (callback, delay) => { const id = ++nextTimer; persistenceTimers.set(id, { callback, time: persistenceTime + delay }); return id; },
    clearTimeout: id => persistenceTimers.delete(id), page: persistencePage, document: persistenceDocument,
  };
  const advancePersistence = milliseconds => {
    const end = persistenceTime + milliseconds;
    for (;;) {
      const next = [...persistenceTimers].sort((a, b) => a[1].time - b[1].time)[0];
      if (!next || next[1].time > end) break;
      persistenceTime = next[1].time; persistenceTimers.delete(next[0]); next[1].callback();
    }
    persistenceTime = end;
  };
  const persistenceModule = load('core/project/project-persistence.ts');
  const ProjectPersistence = persistenceModule.ProjectPersistence;
  persistenceModule.ProjectPersistence = class extends ProjectPersistence {
    constructor(write) { super(write, persistenceEnvironment); }
  };
  uiPreferences = new (load('core/ui/ui-preferences.service.ts').UiPreferencesService)();
  trackPresets = new (load('core/ui/track-preset-storage.ts').TrackPresetStorage)();
  clipboard = new (load('core/ui/context-clipboard.service.ts').ContextClipboardService)();
  const { ProjectService } = load('core/project/project.service.ts');
  if (initialProject) stored.set('vibecomposer.project.v12', JSON.stringify(initialProject));
  service = new ProjectService();
  if (initialProject) stored.delete('vibecomposer.project.v12');
  if (contextualMelody !== undefined) service.state.set({ ...service.project(), melodyGlobal: { contextualMelody } });
  // Most workflows assert one undo entry per edit; compact-history tests use the app default.
  if (!compactHistory) service.toggleCompactHistory();
  const { WorkspaceUiService } = load('core/ui/workspace-ui.service.ts');
  ui = new WorkspaceUiService();
  const { WorkspaceCanvasComponent } = load('features/workspace/workspace-canvas.component.ts');
  const workspace = new WorkspaceCanvasComponent();
  const phrase = load('core/music/phrase.ts');
  const settings = load('core/music/part-settings.ts');
  const midi = load('core/music/midi-export.ts');
  return { service, ui, workspace, phrase, settings, midi, stored, load, uiPreferences, uiStored, workspaceStorage, flushEffects,
    advancePersistence, persistencePage, persistenceDocument, persistenceTimers };
}

function projectData(json) {
  const project = JSON.parse(json);
  for (const section of project.arrangement) {
    section.rolePartOverrides ??= {};
    section.trackPartOverrides ??= {};
  }
  return project;
}

// Rendering fixtures can seed parameter combinations without invoking generation or history.
function setGeneratorSettings(service, role, patch) {
  service.state.update(project => ({ ...project, tracks: project.tracks.map(track => track.role === role
    ? { ...track, generatorSettings: { ...track.generatorSettings, ...patch } } : track) }));
}

function multiSectionFixture(options) {
  return fixture({ ...options, initialProject: multiSectionProject() });
}

module.exports = { fixture, multiSectionFixture, projectData, setGeneratorSettings };
