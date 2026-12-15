import { transferManualParameters } from '../music/manual-phrase-processing';
import { followHarmonyMode } from '../music/harmony-mode';
import { isDrumPitch, MAX_DRUM_SOUNDS } from '../music/drum-instruments';
import { projectDrumPitches, reconcileDrumKit } from './project-drum-kit';
import { ACCOMPANIMENT_ROLES, accompanimentSectionPatch, accompanimentTargets, planAccompanimentReroll } from './project-accompaniment-reroll';
import { drumKitSectionPatch, rerollDrumKit, type DrumKitRerollScope } from './project-drum-reroll';
import { copyArrangementPhrase, type ArrangementPhraseCopy } from './arrangement-phrase-copy';
import { samePhraseInputs, sameProjectExceptVolume } from '../music/phrase-inputs';
import type { TrackDuplicationOptions } from './track-duplication';
import * as arrangementCommands from './project-arrangement-commands';
import { fitVariationCapacity } from './arrangement-variation-capacity';
import { DEFAULT_VARIATION_POLICY, pruneVariations, validVariationPolicy } from '../music/arrangement-variations';
import type { VariationPolicy } from '../music/arrangement-variation.model';
import type { VariationDraft, VariationDraftOptions } from './arrangement-variation-draft';
import { loadSectionRolePreset, loadTrackPreset } from './track-presets';
import { assignTrackMidiChannel, reassignTrackMidiChannels, type MidiChannelAssignmentMode } from './track-midi-channel';
import { decodeMelody, decodeBass, decodeChords, decodeArpeggio, decodeDrums } from './project-part-decoder';
import { isPhrase, isPhraseRangeEdits } from './project-track-decoder';
import { appendPhraseRangeEdit, hasManualPhrase, type PhraseRangeEdit } from '../music/phrase-range-edit';
import { appendPhraseGlideEdit, type PhraseGlideEdit } from '../music/phrase-glides';
import { decodePhraseGlideEdits } from './project-glide-decoder';
import { validTrackVoicing, type TrackVoicing } from '../music/track-voicing';
import { decodeProject, isProject, validateMelodyGrids } from './project-codec';
import { formatProjectJson } from './project-json';
import { exportFilename } from './export-filename';
import { savePortableProjectFile } from '../wails/wails-api';
import { encodeProjectStorage } from './project-storage';
import { MAX_LOCAL_PHRASE_END_BEAT, MAX_SECTION_MEASURES, MAX_TRACK_NAME_LENGTH } from './project-limits';
import { ProjectPersistence } from './project-persistence';
import { WorkspaceStorage } from './workspace-storage';
import { copyDefaultProject, DEFAULT_DRUM_SETTINGS, DEFAULT_PROJECT, DEFAULT_TRACKS } from './project-defaults';
import { projectLoadIssues } from './project-load-diagnostics';
import { UiPreferencesService } from '../ui/ui-preferences.service';
import { isScaleMode, SEVEN_NOTE_MODES } from '../music/scales';
import { followManualPhraseMode } from '../music/manual-phrase-mode';
import { normalizeVolumePercent, validVolumePercent } from '../audio/mix-values';
import { validInstrumentToneValue, type InstrumentToneKey } from '../audio/instrument-tone';
import { computed, inject, Injectable, signal } from '@angular/core';
import { historyContent, preserveAudition, projectDiff } from './project-history';
import { BASE_KEY, MAX_PROGRESSION_CHORDS, getDiatonicChords, progressionChords, validProgressionChords, type ProgressionChord } from '../music/harmony';
import { generateTrackPresence } from '../music/arrangement-generator';
import type { ArpeggioSettings, BassSettings, ChordSettings, DrumSettings, PartSettingsPatch, MelodySettings, MelodyGlobalSettings } from '../music/part-settings.model';
import type { AccompanimentRole, AccompanimentTrack } from '../music/accompaniment-pattern';
import { type ArrangedPart, ARRANGED_PARTS } from '../music/part-role';
import type { ArrangementSection, SectionType, SectionMusicalContext } from './arrangement.model';
import { clearInstrumentTone, type CompositionTrack, type MixChannelSettings } from './track.model';
import type { PhraseNote } from '../music/phrase-note';
import type { PartSettingsScope, LocalPartSettingsScope, PartWorkflowResult } from './part-settings-scope';
import type { InstrumentGenerationPolicy, ArpeggioGenerationPolicy, TrackGenerationPolicyPatch } from '../music/generation-policy.model';
import type { CompositionProject } from './project.model';
import { DEFAULT_SECTION_TYPE_CHANCES } from './section-type-chances';
import { decodeProjectBehavior, projectBehaviorOverrides, resolveProjectBehavior, type ProjectBehaviorSettings } from './project-settings';
import { validPitchGlideRanges } from '../music/pitch-glide-range';
import { copyPartSettings, decodePartPatch, preserveLockedPartSettings, resolvePartTrack, sectionTrackSettingsDifferences, settingsValues, partPatchesEqual, partValuesEqual, type PartSettingValue, PART_CONTROLS, MANUAL_PARAMETER_TARGETS } from '../music/part-settings';
import { JavaRandom } from '../music/java-random';
import { DRUM_HIT_MULTIPLIERS, multiplyDrumHits } from '../music/drum-hit-multiplier';
import { chooseMelodyTargets, forceMelodyOutline } from '../music/melody-targets';
import { decodeMelodyGlobal } from '../music/melody-global-settings';
import { decodeHarmonySettings, DEFAULT_HARMONY_SETTINGS, type HarmonySettings } from '../music/harmony-voicing';
import { generateHarmony, type ProgressionRoots } from '../music/contextual-harmony';
import { progressionRerollDurations, rollProgression, rollProgressionChoices } from './project-progression-reroll';
import { contextualRange } from '../music/contextual-randomizer';
import { DEFAULT_MELODY_GLOBAL } from '../music/melody-global-settings';
import { DEFAULT_TRACK_POLICIES, chooseMelodyPattern, decodeTrackGenerationPolicy, rerollRoleSettings } from '../music/track-generation';
import { DEFAULT_INSTRUMENT_POLICIES, decodeInstrumentPolicy, rerollInstruments } from '../music/instrument-generation';
import { sameBeatDuration, sectionDegrees, sectionDurationBeats, sectionProject, sectionValuesEqual, validSectionHarmony } from '../music/section-context';
import type { HarmonySlot, SectionHarmonyState } from '../music/section-harmony-slots';
import { baseGenerationHarmony } from '../music/project-harmony';
import { layOutTrackPhrase, phraseForTrack, resolvedTrackPhrase } from '../music/phrase';

const STORAGE_KEY = 'vibecomposer.project.v12';
type ProjectOpenDestination = 'preference' | 'new-tab' | 'replace';
interface ProjectTab {
  readonly id: string;
  readonly project: CompositionProject;
  readonly past: readonly CompositionProject[];
  readonly future: readonly CompositionProject[];
  readonly automaticSeed: boolean;
  readonly portableSaved?: true;
}
interface SessionRecovery {
  readonly tabId: string;
  readonly automaticSeed: boolean;
  readonly portableSaved?: true;
  readonly projectSettingsVersion?: number;
  readonly workspaceRevision: string | null;
  readonly pendingWorkspaceRevisions?: readonly string[];
  readonly pastSnapshotKeys?: readonly (string | null)[];
  readonly futureSnapshotKeys?: readonly (string | null)[];
}
const MAX_HISTORY = 100;
const COMPACT_HISTORY_WINDOW_MS = 1000;
const PROJECT_SETTINGS_VERSION = 1;
type EncodedSnapshot = ReturnType<typeof encodeProjectStorage>;

function restoreHistory(value: unknown, decode: (snapshot: unknown) => CompositionProject | undefined) {
  const stack: CompositionProject[] = [];
  if (!Array.isArray(value)) return { stack, damaged: value !== undefined };
  // Both stacks store the nearest state at the end. Keep only the states
  // reachable from the current project without crossing a corrupt entry.
  const length = Math.min(value.length, MAX_HISTORY);
  for (let offset = 1; offset <= length; offset++) {
    const project = decode(value[value.length - offset]);
    if (!project) return { stack: stack.reverse(), damaged: true };
    stack.push(project);
  }
  return { stack: stack.reverse(), damaged: false };
}

@Injectable({ providedIn: 'root' })
export class ProjectService {
  private readonly workspaceStorage = inject(WorkspaceStorage);
  private readonly uiPreferences = inject(UiPreferencesService);
  private restoredSession = false;
  private sessionRecovery?: SessionRecovery;
  private workspaceRevision: string | null = null;
  private readonly pendingWorkspaceRevisions = new Set<string>();
  private latestWorkspaceRevision?: string;
  private latestWrite?: Promise<void>;
  private readonly encodedSnapshots = new WeakMap<CompositionProject, EncodedSnapshot>();
  private readonly restoredSnapshots = new WeakMap<CompositionProject, EncodedSnapshot>();
  /** Captured before the initial workspace is persisted; hosted defaults must not replace restored work. */
  readonly hasSavedWorkspace: boolean;
  private readonly state = signal<CompositionProject>(this.loadProject());
  private readonly past: CompositionProject[] = [];
  private readonly future: CompositionProject[] = [];
  private readonly phraseHistoryBoundary = signal<{ pastLength: number; futureLength: number } | null>(null);
  private lastControlEdit: { key: string; time: number } | null = null;
  private readonly historyRevision = signal(0);

  readonly project = this.state.asReadonly();
  readonly behaviorSettings = computed(() => resolveProjectBehavior(this.project()));
  readonly projectWithoutVolumeChanges = computed(this.project, { equal: sameProjectExceptVolume });
  private readonly generationFailure = signal<string | null>(null);
  readonly generationError = this.generationFailure.asReadonly();
  dismissGenerationError(): void { this.generationFailure.set(null); }
  private readonly persistenceFailure = signal<string | null>(null);
  readonly persistenceError = this.persistenceFailure.asReadonly();
  private readonly historyRecovery = signal<string | null>(null);
  readonly historyRecoveryWarning = this.historyRecovery.asReadonly();
  dismissHistoryRecoveryWarning(): void { this.historyRecovery.set(null); }
  private readonly automaticSeed = signal(BigInt(this.state().seed) === 0n);
  readonly seedInput = computed(() => this.automaticSeed() ? '0' : this.project().seed);
  readonly phraseHistoryActive = computed(() => this.phraseHistoryBoundary() !== null);
  readonly canUndo = computed(() => this.historyPosition() > (this.phraseHistoryBoundary()?.pastLength ?? 0));
  readonly canRedo = computed(() => {
    this.historyRevision();
    return this.future.length > (this.phraseHistoryBoundary()?.futureLength ?? 0);
  });
  readonly compactHistory = this.uiPreferences.compactHistory;
  readonly historyPosition = computed(() => { this.historyRevision(); return this.past.length; });
  readonly historyEntries = computed(() => {
    this.historyRevision();
    const states = [...this.past, this.state(), ...[...this.future].reverse()];
    return states.map((state, index) => ({ index,
      changes: index === 0 ? ['Starting point of retained history'] : projectDiff(states[index - 1], state),
    }));
  });

  private readonly tabs = signal<readonly ProjectTab[]>([]);
  private readonly portableSaves = new Map<string, Promise<boolean>>();
  readonly activeProjectTabId = signal('');
  readonly projectActivation = signal(0);
  readonly openProjects = computed(() => this.tabs().map(tab => ({ id: tab.id,
    name: tab.id === this.activeProjectTabId() ? this.project().name : tab.project.name })));
  private readonly persistence = new ProjectPersistence(() => { this.latestWrite = this.writeWorkspace(); });

  /** Flush before an explicit host shutdown; browser lifecycle events also flush pending saves. */
  flushPersistence(): Promise<void> {
    this.persistence.flush();
    return this.latestWrite ?? Promise.resolve();
  }

  ngOnDestroy(): void { this.persistence.destroy(); }

  constructor() {
    const restored: ProjectTab[] = [];
    const recoverySnapshots = new Map<string, CompositionProject>();
    let shortenedHistories = 0;
    let active = '';
    try {
      const data = this.workspaceStorage.takeInitialWorkspace() as {
        tabs?: unknown; revision?: unknown; activeId?: unknown; projectSettingsVersion?: unknown;
      } | null;
      if (Array.isArray(data?.tabs)) {
        this.workspaceRevision = typeof data.revision === 'string' ? data.revision : null;
        const applyLegacySettings = data.projectSettingsVersion === undefined;
        const decode = (value: unknown) => {
          const key = this.workspaceStorage.snapshotKey(value);
          const cached = key && recoverySnapshots.get(key);
          if (cached) return cached;
          let project: CompositionProject | undefined;
          try { project = this.decodeStoredProject(value, applyLegacySettings); }
          catch { return undefined; }
          if (project && key) {
            recoverySnapshots.set(key, project);
            const stored = value as EncodedSnapshot;
            if (data.projectSettingsVersion === PROJECT_SETTINGS_VERSION && stored.schemaVersion === project.schemaVersion) {
              this.restoredSnapshots.set(project, stored);
            }
          }
          return project;
        };
        const ids = new Set<string>();
        for (const tab of data.tabs) {
          if (!tab || typeof tab !== 'object' || typeof tab.id !== 'string' || ids.has(tab.id)) continue;
          const project = decode(tab.project);
          if (!project) continue;
          const past = restoreHistory(tab.past, decode), future = restoreHistory(tab.future, decode);
          if (past.damaged || future.damaged) shortenedHistories++;
          restored.push({ id: tab.id, project, past: past.stack, future: future.stack, automaticSeed: tab.automaticSeed === true,
            portableSaved: tab.portableSaved === true ? true : undefined });
          ids.add(tab.id);
        }
        active = typeof data.activeId === 'string' ? data.activeId : '';
      }
    } catch { /* Keep the session project when workspace storage is unavailable. */ }
    if (shortenedHistories) this.historyRecovery.set(shortenedHistories === 1
      ? 'A project was restored with shorter history because some saved history could not be read.'
      : `${shortenedHistories} projects were restored with shorter history because some saved history could not be read.`);
    this.hasSavedWorkspace = restored.length > 0 || this.restoredSession;
    const recovery = this.sessionRecovery;
    // A newer successful workspace write supersedes a session recovery copy.
    if (recovery && (!restored.length || recovery.workspaceRevision === this.workspaceRevision
      || (this.workspaceRevision !== null && recovery.pendingWorkspaceRevisions?.includes(this.workspaceRevision)))) {
      const lookup = (key: unknown) => typeof key === 'string' ? recoverySnapshots.get(key) : undefined;
      const recovered: ProjectTab = { id: recovery.tabId, project: this.state(),
        past: restoreHistory(recovery.pastSnapshotKeys, lookup).stack,
        future: restoreHistory(recovery.futureSnapshotKeys, lookup).stack,
        automaticSeed: recovery.automaticSeed, portableSaved: recovery.portableSaved };
      const index = restored.findIndex(tab => tab.id === recovery.tabId);
      if (index < 0) restored.push(recovered);
      else restored[index] = recovered;
      active = recovery.tabId;
    }
    if (!restored.length) restored.push(this.snapshotTab(globalThis.crypto.randomUUID()));
    this.tabs.set(restored);
    this.activateTab(restored.find(tab => tab.id === active) ?? restored[0]);
  }

  private snapshotTab(id = this.activeProjectTabId()): ProjectTab {
    return { id, project: this.state(), past: [...this.past], future: [...this.future], automaticSeed: this.automaticSeed() };
  }

  private activateTab(tab: ProjectTab): void {
    this.endPhraseHistory();
    this.projectActivation.update(revision => revision + 1);
    this.activeProjectTabId.set(tab.id);
    this.past.splice(0, this.past.length, ...tab.past);
    this.future.splice(0, this.future.length, ...tab.future);
    this.lastControlEdit = null;
    this.automaticSeed.set(tab.automaticSeed);
    this.generationFailure.set(null);
    this.state.set(tab.project);
    this.refreshHistory();
    this.persist();
  }

  switchProjectTab(id: string): void {
    if (id === this.activeProjectTabId()) return;
    const tab = this.tabs().find(tab => tab.id === id);
    if (tab) this.activateTab(tab);
  }

  duplicateProjectTab(id = this.activeProjectTabId()): void {
    this.copyProjectTab(id, 'copy');
  }

  checkpointProjectTab(): void {
    const now = new Date();
    const time = `${String(now.getHours()).padStart(2, '0')}_${String(now.getMinutes()).padStart(2, '0')}`;
    this.copyProjectTab(this.activeProjectTabId(), time);
  }

  newEmptyProjectTab(): void {
    const project = this.createDefaultProject();
    const tab: ProjectTab = { id: globalThis.crypto.randomUUID(), project,
      past: [], future: [], automaticSeed: BigInt(project.seed) === 0n };
    this.tabs.update(tabs => [...tabs, tab]);
    this.activateTab(tab);
  }

  private copyProjectTab(id: string, suffix: string): void {
    const source = id === this.activeProjectTabId() ? this.snapshotTab() : this.tabs().find(tab => tab.id === id);
    if (!source) return;
    const tab = structuredClone({ ...source, id: globalThis.crypto.randomUUID(),
      project: { ...source.project, name: `${source.project.name} (${suffix})` } });
    this.tabs.update(tabs => [...tabs, tab]);
    this.activateTab(tab);
  }

  removeProjectTab(id: string): void {
    const index = this.tabs().findIndex(tab => tab.id === id);
    if (index < 0) return;
    this.portableSaves.delete(id);
    const remaining = this.tabs().filter(tab => tab.id !== id);
    if (!remaining.length) remaining.push({ id: globalThis.crypto.randomUUID(),
      project: this.createDefaultProject(), past: [], future: [], automaticSeed: BigInt(DEFAULT_PROJECT.seed) === 0n });
    this.tabs.set(remaining);
    if (id === this.activeProjectTabId()) this.activateTab(remaining[Math.min(index, remaining.length - 1)]);
    else this.persist();
  }

  projectForTab(id: string): CompositionProject | undefined {
    return id === this.activeProjectTabId() ? this.project() : this.tabs().find(tab => tab.id === id)?.project;
  }

  renameProjectTab(id: string, value: string): void {
    const name = value.trim() || DEFAULT_PROJECT.name;
    const tab = this.tabs().find(tab => tab.id === id);
    if (!tab || tab.project.name === name) return;
    if (id === this.activeProjectTabId()) {
      this.updateSettings({ name });
    } else {
      this.tabs.update(tabs => tabs.map(item => item.id === id ? { ...item,
        project: { ...item.project, name }, past: [...item.past, item.project].slice(-MAX_HISTORY), future: [] } : item));
      this.persist();
    }
    const renamed = this.projectForTab(id);
    if (tab.project.name === DEFAULT_PROJECT.name && name !== DEFAULT_PROJECT.name && renamed?.name === name
        && !tab.portableSaved && !this.portableSaves.has(id)) {
      this.saveFirstPortableExport(id, renamed);
    }
  }

  private saveFirstPortableExport(id: string, project: CompositionProject): void {
    const write = savePortableProjectFile(project.name, exportFilename(project, this.uiPreferences.exportNameFields()),
      () => formatProjectJson(project));
    if (!write) return;
    this.portableSaves.set(id, write);
    void write.then(saved => {
      if (!saved || this.portableSaves.get(id) !== write) return;
      this.tabs.update(tabs => tabs.map(tab => tab.id === id ? { ...tab, portableSaved: true } : tab));
      this.persist();
      this.persistence.flush();
    }).catch(error => console.warn('Could not save the initial portable project export.', error)).finally(() => {
      if (this.portableSaves.get(id) === write) this.portableSaves.delete(id);
    });
  }

  goToHistory(index: number): void {
    if (this.phraseHistoryActive() || !Number.isInteger(index) || index < 0 || index > this.past.length + this.future.length) return;
    const current = this.state();
    const states = [...this.past, current, ...[...this.future].reverse()];
    const next = preserveAudition(states[index], current);
    this.past.splice(0, this.past.length, ...states.slice(0, index));
    this.future.splice(0, this.future.length, ...states.slice(index + 1).reverse());
    this.lastControlEdit = null;
    this.state.set(next);
    this.persist();
    this.refreshHistory();
  }

  toggleCompactHistory(): void {
    this.uiPreferences.toggleCompactHistory();
    this.lastControlEdit = null;
  }

  updateProjectBehavior(patch: Partial<ProjectBehaviorSettings>): void {
    const current = this.state();
    const behaviorSettings = decodeProjectBehavior({ ...current.behaviorSettings, ...patch });
    if (!behaviorSettings) return;
    const previous = this.behaviorSettings(), next = resolveProjectBehavior({ behaviorSettings });
    const keys = Object.keys(patch) as (keyof ProjectBehaviorSettings)[];
    if (keys.every(key => JSON.stringify(previous[key]) === JSON.stringify(next[key]))) return;
    const controlKey = patch.sectionTypeChances || patch.variationRerolls ? undefined : this.controlHistoryKey(['project', 'behavior'], patch);
    this.commit({ ...current, behaviorSettings: projectBehaviorOverrides(next) }, controlKey);
  }

  updateMelodyGlobal(patch: Partial<MelodyGlobalSettings>): PartWorkflowResult {
    const decoded = decodeMelodyGlobal(patch);
    if (!decoded) return 'invalid';
    const current = this.state(), melodyGlobal = { ...current.melodyGlobal, ...decoded };
    if (!decodeMelodyGlobal({ ...DEFAULT_MELODY_GLOBAL, ...melodyGlobal })) return 'invalid';
    if (Object.entries(decoded).every(([key, value]) =>
      partValuesEqual(current.melodyGlobal?.[key as keyof MelodyGlobalSettings], value))) return 'unchanged';
    this.commit({ ...current, melodyGlobal });
    return 'changed';
  }

  updateHarmonySettings(patch: HarmonySettings): PartWorkflowResult {
    const decoded = decodeHarmonySettings(patch);
    if (!decoded) return 'invalid';
    const current = this.state();
    const previous = { ...DEFAULT_HARMONY_SETTINGS, ...current.harmonySettings };
    if (Object.entries(decoded).every(([key,value]) => previous[key as keyof HarmonySettings] === value)) return 'unchanged';
    this.commit({ ...current, harmonySettings: { ...current.harmonySettings, ...decoded } }, this.controlHistoryKey(['harmony'], decoded));
    return 'changed';
  }

  updateSectionHarmony(sectionId: string, patch: Pick<ArrangementSection, 'useMelodyHarmony'>): PartWorkflowResult {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)
      || Object.entries(patch).some(([key,value]) => !['useMelodyHarmony'].includes(key) || typeof value !== 'boolean')) return 'invalid';
    const current = this.state(), section = current.arrangement.find(section => section.id === sectionId);
    if (!section) return 'invalid';
    if (Object.entries(patch).every(([key,value]) => (section[key as 'useMelodyHarmony'] ?? false) === value)) return 'unchanged';
    this.commit({ ...current, arrangement: current.arrangement.map(item => item.id === sectionId ? { ...item, ...patch } : item) });
    return 'changed';
  }

  editAllSectionMusic(change: (section: ArrangementSection) => ArrangementSection): PartWorkflowResult {
    return this.editSectionMusic(change);
  }

  editSectionMusic(change: (section: ArrangementSection) => ArrangementSection, sectionIds?: readonly string[]): PartWorkflowResult {
    const current = this.state();
    if (sectionIds?.some(id => !current.arrangement.some(section => section.id === id))) return 'invalid';
    const next = { ...current, arrangement: current.arrangement.map(section =>
      !sectionIds || sectionIds.includes(section.id) ? change(section) : section) };
    if (!isProject(next, DEFAULT_SECTION_TYPE_CHANCES, Math.random)) return 'invalid';
    if (JSON.stringify(current) === JSON.stringify(next)) return 'unchanged';
    return this.commit(this.followMode(current, next));
  }

  updateSectionContext(sectionId: string, patch: Partial<{ [K in keyof SectionMusicalContext]: SectionMusicalContext[K] | null }>): PartWorkflowResult {
    const current = this.state(), section = current.arrangement.find(item => item.id === sectionId);
    if (!section || !patch || typeof patch !== 'object' || Array.isArray(patch)) return 'invalid';
    const context = { ...section.context } as Record<string, unknown>;
    const keys = ['velocityPercent','tempoBpm','swingPercent','scale','keyChange','keyChangeType','beatDurationMultiplier'];
    for (const [key, value] of Object.entries(patch)) {
      if (!keys.includes(key)) return 'invalid';
      if (value === null) delete context[key]; else context[key] = value;
    }
    return this.setSectionMusicalState(sectionId, { context: Object.keys(context).length ? context as SectionMusicalContext : undefined });
  }

  setSectionMusicalState(sectionId: string, patch: Pick<ArrangementSection, 'context' | 'customChords' | 'customDurations' | 'chordDegrees'>): PartWorkflowResult {
    const current = this.state(), section = current.arrangement.find(item => item.id === sectionId);
    if (!section || !patch || typeof patch !== 'object' || Array.isArray(patch)
      || Object.keys(patch).some(key => !['context','customChords','customDurations','chordDegrees'].includes(key))) return 'invalid';
    const next = { ...section, ...patch };
    if (!validSectionHarmony(next) || next.chordDegrees !== undefined && (!Array.isArray(next.chordDegrees)
      || !next.chordDegrees.length || next.chordDegrees.length > 32
      || next.chordDegrees.some(degree => !Number.isInteger(degree) || degree < 1 || degree > 7))) return 'invalid';
    if (Object.entries(patch).every(([key,value]) => sectionValuesEqual(section[key as keyof typeof patch], value))) return 'unchanged';
    const copied = { ...next, context: next.context ? { ...next.context } : undefined,
      chordDegrees: next.chordDegrees ? [...next.chordDegrees] : undefined,
      customChords: next.customChords?.map(chord => chord ? { ...chord } : null), customDurations: next.customDurations ? [...next.customDurations] : undefined };
    return this.commit(this.followMode(current, { ...current, arrangement: current.arrangement.map(item => item.id === sectionId ? copied : item) }));
  }

  setSectionChord(sectionId: string, index: number, chord: ProgressionChord): void {
    const project = this.state(), section = project.arrangement.find(item => item.id === sectionId);
    if (!section) return;
    const degrees = sectionDegrees(project, section);
    const count = section.customDurations?.length ?? degrees.length;
    if (!Number.isInteger(index) || index < 0 || index >= count) return;
    const contextual = sectionProject(project, section), harmony = baseGenerationHarmony(project, section);
    const displayed = progressionChords(BASE_KEY, contextual.scale, harmony.degrees, harmony.customChords);
    const custom = Array.from({ length: count }, (_, i) => i === index ? chord : displayed[i]);
    this.setSectionMusicalState(sectionId, { chordDegrees: Array.from({ length: count }, (_, i) => degrees[i % degrees.length]), customChords: custom });
  }

  /** The phrase inspector can repartition chord slots within the existing beat span. */
  applyPhraseSectionHarmony(sectionId: string, harmony: SectionHarmonyState): PartWorkflowResult {
    const project = this.state(), section = project.arrangement.find(item => item.id === sectionId);
    if (!section || !harmony || !Number.isInteger(harmony.measures)
      || harmony.measures < 1 || harmony.measures > MAX_SECTION_MEASURES) return 'invalid';
    const { measures, chordDegrees, customChords, customDurations, useMelodyHarmony } = structuredClone(harmony);
    const next = { ...section, measures, chordDegrees, customChords, customDurations, useMelodyHarmony };
    if (!validSectionHarmony(next)
      || !sameBeatDuration(sectionDurationBeats(project, section), sectionDurationBeats(project, next))) return 'invalid';
    return this.commit({ ...project, arrangement: project.arrangement.map(item => item === section ? next : item) });
  }

  editSectionChordList(sectionId: string, action: 'add' | 'remove' | 'move', from = 0, to = 0): void {
    const project = this.state(), section = project.arrangement.find(item => item.id === sectionId);
    if (!section) return;
    const base = sectionDegrees(project, section), count = section.customDurations?.length ?? base.length;
    const degrees = Array.from({ length: count }, (_, i) => base[i % base.length]);
    const contextual = sectionProject(project, section), harmony = baseGenerationHarmony(project, section);
    const chords: (ProgressionChord | null)[] = progressionChords(BASE_KEY, contextual.scale, harmony.degrees, harmony.customChords);
    const durations = section.customDurations ? [...section.customDurations] : undefined;
    if (action === 'add') { if (count >= 32) return; degrees.push(1); chords.push(null); durations?.push(4); }
    else {
      if (!Number.isInteger(from) || from < 0 || from >= count) return;
      if (action === 'remove') { if (count <= 1) return; degrees.splice(from,1); chords.splice(from,1); durations?.splice(from,1); }
      else { if (!Number.isInteger(to) || to < 0 || to >= count || from === to) return;
        degrees.splice(to,0,degrees.splice(from,1)[0]); chords.splice(to,0,chords.splice(from,1)[0]);
        if (durations) durations.splice(to,0,durations.splice(from,1)[0]); }
    }
    this.setSectionMusicalState(sectionId, { chordDegrees: degrees, customChords: chords, customDurations: durations });
  }

  /** Only single-control edits can join a burst; scope and field identify the control. */
  private controlHistoryKey(target: readonly string[], patch: object, compactAs?: string): string | undefined {
    if (compactAs !== undefined) return JSON.stringify([...target, compactAs]);
    const keys = Object.keys(patch);
    // Each velocity stroke is a complete grid edit with its own undo step.
    return keys.length === 1 && keys[0] !== 'customVelocities' ? JSON.stringify([...target, keys[0]]) : undefined;
  }

  exportProjectJson(): string {
    return formatProjectJson(this.state());
  }

  updateArpeggioPolicy(patch: Partial<ArpeggioGenerationPolicy>): PartWorkflowResult {
    return this.updateTrackGenerationPolicy('arpeggio', patch);
  }

  updateTrackGenerationPolicy(role: ArrangedPart, patch: TrackGenerationPolicyPatch): PartWorkflowResult {
    if (!ARRANGED_PARTS.includes(role)) return 'invalid';
    const current = this.state();
    const previous = current.trackGenerationPolicies?.[role] ?? DEFAULT_TRACK_POLICIES[role];
    const policy = decodeTrackGenerationPolicy(role, { ...previous, ...patch });
    if (!policy) return 'invalid';
    if (Object.entries(policy).every(([key, value]) => value === (previous as unknown as Record<string, unknown>)[key])) return 'unchanged';
    return this.commit({ ...current, trackGenerationPolicies: { ...current.trackGenerationPolicies, [role]: policy } },
      this.controlHistoryKey(['policy', role], patch));
  }

  setParameterLocks(scope: PartSettingsScope, keys: readonly string[], locked: boolean): void {
    if (scope.kind !== 'global-track' && scope.kind !== 'global-role') return;
    const current = this.state();
    const tracks = current.tracks.map(track => {
      if (scope.kind === 'global-track' ? track.id !== scope.trackId : track.role !== scope.role) return track;
      if (!keys.length || keys.some(key => !PART_CONTROLS[track.role].some(control => control.key === key))) return track;
      const parameterLocks = new Set(track.parameterLocks ?? []);
      for (const key of keys) locked ? parameterLocks.add(key) : parameterLocks.delete(key);
      if (parameterLocks.size === (track.parameterLocks?.length ?? 0) && [...parameterLocks].every(key => track.parameterLocks?.includes(key))) return track;
      return { ...track, parameterLocks: [...parameterLocks] };
    });
    if (tracks.some((track, index) => track !== current.tracks[index])) this.commit({ ...current, tracks });
  }

  private preserveParameterLocks(source: CompositionTrack, candidate: CompositionTrack): CompositionTrack {
    if (source === candidate) return candidate;
    const settings = preserveLockedPartSettings(source.generatorSettings, candidate.generatorSettings, source.parameterLocks);
    return settings === candidate.generatorSettings ? candidate : { ...candidate, generatorSettings: settings } as CompositionTrack;
  }

  setTrackRerollLock(trackId: string, locked: boolean): void {
    if (typeof locked !== 'boolean') return;
    const current = this.state();
    const track = current.tracks.find(item => item.id === trackId);
    if (!track || (track.rerollLocked ?? false) === locked) return;
    this.commit({ ...current, tracks: current.tracks.map(item => item.id === trackId ? { ...item, rerollLocked: locked } : item) });
  }

  setTrackInstrumentLock(trackId: string, locked: boolean): void {
    if (typeof locked !== 'boolean') return;
    const current = this.state(), track = current.tracks.find(item => item.id === trackId);
    if (!track || (track.instrumentLocked ?? false) === locked) return;
    this.commit({ ...current, tracks: current.tracks.map(item => item.id === trackId ? { ...item, instrumentLocked: locked } : item) });
  }

  setDrumPanAutomatic(trackId: string, automatic: boolean): void {
    const current = this.state(), drumPan = automatic ? 'auto' : 'fixed';
    const tracks = current.tracks.map(track => track.id === trackId && track.role === 'drums' && track.drumPan !== drumPan
      ? { ...track, drumPan } as const : track);
    if (tracks.some((track, index) => track !== current.tracks[index])) this.commit({ ...current, tracks });
  }

  updateInstrumentPolicy(role: ArrangedPart, patch: Partial<InstrumentGenerationPolicy>): PartWorkflowResult {
    if (!ARRANGED_PARTS.includes(role)) return 'invalid';
    const current = this.state(), previous = current.instrumentGenerationPolicies?.[role] ?? DEFAULT_INSTRUMENT_POLICIES[role];
    const policy = decodeInstrumentPolicy(role, { ...previous, ...patch });
    if (!policy) return 'invalid';
    if (Object.entries(policy).every(([key, value]) => value === previous[key as keyof InstrumentGenerationPolicy])) return 'unchanged';
    return this.commit({ ...current, instrumentGenerationPolicies: { ...current.instrumentGenerationPolicies, [role]: policy } },
      this.controlHistoryKey(['instrument-policy', role], patch));
  }

  /** Explicit instrument-only action ignores permission, but respects both locks. */
  rerollRoleInstruments(role: ArrangedPart, trackId?: string): PartWorkflowResult {
    if (!ARRANGED_PARTS.includes(role)) return 'invalid';
    const current = this.state();
    const candidate = this.buildInstrumentReroll(current, role, trackId);
    return candidate ? candidate === current ? 'unchanged' : this.commit(candidate) : 'invalid';
  }

  private buildInstrumentReroll(current: CompositionProject, role: ArrangedPart, trackId?: string): CompositionProject | undefined {
    const count = current.trackRerollCounts?.[role] ?? 0;
    const sources = current.tracks.filter(track => track.role === role && !track.rerollLocked && !track.instrumentLocked
      && (trackId === undefined || track.id === trackId));
    if (!sources.length) return current;
    if (count >= 2147483647) return undefined;
    if (role === 'drums' && this.behaviorSettings().drumRerollMode === 'kit') {
      return this.buildDrumKitReroll(current, sources, count, { instrumentsOnly: true, forceInstruments: true });
    }
    const targets = rerollInstruments(this.trackRerollSeed(current, role, count), role,
      current.instrumentGenerationPolicies?.[role] ?? DEFAULT_INSTRUMENT_POLICIES[role], sources, true,
      { reservedPitches: projectDrumPitches(current, sources.map(track => track.id)), remaining: current.tracks.filter(track => track.role === 'drums' && !sources.includes(track)).map(track => track.generatorSettings as DrumSettings) });
    if (targets.every((track, index) => track === sources[index])) return current;
    const replacements = new Map(targets.map(track => [track.id, track]));
    return { ...current, tracks: current.tracks.map(track => replacements.get(track.id) ?? track),
      trackRerollCounts: { ...current.trackRerollCounts, [role]: count + 1 } };
  }

  /** Reroll existing global track bases. Local overrides, identity and saved manual notes remain owned. */
  rerollArpeggioTracks(trackId?: string): PartWorkflowResult { return this.rerollRoleTracks('arpeggio', trackId); }

  /** Set a role's total, protecting locks and deleting highest numbered members first. */
  setRoleTrackCount(role: ArrangedPart, requested: number): PartWorkflowResult {
    if (!ARRANGED_PARTS.includes(role) || !Number.isInteger(requested) || requested < 0 || requested > 64) return 'invalid';
    const current = this.state();
    const members = current.tracks.filter(track => track.role === role);
    const minimum = current.tracks.some(track => track.role !== role) ? 0 : 1;
    const target = Math.max(requested, minimum, members.filter(track => track.rerollLocked).length);
    if (target === members.length) return 'unchanged';
    if (target > members.length) return this.generateRoleTracks(role, target - members.length);
    const removable = members.filter(track => !track.rerollLocked)
      .sort((a, b) => Number(b.id.match(/(\d+)$/)?.[1] ?? members.indexOf(b) + 1)
        - Number(a.id.match(/(\d+)$/)?.[1] ?? members.indexOf(a) + 1));
    const removed = new Set(removable.slice(0, members.length - target).map(track => track.id));
    return this.commit(fitVariationCapacity({ ...current, tracks: current.tracks.filter(track => !removed.has(track.id)),
      arrangement: current.arrangement.map(section => ({ ...section,
        ...(section.variations ? { variations: pruneVariations(section.variations, removed) } : {}),
        trackPresence: Object.fromEntries(Object.entries(section.trackPresence).filter(([id]) => !removed.has(id))),
        ...(section.generatedTrackIds ? { generatedTrackIds: section.generatedTrackIds.filter(id => !removed.has(id)) } : {}),
        ...(section.trackPhrases !== undefined ? { trackPhrases: Object.fromEntries(Object.entries(section.trackPhrases).filter(([id]) => !removed.has(id))) } : {}),
        ...(section.trackGlides !== undefined ? { trackGlides: Object.fromEntries(Object.entries(section.trackGlides).filter(([id]) => !removed.has(id))) } : {}),
        ...(section.trackPartOverrides !== undefined ? { trackPartOverrides: Object.fromEntries(
          Object.entries(section.trackPartOverrides).filter(([id]) => !removed.has(id))) } : {}),
      })) }));
  }

  /** Append explicitly generated tracks in one transaction; never replace existing members. */
  generateRoleTracks(role: ArrangedPart, amount: number): PartWorkflowResult {
    const current = this.state();
    if (!ARRANGED_PARTS.includes(role) || !Number.isInteger(amount) || amount < 1 || amount > 64
      || current.tracks.length + amount > 64) return 'invalid';
    const count = current.trackRerollCounts?.[role] ?? 0;
    if (count >= 2147483647) return 'invalid';
    const tracks = [...current.tracks];
    const source = tracks.find(track => track.role === role) ?? DEFAULT_TRACKS.find(track => track.role === role)!;
    const created: CompositionTrack[] = [];
    for (let index = 0; index < amount; index++) {
      const number = Math.max(0, ...tracks.filter(track => track.role === role)
        .map(track => Number(track.id.match(/(\d+)$/)?.[1] ?? 0))) + 1;
      const id = `track-${role}-${number}`;
      const track = { ...source, id, name: `${role[0].toUpperCase()}${number}`,
        midiChannel: assignTrackMidiChannel(role, tracks),
        generatorSettings: copyPartSettings(source.generatorSettings),
        mix: { ...source.mix, muted: false, solo: false }, rerollLocked: false, instrumentLocked: false, editedPhrase: undefined, phraseEdits: undefined,
        phraseGlides: undefined,
        ...(role === 'drums' ? { drumSlotPitch: undefined } : {}),
        ...(role === 'drums' && this.behaviorSettings().drumRerollMode === 'kit' ? {
          drumPan: undefined, parameterLocks: undefined, mix: { ...source.mix, muted: false, solo: false, panPercent: 0 },
        } : {}) } as CompositionTrack;
      created.push(track); tracks.push(track);
    }
    const policy = current.trackGenerationPolicies?.[role] ?? DEFAULT_TRACK_POLICIES[role];
    const seed = this.trackRerollSeed(current, role, count);
    const presenceRandom = new JavaRandom(BigInt.asIntN(64, seed ^ 0x50524553454e4345n));
    const arrangement = current.arrangement.map(section => ({ ...section, trackPresence: { ...section.trackPresence,
      ...generateTrackPresence(created, this.behaviorSettings().sectionTypeChances[section.type], () => presenceRandom.nextDouble()) } }));
    const staged = { ...current, tracks, arrangement };
    if (role === 'drums' && this.behaviorSettings().drumRerollMode === 'kit') {
      const candidate = this.buildDrumKitReroll(staged, created, count);
      return this.commit({ ...candidate, trackRerollCounts: { ...current.trackRerollCounts, drums: count + 1 } });
    }
    const members = tracks.filter(track => track.role === role);
    const drumContext = { onlyAdd: true, totalTracks: members.length, reservedPitches: projectDrumPitches(current),
      remaining: current.tracks.filter(track => track.role === 'drums').map(track => track.generatorSettings as DrumSettings) };
    const instrumentTracks = rerollInstruments(seed, role, current.instrumentGenerationPolicies?.[role] ?? DEFAULT_INSTRUMENT_POLICIES[role], created, false, drumContext);
    const group = this.accompanimentTargets(staged, role, created);
    if (group.length) {
      const planned = planAccompanimentReroll(staged, group[0].role, instrumentTracks as AccompanimentTrack[], seed);
      return this.commit({ ...staged, tracks: [...current.tracks, ...planned],
        trackRerollCounts: { ...current.trackRerollCounts, [role]: count + 1 } });
    }
    const settings = rerollRoleSettings(seed, role, policy, instrumentTracks, created.map(track => members.indexOf(track) + 1), drumContext);
    const generated = instrumentTracks.map((track, index) => ({ ...track, generatorSettings: settings[index] } as CompositionTrack));
    const replacements = new Map(generated.map(track => [track.id, track]));
    return this.commit({ ...current, tracks: tracks.map(track => replacements.get(track.id) ?? track),
      arrangement,
      trackRerollCounts: { ...current.trackRerollCounts, [role]: count + 1 } });
  }

  private trackRerollSeed(project: CompositionProject, role: ArrangedPart, count: number): bigint {
    const offset = { melody: 0n, bass: 100000n, chords: 200000n, arpeggio: 300000n, drums: 400000n }[role];
    return BigInt.asIntN(64, BigInt(project.seed) + offset + BigInt(count) * 0x9e3779b97f4a7c15n);
  }

  /** Reseed eligible tracks in one history transaction. */
  reseedRoleTracks(role: ArrangedPart): PartWorkflowResult {
    if (!ARRANGED_PARTS.includes(role)) return 'invalid';
    this.generationFailure.set(null);
    try {
      const current = this.state();
      const policy = current.trackGenerationPolicies?.[role] ?? DEFAULT_TRACK_POLICIES[role];
      if (!(policy.rerollSeeds ?? role === 'melody')) return 'unchanged';
      const count = current.trackRerollCounts?.[role] ?? 0;
      if (count >= 2147483647) return 'invalid';
      const random = new JavaRandom(this.trackRerollSeed(current, role, count));
      const sharedSeed = random.nextInt();
      let order = 0;
      const tracks = current.tracks.map(track => {
        if (track.role !== role) return track;
        order++;
        if (track.rerollLocked || hasManualPhrase(track)) return track;
        const settings = { ...track.generatorSettings, patternSeed: policy.sameSeed ? sharedSeed : random.nextInt() };
        if (track.role === 'melody') {
          const melodyPolicy = current.trackGenerationPolicies?.melody ?? DEFAULT_TRACK_POLICIES.melody;
          const seed = ((settings.patternSeed || Number(BigInt.asIntN(32, BigInt(current.seed)))) + order) | 0;
          if (melodyPolicy.patternsOnCompose ?? true) Object.assign(settings, { melodyPatternOffsets: chooseMelodyPattern(seed) });
          if (melodyPolicy.targetsOnCompose ?? true) Object.assign(settings, { chordNoteChoices: chooseMelodyTargets(seed, current.progression,
            current.melodyGlobal, BASE_KEY, current.scale, current.progressionChords, { ...track.generatorSettings, patternSeed: settings.patternSeed }) });
        }
        return { ...track, generatorSettings: settings } as CompositionTrack;
      });
      if (tracks.every((track, index) => track === current.tracks[index])) return 'unchanged';
      const next = { ...current, tracks, trackRerollCounts: { ...current.trackRerollCounts, [role]: count + 1 } };
      for (const track of next.tracks) {
        phraseForTrack(next, track);
        resolvedTrackPhrase(next, track);
      }
      return this.commit(next);
    } catch (error) {
      this.generationFailure.set(error instanceof Error ? error.message : 'The requested music could not be generated.');
      return 'invalid';
    }
  }

  rerollAllTracks(instrumentsOnly = false, overrideRoleToggles = false): PartWorkflowResult {
    const current = this.state();
    const groups = instrumentsOnly ? [] : this.accompanimentRerollRoles(current, overrideRoleToggles);
    let next = current;
    for (const role of ARRANGED_PARTS) {
      if (groups.some(group => group === role)) continue;
      const enabled = instrumentsOnly
        ? (current.instrumentGenerationPolicies?.[role] ?? DEFAULT_INSTRUMENT_POLICIES[role]).randomize
        : (current.trackGenerationPolicies?.[role] ?? DEFAULT_TRACK_POLICIES[role]).onCompose;
      if (!overrideRoleToggles && !enabled) continue;
      const candidate = instrumentsOnly ? this.buildInstrumentReroll(next, role) : this.buildRoleReroll(next, role, undefined, overrideRoleToggles);
      if (!candidate) return 'invalid';
      next = candidate;
    }
    if (groups.length) {
      const candidate = this.buildAccompanimentRerolls(next, groups, overrideRoleToggles);
      if (!candidate) return 'invalid';
      next = candidate;
    }
    return next === current ? 'unchanged' : this.commit(next);
  }

  rerollRoleTracks(role: ArrangedPart, trackId?: string): PartWorkflowResult {
    if (!ARRANGED_PARTS.includes(role)) return 'invalid';
    const candidate = this.buildRoleReroll(this.state(), role, trackId);
    return candidate ? candidate === this.state() ? 'unchanged' : this.commit(candidate) : 'invalid';
  }

  /** Overview shortcuts are section-local and commit the entire gesture once. */
  changeOverviewTracks(scope: LocalPartSettingsScope | { kind: 'section'; sectionId: string },
    action: 'reroll' | 'reset'): PartWorkflowResult {
    const current = this.state(), section = current.arrangement.find(item => item.id === scope.sectionId);
    if (!section || !['reroll', 'reset'].includes(action)) return 'invalid';
    const members = current.tracks.filter(track => scope.kind === 'section' ||
      (scope.kind === 'section-role' ? track.role === scope.role : track.id === scope.trackId));
    if (!members.length) return 'unchanged';
    const rolePartOverrides = { ...section.rolePartOverrides };
    const trackPartOverrides = { ...section.trackPartOverrides };
    const trackPhrases = { ...section.trackPhrases };
    const generatedTrackIds = new Set(section.generatedTrackIds);
    const counts = { ...current.trackRerollCounts };
    for (const role of ARRANGED_PARTS) {
      const selected = members.filter(track => track.role === role);
      if (!selected.length) continue;
      if (action === 'reset') {
        // Move a shared cell override to untouched siblings before removing it.
        const shared = rolePartOverrides[role];
        if (shared) for (const sibling of current.tracks.filter(track => track.role === role && !selected.includes(track))) {
          trackPartOverrides[sibling.id] = copyPartSettings({ ...shared, ...trackPartOverrides[sibling.id] });
        }
        delete rolePartOverrides[role];
        for (const track of selected) {
          delete trackPartOverrides[track.id];
          delete trackPhrases[track.id];
          if (hasManualPhrase(track)) generatedTrackIds.add(track.id);
          else generatedTrackIds.delete(track.id);
        }
      } else {
        const sources = selected.filter(track => !track.rerollLocked).map(track => resolvePartTrack(track, section, current.melodyGlobal));
        if (!sources.length) continue;
        const count = counts[role] ?? 0;
        if (count >= 2147483647) return 'invalid';
        const group = this.accompanimentTargets(current, role, selected, section);
        if (group.length) {
          const draft = { ...section, rolePartOverrides, trackPartOverrides };
          const plans = planAccompanimentReroll(current, group[0].role, group, this.trackRerollSeed(current, role, count), draft);
          for (const [index, track] of plans.entries()) {
            const patch = accompanimentSectionPatch(current, draft, group[index], track);
            if (partPatchesEqual(patch, trackPartOverrides[track.id])) continue;
            if (Object.keys(patch).length) trackPartOverrides[track.id] = patch;
            else delete trackPartOverrides[track.id];
            counts[role] = count + 1;
          }
          continue;
        }
        if (role === 'drums' && this.behaviorSettings().drumRerollMode === 'kit') {
          const policy = current.trackGenerationPolicies?.drums ?? DEFAULT_TRACK_POLICIES.drums;
          const plans = this.planDrumKit(current, sources, count, { sectionId: section.id });
          let changed = false;
          for (const track of plans) {
            const base = current.tracks.find(item => item.id === track.id);
            if (base?.role !== 'drums' || base === track || !sources.some(source => source.id === track.id)) continue;
            const patch = drumKitSectionPatch(current, section, base, track.generatorSettings, policy);
            if (partPatchesEqual(patch, trackPartOverrides[track.id] ?? {})) continue;
            if (Object.keys(patch).length) trackPartOverrides[track.id] = patch;
            else delete trackPartOverrides[track.id];
            changed = true;
          }
          if (changed) counts.drums = count + 1;
          continue;
        }
        const roleTracks = current.tracks.filter(track => track.role === role);
        const drumContext = { totalTracks: roleTracks.length, reservedPitches: projectDrumPitches(current, sources.map(track => track.id)),
          remaining: roleTracks.filter(track => !sources.some(source => source.id === track.id))
            .map(track => resolvePartTrack(track, section, current.melodyGlobal).generatorSettings as DrumSettings) };
        const settings = rerollRoleSettings(this.trackRerollSeed(current, role, count), role,
          current.trackGenerationPolicies?.[role] ?? DEFAULT_TRACK_POLICIES[role], sources,
          sources.map(track => roleTracks.findIndex(item => item.id === track.id) + 1), drumContext);
        sources.forEach((track, index) => {
          const base = current.tracks.find(item => item.id === track.id)!;
          const patch = sectionTrackSettingsDifferences(base, section, settings[index], current.melodyGlobal);
          if (Object.keys(patch).length) trackPartOverrides[track.id] = patch;
          else delete trackPartOverrides[track.id];
        });
        counts[role] = count + 1;
      }
    }
    if (JSON.stringify(rolePartOverrides) === JSON.stringify({ ...section.rolePartOverrides })
      && JSON.stringify(trackPartOverrides) === JSON.stringify({ ...section.trackPartOverrides })
      && JSON.stringify(trackPhrases) === JSON.stringify({ ...section.trackPhrases })
      && JSON.stringify([...generatedTrackIds]) === JSON.stringify(section.generatedTrackIds ?? [])
      && JSON.stringify(counts) === JSON.stringify({ ...current.trackRerollCounts })) return 'unchanged';
    const nextSection = { ...section, rolePartOverrides, trackPartOverrides,
      ...(section.trackPhrases !== undefined ? { trackPhrases } : {}),
      ...(generatedTrackIds.size || section.generatedTrackIds !== undefined ? { generatedTrackIds: [...generatedTrackIds] } : {}) };
    return this.commit({ ...current, trackRerollCounts: counts,
      arrangement: current.arrangement.map(item => item === section ? nextSection : item) });
  }

  private buildRoleReroll(current: CompositionProject, role: ArrangedPart, trackId?: string, forceInstruments = false,
    pendingTrackIds: readonly string[] = []): CompositionProject | undefined {
    const roleTracks = current.tracks.filter(track => track.role === role);
    const selected = roleTracks.filter(track => !track.rerollLocked && (trackId === undefined || track.id === trackId));
    const group = this.accompanimentTargets(current, role, selected);
    const sources = group.length ? group : selected;
    if (!sources.length) return current;
    const policy = current.trackGenerationPolicies?.[role] ?? DEFAULT_TRACK_POLICIES[role];
    const count = current.trackRerollCounts?.[role] ?? 0;
    if (count >= 2147483647) return undefined;
    if (role === 'drums' && this.behaviorSettings().drumRerollMode === 'kit') {
      return this.buildDrumKitReroll(current, sources, count, { forceInstruments });
    }
    const seed = this.trackRerollSeed(current, role, count);
    const drumContext = { totalTracks: roleTracks.length, reservedPitches: projectDrumPitches(current, sources.map(track => track.id)),
      remaining: roleTracks.filter(track => !sources.includes(track)).map(track => track.generatorSettings as DrumSettings) };
    const instrumentTracks = rerollInstruments(seed, role, current.instrumentGenerationPolicies?.[role] ?? DEFAULT_INSTRUMENT_POLICIES[role], sources, forceInstruments, drumContext);
    const planned = group.length
      ? planAccompanimentReroll(current, group[0].role, instrumentTracks as AccompanimentTrack[], seed, undefined, pendingTrackIds)
      : rerollRoleSettings(seed, role, policy, instrumentTracks, sources.map(track => roleTracks.indexOf(track) + 1), drumContext)
        .map((settings, index) => this.preserveParameterLocks(sources[index], { ...instrumentTracks[index], generatorSettings: settings } as CompositionTrack));
    const replacements = new Map(planned.filter((track, index) => sources[index] !== instrumentTracks[index]
      || !partPatchesEqual(sources[index].generatorSettings, track.generatorSettings)).map(track => [track.id, track]));
    if (!replacements.size) return current;
    return { ...current, tracks: current.tracks.map(track => replacements.get(track.id) ?? track),
      trackRerollCounts: { ...current.trackRerollCounts, [role]: count + 1 } };
  }

  private accompanimentTargets(project: CompositionProject, role: ArrangedPart, tracks: readonly CompositionTrack[],
    section?: ArrangementSection): AccompanimentTrack[] {
    return this.behaviorSettings().accompanimentFitting ? accompanimentTargets(project, role, tracks, section) : [];
  }

  private accompanimentRerollRoles(project: CompositionProject, force = false): AccompanimentRole[] {
    return ACCOMPANIMENT_ROLES.filter(role => (force || project.trackGenerationPolicies?.[role]?.onCompose !== false)
      && this.accompanimentTargets(project, role, project.tracks).length >= 3);
  }

  private buildAccompanimentRerolls(project: CompositionProject, roles: readonly AccompanimentRole[],
    forceInstruments = false): CompositionProject | undefined {
    const pendingArps = roles.includes('arpeggio') ? this.accompanimentTargets(project, 'arpeggio', project.tracks).map(track => track.id) : [];
    let next = project;
    for (const role of roles) {
      const candidate = this.buildRoleReroll(next, role, undefined, forceInstruments, role === 'chords' ? pendingArps : []);
      if (!candidate) return undefined;
      next = candidate;
    }
    return next;
  }

  private planDrumKit(project: CompositionProject, sources: readonly CompositionTrack[], count: number,
    scope?: DrumKitRerollScope) {
    return rerollDrumKit(project, sources.map(track => track.id), this.trackRerollSeed(project, 'drums', count),
      project.trackGenerationPolicies?.drums ?? DEFAULT_TRACK_POLICIES.drums,
      project.instrumentGenerationPolicies?.drums ?? DEFAULT_INSTRUMENT_POLICIES.drums, scope);
  }

  private buildDrumKitReroll(project: CompositionProject, sources: readonly CompositionTrack[], count: number,
    scope?: DrumKitRerollScope): CompositionProject {
    const planned = new Map(this.planDrumKit(project, sources, count, scope).map(track => [track.id, track]));
    const tracks = project.tracks.map(track => planned.get(track.id) ?? track);
    return tracks.every((track, index) => track === project.tracks[index]) ? project
      : { ...project, tracks, trackRerollCounts: { ...project.trackRerollCounts, drums: count + 1 } };
  }

  /** Explicit Compose only. Live reload, playback and ordinary edits never run policies. */
  generateComposition(): PartWorkflowResult {
    this.generationFailure.set(null);
    try {
      return this.prepareComposition();
    } catch (error) {
      this.generationFailure.set(error instanceof Error ? error.message : 'The requested music could not be generated.');
      return 'invalid';
    }
  }

  private prepareComposition(): PartWorkflowResult {
    const current = this.state();
    const seed = this.automaticSeed() || BigInt(current.seed) === 0n
      ? this.randomCompositionSeed() : current.seed;
    const random = new JavaRandom(BigInt(seed));
    // Separate stream from track rerolls; always draw transpose and tempo in this order.
    const transpose = random.nextInt(12) - 6;
    const behavior = this.behaviorSettings();
    const tempo = random.nextInt(behavior.composeBpmMax - behavior.composeBpmMin + 1) + behavior.composeBpmMin;
    let next: CompositionProject = { ...current, seed,
      transposeSemitones: current.randomizeTransposeOnCompose === false ? current.transposeSemitones : transpose,
      tempoBpm: current.randomizeTempoOnCompose === false ? current.tempoBpm : tempo };
    const rerollHarmony = current.randomizeHarmonyOnCompose !== false;
    if (current.randomizeModeOnCompose) {
      const scale = SEVEN_NOTE_MODES[random.nextInt(SEVEN_NOTE_MODES.length)];
      if (scale !== current.scale) next = this.followMode(current, {
        ...next, scale, progressionChords: rerollHarmony ? undefined : next.progressionChords,
      });
    }
    if (rerollHarmony) {
      // Harmony owns its seeded stream; toggling it never shifts other random draws.
      const generated = generateHarmony(BigInt(seed), current.progression.length, BASE_KEY, next.scale,
        next.harmonySettings, next.melodyGlobal);
      next = { ...next, progression: generated.degrees, progressionChords: generated.chords };
    }
    if ((next.melodyGlobal?.contextualMelody ?? true) && next.melodyGlobal?.rangeRandomizeOnCompose
      && next.tracks.some(track => track.role === 'melody' && !track.rerollLocked && !hasManualPhrase(track))) {
      next = { ...next, tracks: next.tracks.map((track, index) => track.role === 'melody' && !track.rerollLocked && !hasManualPhrase(track)
        ? this.preserveParameterLocks(track, { ...track,
          generatorSettings: { ...track.generatorSettings, ...contextualRange(BigInt(seed) + BigInt(index)) } }) : track) };
    }
    const composeKit = behavior.drumRerollMode === 'kit'
      && (current.trackGenerationPolicies?.drums ?? DEFAULT_TRACK_POLICIES.drums).onCompose !== false
      && current.tracks.some(track => track.role === 'drums' && !track.rerollLocked);
    const groups = this.accompanimentRerollRoles(next);
    for (const role of ARRANGED_PARTS) {
      if ((current.trackGenerationPolicies?.[role] ?? DEFAULT_TRACK_POLICIES[role]).onCompose === false) continue;
      if ((role === 'drums' && composeKit) || groups.some(group => group === role)) continue;
      const candidate = this.buildRoleReroll(next, role);
      if (!candidate) return 'invalid';
      next = candidate;
    }
    const policy = current.trackGenerationPolicies?.melody ?? DEFAULT_TRACK_POLICIES.melody;
    const count = current.trackRerollCounts?.melody ?? 0;
    const sources = next.tracks.filter(track => track.role === 'melody' && !track.rerollLocked);
    if (sources.length && ((policy.patternsOnCompose ?? true) || (policy.targetsOnCompose ?? true)
      || !(next.melodyGlobal?.contextualMelody ?? true) && next.melodyGlobal?.forceFirstOutline)) {
      if (count >= 2147483647) return 'invalid';
      let tracks = next.tracks.map(track => {
        if (track.role !== 'melody' || track.rerollLocked) return track;
        const settings = { ...track.generatorSettings };
        const order = next.tracks.filter(item => item.role === 'melody').indexOf(track) + 1;
        const patternSeed = ((settings.patternSeed || Number(BigInt.asIntN(32, BigInt(next.seed)))) + order) | 0;
        if (policy.patternsOnCompose ?? true) settings.melodyPatternOffsets = chooseMelodyPattern(patternSeed);
        if (policy.targetsOnCompose ?? true) settings.chordNoteChoices = chooseMelodyTargets(patternSeed, next.progression, next.melodyGlobal,
          BASE_KEY, next.scale, next.progressionChords, settings);
        const candidate = this.preserveParameterLocks(track, { ...track, generatorSettings: settings });
        return partPatchesEqual(track.generatorSettings, candidate.generatorSettings) ? track : candidate;
      });
      if (!(next.melodyGlobal?.contextualMelody ?? true) && next.melodyGlobal?.forceFirstOutline) {
        const first = tracks.find(track => track.role === 'melody');
        if (first?.role === 'melody') tracks = tracks.map(track => {
          if (track.role !== 'melody' || track === first || track.rerollLocked) return track;
          const settings = forceMelodyOutline(first.generatorSettings, track.generatorSettings);
          const candidate = this.preserveParameterLocks(track, { ...track, generatorSettings: settings });
          return partPatchesEqual(track.generatorSettings, candidate.generatorSettings) ? track : candidate;
        });
      }
      // Forced outline can erase intermediate per-track preparation changes.
      const changed = tracks.some((track, index) => !partPatchesEqual(track.generatorSettings, next.tracks[index].generatorSettings));
      if (changed) next = { ...next, tracks,
        trackRerollCounts: { ...next.trackRerollCounts, melody: count + 1 } };
    }
    const deferVariations = composeKit || groups.length > 0;
    if (next.randomizeArrangementOnCompose) {
      // Plan after track preparation; orchestration and variations own independent streams.
      next = arrangementCommands.randomizeArrangementBeatDuration(next, BigInt(next.seed));
      const random = new JavaRandom(BigInt(next.seed));
      if (next.arrangementManual) {
        next = arrangementCommands.randomizeArrangementPresence(next, undefined,
          behavior.sectionTypeChances, () => random.nextDouble())!;
        if (!deferVariations && behavior.generateArrangementVariations) next = arrangementCommands.randomizeArrangementVariations(next,
          BigInt(next.seed), undefined, next.arrangementVariationPolicy ?? DEFAULT_VARIATION_POLICY, behavior.variationRerolls)!;
      } else next = arrangementCommands.randomizeArrangement(next, behavior.sectionTypeChances, BigInt(next.seed),
        !deferVariations && behavior.generateArrangementVariations, behavior.variationRerolls);
    }
    if (composeKit) {
      const candidate = this.buildRoleReroll(next, 'drums');
      if (!candidate) return 'invalid';
      next = candidate;
    }
    if (groups.length) {
      const candidate = this.buildAccompanimentRerolls(next, groups);
      if (!candidate) return 'invalid';
      next = candidate;
    }
    if (deferVariations && next.randomizeArrangementOnCompose && behavior.generateArrangementVariations) {
      next = arrangementCommands.randomizeArrangementVariations(next, BigInt(next.seed), undefined,
        next.arrangementVariationPolicy ?? DEFAULT_VARIATION_POLICY, behavior.variationRerolls)!;
    }
    if (next === current) return 'unchanged';
    return this.commit(next, undefined, true);
  }

  updatePartSettings(scope: PartSettingsScope, patch: PartSettingsPatch, compactAs?: string): void {
    const current = this.state();
    const track = 'trackId' in scope ? current.tracks.find((candidate) => candidate.id === scope.trackId) : undefined;
    const role = 'role' in scope ? scope.role : track?.role;
    if (!role || !ARRANGED_PARTS.includes(role)) return;
    const decoded = decodePartPatch(role, patch, true);
    if (!decoded) return;
    if (scope.kind === 'global-role') { this.updateRoleGeneratorSettings(role, decoded, compactAs); return; }
    if (scope.kind === 'global-track') { this.updateTrackGeneratorSettings(scope.trackId, decoded, compactAs); return; }
    const arrangement = current.arrangement.map((section) => {
      if (section.id !== scope.sectionId) return section;
      const key = scope.kind === 'section-role' ? role : scope.trackId;
      const overrides = scope.kind === 'section-role' ? section.rolePartOverrides : section.trackPartOverrides;
      const previous = scope.kind === 'section-role' ? section.rolePartOverrides?.[role] : section.trackPartOverrides?.[scope.trackId];
      const values: Record<string, PartSettingValue> = { ...previous };
      // A manual edit equal to this layer's inherited value restores inheritance for that field.
      // Cell inheritance uses all track bases, ignoring their higher-priority section exceptions.
      // Track inheritance includes the cell patch but excludes its own patch.
      const members = scope.kind === 'section-role' ? current.tracks.filter((item) => item.role === role) : track ? [track] : [];
      const inherited = members.map((item) => settingsValues(scope.kind === 'section-role' ? item.generatorSettings
        : resolvePartTrack(item, { ...section, trackPartOverrides: undefined }, current.melodyGlobal).generatorSettings, role));
      for (const [field, value] of Object.entries(decoded)) {
        if (inherited.length && inherited.every((settings) => partValuesEqual(settings[field], value))) delete values[field];
        else values[field] = value as PartSettingValue;
      }
      let trackPartOverrides = section.trackPartOverrides;
      if (scope.kind === 'section-role') {
        // A group edit replaces member exceptions only for the edited fields.
        for (const member of members) {
          const previousTrack = trackPartOverrides?.[member.id];
          if (!previousTrack) continue;
          const nextTrack = { ...previousTrack };
          for (const field of Object.keys(decoded)) delete (nextTrack as Record<string, unknown>)[field];
          if (partPatchesEqual(previousTrack, nextTrack)) continue;
          const nextOverrides = { ...trackPartOverrides };
          if (Object.keys(nextTrack).length) nextOverrides[member.id] = nextTrack;
          else delete nextOverrides[member.id];
          trackPartOverrides = nextOverrides;
        }
      }
      if (partPatchesEqual(previous, values as PartSettingsPatch) && trackPartOverrides === section.trackPartOverrides) return section;
      const map: Record<string, PartSettingsPatch> = { ...overrides };
      if (Object.keys(values).length) map[key] = values as PartSettingsPatch;
      else delete map[key];
      return scope.kind === 'section-role'
        ? { ...section, rolePartOverrides: map as NonNullable<ArrangementSection['rolePartOverrides']>, trackPartOverrides }
        : { ...section, trackPartOverrides: map };
    });
    this.commit({ ...current, arrangement }, this.controlHistoryKey(
      ['part', scope.kind, scope.sectionId, scope.kind === 'section-role' ? scope.role : scope.trackId], decoded, compactAs));
  }

  resetPartSettings(scope: PartSettingsScope, field?: string | readonly string[]): void {
    if (scope.kind !== 'section-role' && scope.kind !== 'section-track') return;
    const current = this.state();
    const arrangement = current.arrangement.map((section) => {
      if (section.id !== scope.sectionId) return section;
      const key = scope.kind === 'section-role' ? scope.role : scope.trackId;
      const map: Record<string, PartSettingsPatch> = { ...(scope.kind === 'section-role' ? section.rolePartOverrides : section.trackPartOverrides) };
      const values: Record<string, unknown> = { ...map[key] };
      if (field) for (const name of typeof field === 'string' ? [field] : field) delete values[name];
      else for (const name of Object.keys(values)) delete values[name];
      if (Object.keys(values).length) (map as Record<string, PartSettingsPatch>)[key] = values as PartSettingsPatch;
      else delete (map as Record<string, PartSettingsPatch>)[key];
      const trackPartOverrides = { ...section.trackPartOverrides };
      if (scope.kind === 'section-role') {
        for (const track of current.tracks.filter(track => track.role === scope.role)) {
          const patch = { ...trackPartOverrides[track.id] } as Record<string, unknown>;
          for (const name of field ? typeof field === 'string' ? [field] : field : Object.keys(patch)) delete patch[name];
          if (Object.keys(patch).length) trackPartOverrides[track.id] = patch as PartSettingsPatch;
          else delete trackPartOverrides[track.id];
        }
      }
      return scope.kind === 'section-role' ? { ...section, rolePartOverrides: map as NonNullable<ArrangementSection['rolePartOverrides']>, trackPartOverrides }
        : { ...section, trackPartOverrides: map };
    });
    this.commit({ ...current, arrangement });
  }

  /** Transform each member independently, including mixed cells, in one atomic action. */
  multiplyDrumHits(scope: PartSettingsScope, multiplier: number): PartWorkflowResult {
    if (!(DRUM_HIT_MULTIPLIERS as readonly number[]).includes(multiplier)) return 'invalid';
    const current = this.state();
    const members = current.tracks.filter(track => 'trackId' in scope ? track.id === scope.trackId : track.role === scope.role);
    const section = 'sectionId' in scope ? current.arrangement.find(item => item.id === scope.sectionId) : undefined;
    if (!members.length || members.some(track => track.role !== 'drums') || ('sectionId' in scope && !section)) return 'invalid';
    const patches = new Map<string, PartSettingsPatch>();
    for (const track of members) {
      const effective = resolvePartTrack(track, section, current.melodyGlobal);
      if (effective.role !== 'drums' || effective.generatorSettings.rhythm === 'melody') return 'invalid';
      const patch = multiplyDrumHits(effective.generatorSettings, multiplier);
      if (Object.entries(patch).some(([key, value]) => !partValuesEqual(settingsValues(effective.generatorSettings, 'drums')[key], value))) {
        patches.set(track.id, patch);
      }
    }
    if (!patches.size) return 'unchanged';
    if (section) {
      const trackPartOverrides = { ...section.trackPartOverrides };
      for (const [id, patch] of patches) trackPartOverrides[id] = copyPartSettings({ ...trackPartOverrides[id], ...patch });
      return this.commit({ ...current, arrangement: current.arrangement.map(item => item.id === section.id
        ? { ...item, trackPartOverrides } : item) });
    }
    const tracks = current.tracks.map(track => patches.has(track.id)
      ? { ...track, generatorSettings: copyPartSettings({ ...track.generatorSettings, ...patches.get(track.id) }) } as CompositionTrack : track);
    return this.commit({ ...current, tracks });
  }

  /** Snapshot each current member independently; mixed cells never pick a representative track. */
  freezePartSettings(scope: LocalPartSettingsScope): PartWorkflowResult {
    return this.copyLocalPartSettings(scope, [scope.sectionId], 'effective', true);
  }

  /** Promote each member's effective musical values independently, including track exceptions. */
  copyPartSettingsToGlobals(scope: LocalPartSettingsScope): PartWorkflowResult {
    const candidate = this.buildPartSettingsGlobals(scope);
    return candidate ? candidate === this.state() ? 'unchanged' : this.commit(candidate) : 'invalid';
  }

  partSettingsGlobalsWouldChange(scope: LocalPartSettingsScope): boolean {
    const candidate = this.buildPartSettingsGlobals(scope);
    return !!candidate && candidate !== this.state();
  }

  private buildPartSettingsGlobals(scope: LocalPartSettingsScope): CompositionProject | undefined {
    const current = this.state(), section = current.arrangement.find(item => item.id === scope.sectionId);
    const members = current.tracks.filter(track => scope.kind === 'section-role' ? track.role === scope.role : track.id === scope.trackId);
    if (!section || !members.length) return undefined;
    const replacements = new Map(members.map(track => {
      const values = settingsValues(resolvePartTrack(track, section, current.melodyGlobal).generatorSettings, track.role);
      if (partPatchesEqual(settingsValues(track.generatorSettings, track.role), values)) return [track.id, track] as const;
      const settings = copyPartSettings({ ...track.generatorSettings, ...values });
      return [track.id, partPatchesEqual(track.generatorSettings, settings) ? track : { ...track, generatorSettings: settings } as CompositionTrack];
    }));
    if (members.every(track => replacements.get(track.id) === track)) return current;
    return { ...current, tracks: current.tracks.map(track => replacements.get(track.id) ?? track) };
  }

  /** Merge only the chosen musical layer, or snapshot effective values into each destination track. */
  applyPartSettingsToSections(scope: LocalPartSettingsScope, sectionIds: readonly string[],
    mode: 'overrides' | 'effective'): PartWorkflowResult {
    return this.copyLocalPartSettings(scope, sectionIds, mode, false);
  }

  /** Read-only settings preview. No generation, project decoding, persistence or history work. */
  partSettingsCopyWouldChange(scope: LocalPartSettingsScope, sectionIds: readonly string[],
    mode: 'overrides' | 'effective'): boolean {
    const candidate = this.buildLocalPartSettingsCopy(scope, sectionIds, mode, false);
    return !!candidate && candidate !== this.state();
  }

  /** Explicit whole-cell reset, including snapshots/exceptions for its current member tracks. */
  resetCellPartSettings(scope: Extract<LocalPartSettingsScope, { kind: 'section-role' }>): PartWorkflowResult {
    const current = this.state();
    const source = current.arrangement.find((section) => section.id === scope.sectionId);
    if (!source || !ARRANGED_PARTS.includes(scope.role)) return 'invalid';
    const tracks = current.tracks.filter((track) => track.role === scope.role);
    if (!Object.keys(source.rolePartOverrides?.[scope.role] ?? {}).length
      && !tracks.some((track) => Object.keys(source.trackPartOverrides?.[track.id] ?? {}).length)) return 'unchanged';
    const rolePartOverrides = { ...source.rolePartOverrides };
    const trackPartOverrides = { ...source.trackPartOverrides };
    delete rolePartOverrides[scope.role];
    for (const track of tracks) delete trackPartOverrides[track.id];
    return this.commit({ ...current, arrangement: current.arrangement.map((section) => section === source
      ? { ...section, rolePartOverrides, trackPartOverrides } : section) });
  }

  private copyLocalPartSettings(scope: LocalPartSettingsScope, sectionIds: readonly string[],
    mode: 'overrides' | 'effective', includeSource: boolean): PartWorkflowResult {
    const candidate = this.buildLocalPartSettingsCopy(scope, sectionIds, mode, includeSource);
    return candidate ? candidate === this.state() ? 'unchanged' : this.commit(candidate) : 'invalid';
  }

  private buildLocalPartSettingsCopy(scope: LocalPartSettingsScope, sectionIds: readonly string[],
    mode: 'overrides' | 'effective', includeSource: boolean): CompositionProject | undefined {
    const current = this.state();
    const source = current.arrangement.find((section) => section.id === scope.sectionId);
    const tracks = current.tracks.filter((track) => scope.kind === 'section-role'
      ? track.role === scope.role : track.id === scope.trackId);
    if (!source || !tracks.length || !PART_CONTROLS[tracks[0].role].length
      || (mode !== 'overrides' && mode !== 'effective') || !sectionIds.length
      || sectionIds.some((id) => !current.arrangement.some((section) => section.id === id))) return undefined;
    const destinations = new Set(sectionIds.filter((id) => includeSource || id !== source.id));
    const sourcePatch = scope.kind === 'section-role'
      ? source.rolePartOverrides?.[scope.role] : source.trackPartOverrides?.[scope.trackId];
    if (!destinations.size || (mode === 'overrides' && !Object.keys(sourcePatch ?? {}).length)) return current;
    // Copy existing validated values, including imported semitone values. This action doesn't select new knob values.
    const snapshots = mode === 'effective' ? tracks.map((track) => ({ id: track.id,
      patch: settingsValues(resolvePartTrack(track, source, current.melodyGlobal).generatorSettings, track.role) as PartSettingsPatch })) : [];
    let changed = false;
    const arrangement = current.arrangement.map((section) => {
      if (!destinations.has(section.id)) return section;
      if (mode === 'overrides' && scope.kind === 'section-role') {
        const previous = section.rolePartOverrides?.[scope.role];
        const patch = copyPartSettings({ ...previous, ...sourcePatch });
        if (partPatchesEqual(previous, patch)) return section;
        changed = true;
        return { ...section, rolePartOverrides: { ...section.rolePartOverrides, [scope.role]: patch } };
      }
      const trackPartOverrides = { ...section.trackPartOverrides };
      let sectionChanged = false;
      if (mode === 'overrides' && scope.kind === 'section-track') {
        const previous = trackPartOverrides[scope.trackId];
        const patch = copyPartSettings({ ...previous, ...sourcePatch });
        sectionChanged = !partPatchesEqual(previous, patch);
        trackPartOverrides[scope.trackId] = patch;
      } else {
        for (const snapshot of snapshots) {
          if (!partPatchesEqual(trackPartOverrides[snapshot.id], snapshot.patch)) sectionChanged = true;
          trackPartOverrides[snapshot.id] = copyPartSettings(snapshot.patch);
        }
      }
      if (!sectionChanged) return section;
      changed = true;
      return { ...section, trackPartOverrides };
    });
    return changed ? { ...current, arrangement } : current;
  }

  importProjectJson(json: string, destination: ProjectOpenDestination = 'preference'): boolean {
    return this.importProject(json, destination);
  }

  importProject(input: CompositionProject | string, destination: ProjectOpenDestination = 'preference'): boolean {
    const source = typeof input === 'string' ? 'imported JSON' : 'imported project';
    try {
      const value: unknown = typeof input === 'string' ? JSON.parse(input) : input;
      const project = decodeProject(value, DEFAULT_SECTION_TYPE_CHANCES, Math.random);
      if (!project) {
        this.warnProjectLoadFailure(source, value);
        return false;
      }
      // Reject unusable musical states before creating or replacing a tab.
      for (const track of project.tracks) {
        phraseForTrack(project, track);
        resolvedTrackPhrase(project, track);
      }
      const replace = destination === 'replace' || (destination === 'preference' && this.uiPreferences.replaceCurrentProjectTab());
      const tab: ProjectTab = { id: replace
        ? this.activeProjectTabId() : globalThis.crypto.randomUUID(), project, past: [], future: [], automaticSeed: BigInt(project.seed) === 0n };
      if (replace) this.portableSaves.delete(tab.id);
      this.tabs.update(tabs => replace ? tabs.map(item => item.id === tab.id ? tab : item) : [...tabs, tab]);
      this.activateTab(tab);
      return true;
    } catch (error) {
      console.warn(`Could not load project from ${source}.`, error);
      return false;
    }
  }

  setSoundbankName(soundbankName: string): void {
    const current = this.state();
    if (soundbankName !== (current.soundbankName ?? 'synth')) {
      const tracks = current.tracks.some(track => track.instrumentTone) ? current.tracks.map(clearInstrumentTone) : current.tracks;
      this.publishHistoryEdit(current, { ...current, soundbankName, tracks });
    }
  }

  randomizeSeed(): void {
    this.updateSettings({ seed: this.randomCompositionSeed() });
  }

  private randomCompositionSeed(): string {
    const values = new Int32Array(1);
    globalThis.crypto.getRandomValues(values);
    return String(values[0] || 1);
  }

  updateSettings(patch: Partial<Pick<CompositionProject, 'masterVolumePercent' | 'humanization' | 'midiPadding' | 'midiExportTrackOrder' | 'midiExportChannelPadding' | 'midiCombineDrumTracks' | 'pitchGlideRanges' | 'name' | 'scale' | 'transposeSemitones' | 'tempoBpm' | 'seed' | 'randomizeTempoOnCompose' | 'randomizeModeOnCompose' | 'randomizeHarmonyOnCompose' | 'randomizeTransposeOnCompose' | 'randomizeArrangementOnCompose' | 'arrangementPreview' | 'arrangementManual' | 'arrangementVariationPolicy'>>): void {
    if (patch.scale !== undefined && !isScaleMode(patch.scale)) return;
    if (patch.masterVolumePercent !== undefined && !validVolumePercent(patch.masterVolumePercent)) return;
    if (patch.pitchGlideRanges !== undefined && !validPitchGlideRanges(patch.pitchGlideRanges)) return;
    if (patch.midiExportTrackOrder !== undefined && !['midi-channel', 'track-role'].includes(patch.midiExportTrackOrder)) return;
    if (patch.midiExportChannelPadding !== undefined && typeof patch.midiExportChannelPadding !== 'boolean') return;
    if (patch.midiCombineDrumTracks !== undefined && typeof patch.midiCombineDrumTracks !== 'boolean') return;
    if (patch.transposeSemitones !== undefined
        && (!Number.isInteger(patch.transposeSemitones) || patch.transposeSemitones < -24 || patch.transposeSemitones > 24)) return;
    if (patch.seed !== undefined) {
      if (!/^-?\d+$/.test(patch.seed) || BigInt(patch.seed) < -(1n << 63n) || BigInt(patch.seed) > (1n << 63n) - 1n) return;
      const automatic = BigInt(patch.seed) === 0n;
      this.automaticSeed.set(automatic);
      this.persist();
      if (automatic) {
        const { seed, ...settings } = patch;
        if (Object.keys(settings).length) this.updateSettings(settings);
        return;
      }
    }
    const current = this.state();
    const controlKey = this.controlHistoryKey(['project'], patch);
    if (patch.masterVolumePercent !== undefined && controlKey !== undefined) {
      if (patch.masterVolumePercent !== (current.masterVolumePercent ?? 100)) {
        this.publishHistoryEdit(current, { ...current, masterVolumePercent: patch.masterVolumePercent }, controlKey);
      }
      return;
    }
    this.commit(this.followMode(current, { ...current, ...patch }), controlKey);
  }

  private followMode(current: CompositionProject, proposed: CompositionProject): CompositionProject {
    const { harmonyFollowsMode, manualPhrasesFollowMode } = this.behaviorSettings();
    const next = followHarmonyMode(current, proposed, harmonyFollowsMode);
    return manualPhrasesFollowMode ? followManualPhraseMode(current, next) : next;
  }

  updateRoleGeneratorSettings(role: ArrangedPart, patch: PartSettingsPatch, compactAs?: string): void {
    const current = this.state();
    const controlKey = this.controlHistoryKey(['part', 'global-role', role], patch, compactAs);
    if (role === 'drums' && 'pitch' in patch) return;
    if (!current.tracks.some((track) => track.role === role)) return;
    const tracks = current.tracks.map(track => track.role === role
      ? { ...track, generatorSettings: { ...track.generatorSettings, ...patch } } as CompositionTrack : track);
    this.commit({ ...current, tracks }, controlKey);
  }

  /** Group/global audition gestures persist without entering editing history. */
  toggleTrackMix(trackIds: readonly string[], setting: 'muted' | 'solo', exclusive = false): void {
    const current = this.state();
    const ids = new Set(trackIds);
    const selected = current.tracks.filter(track => ids.has(track.id));
    if (!selected.length) return;
    const enabled = exclusive || !selected.some(track => track.mix[setting]);
    const opposite = setting === 'solo' ? 'muted' : 'solo';
    const tracks = current.tracks.map(track => {
      const mix = ids.has(track.id)
        ? { ...track.mix, [setting]: enabled, ...(enabled ? { [opposite]: false } : {}) }
        : exclusive && setting === 'solo' ? { ...track.mix, solo: false } : track.mix;
      return mix.muted === track.mix.muted && mix.solo === track.mix.solo ? track : { ...track, mix };
    });
    if (tracks.every((track, index) => track === current.tracks[index])) return;
    this.commit({ ...current, tracks });
  }

  updateEditedPhrase(part: ArrangedPart, notes: readonly PhraseNote[]): void {
    if (!ARRANGED_PARTS.includes(part) || !isPhrase(notes)) {
      return;
    }
    const current = this.state();
    const editedPhrase = notes.map((note) => ({ ...note }));
    this.commit({
      ...current,
      editedPhrases: { ...current.editedPhrases, [part]: editedPhrase },
      tracks: this.updatePrimaryTrack(current.tracks, part, { editedPhrase, phraseEdits: undefined }),
    });
  }

  clearEditedPhrase(part: ArrangedPart): void {
    if (!this.state().tracks.some(track => track.role === part && hasManualPhrase(track))) {
      return;
    }
    const current = this.state();
    const editedPhrases = { ...current.editedPhrases };
    delete editedPhrases[part];
    this.commit({ ...current, editedPhrases, tracks: this.updatePrimaryTrack(current.tracks, part, { editedPhrase: undefined, phraseEdits: undefined }) });
  }

  loadTrackPreset(role: ArrangedPart | 'all', tracks: unknown, replace: boolean): PartWorkflowResult {
    const candidate = loadTrackPreset(this.state(), role, tracks, replace,
      (added, section) => generateTrackPresence(added, this.behaviorSettings().sectionTypeChances[section.type]));
    return candidate ? this.commit(candidate) : 'invalid';
  }

  loadSectionRolePreset(sectionId: string, role: ArrangedPart, tracks: unknown): PartWorkflowResult {
    const current = this.state();
    const candidate = loadSectionRolePreset(current, sectionId, role, tracks);
    return candidate ? candidate === current ? 'unchanged' : this.commit(candidate) : 'invalid';
  }

  addTrack(role: ArrangedPart, scorePoint?: { sectionId: string; midi: number; scope?: 'section' | 'global' }): string | undefined {
    const current = this.state();
    if (!ARRANGED_PARTS.includes(role) || current.tracks.length >= 64) return undefined;
    if (scorePoint && (!current.arrangement.some(section => section.id === scorePoint.sectionId)
      || !Number.isInteger(scorePoint.midi) || scorePoint.midi < 0 || scorePoint.midi > 127
      || scorePoint.scope !== undefined && scorePoint.scope !== 'section' && scorePoint.scope !== 'global')) return undefined;
    const count = current.trackRerollCounts?.[role] ?? 0;
    if (scorePoint && count >= 2147483647) return undefined;
    const defaults = DEFAULT_TRACKS.find(track => track.role === role)!;
    const source = scorePoint ? current.tracks.find(track => track.role === role) ?? defaults : defaults;
    const nextNumber = current.tracks.reduce((maximum, track) => {
      const match = new RegExp(`^track-${role}-(\\d+)$`).exec(track.id);
      return match ? Math.max(maximum, Number(match[1])) : maximum;
    }, 0) + 1;
    const id = `track-${role}-${nextNumber}`;
    const channel = assignTrackMidiChannel(role, current.tracks);
    const kit = role === 'drums' && this.behaviorSettings().drumRerollMode === 'kit';
    const retainedPitches = role === 'drums' && (kit || !scorePoint) ? projectDrumPitches(current) : [];
    let drumDefaults = DEFAULT_DRUM_SETTINGS;
    if (retainedPitches.length === MAX_DRUM_SOUNDS && !retainedPitches.includes(drumDefaults.pitch)) {
      // Reuse a supported sound when the kit has no room for the default kick.
      const pitch = scorePoint && source.role === 'drums' ? source.generatorSettings.pitch : retainedPitches.find(isDrumPitch);
      if (pitch !== undefined) drumDefaults = { ...drumDefaults, pitch };
    }
    let track = { ...source, id, name: `${role[0].toUpperCase()}${nextNumber}`, midiChannel: channel,
      mix: { ...source.mix, muted: false, solo: false },
      generatorSettings: copyPartSettings(role === 'drums' ? drumDefaults : source.generatorSettings),
      ...(role === 'drums' ? { drumSlotPitch: undefined } : {}),
      rerollLocked: false,
      instrumentLocked: false,
      ...(kit ? { drumPan: undefined, parameterLocks: undefined, mix: { ...source.mix, muted: false, solo: false, panPercent: 0 } } : {}),
      editedPhrase: undefined,
      phraseGlides: undefined,
      phraseEdits: undefined } as CompositionTrack;
    if (scorePoint && !kit) {
      const members = [...current.tracks.filter(member => member.role === role), track];
      const seed = this.trackRerollSeed(current, role, count);
      const drumContext = { onlyAdd: true, totalTracks: members.length, reservedPitches: projectDrumPitches(current),
        remaining: current.tracks.filter(member => member.role === 'drums').map(member => member.generatorSettings as DrumSettings) };
      const instruments = rerollInstruments(seed, role, current.instrumentGenerationPolicies?.[role] ?? DEFAULT_INSTRUMENT_POLICIES[role], [track], false, drumContext);
      const settings = rerollRoleSettings(seed, role, current.trackGenerationPolicies?.[role] ?? DEFAULT_TRACK_POLICIES[role], instruments, [members.length], drumContext);
      track = { ...instruments[0], generatorSettings: { ...settings[0], ...(role === 'drums' ? {} : { transpose: 0 }) } } as CompositionTrack;
    }
    let arrangement = current.arrangement.map((section) => ({
      ...section,
      trackPresence: { ...section.trackPresence, ...(scorePoint ? { [id]: scorePoint.scope === 'global' || section.id === scorePoint.sectionId }
        : generateTrackPresence([track], this.behaviorSettings().sectionTypeChances[section.type])) },
      ...(scorePoint && role !== 'drums' && section.id === scorePoint.sectionId && section.rolePartOverrides?.[role]?.transpose !== undefined
        ? { trackPartOverrides: { ...section.trackPartOverrides, [id]: { transpose: 0 } } } : {}),
    }));
    if (kit && scorePoint) {
      const staged = { ...current, tracks: [...current.tracks, track], arrangement };
      track = this.planDrumKit(staged, [track], count).find(item => item.id === id) ?? track;
    }
    if (scorePoint && role !== 'drums') {
      const candidate = { ...current, tracks: [...current.tracks, track], arrangement };
      let pitches: number[];
      try {
        pitches = layOutTrackPhrase(candidate, track, false, true).filter(note => note.sectionId === scorePoint.sectionId)
          .map(note => note.midi).sort((a, b) => a - b);
      } catch (error) {
        this.generationFailure.set(error instanceof Error ? error.message : 'The requested music could not be generated.');
        return undefined;
      }
      // Preserve the role's contour and choose the octave nearest the clicked pitch range.
      const middle = pitches.length ? pitches[Math.floor(pitches.length / 2)] : role === 'bass' ? 36 : 60;
      const transpose = Math.max(-36, Math.min(36, (Math.floor(scorePoint.midi / 12) - Math.floor(middle / 12)) * 12));
      track = { ...track, generatorSettings: { ...track.generatorSettings, transpose } } as CompositionTrack;
      arrangement = arrangement.map(section => section.trackPartOverrides?.[id]
        ? { ...section, trackPartOverrides: { ...section.trackPartOverrides, [id]: { transpose } } } : section);
    }
    this.commit({ ...current, tracks: [...current.tracks, track], arrangement,
      ...(scorePoint ? { trackRerollCounts: { ...current.trackRerollCounts, [role]: count + 1 } } : {}) });
    return this.state().tracks.some((candidate) => candidate.id === id) ? id : undefined;
  }

  duplicateTrack(trackId: string, options?: TrackDuplicationOptions): string | undefined {
    const current = this.state();
    if (current.tracks.length >= 64) return undefined;
    const sourceIndex = current.tracks.findIndex((track) => track.id === trackId);
    if (sourceIndex < 0) return undefined;
    const source = current.tracks[sourceIndex];
    const id = this.nextTrackId(current.tracks, source.role);
    const channel = assignTrackMidiChannel(source.role, current.tracks);
    const suffix = ' copy';
    const baseName = source.name.slice(0, MAX_TRACK_NAME_LENGTH - suffix.length).replace(/[\uD800-\uDBFF]$/u, '').trimEnd();
    const duplicate = { ...source, id, name: (baseName + suffix).trimStart(), midiChannel: channel,
      mix: { ...source.mix, muted: false, solo: false },
      generatorSettings: copyPartSettings(source.generatorSettings),
      ...(source.role === 'drums' && options && !options.manualNotes ? { drumSlotPitch: undefined } : {}),
      editedPhrase: !options || options.manualNotes ? source.editedPhrase?.map((note) => ({ ...note })) : undefined,
      phraseEdits: !options || options.manualNotes ? source.phraseEdits?.map(edit => ({ ...edit, notes: edit.notes.map(note => ({ ...note })) })) : undefined,
      phraseGlides: !options || options.manualNotes ? source.phraseGlides : undefined } as CompositionTrack;
    const tracks = [...current.tracks];
    tracks.splice(options ? tracks.length : sourceIndex + 1, 0, duplicate);
    this.commit({ ...current, tracks, arrangement: current.arrangement.map((section) => ({
      ...section,
      trackPresence: { ...section.trackPresence, [id]: (!options || options.presences) && (section.trackPresence[source.id] ?? false) },
      ...((!options || options.manualNotes) && section.generatedTrackIds?.includes(source.id) ? { generatedTrackIds: [...section.generatedTrackIds, id] } : {}),
      ...((!options || options.manualNotes) && section.trackPhrases?.[source.id] !== undefined ? { trackPhrases: { ...section.trackPhrases, [id]: section.trackPhrases[source.id].map(note => ({ ...note })) } } : {}),
      ...((!options || options.manualNotes) && section.trackGlides?.[source.id] !== undefined ? { trackGlides: { ...section.trackGlides, [id]: section.trackGlides[source.id] } } : {}),
      ...(options?.presences && options.variations && section.variations ? { variations: { ...section.variations,
        choices: [...section.variations.choices, ...section.variations.choices.filter(choice => choice.trackId === source.id)
          .map(choice => ({ ...structuredClone(choice), trackId: id }))] } } : {}),
      trackPartOverrides: (!options || options.presences && options.overrides) && section.trackPartOverrides?.[source.id]
        ? { ...section.trackPartOverrides, [id]: copyPartSettings(section.trackPartOverrides[source.id]) } : section.trackPartOverrides,
    })) });
    return this.state().tracks.some(track => track.id === id) ? id : undefined;
  }

  updateTrack(trackId: string, patch: TrackVoicing & { name?: string; midiChannel?: number; mix?: Partial<MixChannelSettings> }): void {
    const current = this.state();
    const index = current.tracks.findIndex((track) => track.id === trackId);
    if (index < 0 || !validTrackVoicing(patch)
        || (patch.name !== undefined && (!patch.name.trim() || patch.name.length > MAX_TRACK_NAME_LENGTH))
        || (patch.midiChannel !== undefined && (!Number.isInteger(patch.midiChannel) || patch.midiChannel < 1 || patch.midiChannel > 16))
        || (patch.mix?.program !== undefined && (!Number.isInteger(patch.mix.program) || patch.mix.program < 0 || patch.mix.program > 127))
        || (patch.mix?.volumePercent !== undefined && !validVolumePercent(patch.mix.volumePercent))
        || (patch.mix?.panPercent !== undefined && (!Number.isInteger(patch.mix.panPercent) || patch.mix.panPercent < -100 || patch.mix.panPercent > 100))
        || (patch.mix?.muted !== undefined && typeof patch.mix.muted !== 'boolean')
        || (patch.mix?.solo !== undefined && typeof patch.mix.solo !== 'boolean')) return;
    const tracks = [...current.tracks];
    const track = tracks[index];
    if (track.role === 'drums' && ((patch.midiChannel !== undefined && patch.midiChannel !== 10)
      || patch.mix?.program !== undefined)) return;
    tracks[index] = { ...track, ...patch, name: patch.name?.trim() ?? track.name,
      ...(track.role === 'drums' && patch.mix?.panPercent !== undefined ? { drumPan: 'fixed' as const } : {}),
      mix: patch.mix ? { ...track.mix, ...patch.mix,
        ...(patch.mix.volumePercent !== undefined ? { volumePercent: normalizeVolumePercent(patch.mix.volumePercent) } : {}),
        ...(patch.mix.solo === true ? { muted: false } : patch.mix.muted === true ? { solo: false } : {}) } : track.mix };
    if (patch.mix?.program !== undefined && patch.mix.program !== track.mix.program) {
      delete (tracks[index] as { instrumentPool?: string }).instrumentPool;
      tracks[index] = clearInstrumentTone(tracks[index]);
    }
    const controlKey = Object.keys(patch).length === 1
      ? this.controlHistoryKey(['track', trackId, ...(patch.mix ? ['mix'] : [])], patch.mix ?? patch) : undefined;
    if (controlKey !== undefined && patch.mix?.volumePercent !== undefined) {
      if (tracks[index].mix.volumePercent !== track.mix.volumePercent) {
        this.publishHistoryEdit(current, { ...current, tracks }, controlKey);
      }
      return;
    }
    this.commit({ ...current, tracks }, controlKey);
  }

  reassignMidiChannels(mode: MidiChannelAssignmentMode): void {
    const current = this.state();
    const channels = reassignTrackMidiChannels(current.tracks, mode);
    const tracks = current.tracks.map(track => ({ ...track, midiChannel: channels.get(track.id)! }));
    this.commit({ ...current, tracks });
  }

  updateTrackInstrumentTone(trackId: string, program: number, soundbankName: string, key: InstrumentToneKey,
    value: number | undefined): void {
    const current = this.state();
    const track = current.tracks.find(item => item.id === trackId);
    if (!track || track.role === 'drums' || track.mix.program !== program || soundbankName !== (current.soundbankName ?? 'synth')
      || value !== undefined && !validInstrumentToneValue(key, value)) return;
    const existing = track.instrumentTone?.soundbankName === soundbankName ? track.instrumentTone : undefined;
    if (existing?.[key] === value) return;
    const overrides = { ...existing };
    if (value === undefined) delete overrides[key];
    else overrides[key] = value;
    delete overrides.soundbankName;
    const next = Object.keys(overrides).length ? { ...track, instrumentTone: { soundbankName, ...overrides } } : clearInstrumentTone(track);
    const tracks = current.tracks.map(item => item === track ? next : item);
    this.publishHistoryEdit(current, { ...current, tracks }, this.controlHistoryKey(['track', trackId, 'instrumentTone'], { [key]: value }));
  }

  updateTrackGeneratorSettings(trackId: string, patch: PartSettingsPatch, compactAs?: string): void {
    const current = this.state();
    const index = current.tracks.findIndex((track) => track.id === trackId);
    if (index < 0) return;
    const tracks = [...current.tracks];
    const track = tracks[index];
    const generatorSettings = { ...track.generatorSettings, ...patch };
    const validSettings = track.role === 'melody' ? decodeMelody(generatorSettings) !== undefined
      : track.role === 'bass' ? decodeBass(generatorSettings) !== undefined
      : track.role === 'chords' ? decodeChords(generatorSettings) !== undefined
        : track.role === 'arpeggio' ? decodeArpeggio(generatorSettings) !== undefined
          : decodeDrums(generatorSettings) !== undefined;
    if (!validSettings) return;
    tracks[index] = { ...track, generatorSettings } as CompositionTrack;
    this.commit({ ...current, tracks }, this.controlHistoryKey(['part', 'global-track', trackId], patch, compactAs));
  }

  copyArrangementPhrase(request: ArrangementPhraseCopy): void {
    const current = this.state();
    const next = copyArrangementPhrase(current, request);
    if (next !== current) this.commit(next);
  }

  updateSectionTrackPhrase(sectionId: string, trackId: string, notes: readonly PhraseNote[]): boolean {
    const current = this.state();
    if (!current.tracks.some(track => track.id === trackId) || !current.arrangement.some(section => section.id === sectionId)
      || !isPhrase(notes, MAX_LOCAL_PHRASE_END_BEAT, -64)) return false;
    this.commit({ ...current, arrangement: current.arrangement.map(section => section.id === sectionId
      ? { ...section, trackPhrases: { ...section.trackPhrases, [trackId]: notes.map(note => ({ ...note })) } } : section) });
    return true;
  }

  /** Apply a multi-track phrase draft atomically, including mixed global and section destinations. */
  applyPhraseEdits(edits: readonly { trackId: string; sectionId?: string; notes: readonly PhraseNote[] | null;
    range?: Omit<PhraseRangeEdit, 'notes'> }[],
    glides: readonly { trackId: string; sectionId?: string; edit: PhraseGlideEdit }[] = []): boolean {
    const current = this.state();
    const validTarget = (target: { trackId: string; sectionId?: string }) => current.tracks.some(track => track.id === target.trackId)
      && (target.sectionId === undefined || current.arrangement.some(section => section.id === target.sectionId));
    if ((!edits.length && !glides.length) || glides.some(change => !validTarget(change) || !decodePhraseGlideEdits([change.edit]))
      || edits.some(edit => !validTarget(edit)
      || edit.range !== undefined && (edit.sectionId !== undefined || edit.notes === null
        || !isPhraseRangeEdits([{ ...edit.range, notes: edit.notes }]))
      || edit.notes !== null && !edit.range && !isPhrase(edit.notes, edit.sectionId ? MAX_LOCAL_PHRASE_END_BEAT : undefined,
        edit.sectionId ? -64 : undefined))) return false;
    let tracks = [...current.tracks];
    let arrangement = [...current.arrangement];
    const editedPhrases = { ...current.editedPhrases };
    for (const edit of edits) {
      if (edit.sectionId) {
        arrangement = arrangement.map(section => {
          if (section.id !== edit.sectionId) return section;
          const trackPhrases = { ...section.trackPhrases };
          if (edit.notes === null) delete trackPhrases[edit.trackId];
          else trackPhrases[edit.trackId] = edit.notes.map(note => ({ ...note }));
          if (edit.notes === null) {
            const track = tracks.find(track => track.id === edit.trackId)!;
            const patch = { ...section.rolePartOverrides?.[track.role], ...section.trackPartOverrides?.[track.id] };
            return { ...section, trackPhrases, trackPartOverrides: { ...section.trackPartOverrides,
              [track.id]: transferManualParameters(patch, track.role, resolvePartTrack(track, section).generatorSettings) } };
          }
          return { ...section, trackPhrases };
        });
      } else {
        tracks = tracks.map(track => track.id !== edit.trackId ? track : edit.range && edit.notes !== null
          ? { ...track, phraseEdits: appendPhraseRangeEdit(track.phraseEdits, { ...edit.range, notes: edit.notes }) } as CompositionTrack
          : { ...track, editedPhrase: edit.notes?.map(note => ({ ...note })), phraseEdits: undefined,
              generatorSettings: edit.notes === null ? transferManualParameters(track.generatorSettings, track.role) : track.generatorSettings } as CompositionTrack);
        const track = tracks.find(track => track.id === edit.trackId)!;
        if (edit.notes === null) arrangement = [...this.transferRestoredSectionParameters(arrangement, current.tracks.find(source => source.id === edit.trackId)!)];
        if (tracks.find(candidate => candidate.role === track.role)?.id === track.id) {
          if (track.editedPhrase === undefined) delete editedPhrases[track.role];
          else editedPhrases[track.role] = track.editedPhrase;
        }
      }
    }
    for (const { trackId, sectionId, edit } of glides) {
      if (sectionId !== undefined) {
        arrangement = arrangement.map(section => {
          if (section.id !== sectionId) return section;
          const previous = Object.hasOwn(section.trackGlides ?? {}, trackId) ? section.trackGlides![trackId] : undefined;
          return { ...section, trackGlides: { ...section.trackGlides, [trackId]: appendPhraseGlideEdit(previous, edit) } };
        });
      } else {
        tracks = tracks.map(track => track.id === trackId
          ? { ...track, phraseGlides: appendPhraseGlideEdit(track.phraseGlides, edit) } : track);
      }
    }
    const next = { ...current, tracks, arrangement, editedPhrases };
    if (!isProject(next, DEFAULT_SECTION_TYPE_CHANCES, Math.random)) return false;
    this.commit(next);
    return true;
  }

  updateTrackPhrase(trackId: string, notes: readonly PhraseNote[]): boolean {
    const current = this.state();
    const index = current.tracks.findIndex((track) => track.id === trackId);
    if (index < 0 || !isPhrase(notes)) return false;
    const tracks = [...current.tracks];
    tracks[index] = { ...tracks[index], editedPhrase: notes.map((note) => ({ ...note })), phraseEdits: undefined } as CompositionTrack;
    const isPrimary = current.tracks.find((candidate) => candidate.role === tracks[index].role)?.id === trackId;
    const editedPhrases = isPrimary ? { ...current.editedPhrases, [tracks[index].role]: tracks[index].editedPhrase } : current.editedPhrases;
    this.commit({ ...current, tracks, editedPhrases });
    return true;
  }

  clearTrackPhrase(trackId: string): void {
    const current = this.state();
    const track = current.tracks.find((candidate) => candidate.id === trackId);
    if (!track || !hasManualPhrase(track)) return;
    const tracks = current.tracks.map((candidate) => candidate.id === trackId
      ? { ...candidate, editedPhrase: undefined, phraseEdits: undefined, generatorSettings: transferManualParameters(candidate.generatorSettings, candidate.role) } as CompositionTrack : candidate);
    const isPrimary = current.tracks.find((candidate) => candidate.role === track.role)?.id === trackId;
    const editedPhrases = { ...current.editedPhrases };
    if (isPrimary) delete editedPhrases[track.role];
    const arrangement = this.transferRestoredSectionParameters(current.arrangement, track);
    this.commit({ ...current, tracks, editedPhrases, arrangement });
  }

  private transferRestoredSectionParameters(arrangement: CompositionProject['arrangement'], track: CompositionTrack): CompositionProject['arrangement'] {
    return arrangement.map(section => {
      if (section.trackPhrases?.[track.id] !== undefined) return section;
      const patch = { ...section.rolePartOverrides?.[track.role], ...section.trackPartOverrides?.[track.id] };
      const effective = resolvePartTrack(track, section).generatorSettings;
      if (!Object.keys(effective).some(key => key in MANUAL_PARAMETER_TARGETS)) return section;
      const converted = transferManualParameters(effective, track.role) as unknown as Record<string, unknown>;
      const inherited = transferManualParameters(track.generatorSettings, track.role) as unknown as Record<string, unknown>;
      const next = Object.fromEntries(Object.entries(patch).filter(([key]) => !(key in MANUAL_PARAMETER_TARGETS)));
      for (const [manual, target] of Object.entries(MANUAL_PARAMETER_TARGETS)) {
        if ((effective as unknown as Record<string, unknown>)[manual] === undefined) continue;
        const destination = manual === 'manualLength' && track.role === 'chords' ? 'noteLengthPercent' : target;
        if (converted[destination] !== (next[destination] ?? inherited[destination])) next[destination] = converted[destination];
      }
      return { ...section, trackPartOverrides: { ...section.trackPartOverrides,
        [track.id]: next as PartSettingsPatch } };
    });
  }

  private trackMoveTargetIndex(trackId: string, offset: -1 | 1): number {
    const tracks = this.state().tracks;
    const track = tracks.find(candidate => candidate.id === trackId);
    if (!track) return -1;
    const members = tracks.filter(candidate => candidate.role === track.role);
    const target = members[members.indexOf(track) + offset];
    return target ? tracks.indexOf(target) : -1;
  }

  canMoveTrack(trackId: string, offset: -1 | 1): boolean {
    return this.trackMoveTargetIndex(trackId, offset) >= 0;
  }

  reorderTrack(trackId: string, offset: -1 | 1): void {
    const current = this.state();
    const index = current.tracks.findIndex((track) => track.id === trackId);
    const target = this.trackMoveTargetIndex(trackId, offset);
    if (target < 0) return;
    const tracks = [...current.tracks];
    [tracks[index], tracks[target]] = [tracks[target], tracks[index]];
    this.commit({ ...current, tracks });
  }

  removeTrack(trackId: string): void {
    const current = this.state();
    const track = current.tracks.find((candidate) => candidate.id === trackId);
    if (!track || current.tracks.length <= 1) return;
    const arrangement = current.arrangement.map((section) => {
      const trackPresence = { ...section.trackPresence };
      delete trackPresence[trackId];
      const trackPartOverrides = { ...section.trackPartOverrides };
      delete trackPartOverrides[trackId];
      const trackPhrases = { ...section.trackPhrases };
      delete trackPhrases[trackId];
      const trackGlides = { ...section.trackGlides };
      delete trackGlides[trackId];
      return { ...section, trackPresence, trackPartOverrides,
        ...(section.variations ? { variations: pruneVariations(section.variations, new Set([trackId])) } : {}),
        ...(section.trackPhrases !== undefined ? { trackPhrases } : {}),
        ...(section.trackGlides !== undefined ? { trackGlides } : {}),
        ...(section.generatedTrackIds ? { generatedTrackIds: section.generatedTrackIds.filter(id => id !== trackId) } : {}) };
    });
    this.commit(fitVariationCapacity({ ...current, tracks: current.tracks.filter((candidate) => candidate.id !== trackId), arrangement }));
  }

  addSection(type: SectionType = 'VERSE1', afterIndex = this.state().arrangement.length - 1): void {
    const next = arrangementCommands.addSection(this.state(), type, afterIndex, this.behaviorSettings().sectionTypeChances, Math.random,
      this.behaviorSettings().generateArrangementVariations, this.behaviorSettings().variationRerolls);
    if (next) this.commit(next);
  }

  duplicateSection(index: number): void {
    const next = arrangementCommands.duplicateSection(this.state(), index);
    if (next) this.commit(next);
  }

  removeSection(index: number): void {
    const next = arrangementCommands.removeSection(this.state(), index);
    if (next) this.commit(next);
  }

  moveSection(index: number, offset: -1 | 1): void {
    const next = arrangementCommands.moveSection(this.state(), index, offset);
    if (next) this.commit(next);
  }

  updateSection(index: number, patch: Partial<Pick<ArrangementSection, 'type' | 'measures'>>): void {
    const current = this.state();
    const next = arrangementCommands.updateSection(current, index, patch);
    if (next) this.commit(next, this.controlHistoryKey(['section', current.arrangement[index].id], patch));
  }

  setSectionChordDegree(sectionIndex: number, measureIndex: number, degree: number): void {
    const next = arrangementCommands.setSectionChordDegree(this.state(), sectionIndex, measureIndex, degree);
    if (next) this.commit(next);
  }

  clearSectionChordOverrides(sectionIndex: number): void {
    const next = arrangementCommands.clearSectionChordOverrides(this.state(), sectionIndex);
    if (next) this.commit(next);
  }

  toggleSectionRolePresence(sectionId: string, role: ArrangedPart): void {
    const next = arrangementCommands.toggleSectionRolePresence(this.state(), sectionId, role);
    if (next) this.commit(next);
  }

  setSectionTrackPresence(index: number, trackId: string, present: boolean): void {
    const next = arrangementCommands.setSectionTrackPresence(this.state(), index, trackId, present);
    if (next) this.commit(next);
  }

  clearTrackPresence(trackId: string, sectionId?: string): void {
    const current = this.state();
    if (!current.tracks.some(track => track.id === trackId)
      || sectionId !== undefined && !current.arrangement.some(section => section.id === sectionId)) return;
    this.commit({ ...current, arrangement: current.arrangement.map(section => sectionId === undefined || section.id === sectionId
      ? { ...section, trackPresence: { ...section.trackPresence, [trackId]: false } } : section) });
  }

  /** Explicit toolbar action replaces the whole arrangement independently of Compose policy. */
  randomizeArrangement(): void {
    const seed = BigInt(Math.floor(Math.random() * 0x1000000000000));
    this.commit(arrangementCommands.randomizeArrangement(this.state(), this.behaviorSettings().sectionTypeChances, seed,
      this.behaviorSettings().generateArrangementVariations, this.behaviorSettings().variationRerolls));
  }

  randomizeArrangementPresence(sectionId?: string): void {
    const next = arrangementCommands.randomizeArrangementPresence(this.state(), sectionId, this.behaviorSettings().sectionTypeChances, Math.random);
    if (next) this.commit(next);
  }

  randomizeArrangementVariations(sectionId?: string, policy?: VariationPolicy, seed?: bigint): PartWorkflowResult {
    const next = arrangementCommands.randomizeArrangementVariations(this.state(),
      seed ?? BigInt(Math.floor(Math.random() * 0x1000000000000)), sectionId, policy, this.behaviorSettings().variationRerolls);
    return next ? this.commit(next) : 'invalid';
  }

  setArrangementVariationEnabled(sectionId: string, trackId: string, enabled: boolean): PartWorkflowResult {
    const current = this.state(), section = current.arrangement.find(s => s.id === sectionId);
    if (typeof enabled !== 'boolean' || !section?.variations?.choices.some(c => c.trackId === trackId)) return 'invalid';
    return this.commit({ ...current, arrangement: current.arrangement.map(s => s !== section ? s : {
      ...s, variations: { ...section.variations!, choices: section.variations!.choices.map(c => c.trackId === trackId ? { ...c, enabled } : c) },
    }) });
  }

  resetArrangementVariations(sectionId?: string): PartWorkflowResult {
    const current = this.state();
    if (sectionId !== undefined && !current.arrangement.some(s => s.id === sectionId)) return 'invalid';
    return this.commit({ ...current, arrangement: current.arrangement.map(s => sectionId !== undefined && s.id !== sectionId
      ? s : { ...s, variations: undefined }) });
  }

  applyArrangementVariationDraft(expected: CompositionProject, draft: VariationDraft, options: VariationDraftOptions = {}): PartWorkflowResult {
    const current = this.state();
    if (current !== expected || !draft || typeof draft !== 'object' || Array.isArray(draft)
      || Object.keys(draft).some(id => !current.arrangement.some(section => section.id === id))) return 'invalid';
    if (!options || typeof options !== 'object' || Array.isArray(options)
      || Object.keys(options).some(key => key !== 'presence' && key !== 'policy')
      || options.policy !== undefined && !validVariationPolicy(options.policy, current.tracks.length)) return 'invalid';
    const presence = options.presence;
    if (presence !== undefined && (!presence || typeof presence !== 'object' || Array.isArray(presence)
      || Object.keys(presence).length !== current.arrangement.length
      || current.arrangement.some(section => {
        const flags = presence[section.id];
        return !flags || typeof flags !== 'object' || Array.isArray(flags)
          || Object.keys(flags).length !== current.tracks.length || current.tracks.some(track => typeof flags[track.id] !== 'boolean');
      }))) return 'invalid';
    return this.commit({ ...current,
      ...(options.policy ? { arrangementVariationPolicy: structuredClone(options.policy) } : {}),
      arrangement: current.arrangement.map(section => ({ ...section,
        ...(Object.hasOwn(draft, section.id) ? { variations: draft[section.id] === undefined ? undefined : structuredClone(draft[section.id]) } : {}),
        ...(presence ? { trackPresence: { ...presence[section.id] } } : {}),
      })) });
  }

  setChordDegree(index: number, degree: number): void {
    const chords = getDiatonicChords(BASE_KEY, this.state().scale);
    if (!Number.isInteger(index) || index < 0 || index >= this.state().progression.length
        || !chords.some((chord) => chord.degree === degree)) {
      return;
    }

    const progression = [...this.state().progression];
    progression[index] = degree;
    this.commit({ ...this.state(), progression,
      progressionChords: this.state().progressionChords?.map((chord, i) => i === index ? null : chord) });
  }

  setProgressionChord(index: number, chord: ProgressionChord | null): void {
    const current = this.state();
    if (!Number.isInteger(index) || index < 0 || index >= current.progression.length) return;
    const custom = current.progression.map((_, i) => i === index ? chord : current.progressionChords?.[i] ?? null);
    if (!validProgressionChords(custom, current.progression.length)) return;
    this.commit({ ...current, progressionChords: custom.some(Boolean) ? custom.map(chord => chord ? { ...chord } : null) : undefined });
  }

  moveProgressionChord(from: number, to: number): void {
    const current = this.state();
    if (![from,to].every(index => Number.isInteger(index) && index >= 0 && index < current.progression.length) || from === to) return;
    const reorder = <T>(values: readonly T[]): T[] => { const next = [...values]; next.splice(to, 0, next.splice(from, 1)[0]); return next; };
    this.commit({ ...current, progression: reorder(current.progression),
      progressionChords: current.progressionChords ? reorder(current.progressionChords) : undefined });
  }

  setProgression(progression: readonly number[], custom?: readonly (ProgressionChord | null)[]): PartWorkflowResult {
    const current = this.state(), chords = getDiatonicChords(BASE_KEY, current.scale);
    if (progression.length < 1 || progression.length > MAX_PROGRESSION_CHORDS
        || progression.some(degree => !chords.some(chord => chord.degree === degree))
        || !validProgressionChords(custom, progression.length)) {
      return 'invalid';
    }
    return this.commit({ ...current, progression: [...progression], progressionChords: custom });
  }

  generateProgression(sectionId?: string, sectionScope: boolean | readonly string[] = false, useProjectSeed = false): void {
    const project = this.state(), section = sectionId ? project.arrangement.find(s => s.id === sectionId) : undefined;
    if (sectionId && !section) return;
    const seed = BigInt(useProjectSeed ? project.seed : this.randomCompositionSeed());
    const context = sectionProject(project, section);
    const length = section?.customChords?.length ?? section?.chordDegrees?.length ?? project.progression.length;
    const generated = generateHarmony(seed, length, BASE_KEY, context.scale, project.harmonySettings, project.melodyGlobal);
    if (sectionScope) this.editSectionMusic(item => {
      if (typeof sectionScope !== 'boolean' && item.useMelodyHarmony) return item;
      const local = sectionProject(project, item);
      const count = item.customChords?.length ?? item.chordDegrees?.length ?? project.progression.length;
      const harmony = generateHarmony(seed, count, BASE_KEY, local.scale, project.harmonySettings, project.melodyGlobal);
      return { ...item, chordDegrees: harmony.degrees, customChords: harmony.chords };
    }, typeof sectionScope === 'boolean' ? undefined : sectionScope);
    else if (section) this.setSectionMusicalState(section.id, { chordDegrees: generated.degrees, customChords: generated.chords });
    else this.commit({ ...project, progression: generated.degrees, progressionChords: generated.chords });
  }

  previewProgressionRerolls(sectionId: string | undefined, sectionScope: boolean | readonly string[], roots: ProgressionRoots,
    previous: readonly (readonly HarmonySlot[])[]) {
    const project = this.state();
    const section = project.arrangement.find(item => item.id === sectionId);
    if (sectionId !== undefined && (!section || section.useMelodyHarmony)) return [];
    const sectionIds = typeof sectionScope === 'boolean' ? undefined : sectionScope;
    const targets = sectionScope ? project.arrangement.filter(item => !item.useMelodyHarmony && (!sectionIds || sectionIds.includes(item.id))) : [section];
    if (roots.start !== undefined && roots.end !== undefined && roots.start !== roots.end
      && targets.some(item => progressionRerollDurations(project, item).length === 1)) return [];

    return rollProgressionChoices(project, section, roots, () => BigInt(this.randomCompositionSeed()), previous)
      .map(choice => ({
        slots: choice.slots,
        apply: (): PartWorkflowResult => {
          if (this.state() !== project) return 'invalid';
          if (sectionScope) return this.editSectionMusic(item => {
            if (item.useMelodyHarmony) return item;
            const harmony = item === section ? choice : rollProgression(project, item, choice.seed, roots, choice.rank);
            return { ...item, chordDegrees: harmony.degrees, customChords: harmony.chords };
          }, sectionIds);
          return section ? this.setSectionMusicalState(section.id, { chordDegrees: choice.degrees, customChords: choice.chords })
            : this.setProgression(choice.degrees, choice.chords);
        },
      }));
  }

  addChord(): void {
    if (this.state().progression.length >= 32) {
      return;
    }
    const progression = [...this.state().progression, 1];
    this.commit({ ...this.state(), progression,
      progressionChords: this.state().progressionChords ? [...this.state().progressionChords!, null] : undefined });
  }

  removeChord(index: number): void {
    const progression = this.state().progression.filter((_, chordIndex) => chordIndex !== index);
    if (progression.length > 0 && progression.length !== this.state().progression.length) {
      this.commit({ ...this.state(), progression,
        progressionChords: this.state().progressionChords?.filter((_, chordIndex) => chordIndex !== index) });
    }
  }

  resetProgression(): void {
    this.commit({ ...this.state(), progression: [...DEFAULT_PROJECT.progression], progressionChords: undefined });
  }

  beginPhraseHistory(): void {
    this.lastControlEdit = null;
    this.phraseHistoryBoundary.set({ pastLength: this.past.length, futureLength: this.future.length });
  }

  endPhraseHistory(): void {
    if (!this.phraseHistoryActive()) return;
    this.phraseHistoryBoundary.set(null);
    this.lastControlEdit = null;
  }

  undo(): void {
    this.lastControlEdit = null;
    if (!this.canUndo()) return;
    const previous = this.past.pop()!;
    this.future.push(this.state());
    const restored = preserveAudition(previous, this.state());
    this.state.set(restored);
    this.persist();
    this.refreshHistory();
  }

  redo(): void {
    this.lastControlEdit = null;
    if (!this.canRedo()) return;
    const next = this.future.pop()!;
    this.past.push(this.state());
    const restored = preserveAudition(next, this.state());
    this.state.set(restored);
    this.persist();
    this.refreshHistory();
  }

  private commit(next: CompositionProject, controlKey?: string, validateAllPhrases = false): PartWorkflowResult {
    const current = this.state();
    const kit = reconcileDrumKit(next, current);
    if (!kit) {
      this.generationFailure.set(`A project supports at most ${MAX_DRUM_SOUNDS} distinct drum sounds. Replace an unused sound or choose a sound already in use.`);
      return 'invalid';
    }
    next = kit;
    if (!isProject(next, DEFAULT_SECTION_TYPE_CHANCES, Math.random)) return 'invalid';
    const unchanged = JSON.stringify(current) === JSON.stringify(next);
    if (unchanged && !validateAllPhrases) return 'unchanged';
    // Exercise both the global preview and section/dependency pipeline before
    // publishing signals, changing history or persisting an unusable candidate.
    try {
      if (validateAllPhrases || !samePhraseInputs(current, next)) {
        validateMelodyGrids(next);
        for (const track of next.tracks) {
          phraseForTrack(next, track);
          resolvedTrackPhrase(next, track);
        }
      }
    } catch (error) {
      this.generationFailure.set(error instanceof Error ? error.message : 'The requested music could not be generated.');
      return 'invalid';
    }
    this.generationFailure.set(null);
    if (unchanged) return 'unchanged';
    if (historyContent(current) === historyContent(next)) {
      this.state.set(next);
      this.persist();
      return 'changed';
    }
    this.publishHistoryEdit(current, next, controlKey);
    return 'changed';
  }

  private publishHistoryEdit(current: CompositionProject, next: CompositionProject, controlKey?: string): void {
    const time = performance.now();
    const compact = this.compactHistory() && controlKey !== undefined
      && this.lastControlEdit?.key === controlKey && this.past.length > 0 && this.future.length === 0
      && time - this.lastControlEdit.time < COMPACT_HISTORY_WINDOW_MS;
    if (!compact) {
      this.past.push(current);
      const evicted = this.past.length > MAX_HISTORY;
      if (evicted) this.past.shift();
      const boundary = this.phraseHistoryBoundary();
      if (boundary && (evicted || boundary.futureLength > 0)) {
        // A new branch discards the old redo entries. Trimming the oldest snapshot shifts the opening position.
        this.phraseHistoryBoundary.set({ pastLength: Math.max(0, boundary.pastLength - Number(evicted)), futureLength: 0 });
      }
    }
    this.lastControlEdit = this.compactHistory() && controlKey !== undefined ? { key: controlKey, time } : null;
    this.future.length = 0;
    this.state.set(next);
    this.persist();
    this.refreshHistory();
  }

  private refreshHistory(): void {
    this.historyRevision.update(revision => revision + 1);
  }

  private updatePrimaryTrack(
    tracks: readonly CompositionTrack[],
    role: ArrangedPart,
    patch: { generatorSettings?: MelodySettings | BassSettings | ChordSettings | ArpeggioSettings | DrumSettings;
      mix?: MixChannelSettings; editedPhrase?: readonly PhraseNote[]; phraseEdits?: readonly PhraseRangeEdit[] },
  ): CompositionTrack[] {
    let updated = false;
    return tracks.map((track) => {
      if (updated || track.role !== role) return track;
      updated = true;
      const next = { ...track, ...patch } as CompositionTrack;
      if (patch.mix && patch.mix.program !== track.mix.program) {
        delete (next as { instrumentPool?: string }).instrumentPool;
        return clearInstrumentTone(next);
      }
      return next;
    });
  }

  private nextTrackId(tracks: readonly CompositionTrack[], role: ArrangedPart): string {
    const used = new Set(tracks.map((track) => track.id));
    let index = 1;
    while (used.has(`track-${role}-${index}`)) index++;
    return `track-${role}-${index}`;
  }

  private createDefaultProject(): CompositionProject {
    return copyDefaultProject(this.uiPreferences.newProjectSettings());
  }

  private decodeStoredProject(value: unknown, applyLegacySettings: boolean): CompositionProject | undefined {
    // A pre-split workspace used this installation's generation preferences for every open project.
    const previous = applyLegacySettings && this.uiPreferences.hasStoredPreferences()
      ? this.uiPreferences.newProjectSettings().behaviorSettings : undefined;
    // Normalization was stored separately before the split. Missing project values use the built-in default.
    const { normalizeInstrumentLoudness, ...behaviorSettings } = previous ?? {};
    const restored = Object.keys(behaviorSettings).length && value && typeof value === 'object' && !('behaviorSettings' in value)
      ? { ...value, behaviorSettings } : value;
    return decodeProject(restored, DEFAULT_SECTION_TYPE_CHANCES, Math.random);
  }

  private loadProject(): CompositionProject {
    try {
      const raw = globalThis.sessionStorage?.getItem(STORAGE_KEY);
      if (raw) {
        const value: unknown = JSON.parse(raw);
        const recovery = value && typeof value === 'object' && 'workspaceRecovery' in value
          ? value.workspaceRecovery as Partial<SessionRecovery> | null : undefined;
        const decoded = this.decodeStoredProject(value, recovery?.projectSettingsVersion === undefined);
        if (decoded) {
          this.restoredSession = true;
          if (recovery && typeof recovery.tabId === 'string' && typeof recovery.automaticSeed === 'boolean'
            && (recovery.workspaceRevision === null || typeof recovery.workspaceRevision === 'string')) {
            this.sessionRecovery = { tabId: recovery.tabId, automaticSeed: recovery.automaticSeed,
              portableSaved: recovery.portableSaved === true ? true : undefined,
              workspaceRevision: recovery.workspaceRevision,
              pendingWorkspaceRevisions: Array.isArray(recovery.pendingWorkspaceRevisions)
                ? recovery.pendingWorkspaceRevisions.filter(revision => typeof revision === 'string') : undefined,
              pastSnapshotKeys: Array.isArray(recovery.pastSnapshotKeys) ? recovery.pastSnapshotKeys : undefined,
              futureSnapshotKeys: Array.isArray(recovery.futureSnapshotKeys) ? recovery.futureSnapshotKeys : undefined };
          }
          return decoded;
        }
        this.warnProjectLoadFailure(`session storage (${STORAGE_KEY})`, value);
      }
    } catch (error) {
      console.warn(`Could not load project from session storage (${STORAGE_KEY}).`, error);
    }
    return this.createDefaultProject();
  }

  private warnProjectLoadFailure(source: string, value: unknown): void {
    console.warn(`Could not load project from ${source}.`, projectLoadIssues(value, DEFAULT_SECTION_TYPE_CHANCES, Math.random));
  }

  private persist(): void {
    // Tab snapshots must follow every edit immediately, even before a save runs.
    const current = this.snapshotTab();
    this.tabs.update(tabs => tabs.map(tab => tab.id === current.id ? { ...tab, ...current } : tab));
    this.persistence.schedule();
  }

  private readonly encodeSnapshot = (project: CompositionProject): EncodedSnapshot => {
    const cached = this.encodedSnapshots.get(project);
    if (cached) return cached;
    const encoded = encodeProjectStorage(project);
    this.encodedSnapshots.set(project, encoded);
    return encoded;
  };

  private async writeWorkspace(): Promise<void> {
    const activeId = this.activeProjectTabId();
    const revision = globalThis.crypto.randomUUID();
    const snapshotKey = (project: CompositionProject) => this.workspaceStorage.snapshotKey(
      this.restoredSnapshots.get(project) ?? this.encodedSnapshots.get(project)) ?? null;
    const recovery: SessionRecovery = {
      tabId: activeId, automaticSeed: this.automaticSeed(), workspaceRevision: this.workspaceRevision,
      portableSaved: this.tabs().find(tab => tab.id === activeId)?.portableSaved,
      projectSettingsVersion: PROJECT_SETTINGS_VERSION,
      pendingWorkspaceRevisions: [...this.pendingWorkspaceRevisions],
      pastSnapshotKeys: this.past.map(snapshotKey), futureSnapshotKeys: this.future.map(snapshotKey),
    };
    this.pendingWorkspaceRevisions.add(revision);
    this.latestWorkspaceRevision = revision;
    let sessionSaved = false;
    // The session copy must be available even if a pagehide transaction is interrupted.
    try {
      const activeProject = this.encodeSnapshot(this.state());
      globalThis.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ ...activeProject, workspaceRecovery: recovery }));
      sessionSaved = true;
    } catch (error) {
      console.error('Autosave failed to write the active project to sessionStorage.', error);
    }
    try {
      const diskSnapshot = (project: CompositionProject) => this.restoredSnapshots.get(project) ?? this.encodeSnapshot(project);
      await this.workspaceStorage.write({ activeId, revision, projectSettingsVersion: PROJECT_SETTINGS_VERSION,
        tabs: this.tabs().map(tab => ({ ...tab,
          project: diskSnapshot(tab.project), past: tab.past.map(diskSnapshot), future: tab.future.map(diskSnapshot) })) });
      this.workspaceRevision = revision;
      if (revision === this.latestWorkspaceRevision) this.persistenceFailure.set(null);
    } catch (error) {
      console.error('Autosave failed to write the workspace to IndexedDB.', error);
      if (revision === this.latestWorkspaceRevision) this.persistenceFailure.set(sessionSaved
        ? 'Autosave could not save the workspace. Reloading this tab can recover the active project. Export a project file before closing the tab.'
        : 'Autosave could not save your latest changes. Export a project file before reloading or closing the tab.');
    } finally {
      this.pendingWorkspaceRevisions.delete(revision);
    }
  }
}
