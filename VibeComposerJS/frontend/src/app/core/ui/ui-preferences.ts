import { DEFAULT_MIDI_PPQ, validMidiPpq } from '../music/midi-resolution';
import { DEFAULT_PITCH_GLIDE_RANGE } from '../music/pitch-glide-range';
import { decodeShortcuts, defaultShortcuts, type ShortcutBindings } from './shortcuts';
import { PART_CONTROLS, MANUAL_PARAMETER_TARGETS } from '../music/part-settings';
import { decodeAppearance, defaultAppearance, type AppearancePreferences } from './appearance';
import { ARRANGED_PARTS, type ArrangedPart } from '../music/part-role';
import { DEFAULT_EXPORT_NAME_FIELDS, EXPORT_NAME_FIELDS, type ExportNameField } from '../project/export-filename';
import { decodeProjectBehavior, decodeProjectSoundSettings, DEFAULT_PROJECT_BEHAVIOR, FACTORY_PROJECT_SETTINGS, type ProjectBehaviorSettings, type ProjectSoundSettings } from '../project/project-settings';

export const SCORE_NOTE_SHAPES = [
  { value: 'classic', label: 'Classic' },
  { value: 'triangle', label: 'Triangle' },
  { value: 'instrument', label: 'Instrument-based' },
  { value: 'instrument-log', label: 'Instrument-based (log)' },
] as const;
export type ScoreNoteShape = typeof SCORE_NOTE_SHAPES[number]['value'];
export const ARRANGEMENT_ROW_SIZINGS = [
  { value: 'expanded', label: 'Expanded' },
  { value: 'adaptive', label: 'Adaptive' },
  { value: 'compressed', label: 'Compressed' },
] as const;
export type ArrangementRowSizing = typeof ARRANGEMENT_ROW_SIZINGS[number]['value'];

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
  const durationKeys = ['rhythm', 'patternFlip', 'customDurations', 'customDurationChances', 'customDurationRandomWeighting',
    ...(role === 'melody' ? ['customDurationInOrder'] : [])];
  if ((role === 'melody' || role === 'bass' || role === 'arpeggio') && [...durationKeys, 'customPattern', ...gridKeys].includes(key)) return [...durationKeys, 'customPattern', ...gridKeys];
  if (['rhythm', 'patternFlip', 'customPattern', ...gridKeys].includes(key)) return ['rhythm', 'patternFlip', 'customPattern', ...gridKeys];
  if (key === 'chordSpanFill' || key === 'fillFlip') return ['chordSpanFill', 'fillFlip'];
  return [key];
}
export interface UiPreferences extends ProjectBehaviorSettings {
  readonly projectDefaults: ProjectSoundSettings;
  readonly kind: 'vibecomposer-ui-preferences';
  readonly schemaVersion: number;
  readonly compactHistory: boolean;
  readonly recordingOtherTracks: boolean;
  readonly recordingCountIn: boolean;
  readonly recordingDiscardOnLoop: boolean;
  readonly recordingMode: 'count-in' | 'armed';
  readonly recordingTick: boolean;
  readonly recordingBeatColumn: boolean;
  readonly harmonySnapping: 'off' | 'global' | 'section';
  readonly keyboardNoteInput: boolean;
  readonly keyboardMatchScale: boolean;
  readonly midiPpq: number;
  readonly settingsExplainersAsTooltips: boolean;
  readonly syncScoreMix: boolean;
  readonly scoreChordGrid: boolean;
  readonly scoreNoteShape: ScoreNoteShape;
  readonly arrangementRowSizing: ArrangementRowSizing;
  readonly shrinkPianoRollToVisibleNotes: boolean;
  readonly scoreGhostNotes: boolean;
  readonly scoreOutlineOtherTracks: boolean;
  readonly patternSequencerRowsPerBar: boolean;
  readonly restartPlaybackOnCompose: boolean;
  readonly replaceCurrentProjectTab: boolean;
  readonly replacePresetTracks: boolean;
  readonly limitInstrumentsToPool: boolean;
  readonly discardPhraseNotesOnMidiDrop: boolean;
  readonly exportNameFields: readonly ExportNameField[];
  readonly quickSettings: QuickSettings;
  readonly appearance: AppearancePreferences;
  readonly shortcuts: ShortcutBindings;
}

export function defaultQuickSettings(): QuickSettings {
  const selected: QuickSettings = {
    melody: [...Object.keys(MANUAL_PARAMETER_TARGETS),
      'chordSpanFill', 'fillFlip', 'tension', 'ending', 'style', 'form', 'rhythm', 'hitsPerPattern', 'patternShift',
      'patternFlip', 'customPattern', 'customDurations', 'customDurationChances', 'customDurationRandomWeighting', 'customDurationInOrder',
      'targetDirection', 'speed', 'chordNoteChoices', 'melodyPatternOffsets', 'patternFlexible', 'splitChance', 'pauseChance',
      'swingPercent', 'transpose', 'velocityMin', 'velocityMax', 'patternSeed', 'feedbackCount', 'feedbackDuration',
    ],
    bass: [...Object.keys(MANUAL_PARAMETER_TARGETS),
      'chordSpanFill', 'fillFlip', 'rhythm', 'hitsPerPattern', 'euclideanPulses', 'patternShift',
      'patternFlip', 'customPattern', 'customDurations', 'customDurationChances', 'customDurationRandomWeighting',
      'chordSpan', 'noteVariation', 'octaveInterval', 'patternJoinMode', 'transpose',
      'velocityMin', 'velocityMax', 'noteLengthMultiplier', 'patternSeed', 'offset',
    ],
    chords: [...Object.keys(MANUAL_PARAMETER_TARGETS),
      'chordSpanFill', 'fillFlip', 'rhythm', 'hitsPerPattern', 'euclideanPulses', 'patternShift', 'patternFlip',
      'customPattern', 'chordSpan', 'pauseChance', 'chordNotesStretch', 'stretchEnabled', 'strum', 'strumType',
      'strumPauseChance', 'patternJoinMode', 'transitionChance', 'transitionSplit', 'voicing', 'noteLengthPercent', 'transpose', 'patternSeed',
    ],
    arpeggio: [...Object.keys(MANUAL_PARAMETER_TARGETS),
      'chordSpanFill', 'fillFlip', 'rhythm', 'hitsPerPattern', 'euclideanPulses', 'patternShift', 'patternFlip', 'customPattern',
      'customDurations', 'customDurationChances', 'customDurationRandomWeighting', 'chordSpan', 'patternRepeat', 'pauseChance',
      'exceptionChance', 'chordNotesStretch', 'stretchEnabled', 'pattern', 'arpPatternRotate', 'arpPatternCustom', 'transpose',
      'patternSeed', 'feedbackCount', 'feedbackDuration',
    ],
    drums: [...Object.keys(MANUAL_PARAMETER_TARGETS),
      'chordSpanFill', 'fillFlip', 'rhythm', 'hitsPerPattern', 'euclideanPulses', 'patternShift',
      'patternFlip', 'customPattern', 'velocityMin', 'velocityMax', 'chordSpan', 'pauseChance',
      'exceptionChance', 'swingPercent', 'ghosts', 'patternSeed',
    ],
  };
  return Object.fromEntries(ARRANGED_PARTS.map(role => [role,
    PART_CONTROLS[role].filter(control => selected[role].includes(control.key)).map(control => control.key)])) as unknown as QuickSettings;
}

export function defaultUiPreferences(): UiPreferences {
  const { behaviorSettings, harmonySettings } = FACTORY_PROJECT_SETTINGS;
  return {
    kind: 'vibecomposer-ui-preferences', schemaVersion: 1,
    ...DEFAULT_PROJECT_BEHAVIOR,
    ...behaviorSettings,
    projectDefaults: { harmonySettings: { ...harmonySettings }, defaultPitchGlideRange: DEFAULT_PITCH_GLIDE_RANGE },
    compactHistory: true,
    recordingOtherTracks: true, recordingMode: 'armed', recordingDiscardOnLoop: true,
    recordingCountIn: true, recordingTick: true,
    recordingBeatColumn: true, harmonySnapping: 'section',
    keyboardNoteInput: true, keyboardMatchScale: true, midiPpq: DEFAULT_MIDI_PPQ,
    settingsExplainersAsTooltips: true, syncScoreMix: true, scoreChordGrid: false,
    scoreNoteShape: 'instrument-log', arrangementRowSizing: 'adaptive', shrinkPianoRollToVisibleNotes: false, scoreGhostNotes: true, scoreOutlineOtherTracks: true,
    patternSequencerRowsPerBar: true, restartPlaybackOnCompose: true, replaceCurrentProjectTab: false,
    replacePresetTracks: true, limitInstrumentsToPool: true, discardPhraseNotesOnMidiDrop: false,
    exportNameFields: DEFAULT_EXPORT_NAME_FIELDS, quickSettings: defaultQuickSettings(),
    appearance: defaultAppearance(), shortcuts: defaultShortcuts(),
  };
}

/** Decode atomically, accepting only UI data and retaining the code's control order. */
export function decodeUiPreferences(value: unknown): UiPreferences | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  const behavior = decodeProjectBehavior(data, true);
  const projectDefaults = data['projectDefaults'] === undefined ? {} : decodeProjectSoundSettings(data['projectDefaults']);
  if (!behavior || !projectDefaults) return null;
  if (data['kind'] !== 'vibecomposer-ui-preferences' || typeof data['compactHistory'] !== 'boolean'
      || !data['quickSettings'] || typeof data['quickSettings'] !== 'object' || Array.isArray(data['quickSettings'])) return null;
  if (data['settingsExplainersAsTooltips'] !== undefined && typeof data['settingsExplainersAsTooltips'] !== 'boolean') return null;
  if (data['recordingOtherTracks'] !== undefined && typeof data['recordingOtherTracks'] !== 'boolean') return null;
  if (data['recordingDiscardOnLoop'] !== undefined && typeof data['recordingDiscardOnLoop'] !== 'boolean') return null;
  if (data['recordingMode'] !== undefined && !['count-in', 'armed'].includes(data['recordingMode'] as string)) return null;
  if (data['recordingCountIn'] !== undefined && typeof data['recordingCountIn'] !== 'boolean') return null;
  if (data['recordingTick'] !== undefined && typeof data['recordingTick'] !== 'boolean') return null;
  if (data['recordingBeatColumn'] !== undefined && typeof data['recordingBeatColumn'] !== 'boolean') return null;
  if (data['harmonySnapping'] !== undefined && !['off', 'global', 'section'].includes(data['harmonySnapping'] as string)) return null;
  if (data['keyboardMatchScale'] !== undefined && typeof data['keyboardMatchScale'] !== 'boolean') return null;
  if (data['keyboardNoteInput'] !== undefined && typeof data['keyboardNoteInput'] !== 'boolean') return null;
  if (data['midiPpq'] !== undefined && !validMidiPpq(data['midiPpq'])) return null;
  const settings = data['quickSettings'] as Record<string, unknown>;
  const fields = data['exportNameFields'];
  if (fields !== undefined && (!Array.isArray(fields) || fields.some(field => !EXPORT_NAME_FIELDS.some(choice => choice.id === field)))) return null;
  const exportNameFields = fields === undefined ? DEFAULT_EXPORT_NAME_FIELDS
    : EXPORT_NAME_FIELDS.filter(field => (fields as unknown[]).includes(field.id)).map(field => field.id);
  if (data['syncScoreMix'] !== undefined && typeof data['syncScoreMix'] !== 'boolean') return null;
  if (data['scoreChordGrid'] !== undefined && typeof data['scoreChordGrid'] !== 'boolean') return null;
  if (data['scoreOutlineOtherTracks'] !== undefined && typeof data['scoreOutlineOtherTracks'] !== 'boolean') return null;
  if (data['scoreNoteShape'] !== undefined && !SCORE_NOTE_SHAPES.some(choice => choice.value === data['scoreNoteShape'])) return null;
  if (data['arrangementRowSizing'] !== undefined && !ARRANGEMENT_ROW_SIZINGS.some(choice => choice.value === data['arrangementRowSizing'])) return null;
  if (data['shrinkPianoRollToVisibleNotes'] !== undefined && typeof data['shrinkPianoRollToVisibleNotes'] !== 'boolean') return null;
  if (data['scoreGhostNotes'] !== undefined && typeof data['scoreGhostNotes'] !== 'boolean') return null;
  if (data['patternSequencerRowsPerBar'] !== undefined && typeof data['patternSequencerRowsPerBar'] !== 'boolean') return null;
  if (data['replaceCurrentProjectTab'] !== undefined && typeof data['replaceCurrentProjectTab'] !== 'boolean') return null;
  if (data['replacePresetTracks'] !== undefined && typeof data['replacePresetTracks'] !== 'boolean') return null;
  if (data['restartPlaybackOnCompose'] !== undefined && typeof data['restartPlaybackOnCompose'] !== 'boolean') return null;
  if (data['limitInstrumentsToPool'] !== undefined && typeof data['limitInstrumentsToPool'] !== 'boolean') return null;
  if (data['discardPhraseNotesOnMidiDrop'] !== undefined && typeof data['discardPhraseNotesOnMidiDrop'] !== 'boolean') return null;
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
  return { kind: 'vibecomposer-ui-preferences', schemaVersion: 1, ...DEFAULT_PROJECT_BEHAVIOR, ...behavior, projectDefaults, compactHistory: data['compactHistory'], recordingOtherTracks: data['recordingOtherTracks'] === true, recordingMode: data['recordingMode'] === 'armed' ? 'armed' : 'count-in', recordingDiscardOnLoop: data['recordingDiscardOnLoop'] !== false, recordingCountIn: data['recordingCountIn'] === true, recordingTick: data['recordingTick'] === true, recordingBeatColumn: data['recordingBeatColumn'] !== false, harmonySnapping: data['harmonySnapping'] === 'off' || data['harmonySnapping'] === 'global' ? data['harmonySnapping'] : 'section', keyboardNoteInput: data['keyboardNoteInput'] !== false, keyboardMatchScale: data['keyboardMatchScale'] !== false, midiPpq: data['midiPpq'] as number ?? DEFAULT_MIDI_PPQ, settingsExplainersAsTooltips: data['settingsExplainersAsTooltips'] !== false, syncScoreMix: data['syncScoreMix'] === true, scoreChordGrid: data['scoreChordGrid'] === true, scoreNoteShape: data['scoreNoteShape'] as ScoreNoteShape ?? 'classic', arrangementRowSizing: data['arrangementRowSizing'] as ArrangementRowSizing ?? 'adaptive', shrinkPianoRollToVisibleNotes: data['shrinkPianoRollToVisibleNotes'] === true, scoreGhostNotes: data['scoreGhostNotes'] !== false, scoreOutlineOtherTracks: data['scoreOutlineOtherTracks'] === true, patternSequencerRowsPerBar: data['patternSequencerRowsPerBar'] === true, restartPlaybackOnCompose: data['restartPlaybackOnCompose'] !== false, replaceCurrentProjectTab: data['replaceCurrentProjectTab'] === true, replacePresetTracks: data['replacePresetTracks'] !== false, limitInstrumentsToPool: data['limitInstrumentsToPool'] === true, discardPhraseNotesOnMidiDrop: data['discardPhraseNotesOnMidiDrop'] === true, exportNameFields, quickSettings, appearance, shortcuts };
}
