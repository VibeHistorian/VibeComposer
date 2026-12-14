import { DEFAULT_MIDI_PPQ, validMidiPpq } from '../music/midi-resolution';
import { fixedMouseButton, defaultShortcuts, shortcutFromEvent, sameShortcut, type Shortcut, type ShortcutId } from './shortcuts';
import { computed, inject, Injectable, signal } from '@angular/core';
import { EXPORT_NAME_FIELDS, type ExportNameField } from '../project/export-filename';
import { type ArrangedPart, ARRANGED_PARTS } from '../music/part-role';
import { decodeAppearance, adjustedPalette, COLOR_ADJUSTMENTS, COLOR_ADJUSTMENT_SCOPE_OPTIONS, defaultAppearance, FONT_CHOICES, isRoleColor, roleColorTokens, PANEL_LAYOUT_OPTIONS, type PanelLayout, WINDOW_WIDTH_OPTIONS, type WindowWidthLimit, type ColorAdjustment, type FontArea } from './appearance';
import { PART_CONTROLS } from '../music/part-settings';
import { colorLuminance, THEME_COLORS, themeColorTokens, type ThemeColor } from './theme';
import { randomAppearance, type AppearanceMode } from './random-appearance';
import { SCORE_NOTE_SHAPES, type ScoreNoteShape, combinedControlKeys, decodeUiPreferences, defaultQuickSettings, defaultUiPreferences, type QuickSettings, type UiPreferences } from './ui-preferences';

import { SettingsStorage, UI_PREFERENCES_KEY } from './settings-storage';
import { decodeProjectBehavior, decodeProjectSoundSettings, projectBehaviorOverrides, type ProjectBehaviorSettings, type ProjectSoundSettings } from '../project/project-settings';

@Injectable({ providedIn: 'root' })
export class UiPreferencesService {
  private readonly storage = inject(SettingsStorage);
  private readonly state = signal(decodeUiPreferences(this.storage.read(UI_PREFERENCES_KEY)) ?? defaultUiPreferences());
  private latestWrite?: Promise<void>;
  private faviconAccent?: string;
  private readonly draft = signal<QuickSettings | null>(null);
  readonly preferences = this.state.asReadonly();
  readonly newProjectSettings = computed<ProjectSoundSettings & { behaviorSettings?: Partial<ProjectBehaviorSettings> }>(() => {
    const preferences = this.state();
    const behaviorSettings = projectBehaviorOverrides(preferences);
    return behaviorSettings ? { ...preferences.projectDefaults, behaviorSettings } : preferences.projectDefaults;
  });

  updateProjectBehaviorDefaults(patch: Partial<ProjectBehaviorSettings>): void {
    const state = this.state();
    const behavior = decodeProjectBehavior({ ...state, ...patch }, true);
    if (behavior) this.commit({ ...state, ...behavior });
  }

  updateProjectSoundDefaults(patch: ProjectSoundSettings): void {
    const state = this.state();
    const projectDefaults = decodeProjectSoundSettings({ ...state.projectDefaults, ...patch });
    if (projectDefaults) this.commit({ ...state, projectDefaults });
  }

  setRecordingOption(key: 'recordingDiscardOnLoop' | 'recordingOtherTracks' | 'recordingCountIn' | 'recordingTick' | 'keyboardNoteInput' | 'keyboardMatchScale', value: boolean): void { this.commit({ ...this.state(), [key]: value }); }
  setRecordingBeatColumn(value: boolean): void { this.commit({ ...this.state(), recordingBeatColumn: value }); }
  setHarmonySnapping(value: 'off' | 'global' | 'section'): void { this.commit({ ...this.state(), harmonySnapping: value }); }
  setRecordingMode(value: string): void { if (value === 'count-in' || value === 'armed') this.commit({ ...this.state(), recordingMode: value }); }
  readonly midiPpq = computed(() => this.state().midiPpq ?? DEFAULT_MIDI_PPQ);
  setMidiPpq(value: number): void {
    if (validMidiPpq(value)) this.commit({ ...this.state(), midiPpq: value });
  }
  readonly shortcuts = computed(() => this.state().shortcuts);
  readonly capturingShortcut = signal(false);
  matchesShortcut(id: ShortcutId, event: KeyboardEvent | MouseEvent | WheelEvent): boolean {
    if (this.capturingShortcut()) return false;
    const binding = shortcutFromEvent(event);
    return !!binding && this.shortcuts()[id].some(value => sameShortcut(value, binding));
  }
  matchesGestureHint(id: ShortcutId, event: MouseEvent): boolean {
    return this.shortcuts()[id].some(binding => binding.kind === 'mouse' && this.matchesGesture(id, {
      button: Number(binding.input), ctrlKey: event.ctrlKey, metaKey: event.metaKey,
      shiftKey: event.shiftKey, altKey: event.altKey,
    } as MouseEvent));
  }
  matchesGesture(id: ShortcutId, event: MouseEvent): boolean {
    if (this.matchesShortcut(id, event)) return true;
    const modifiers = this.shortcuts().freeGrid;
    return modifiers.some(modifier => this.matchesShortcut(id, {
      button: event.button, ctrlKey: modifier.ctrl ? false : event.ctrlKey, metaKey: modifier.ctrl ? false : event.metaKey,
      shiftKey: modifier.shift ? false : event.shiftKey, altKey: modifier.alt ? false : event.altKey,
    } as MouseEvent));
  }
  matchesModifiers(id: ShortcutId, event: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; altKey?: boolean }): boolean {
    return !this.capturingShortcut() && this.shortcuts()[id].some(binding => binding.kind === 'modifier'
      && (!binding.ctrl || event.ctrlKey || event.metaKey) && (!binding.shift || event.shiftKey) && (!binding.alt || event.altKey));
  }
  setShortcut(id: ShortcutId, binding: Shortcut | null): void {
    const button = fixedMouseButton(id);
    const normalized = binding && button !== undefined ? { ...binding, kind: 'mouse' as const, input: String(button) } : binding;
    this.commit({ ...this.state(), shortcuts: { ...this.shortcuts(), [id]: normalized ? [normalized] : [] } });
  }
  resetShortcuts(): void { this.commit({ ...this.state(), shortcuts: defaultShortcuts() }); }
  readonly compactHistory = computed(() => this.state().compactHistory);
  readonly syncScoreMix = computed(() => this.state().syncScoreMix);
  readonly scoreChordGrid = computed(() => this.state().scoreChordGrid);
  readonly scoreOutlineOtherTracks = computed(() => this.state().scoreOutlineOtherTracks);
  readonly scoreNoteShape = computed(() => this.state().scoreNoteShape);
  setScoreNoteShape(value: string): void {
    if (SCORE_NOTE_SHAPES.some(choice => choice.value === value)) this.commit({ ...this.state(), scoreNoteShape: value as ScoreNoteShape });
  }
  readonly arrangementRowSizing = computed(() => this.state().arrangementRowSizing);
  setArrangementRowSizing(value: string): void {
    if (['expanded', 'adaptive', 'compressed'].includes(value)) this.commit({ ...this.state(), arrangementRowSizing: value as 'expanded' | 'adaptive' | 'compressed' });
  }
  readonly scoreGhostNotes = computed(() => this.state().scoreGhostNotes);
  readonly shrinkPianoRollToVisibleNotes = computed(() => this.state().shrinkPianoRollToVisibleNotes);
  readonly restartPlaybackOnCompose = computed(() => this.state().restartPlaybackOnCompose);
  readonly replaceCurrentProjectTab = computed(() => this.state().replaceCurrentProjectTab);
  setReplaceCurrentProjectTab(enabled: boolean): void {
    if (typeof enabled === 'boolean') this.commit({ ...this.state(), replaceCurrentProjectTab: enabled });
  }
  readonly replacePresetTracks = computed(() => this.state().replacePresetTracks);
  setReplacePresetTracks(enabled: boolean): void {
    if (typeof enabled === 'boolean') this.commit({ ...this.state(), replacePresetTracks: enabled });
  }
  readonly limitInstrumentsToPool = computed(() => this.state().limitInstrumentsToPool);
  readonly discardPhraseNotesOnMidiDrop = computed(() => this.state().discardPhraseNotesOnMidiDrop);
  toggleDiscardPhraseNotesOnMidiDrop(): void {
    this.commit({ ...this.state(), discardPhraseNotesOnMidiDrop: !this.discardPhraseNotesOnMidiDrop() });
  }
  readonly exportNameFields = computed(() => this.state().exportNameFields);
  toggleExportNameField(field: ExportNameField): void {
    const current = this.exportNameFields();
    const exportNameFields = EXPORT_NAME_FIELDS.filter(choice => choice.id === field ? !current.includes(field) : current.includes(choice.id)).map(choice => choice.id);
    this.commit({ ...this.state(), exportNameFields });
  }
  readonly appearance = computed(() => this.state().appearance);
  readonly editingQuickSettings = computed(() => this.draft() !== null);
  readonly quickSettings = computed(() => this.draft() ?? this.state().quickSettings);

  constructor() { this.applyAppearance(this.state()); }

  setPanelLayout(value: string): void {
    if (!PANEL_LAYOUT_OPTIONS.some(option => option.value === value)) return;
    this.commit({ ...this.state(), appearance: { ...this.appearance(), panelLayout: value as PanelLayout } });
  }

  setWindowWidthLimit(value: string): void {
    if (!WINDOW_WIDTH_OPTIONS.some(option => option.value === value)) return;
    this.commit({ ...this.state(), appearance: { ...this.appearance(), windowWidthLimit: value as WindowWidthLimit } });
  }

  setFont(area: FontArea, font: string): void {
    if (!FONT_CHOICES.some(choice => choice.value === font)) return;
    const appearance = this.appearance();
    this.commit({ ...this.state(), appearance: { ...appearance, fonts: { ...appearance.fonts, [area]: font } } });
  }
  setRoleColor(role: ArrangedPart, color: string): void {
    if (!isRoleColor(color)) return;
    const appearance = this.appearance();
    this.commit({ ...this.state(), appearance: { ...appearance, roleColors: { ...appearance.roleColors, [role]: color.toLowerCase() } } });
  }
  resetAppearance(): void { this.commit({ ...this.state(), appearance: defaultAppearance() }); }

  randomizeAppearance(mode: AppearanceMode): void {
    const entropy = globalThis.crypto.getRandomValues(new Uint32Array(2));
    const seed = (BigInt(entropy[0]) << 32n) | BigInt(entropy[1]);
    this.commit({ ...this.state(), appearance: randomAppearance(this.appearance(), seed, mode) });
  }

  toggleResetAdjustments(): void {
    const appearance = this.appearance();
    this.commit({ ...this.state(), appearance: { ...appearance, resetAdjustments: !appearance.resetAdjustments } });
  }

  toggleProgressiveTrackColoring(): void {
    const appearance = this.appearance();
    this.commit({ ...this.state(), appearance: { ...appearance, progressiveTrackColoring: !appearance.progressiveTrackColoring } });
  }

  setColorAdjustmentScope(key: ColorAdjustment, value: string): void {
    const scope = COLOR_ADJUSTMENT_SCOPE_OPTIONS.find(option => option.value === value)?.value;
    if (!scope || !COLOR_ADJUSTMENTS.some(choice => choice.key === key)) return;
    const appearance = this.appearance();
    this.commit({ ...this.state(), appearance: { ...appearance,
      colorAdjustmentScopes: { ...appearance.colorAdjustmentScopes, [key]: scope } } });
  }

  applyAdjustmentsToBaseColors(): void {
    const appearance = this.appearance();
    this.commit({ ...this.state(), appearance: { ...appearance, ...adjustedPalette(appearance),
      colorAdjustments: { brightness: 0, hueShift: 0, saturation: 0 },
    } });
  }

  setColorAdjustment(key: ColorAdjustment, value: number): void {
    if (!COLOR_ADJUSTMENTS.some(choice => choice.key === key) || !Number.isFinite(value)) return;
    const appearance = this.appearance();
    this.commit({ ...this.state(), appearance: { ...appearance,
      colorAdjustments: { ...appearance.colorAdjustments, [key]: Math.max(-50, Math.min(50, value)) } } });
  }

  setArrangementBrightness(key: 'arrangementCellBrightness' | 'arrangementNoteBrightness', value: number): void {
    if (!['arrangementCellBrightness', 'arrangementNoteBrightness'].includes(key) || !Number.isFinite(value)) return;
    this.commit({ ...this.state(), appearance: { ...this.appearance(), [key]: Math.max(-50, Math.min(50, value)) } });
  }

  setScoreBrightness(key: 'scoreRowBrightness' | 'scoreGridBrightness', value: number): void {
    if (!['scoreRowBrightness', 'scoreGridBrightness'].includes(key) || !Number.isFinite(value)) return;
    this.commit({ ...this.state(), appearance: { ...this.appearance(), [key]: Math.max(-50, Math.min(50, value)) } });
  }

  setThemeColor(key: ThemeColor, color: string): void {
    if (!THEME_COLORS.some(choice => choice.key === key) || !isRoleColor(color)) return;
    const appearance = this.appearance();
    this.commit({ ...this.state(), appearance: { ...appearance, themeColors: { ...appearance.themeColors, [key]: color.toLowerCase() } } });
  }

  private applyAppearance(preferences: UiPreferences): void {
    const document = globalThis.document;
    const style = document?.documentElement?.style;
    if (!style) return;
    const compact = preferences.appearance.panelLayout === 'compact';
    for (const [name, value] of Object.entries({
      '--workspace-panel-radius': compact ? '0px' : 'var(--radius-panel)',
      '--workspace-dock-radius': compact ? '0px' : 'var(--radius-panel-large)',
      '--workspace-group-radius': compact ? '0px' : 'var(--radius-control)',
      '--workspace-column-gap': compact ? '1px' : '16px',
      '--workspace-row-gap': compact ? '1px' : '12px',
      '--workspace-group-gap': compact ? '1px' : '9px',
      '--workspace-side-inset': compact ? '0px' : '10px',
      '--workspace-outer-space': compact ? '4px' : '48px',
    })) style.setProperty(name, value);
    const width = preferences.appearance.windowWidthLimit;
    style.setProperty('--workspace-max-width', width === 'none' ? '100vw' : `${width}px`);
    const { scoreRowBrightness, scoreGridBrightness, themeTone } = preferences.appearance;
    const { themeColors, uiColors, roleColors } = adjustedPalette(preferences.appearance);
    for (const [name, color] of Object.entries(themeColorTokens(themeColors, scoreRowBrightness, scoreGridBrightness, uiColors, themeTone === 'mid'))) {
      style.setProperty(name, color);
    }
    for (const [area, font] of Object.entries(preferences.appearance.fonts)) style.setProperty(`--font-${area}`, font);
    for (const role of ARRANGED_PARTS) {
      for (const [name, value] of Object.entries(roleColorTokens(role, roleColors[role], themeColors))) style.setProperty(name, value);
    }
    this.updateFavicon(document, themeColors.accent);
  }

  private updateFavicon(document: Document, accent: string): void {
    if (this.faviconAccent === accent || !document.head) return;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 32;
    const context = canvas.getContext('2d');
    if (!context) return;

    context.fillStyle = accent;
    context.roundRect(0, 0, 32, 32, 8);
    context.fill();

    context.strokeStyle = colorLuminance(accent) > .179 ? '#000000' : '#ffffff';
    context.lineWidth = 3;
    context.lineJoin = 'round';
    context.lineCap = 'round';
    context.beginPath();
    context.moveTo(10, 9);
    context.lineTo(16, 23);
    context.lineTo(22, 9);
    context.stroke();

    const existing = document.head.querySelector<HTMLLinkElement>('link[rel="icon"]');
    const icon = existing ?? document.createElement('link');
    icon.rel = 'icon';
    icon.type = 'image/png';
    icon.href = canvas.toDataURL('image/png');
    if (!existing) document.head.append(icon);
    this.faviconAccent = accent;
  }

  beginQuickSettings(): void { this.draft.set({ ...this.state().quickSettings }); }
  saveQuickSettings(): void {
    const quickSettings = this.draft();
    if (quickSettings) this.commit({ ...this.state(), quickSettings });
    this.draft.set(null);
  }
  resetQuickSettings(role: ArrangedPart): void {
    if (this.draft()) this.draft.update(draft => ({ ...draft!, [role]: defaultQuickSettings()[role] }));
  }
  moveControl(role: ArrangedPart, key: string): void {
    const draft = this.draft();
    if (!draft || !PART_CONTROLS[role].some(control => control.key === key)) return;
    const keys = new Set(draft[role]);
    const pairedKeys = combinedControlKeys(key, role);
    const remove = pairedKeys.some(key => keys.has(key));
    for (const pairedKey of pairedKeys) {
      if (remove) keys.delete(pairedKey); else keys.add(pairedKey);
    }
    this.draft.set({ ...draft, [role]: PART_CONTROLS[role].filter(control => keys.has(control.key)).map(control => control.key) });
  }
  toggleCompactHistory(): void { this.commit({ ...this.state(), compactHistory: !this.compactHistory() }); }
  toggleScoreMixSync(): void { this.commit({ ...this.state(), syncScoreMix: !this.syncScoreMix() }); }
  toggleScoreChordGrid(): void { this.commit({ ...this.state(), scoreChordGrid: !this.scoreChordGrid() }); }
  toggleScoreOutlineOtherTracks(): void { this.commit({ ...this.state(), scoreOutlineOtherTracks: !this.scoreOutlineOtherTracks() }); }

  toggleScoreGhostNotes(): void { this.commit({ ...this.state(), scoreGhostNotes: !this.scoreGhostNotes() }); }
  setPatternSequencerRowsPerBar(enabled: boolean): void {
    this.commit({ ...this.state(), patternSequencerRowsPerBar: enabled });
  }
  setShrinkPianoRollToVisibleNotes(enabled: boolean): void {
    this.commit({ ...this.state(), shrinkPianoRollToVisibleNotes: enabled });
  }
  toggleRestartPlaybackOnCompose(): void { this.commit({ ...this.state(), restartPlaybackOnCompose: !this.restartPlaybackOnCompose() }); }
  toggleLimitInstrumentsToPool(): void { this.commit({ ...this.state(), limitInstrumentsToPool: !this.limitInstrumentsToPool() }); }
  toggleSettingsExplainers(): void {
    this.commit({ ...this.state(), settingsExplainersAsTooltips: !this.state().settingsExplainersAsTooltips });
  }
  importThemeJson(json: string): boolean {
    try {
      const data = JSON.parse(json);
      if (data?.kind !== 'vibecomposer-ui-preferences') return false;
      const appearance = decodeAppearance(data.appearance);
      if (!appearance) return false;
      this.commit({ ...this.state(), appearance });
      return true;
    } catch { return false; }
  }
  exportJson(): string { return JSON.stringify(this.state(), null, 2); }
  hasStoredPreferences(): boolean {
    return this.storage.read(UI_PREFERENCES_KEY) != null;
  }
  flushPersistence(): Promise<void> { return this.latestWrite ?? Promise.resolve(); }
  importJson(json: string): boolean {
    try {
      const data = JSON.parse(json);
      const preferences = decodeUiPreferences(data);
      if (!preferences) return false;
      this.commit(data.sectionTypeChances === undefined
        ? { ...preferences, sectionTypeChances: this.state().sectionTypeChances } : preferences);
      this.draft.set(null);
      return true;
    } catch { return false; }
  }
  private commit(preferences: UiPreferences): void {
    this.applyAppearance(preferences);
    this.state.set(preferences);
    this.latestWrite = this.storage.write(UI_PREFERENCES_KEY, preferences)
      .catch(error => console.warn('Could not save UI preferences to IndexedDB.', error));
  }
}
