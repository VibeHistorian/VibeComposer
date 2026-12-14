import { TooltipDirective } from '../../shared/tooltip.directive';
import { NgTemplateOutlet } from '@angular/common';
import { SettingsRowComponent } from './settings-row.component';
import { MidiInputService } from '../../core/audio/midi-input.service';
import { ARRANGEMENT_ROW_SIZINGS, SCORE_NOTE_SHAPES } from '../../core/ui/ui-preferences';
import { MIDI_PPQ_CHOICES } from '../../core/music/midi-resolution';
import { version } from '../../../../package.json';
import { CdkDrag, CdkDragHandle } from '@angular/cdk/drag-drop';
import { VARIATION_DEFINITIONS, variationStrength } from '../../core/music/arrangement-variation-catalogue';
import { VARIATION_ROWS } from '../../core/music/variation-reroll-settings';
import type { VariationKind } from '../../core/music/arrangement-variation.model';
import type { HarmonyModeScope } from '../../core/music/harmony-mode';
import type { DrumRerollMode, ProjectBehaviorSettings, ProjectSoundSettings } from '../../core/project/project-settings';
import { DEFAULT_SECTION_TYPE_CHANCES } from '../../core/project/section-type-chances';
import type { SectionType } from '../../core/project/arrangement.model';
import type { MelodyGlobalSettings } from '../../core/music/part-settings.model';
import { InstrumentSettingsService } from '../../core/audio/instrument-settings.service';
import { fixedMouseButton, shortcutsConflict, acceptsShortcut, SHORTCUTS, SHORTCUT_PAGES, shortcutFromEvent, shortcutLabel, type ShortcutId } from '../../core/ui/shortcuts';
import { SettingsScopeIndicatorComponent, type SettingScope } from './settings-scope-indicator.component';
import { SelectComponent } from '../../shared/select.component';
import { MelodyGlobalSettingsComponent } from './melody-global-settings.component';
import { UiPreferencesService } from '../../core/ui/ui-preferences.service';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, signal } from '@angular/core';
import { EXPORT_NAME_FIELDS, exportFilename } from '../../core/project/export-filename';
import { downloadProjectFile } from '../../core/project/download-file';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ProjectService } from '../../core/project/project.service';
import { SectionTypeSettingsComponent } from '../section-types/section-type-settings.component';
import { COLOR_ADJUSTMENTS, COLOR_ADJUSTMENT_SCOPE_OPTIONS, DEFAULT_COLOR_ADJUSTMENT_SCOPES, FONT_AREAS, FONT_CHOICES, PANEL_LAYOUT_OPTIONS, WINDOW_WIDTH_OPTIONS, type FontArea } from '../../core/ui/appearance';
import { CompactKnobComponent } from '../../shared/compact-knob.component';
import { ARRANGED_PARTS, type ArrangedPart } from '../../core/music/part-role';
import { THEME_COLORS, type ThemeColor } from '../../core/ui/theme';
import { HARMONY_GENERATIONS } from '../../core/music/contextual-harmony';
import { DEFAULT_HARMONY_SETTINGS, type HarmonySettings } from '../../core/music/harmony-voicing';
import { MidiOutputService } from '../../core/audio/midi-output.service';
import { MAX_DRUM_SOUNDS, type DrumMappingPreference } from '../../core/music/drum-instruments';
import { DEFAULT_PITCH_GLIDE_RANGE, PITCH_GLIDE_RANGES, validPitchGlideRange } from '../../core/music/pitch-glide-range';
import { openInSystemBrowser } from '../../core/wails/wails-api';

interface SettingsCheckboxRow {
  readonly label: string;
  readonly description: string;
  readonly descriptionId?: string;
  readonly scope?: SettingScope;
  readonly ariaLabel: string;
  readonly checked: () => boolean;
  readonly change: (checked: boolean) => void;
}

const PROJECT_CATEGORIES = [
  { id: 'project-general', label: 'General' },
  { id: 'harmony', label: 'Harmony' },
  { id: 'arrangement', label: 'Arrangement' },
  { id: 'variations', label: 'Variations' },
  { id: 'melody', label: 'Melody' },
  { id: 'section-types', label: 'Section Types' },
  { id: 'project-midi', label: 'MIDI' },
] as const;

@Component({
  selector: 'vc-settings-dialog',
  host: { '[class.explainers-as-tooltips]': 'preferences.preferences().settingsExplainersAsTooltips' },
  imports: [TooltipDirective, NgTemplateOutlet, SettingsRowComponent, CdkDrag, CdkDragHandle, SettingsScopeIndicatorComponent, SelectComponent, SectionTypeSettingsComponent, CompactKnobComponent, MelodyGlobalSettingsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './settings-dialog.component.html',
  styleUrl: './settings-dialog.component.css',
})
export class SettingsDialogComponent {
  readonly appVersion = version;
  readonly scoreNoteShapes = SCORE_NOTE_SHAPES;
  readonly arrangementRowSizings = ARRANGEMENT_ROW_SIZINGS;
  readonly maxDrumSounds = MAX_DRUM_SOUNDS;
  readonly isProject = inject<'project' | null>(DIALOG_DATA) === 'project';
  readonly preferences = inject(UiPreferencesService);
  readonly projects = inject(ProjectService);
  readonly behavior = computed(() => this.isProject ? this.projects.behaviorSettings() : this.preferences.preferences());
  readonly defaultSectionTypeChances = DEFAULT_SECTION_TYPE_CHANCES;
  readonly soundSettings = computed<ProjectSoundSettings>(() => this.isProject
    ? this.projects.project() : this.preferences.preferences().projectDefaults);
  readonly defaultPitchGlideRange = computed(() => this.preferences.preferences().projectDefaults.defaultPitchGlideRange
    ?? DEFAULT_PITCH_GLIDE_RANGE);
  readonly pitchGlideRangeOptions = PITCH_GLIDE_RANGES.map(range => ({ value: String(range), label: String(range) }));
  readonly midiChannels = Array.from({ length: 16 }, (_, index) => index + 1);

  updateBehavior(patch: Partial<ProjectBehaviorSettings>): void {
    if (this.isProject) this.projects.updateProjectBehavior(patch);
    else this.preferences.updateProjectBehaviorDefaults(patch);
  }

  setSectionTypeChance(type: SectionType, part: ArrangedPart, chance: number): void {
    const chances = this.behavior().sectionTypeChances;
    this.updateBehavior({ sectionTypeChances: { ...chances, [type]: { ...chances[type], [part]: chance } } });
  }

  setBpmBound(key: 'composeBpmMin' | 'composeBpmMax', event: Event): void {
    const input = event.target as HTMLInputElement;
    this.updateBehavior({ [key]: input.valueAsNumber });
    input.value = String(this.behavior()[key]);
  }

  setHumanization(key: 'timingBeats' | 'durationBeats', value: number): void {
    const humanization = { timingBeats: 0, durationBeats: 0, ...this.soundSettings().humanization, [key]: value };
    if (this.isProject) this.projects.updateSettings({ humanization });
    else this.preferences.updateProjectSoundDefaults({ humanization });
  }

  setPadding(role: ArrangedPart, value: number): void {
    const midiPadding = { ...this.soundSettings().midiPadding, [role]: value };
    if (this.isProject) this.projects.updateSettings({ midiPadding });
    else this.preferences.updateProjectSoundDefaults({ midiPadding });
  }

  setMidiExportTrackOrder(value: string): void {
    if (value !== 'midi-channel' && value !== 'track-role') return;
    if (this.isProject) this.projects.updateSettings({ midiExportTrackOrder: value });
    else this.preferences.updateProjectSoundDefaults({ midiExportTrackOrder: value });
  }

  setMidiExportChannelPadding(enabled: boolean): void {
    if (this.isProject) this.projects.updateSettings({ midiExportChannelPadding: enabled });
    else this.preferences.updateProjectSoundDefaults({ midiExportChannelPadding: enabled });
  }

  setMidiCombineDrumTracks(enabled: boolean): void {
    if (this.isProject) this.projects.updateSettings({ midiCombineDrumTracks: enabled });
    else this.preferences.updateProjectSoundDefaults({ midiCombineDrumTracks: enabled });
  }

  setDefaultPitchGlideRange(value: string): void {
    const range = Number(value);
    if (validPitchGlideRange(range)) this.preferences.updateProjectSoundDefaults({ defaultPitchGlideRange: range });
  }

  setPitchGlideRange(channel: number, value: string): void {
    if (!this.isProject || !validPitchGlideRange(Number(value))) return;
    const ranges = [...this.projects.project().pitchGlideRanges];
    ranges[channel - 1] = Number(value);
    this.projects.updateSettings({ pitchGlideRanges: ranges });
  }

  updateMelody(patch: Partial<MelodyGlobalSettings>): void {
    if (this.isProject) this.projects.updateMelodyGlobal(patch);
    else this.preferences.updateProjectSoundDefaults({ melodyGlobal: { ...this.soundSettings().melodyGlobal, ...patch } });
  }

  updateHarmony(patch: HarmonySettings): void {
    if (this.isProject) this.projects.updateHarmonySettings(patch);
    else this.preferences.updateProjectSoundDefaults({ harmonySettings: { ...this.soundSettings().harmonySettings, ...patch } });
  }

  setVariationEnabled(kind: VariationKind, enabled: boolean): void {
    const current = this.behavior().variationRerolls;
    const allowedKinds = enabled ? [...new Set([...current.allowedKinds, kind])] : current.allowedKinds.filter(value => value !== kind);
    this.updateBehavior({ variationRerolls: { ...current, allowedKinds } });
  }

  setVariationStrength(kind: VariationKind, value: number, falling: boolean): void {
    const current = this.behavior().variationRerolls;
    const patch = kind === 'melody-speed' ? { melodySpeedDelta: value }
      : falling ? { velocityFallDelta: value } : { strengths: { ...current.strengths, [kind]: value } };
    this.updateBehavior({ variationRerolls: { ...current, ...patch } });
  }

  readonly variationGroups = [
    { id: 'shared', label: 'Shared' }, { id: 'melody', label: 'Melody' },
    { id: 'chords', label: 'Chords' }, { id: 'arpeggio', label: 'Arps' }, { id: 'bass', label: 'Bass' }, { id: 'drums', label: 'Drums' },
  ].map(group => ({ ...group, rows: VARIATION_ROWS.filter(row => {
    const roles = VARIATION_DEFINITIONS[row.kind].roles;
    return group.id === 'shared' ? roles.length > 1 : roles.length === 1 && roles[0] === group.id;
  }).map(row => ({ ...row, strengths: (row.kind === 'accompaniment-velocity-ramp' ? [1, -1] as const : [1] as const).flatMap(amount => {
    const spec = variationStrength(row.kind, amount);
    return spec ? [{ ...spec, falling: amount < 0,
      label: row.kind === 'accompaniment-velocity-ramp' ? amount > 0 ? 'Rise points' : 'Fall points' : spec.label,
      ariaLabel: row.kind === 'melody-speed' ? 'Melody speed variation delta' : `${row.label} ${amount < 0 ? 'fall ' : ''}strength` }] : [];
  }) })) }));
  readonly instruments = inject(InstrumentSettingsService);
  async loadSoundfont(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) await this.instruments.load(file);
  }
  readonly ppqOptions = MIDI_PPQ_CHOICES.map(value => ({ value: String(value), label: String(value) }));
  readonly midi = inject(MidiOutputService);
  readonly midiInput = inject(MidiInputService);
  changeDrumMapping(selection: string): void {
    this.updateBehavior({ drumMapping: selection as DrumMappingPreference });
  }
  changeDrumRerollMode(selection: string): void {
    this.updateBehavior({ drumRerollMode: selection as DrumRerollMode });
  }
  changeHarmonyMode(selection: string): void {
    this.updateBehavior({ harmonyFollowsMode: selection as HarmonyModeScope });
  }
  readonly transferMessage = signal('');

  openSource(event: MouseEvent, link: HTMLAnchorElement): void {
    if (openInSystemBrowser(link.href)) {
      event.preventDefault();
    }
  }

  readonly dialog = inject(DialogRef);
  readonly checkboxSettings: Readonly<Record<"arrangement" | "score" | "midi" | "harmony", readonly SettingsCheckboxRow[]>> = {
    arrangement: [
      {
        label: "Generate variations with arrangements",
        description: "Generate variations for new arrangements, inserted sections and Manual arrangement Compose. Turning this off keeps existing choices.",
        descriptionId: "arrangement-variations-description",
        scope: "compose",
        ariaLabel: "Generate arrangement variations",
        checked: () => this.behavior().generateArrangementVariations,
        change: (checked: boolean) => this.updateBehavior({ generateArrangementVariations: checked })
      },
      {
        label: "Reroll presence too",
        description: "Include track presence when rerolling whole-arrangement variations.",
        descriptionId: "variation-presence-description",
        scope: "compose",
        ariaLabel: "Reroll presence too",
        checked: () => this.behavior().rerollPresenceWithVariations,
        change: (checked: boolean) => this.updateBehavior({ rerollPresenceWithVariations: checked })
      }
    ],
    score: [
      {
        label: "Shrink piano roll to visible notes",
        description: "Fit the score's piano roll to the pitch range of the tracks currently shown.",
        descriptionId: "score-shrink-piano-roll-description",
        ariaLabel: "Shrink piano roll to visible notes",
        checked: () => this.preferences.shrinkPianoRollToVisibleNotes(),
        change: (checked: boolean) => this.preferences.setShrinkPianoRollToVisibleNotes(checked)
      },
      {
        label: "Highlight audible",
        description: "Filter the score to tracks audible under the current Solo/Mute settings.",
        descriptionId: "highlight-audible-description",
        ariaLabel: "Highlight audible",
        checked: () => this.preferences.syncScoreMix(),
        change: () => this.preferences.toggleScoreMixSync()
      },
      {
        label: "Chord-based grid subdivisions",
        description: "Show faint lines in each chord's color at its ending beat.",
        descriptionId: "score-chord-grid-description",
        ariaLabel: "Chord-based grid subdivisions",
        checked: () => this.preferences.scoreChordGrid(),
        change: () => this.preferences.toggleScoreChordGrid()
      },
      {
        label: "Outline non-selected tracks",
        description: "Show notes from unselected tracks as outlines in the score.",
        descriptionId: "score-outline-tracks-description",
        ariaLabel: "Outline non-selected tracks",
        checked: () => this.preferences.scoreOutlineOtherTracks(),
        change: () => this.preferences.toggleScoreOutlineOtherTracks()
      },
      {
        label: "Ghost notes from other tracks",
        description: "Show notes from other tracks as faint outlines in the phrase editor.",
        descriptionId: "score-ghost-notes-description",
        ariaLabel: "Ghost notes from other tracks",
        checked: () => this.preferences.scoreGhostNotes(),
        change: () => this.preferences.toggleScoreGhostNotes()
      }
    ],
    midi: [
      {
        label: "Keyboard note input",
        description: "While recording a phrase, keys run from 1–0, Q–P, A–L, Z–M. Match scale/key maps these to the current scale degrees; turn it off for C-major white keys beginning at C2. Keyboard labels appear on the piano roll while recording. Hold Shift to raise a key by one semitone. Rhythm tapping is reassignable in Shortcuts → General (default: backtick).",
        ariaLabel: "Keyboard note input",
        checked: () => this.preferences.preferences().keyboardNoteInput,
        change: (checked: boolean) => this.preferences.setRecordingOption('keyboardNoteInput', checked)
      },
      {
        label: "Match keyboard scale/key",
        description: "Map computer keyboard keys to scale degrees when recording. Hold Shift to raise a note by one semitone.",
        ariaLabel: "Match keyboard scale/key",
        checked: () => this.preferences.preferences().keyboardMatchScale,
        change: (checked: boolean) => this.preferences.setRecordingOption('keyboardMatchScale', checked)
      },
      {
        label: "Recording count-in",
        description: "Wait one full phrase or section loop before capturing input.",
        ariaLabel: "Recording count-in",
        checked: () => this.preferences.preferences().recordingCountIn,
        change: (checked: boolean) => this.preferences.setRecordingOption('recordingCountIn', checked)
      },
      {
        label: "Recording tick",
        description: "Hear strong and weak beats at the project BPM during recording.",
        ariaLabel: "Recording tick",
        checked: () => this.preferences.preferences().recordingTick,
        change: (checked: boolean) => this.preferences.setRecordingOption('recordingTick', checked)
      }
    ],
    harmony: [
      {
        label: "Flatten large chords",
        description: "Also flatten chords with more than three tones.",
        descriptionId: "flatten-large-description",
        scope: "sound",
        ariaLabel: "Flatten large chords",
        checked: () => this.harmonyValues().flattenLargeChords,
        change: (checked: boolean) => this.updateHarmony({ flattenLargeChords: checked })
      },
      {
        label: "Progressive voicing",
        description: "Voice global and explicit section progressions toward the processed prefix. Inferred progressions use the ordinary whole-progression average.",
        descriptionId: "progressive-voicing-description",
        scope: "sound",
        ariaLabel: "Progressive voicing",
        checked: () => this.harmonyValues().progressiveVoicing,
        change: (checked: boolean) => this.updateHarmony({ progressiveVoicing: checked })
      },
      {
        label: "Manual phrases follow Mode",
        description: "When all notes in a pitched manual phrase fit its original mode, global and section Mode changes translate those notes by scale degree.",
        descriptionId: "manual-mode-description",
        scope: "ui",
        ariaLabel: "Manual phrases follow Mode",
        checked: () => this.behavior().manualPhrasesFollowMode,
        change: (checked: boolean) => this.updateBehavior({ manualPhrasesFollowMode: checked })
      }
    ]
  };
  readonly exportNameFields = EXPORT_NAME_FIELDS;
  private readonly previewTime = signal(new Date());
  readonly exportNamePreview = computed(() => exportFilename(this.projects.project(), this.preferences.exportNameFields(), this.previewTime()));
  readonly fontAreas = FONT_AREAS;
  readonly windowWidthOptions = WINDOW_WIDTH_OPTIONS;
  readonly panelLayoutOptions = PANEL_LAYOUT_OPTIONS;
  readonly fontChoices = FONT_CHOICES;
  readonly roles = ARRANGED_PARTS;
  readonly midiExportTrackOrderOptions = [
    { value: 'midi-channel', label: 'By MIDI Channel (drums last)' },
    { value: 'track-role', label: 'By Track Role' },
  ];
  readonly themeColors = THEME_COLORS;
  readonly colorAdjustments = COLOR_ADJUSTMENTS;
  readonly colorAdjustmentScopeOptions = COLOR_ADJUSTMENT_SCOPE_OPTIONS;
  readonly defaultColorAdjustmentScopes = DEFAULT_COLOR_ADJUSTMENT_SCOPES;
  readonly harmonyGenerations = HARMONY_GENERATIONS;
  readonly harmonyValues = computed(() => ({ ...DEFAULT_HARMONY_SETTINGS, ...this.soundSettings().harmonySettings }));
  changeHarmony(selection: string): void {
    this.updateHarmony({ generation: selection as HarmonySettings['generation'] });
  }
  changeThemeColor(key: ThemeColor, event: Event): void { this.preferences.setThemeColor(key, (event.target as HTMLInputElement).value); }
  readonly roleNames: Record<ArrangedPart, string> = { melody: 'Melody', bass: 'Bass', chords: 'Chords', arpeggio: 'Arps', drums: 'Drums' };
  changeFont(area: FontArea, selection: string): void { this.preferences.setFont(area, selection); }
  changeRoleColor(role: ArrangedPart, event: Event): void { this.preferences.setRoleColor(role, (event.target as HTMLInputElement).value); }
  exportPreferences(): void {
    downloadProjectFile(new Blob([this.preferences.exportJson()], { type: 'application/json' }),
      'vibecomposer-ui-preferences', 'json');
    this.transferMessage.set('UI preferences exported.');
  }
  async importPreferences(event: Event, themeOnly = false): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    try {
      this.transferMessage.set((themeOnly ? this.preferences.importThemeJson(await file.text()) : this.preferences.importJson(await file.text()))
        ? (themeOnly ? 'Theme imported.' : 'UI preferences imported.') : 'Invalid UI preferences file. Choose an exported UI preferences JSON.');
    } catch { this.transferMessage.set('Could not read the UI preferences file.'); }
    input.value = '';
  }
  readonly categories = this.isProject ? PROJECT_CATEGORIES.map(page => ({ ...page, children: [] })) : [
    { id: 'midi', label: 'MIDI', children: [] },
    { id: 'project', label: 'Project', children: [] },
    { id: 'behavior', label: 'Behavior', children: [] },
    { id: 'appearance', label: 'Appearance', children: [
      { id: 'appearance', label: 'General' },
      { id: 'score', label: 'Score' },
      { id: 'arrangement-appearance', label: 'Arrangement' },
      { id: 'ui-elements', label: 'UI Elements' },
    ] },
    { id: 'shortcuts', label: 'Shortcuts', children: SHORTCUT_PAGES.map(({ id, label }) => ({ id, label })) },
    { id: 'defaults', label: 'New Project Defaults', children: PROJECT_CATEGORIES },
  ];
  readonly categoryScopes: Readonly<Record<string, readonly SettingScope[]>> = {
    appearance: ['ui'], score: ['ui'], 'arrangement-appearance': ['ui'], 'ui-elements': ['ui'], behavior: ['ui'],
    'project-general': ['compose', 'sound'], variations: ['compose'], harmony: ['ui', 'compose', 'sound'],
    arrangement: ['compose'], melody: ['compose', 'sound'], 'section-types': ['compose'], 'project-midi': ['ui', 'sound'],
    ...Object.fromEntries(SHORTCUT_PAGES.map(page => [page.id, ['ui'] as const])), midi: ['ui'], project: ['ui'],
  };
  readonly selectedCategory = signal(this.isProject ? 'harmony' : 'midi');
  readonly preview = signal(false);

  private captureUntil = 0;
  readonly shortcutPage = computed(() => {
    const page = SHORTCUT_PAGES.find(page => page.id === this.selectedCategory());
    return page ? { ...page, sections: page.groups.map(label => ({ label, actions: SHORTCUTS.filter(action => action.group === label) })) } : null;
  });
  readonly recording = signal<ShortcutId | null>(null);
  readonly shortcutMessage = signal('');
  readonly fixedMouseButton = fixedMouseButton;
  fixedMouseText(id: ShortcutId): string { return ['Left Mouse', 'Middle Mouse', 'Right Mouse'][fixedMouseButton(id)!]; }
  shortcutText(id: ShortcutId): string {
    return this.preferences.shortcuts()[id].map(b => fixedMouseButton(id) === undefined ? shortcutLabel(b)
      : shortcutLabel({ ...b, kind: 'modifier' }) || 'No modifiers').join(' or ') || 'Unassigned';
  }
  recordShortcut(id: ShortcutId): void {
    this.recording.set(id);
    this.preferences.capturingShortcut.set(true);
    this.shortcutMessage.set(fixedMouseButton(id) !== undefined
      ? 'Hold and release the desired modifiers. For no modifiers, click the fixed mouse button. Escape cancels.'
      : SHORTCUTS.find(action => action.id === id)!.defaults[0].kind === 'modifier'
      ? 'Hold and release the desired modifiers. Escape cancels.' : 'Press a key, click a mouse button or scroll, with optional Ctrl, Shift and Alt. Escape cancels.');
  }
  cancelRecording(): void {
    this.recording.set(null);
    this.preferences.capturingShortcut.set(false);
  }
  resetShortcuts(): void { this.cancelRecording(); this.preferences.resetShortcuts(); this.shortcutMessage.set('App defaults restored.'); }
  private captureShortcut = (event: KeyboardEvent | MouseEvent | WheelEvent): void => {
    const id = this.recording();
    if (!id) return;
    if ((event.target as HTMLElement)?.closest?.('[data-cancel-recording]')) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if ('key' in event && event.key === 'Escape') { this.cancelRecording(); return; }
    const action = SHORTCUTS.find(action => action.id === id)!;
    const fixed = fixedMouseButton(id);
    const modifierOnly = fixed !== undefined || action.defaults[0].kind === 'modifier';
    if (modifierOnly && event.type !== 'keyup' && !(fixed !== undefined && event.type === 'pointerdown')) return;
    if (!modifierOnly && event.type === 'keyup') return;
    const captured = modifierOnly && 'key' in event && ['Control', 'Meta', 'Shift', 'Alt'].includes(event.key)
      ? { kind: 'modifier' as const, input: 'held', ctrl: event.ctrlKey || event.metaKey || event.key === 'Control' || event.key === 'Meta',
        shift: event.shiftKey || event.key === 'Shift', alt: event.altKey || event.key === 'Alt' } : shortcutFromEvent(event);
    if (!captured || (fixed !== undefined && captured.kind === 'key')) return;
    const binding = fixed === undefined ? captured : { ...captured, kind: 'mouse' as const, input: String(fixed) };
    if (fixed !== undefined && captured.kind === 'mouse' && captured.input !== String(fixed)) {
      this.shortcutMessage.set('Use ' + this.fixedMouseText(id) + ' or hold and release modifiers.'); return;
    }
    if (!acceptsShortcut(action, binding)) {
      this.shortcutMessage.set(action.defaults[0].kind === 'wheel' ? 'Scroll the wheel with your desired modifiers.'
        : action.defaults[0].kind === 'mouse' ? 'Click a mouse button with your desired modifiers.' : 'Use a key or mouse input supported by this action.');
      return;
    }
    const conflict = SHORTCUTS.find(other => shortcutsConflict(id, other.id, this.preferences.shortcuts(), binding));
    if (conflict) { this.shortcutMessage.set('Already used by ' + conflict.label + '. Clear or change that binding first.'); return; }
    this.captureUntil = performance.now() + 500;
    this.preferences.setShortcut(id, binding);
    this.cancelRecording();
    this.shortcutMessage.set(action.label + ': ' + shortcutLabel(binding));
  };

  constructor() {
    if (this.isProject) return;
    const document = globalThis.document;
    const capture = this.captureShortcut as EventListener;
    for (const type of ['keydown', 'keyup', 'pointerdown', 'wheel']) document.addEventListener(type, capture, { capture: true, passive: false });
    const suppress = (event: Event) => {
      if ((event.target as HTMLElement)?.closest?.('[data-cancel-recording]')) return;
      if (this.recording() || performance.now() < this.captureUntil) { event.preventDefault(); event.stopImmediatePropagation(); }
    };
    for (const type of ['click', 'auxclick', 'contextmenu']) document.addEventListener(type, suppress, true);
    inject(DestroyRef).onDestroy(() => {
      this.cancelRecording();
      for (const type of ['keydown', 'keyup', 'pointerdown', 'wheel']) document.removeEventListener(type, capture, true);
      for (const type of ['click', 'auxclick', 'contextmenu']) document.removeEventListener(type, suppress, true);
    });
    const timer = setInterval(() => this.previewTime.set(new Date()), 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
    effect(() => {
      this.preview.set(['appearance', 'score', 'arrangement-appearance'].includes(this.selectedCategory()));
    });
    effect(onCleanup => {
      const backdrop = this.dialog.overlayRef.backdropElement;
      backdrop?.classList.toggle('appearance-preview', this.preview());
      onCleanup(() => backdrop?.classList.remove('appearance-preview'));
    });
  }
}
