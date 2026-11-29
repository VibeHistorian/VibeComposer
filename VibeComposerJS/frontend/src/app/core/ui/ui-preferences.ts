import type { HarmonyModeScope } from '../music/harmony-mode';
import { DEFAULT_MIDI_PPQ, validMidiPpq } from '../music/midi-resolution';
import { defaultVariationRerolls, decodeVariationRerolls, type VariationRerollPreferences } from './variation-reroll-preferences';
import { decodeShortcuts, defaultShortcuts, type ShortcutBindings } from './shortcuts';
import { PART_CONTROLS, MANUAL_PARAMETER_TARGETS } from '../music/part-settings';
import { decodeAppearance, defaultAppearance, type AppearancePreferences } from './appearance';
import { ARRANGED_PARTS, type ArrangedPart } from '../music/part-role';
import type { DrumMappingPreference } from '../music/drum-instruments';
import { DEFAULT_EXPORT_NAME_FIELDS, EXPORT_NAME_FIELDS, type ExportNameField } from '../project/export-filename';
import { decodeSectionTypeChances, DEFAULT_SECTION_TYPE_CHANCES, type SectionTypeChanceSettings } from '../project/section-type-chances';

export type DrumRerollMode = 'kit' | 'legacy';

export const SCORE_NOTE_SHAPES = [
  { value: 'classic', label: 'Classic' },
  { value: 'triangle', label: 'Triangle' },
  { value: 'instrument', label: 'Instrument-based' },
  { value: 'instrument-log', label: 'Instrument-based (log)' },
] as const;
export type ScoreNoteShape = typeof SCORE_NOTE_SHAPES[number]['value'];

export type QuickSettings = Readonly<Record<ArrangedPart, readonly string[]>>;

/** Joined controls share placement and inheritance in the musical editor. */
export function combinedControlKeys(key: string, role?: ArrangedPart): readonly string[] {
  if (role === 'arpeggio' && ['pattern', 'arpPatternCustom'].includes(key)) return ['pattern', 'arpPatternCustom'];
  const reuseKeys = ['rhythmicReuse', 'motifLength', 'variationLocation'];
  if (role === 'melody' && reuseKeys.includes(key)) return reuseKeys;
  for (const keys of [['feedbackCount', 'feedbackDuration'], ['velocityMin', 'velocityMax'], ['rangeMin', 'rangeMax'], ['ending', 'style', 'form']]) {
    if (keys.includes(key)) return keys;
  }
  const gridKeys = ['hitsPerPattern', 'patternShift'];
  const durationKeys = ['rhythm', 'patternFlip', 'customDurations', 'customDurationChances', 'customDurationRandomWeighting'];
  if ((role === 'melody' || role === 'bass' || role === 'arpeggio') && [...durationKeys, 'customPattern', ...gridKeys].includes(key)) return [...durationKeys, 'customPattern', ...gridKeys];
  if (['rhythm', 'patternFlip', 'customPattern', ...gridKeys].includes(key)) return ['rhythm', 'patternFlip', 'customPattern', ...gridKeys];
  if (key === 'chordSpanFill' || key === 'fillFlip') return ['chordSpanFill', 'fillFlip'];
  return [key];
}
export interface UiPreferences {
  readonly kind: 'vibecomposer-ui-preferences';
  readonly schemaVersion: number;
  readonly composeBpmMin: number;
  readonly composeBpmMax: number;
  readonly compactHistory: boolean;
  readonly recordingOtherTracks: boolean;
  readonly recordingCountIn: boolean;
  readonly recordingLockGrid: boolean;
  readonly recordingDiscardOnLoop: boolean;
  readonly recordingMode: 'count-in' | 'armed';
  readonly recordingTick: boolean;
  readonly keyboardNoteInput: boolean;
  readonly keyboardMatchScale: boolean;
  readonly midiPpq: number;
  readonly settingsExplainersAsTooltips: boolean;
  readonly syncScoreMix: boolean;
  readonly scoreChordGrid: boolean;
  readonly scoreNoteShape: ScoreNoteShape;
  readonly shrinkPianoRollToVisibleNotes: boolean;
  readonly scoreGhostNotes: boolean;
  readonly scoreOutlineOtherTracks: boolean;
  readonly patternSequencerRowsPerBar: boolean;
  readonly restartPlaybackOnCompose: boolean;
  readonly replaceCurrentProjectTab: boolean;
  readonly replacePresetTracks: boolean;
  readonly generateArrangementVariations: boolean;
  readonly variationRerolls: VariationRerollPreferences;
  readonly rerollPresenceWithVariations: boolean;
  readonly limitInstrumentsToPool: boolean;
  readonly drumMapping: DrumMappingPreference;
  readonly drumRerollMode: DrumRerollMode;
  readonly accompanimentFitting: boolean;
  readonly discardPhraseNotesOnMidiDrop: boolean;
  readonly harmonyFollowsMode: HarmonyModeScope;
  readonly manualPhrasesFollowMode: boolean;
  readonly exportNameFields: readonly ExportNameField[];
  readonly quickSettings: QuickSettings;
  readonly appearance: AppearancePreferences;
  readonly shortcuts: ShortcutBindings;
  readonly sectionTypeChances: SectionTypeChanceSettings;
}

export function defaultQuickSettings(): QuickSettings {
  const selected: QuickSettings = {
    melody: [...Object.keys(MANUAL_PARAMETER_TARGETS),
      'chordSpanFill', 'fillFlip', 'ending', 'style', 'form', 'rhythm', 'hitsPerPattern', 'patternShift', 'euclideanPulses',
      'patternFlip', 'customPattern', 'customDurations', 'customDurationChances', 'customDurationRandomWeighting', 'speed', 'fillPauses', 'chordNoteChoices', 'melodyPatternOffsets',
      'patternFlexible', 'pauseChance', 'swingPercent', 'transpose', 'velocityMin', 'velocityMax',
      'feedbackCount', 'feedbackDuration',
    ],
    bass: [...Object.keys(MANUAL_PARAMETER_TARGETS),
      'chordSpanFill', 'fillFlip', 'rhythm', 'hitsPerPattern', 'euclideanPulses', 'patternShift',
      'patternFlip', 'customPattern', 'customDurations', 'customDurationChances', 'customDurationRandomWeighting', 'chordSpan', 'noteVariation', 'octaveInterval', 'transpose',
      'velocityMin', 'velocityMax', 'noteLengthMultiplier',
    ],
    chords: [...Object.keys(MANUAL_PARAMETER_TARGETS),
      'chordSpanFill', 'fillFlip', 'rhythm', 'hitsPerPattern', 'patternShift', 'patternFlip',
      'customPattern', 'chordSpan', 'chordNotesStretch', 'stretchEnabled', 'strum', 'strumType',
      'strumPauseChance', 'voicing', 'noteLengthPercent', 'transpose',
    ],
    arpeggio: [...Object.keys(MANUAL_PARAMETER_TARGETS),
      'chordSpanFill', 'fillFlip', 'rhythm', 'hitsPerPattern', 'patternShift', 'patternFlip', 'customPattern',
      'customDurations', 'customDurationChances', 'customDurationRandomWeighting', 'chordSpan', 'patternRepeat', 'pauseChance', 'chordNotesStretch', 'stretchEnabled', 'pattern',
      'arpPatternRotate', 'arpPatternCustom', 'transpose',
    ],
    drums: [...Object.keys(MANUAL_PARAMETER_TARGETS).filter(key => key !== 'manualTranspose'),
      'chordSpanFill', 'fillFlip', 'rhythm', 'hitsPerPattern', 'euclideanPulses', 'patternShift',
      'patternFlip', 'customPattern', 'velocityMin', 'velocityMax', 'chordSpan', 'pauseChance',
      'swingPercent', 'ghosts',
    ],
  };
  return Object.fromEntries(ARRANGED_PARTS.map(role => [role,
    PART_CONTROLS[role].filter(control => selected[role].includes(control.key)).map(control => control.key)])) as unknown as QuickSettings;
}

export function defaultUiPreferences(): UiPreferences {
  return { kind: 'vibecomposer-ui-preferences', schemaVersion: 1, composeBpmMin: 60, composeBpmMax: 100, compactHistory: true, recordingOtherTracks: false, recordingMode: 'count-in', recordingDiscardOnLoop: true, recordingLockGrid: false, recordingCountIn: false, recordingTick: false, keyboardNoteInput: true, keyboardMatchScale: true, midiPpq: DEFAULT_MIDI_PPQ, settingsExplainersAsTooltips: true, syncScoreMix: false, scoreChordGrid: false, scoreNoteShape: 'classic', shrinkPianoRollToVisibleNotes: false, scoreGhostNotes: true, scoreOutlineOtherTracks: false, patternSequencerRowsPerBar: false, restartPlaybackOnCompose: true, replaceCurrentProjectTab: false, replacePresetTracks: true, generateArrangementVariations: false, variationRerolls: defaultVariationRerolls(), rerollPresenceWithVariations: false, limitInstrumentsToPool: false, drumMapping: 'auto', drumRerollMode: 'kit', accompanimentFitting: true, discardPhraseNotesOnMidiDrop: false, harmonyFollowsMode: 'all', manualPhrasesFollowMode: true, exportNameFields: DEFAULT_EXPORT_NAME_FIELDS, quickSettings: defaultQuickSettings(), appearance: defaultAppearance(), shortcuts: defaultShortcuts(), sectionTypeChances: DEFAULT_SECTION_TYPE_CHANCES };
}

/** Decode atomically, accepting only UI data and retaining the code's control order. */
export function decodeUiPreferences(value: unknown): UiPreferences | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  const sectionTypeChances = data['sectionTypeChances'] === undefined
    ? DEFAULT_SECTION_TYPE_CHANCES : decodeSectionTypeChances(data['sectionTypeChances']);
  if (!sectionTypeChances) return null;
  if (data['kind'] !== 'vibecomposer-ui-preferences' || typeof data['compactHistory'] !== 'boolean'
      || !data['quickSettings'] || typeof data['quickSettings'] !== 'object' || Array.isArray(data['quickSettings'])) return null;
  if (data['settingsExplainersAsTooltips'] !== undefined && typeof data['settingsExplainersAsTooltips'] !== 'boolean') return null;
  if (data['recordingOtherTracks'] !== undefined && typeof data['recordingOtherTracks'] !== 'boolean') return null;
  if (data['recordingDiscardOnLoop'] !== undefined && typeof data['recordingDiscardOnLoop'] !== 'boolean') return null;
  if (data['recordingLockGrid'] !== undefined && typeof data['recordingLockGrid'] !== 'boolean') return null;
  if (data['recordingMode'] !== undefined && !['count-in', 'armed'].includes(data['recordingMode'] as string)) return null;
  if (data['recordingCountIn'] !== undefined && typeof data['recordingCountIn'] !== 'boolean') return null;
  if (data['recordingTick'] !== undefined && typeof data['recordingTick'] !== 'boolean') return null;
  if (data['keyboardMatchScale'] !== undefined && typeof data['keyboardMatchScale'] !== 'boolean') return null;
  if (data['keyboardNoteInput'] !== undefined && typeof data['keyboardNoteInput'] !== 'boolean') return null;
  if (data['midiPpq'] !== undefined && !validMidiPpq(data['midiPpq'])) return null;
  const composeBpmMin = data['composeBpmMin'] ?? 60, composeBpmMax = data['composeBpmMax'] ?? 100;
  if (typeof composeBpmMin !== 'number' || typeof composeBpmMax !== 'number' || !Number.isInteger(composeBpmMin) || !Number.isInteger(composeBpmMax) || composeBpmMin < 30 || composeBpmMax > 240 || composeBpmMin > composeBpmMax) return null;
  const variationRerolls = decodeVariationRerolls(data['variationRerolls']);
  if (!variationRerolls) return null;
  const settings = data['quickSettings'] as Record<string, unknown>;
  const fields = data['exportNameFields'];
  if (fields !== undefined && (!Array.isArray(fields) || fields.some(field => !EXPORT_NAME_FIELDS.some(choice => choice.id === field)))) return null;
  const exportNameFields = fields === undefined ? DEFAULT_EXPORT_NAME_FIELDS
    : EXPORT_NAME_FIELDS.filter(field => (fields as unknown[]).includes(field.id)).map(field => field.id);
  if (data['syncScoreMix'] !== undefined && typeof data['syncScoreMix'] !== 'boolean') return null;
  if (data['scoreChordGrid'] !== undefined && typeof data['scoreChordGrid'] !== 'boolean') return null;
  if (data['scoreOutlineOtherTracks'] !== undefined && typeof data['scoreOutlineOtherTracks'] !== 'boolean') return null;
  if (data['scoreNoteShape'] !== undefined && !SCORE_NOTE_SHAPES.some(choice => choice.value === data['scoreNoteShape'])) return null;
  if (data['shrinkPianoRollToVisibleNotes'] !== undefined && typeof data['shrinkPianoRollToVisibleNotes'] !== 'boolean') return null;
  if (data['scoreGhostNotes'] !== undefined && typeof data['scoreGhostNotes'] !== 'boolean') return null;
  if (data['patternSequencerRowsPerBar'] !== undefined && typeof data['patternSequencerRowsPerBar'] !== 'boolean') return null;
  if (data['replaceCurrentProjectTab'] !== undefined && typeof data['replaceCurrentProjectTab'] !== 'boolean') return null;
  if (data['replacePresetTracks'] !== undefined && typeof data['replacePresetTracks'] !== 'boolean') return null;
  if (data['restartPlaybackOnCompose'] !== undefined && typeof data['restartPlaybackOnCompose'] !== 'boolean') return null;
  if (data['generateArrangementVariations'] !== undefined && typeof data['generateArrangementVariations'] !== 'boolean') return null;
  if (data['rerollPresenceWithVariations'] !== undefined && typeof data['rerollPresenceWithVariations'] !== 'boolean') return null;
  if (data['limitInstrumentsToPool'] !== undefined && typeof data['limitInstrumentsToPool'] !== 'boolean') return null;
  if (data['drumMapping'] !== undefined && !['auto', 'general-midi', 'chromatic'].includes(data['drumMapping'] as string)) return null;
  const drumRerollMode = data['drumRerollMode'] === undefined ? 'kit' : data['drumRerollMode'];
  if (drumRerollMode !== 'kit' && drumRerollMode !== 'legacy') return null;
  const accompanimentFitting = data['accompanimentFitting'] === undefined ? true : data['accompanimentFitting'];
  if (typeof accompanimentFitting !== 'boolean') return null;
  if (data['discardPhraseNotesOnMidiDrop'] !== undefined && typeof data['discardPhraseNotesOnMidiDrop'] !== 'boolean') return null;
  if (data['harmonyFollowsMode'] !== undefined && !['off', 'global', 'all'].includes(data['harmonyFollowsMode'] as string)) return null;
  if (data['manualPhrasesFollowMode'] !== undefined && typeof data['manualPhrasesFollowMode'] !== 'boolean') return null;
  const appearance = data['appearance'] === undefined ? defaultAppearance() : decodeAppearance(data['appearance']);
  if (!appearance) return null;
  const shortcuts = decodeShortcuts(data['shortcuts']);
  if (!shortcuts) return null;
  const quickSettings = { ...defaultQuickSettings() };
  for (const role of ARRANGED_PARTS) {
    const keys = settings[role];
    if (!Array.isArray(keys) || keys.some(key => typeof key !== 'string' || !PART_CONTROLS[role].some(control => control.key === key))) return null;
    quickSettings[role] = PART_CONTROLS[role].filter(control => combinedControlKeys(control.key, role).some(key => keys.includes(key))).map(control => control.key);
  }
  return { kind: 'vibecomposer-ui-preferences', schemaVersion: 1, composeBpmMin, composeBpmMax, compactHistory: data['compactHistory'], recordingOtherTracks: data['recordingOtherTracks'] === true, recordingMode: data['recordingMode'] === 'armed' ? 'armed' : 'count-in', recordingDiscardOnLoop: data['recordingDiscardOnLoop'] !== false, recordingLockGrid: data['recordingLockGrid'] === true, recordingCountIn: data['recordingCountIn'] === true, recordingTick: data['recordingTick'] === true, keyboardNoteInput: data['keyboardNoteInput'] !== false, keyboardMatchScale: data['keyboardMatchScale'] !== false, midiPpq: data['midiPpq'] as number ?? DEFAULT_MIDI_PPQ, settingsExplainersAsTooltips: data['settingsExplainersAsTooltips'] !== false, syncScoreMix: data['syncScoreMix'] === true, scoreChordGrid: data['scoreChordGrid'] === true, scoreNoteShape: data['scoreNoteShape'] as ScoreNoteShape ?? 'classic', shrinkPianoRollToVisibleNotes: data['shrinkPianoRollToVisibleNotes'] === true, scoreGhostNotes: data['scoreGhostNotes'] !== false, scoreOutlineOtherTracks: data['scoreOutlineOtherTracks'] === true, patternSequencerRowsPerBar: data['patternSequencerRowsPerBar'] === true, restartPlaybackOnCompose: data['restartPlaybackOnCompose'] !== false, replaceCurrentProjectTab: data['replaceCurrentProjectTab'] === true, replacePresetTracks: data['replacePresetTracks'] !== false, generateArrangementVariations: data['generateArrangementVariations'] === true, variationRerolls, rerollPresenceWithVariations: data['rerollPresenceWithVariations'] === true, limitInstrumentsToPool: data['limitInstrumentsToPool'] === true, drumMapping: data['drumMapping'] as DrumMappingPreference ?? 'auto', drumRerollMode, accompanimentFitting, discardPhraseNotesOnMidiDrop: data['discardPhraseNotesOnMidiDrop'] === true, harmonyFollowsMode: data['harmonyFollowsMode'] as HarmonyModeScope ?? 'all', manualPhrasesFollowMode: data['manualPhrasesFollowMode'] !== false, exportNameFields, quickSettings, appearance, shortcuts, sectionTypeChances };
}
