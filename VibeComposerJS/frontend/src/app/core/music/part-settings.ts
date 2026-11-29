import type { ArrangedPart } from './part-role';
import { resolveVariationPatch } from './arrangement-variations';
import type { ArrangementSection } from '../project/arrangement.model';
import type { CommonPartSettings, MelodyGlobalSettings, PartSettingsPatch } from './part-settings.model';
import type { CompositionTrack } from '../project/track.model';
import { CHORD_SPAN_FILLS } from './chord-span-fill';
import { BASS_RHYTHMS, ARPEGGIO_RHYTHMS, RHYTHM_PATTERNS, MELODY_RHYTHMS } from './rhythm-patterns';
import { DEFAULT_CUSTOM_VELOCITIES, isVelocityPattern } from './velocity-pattern';
import { STRUM_TYPES } from './chord-strum';
import { ARPEGGIO_PATTERNS, MAX_ARPEGGIO_PATTERN_LENGTH } from './arpeggio-pattern';
import { DEFAULT_DURATIONS, DEFAULT_DURATION_CHANCES, isDurations, type Durations } from './durations';

export type PartSettingValue = string | number | boolean | readonly number[] | Durations;

export interface PartControl {
  readonly key: string;
  readonly label: string;
  readonly kind: 'number' | 'integer' | 'integers' | 'choice' | 'boolean' | 'pattern' | 'velocities' | 'durations';
  readonly minimum?: number;
  readonly maximum?: number;
  readonly step?: number;
  readonly allowedValues?: readonly number[];
  readonly unit?: string;
  readonly options?: readonly (string | number)[];
  readonly defaultValue?: PartSettingValue;
  readonly description?: string;
  /** Opt in when a numeric value is too long for the knob's center. */
  readonly showValueBelow?: boolean;
  readonly advanced?: boolean;
  readonly allowEmpty?: boolean;
}

const number = (key: string, label: string, minimum: number, maximum: number, defaultValue?: number, unit = '%'): PartControl =>
  ({ key, label, kind: 'number', minimum, maximum, defaultValue, unit,
    advanced: ['noteLengthMultiplier', 'noteLengthPercent', 'exceptionChance', 'offset'].includes(key) });
const choice = (key: string, label: string, options: readonly (string | number)[]): PartControl => ({ key, label, kind: 'choice', options });
const fill: readonly PartControl[] = [
  { ...choice('chordSpanFill', 'FILL', CHORD_SPAN_FILLS), defaultValue: 'ALL',
    description: 'ODD plays chord slots 2, 4, … and EVEN plays 1, 3, …. HALF1 plays the first half of each section in beats, and HALF2 plays the second half.' },
  { key: 'fillFlip', label: 'Fill flip', kind: 'boolean', defaultValue: false,
    description: 'Invert the fill, including swapping the active half of a section. ALL + Fill flip produces silence.' },
];
const pitched: readonly PartControl[] = [{ ...number('transpose', 'Transpose', -36, 36, 0, ' st'), step: 12 },
  number('velocityMin', 'Min velocity', 1, 127, 69, ''), number('velocityMax', 'Max velocity', 1, 127, 89, '')];

export const MELODY_TRANSPOSES: readonly number[] = Object.freeze(Array.from({ length: 7 }, (_, index) => index * 12 - 36)
  .flatMap((octave) => [octave, octave + 5, octave + 7]).filter((value) => value <= 36));

const rhythmControls: readonly PartControl[] = [
  { ...choice('rhythm', 'PATTERN', RHYTHM_PATTERNS),
    description: 'Choose a rhythm within each chord. Euclid distributes Pulses across Hits; Fill independently selects which chords play.' },
    { ...number('hitsPerPattern', 'Hits', 1, 32, 8, ''),
      description: 'Grid subdivisions per four-beat chord. Pattern rests mean fewer sounded notes than the Hits value.' },
    { ...number('euclideanPulses', 'Pulses', 0, 32, 4, ''),
      description: 'Sounded slots in the Euclidean rhythm before Pattern flip. Uses at most Hits pulses; the requested value is retained when Hits is reduced.' },
    { ...number('patternShift', 'Shift', 0, 8, 0, ''),
      description: 'Rotate the rhythm right. Static patterns rotate padded eight-slot repeats before trimming; Euclid rotates the Hits-length grid.' },
    { key: 'patternFlip', label: 'Pattern flip', kind: 'boolean', defaultValue: false,
      description: 'Invert notes and rests inside the chord rhythm grid. Fill still determines which chords play.' },
    { key: 'customPattern', label: 'Custom grid', kind: 'pattern', defaultValue: Object.freeze(Array(32).fill(1)),
      description: 'Click or drag to paint sounded slots and rests; Enter or Space toggles a slot. Edits follow Shift and Pattern flip. Hidden cells are retained when Hits changes.' },
    { key: 'useCustomVelocities', label: 'Custom velocities', kind: 'boolean', defaultValue: false, advanced: true,
      description: 'Use the velocity grid instead of random Min/Max velocity. Disabling retains your grid.' },
    { key: 'customVelocities', label: 'Velocity grid', kind: 'velocities', defaultValue: DEFAULT_CUSTOM_VELOCITIES, advanced: true,
      description: 'Velocity per displayed subdivision (0–127). Zero silences a hit. Values stay at their subdivision when rhythm Shift/Flip changes, and hidden cells survive Hits changes.' }
];

const span = number('chordSpan', 'Span', 1, 4, 1, ' chords');
const pause = number('pauseChance', 'Pause', 0, 100, 0);
const split = number('exceptionChance', 'Split', 0, 100, 0);
const swing = number('swingPercent', 'Swing', 0, 100, 50);
const voices: readonly PartControl[] = [number('chordNotesStretch', 'Voices', 2, 6, 3, ''),
  { key: 'stretchEnabled', label: 'Use voices', kind: 'boolean', defaultValue: false }];
export const MANUAL_PARAMETER_TARGETS: Readonly<Record<string, string>> = {
  manualTranspose: 'transpose', manualLength: 'noteLengthMultiplier', manualOffset: 'offset',
  manualDelayCount: 'feedbackCount', manualDelayDuration: 'feedbackDuration', manualDelayVelocity: 'feedbackVol',
};
const manualControls: readonly PartControl[] = [
  { ...number('manualTranspose', 'Transpose', -36, 36, 0, ' st'), description: 'Transpose stored manual pitches in semitones.' },
  { ...number('manualLength', 'Length', 25, 200, 100), description: 'Scale manual note durations; keep onsets unchanged.' },
  number('manualOffset', 'Offset', -1000, 1000, 0, ' /1000 beat'),
  number('manualDelayCount', 'Delays', 0, 5, 0, ''),
  number('manualDelayDuration', 'Delay duration', -2000, 2000, 750, ' /1000 beat'),
  number('manualDelayVelocity', 'Delay velocity', 10, 150, 65),
];
const common: readonly PartControl[] = [
  ...manualControls,
  { key: 'patternSeed', label: 'Seed', kind: 'integer', minimum: -2147483648, maximum: 2147483647, defaultValue: 0, advanced: true,
    description: 'Java int part seed. Zero follows the project/track seed; this changes notes without rerolling settings.' },
  number('offset', 'Offset', -1000, 1000, 0, ' /1000 beat'),
  { ...number('feedbackCount', 'Delays', 0, 5, 0, ''), advanced: true },
  { ...number('feedbackDuration', 'FB duration', -2000, 2000, 750, ' /1000 beat'), advanced: true },
  { ...number('feedbackVol', 'FB velocity', 10, 150, 65), advanced: true },
];

const durationControls: readonly PartControl[] = [
  { key: 'customDurations', label: 'Custom durations', kind: 'durations', defaultValue: DEFAULT_DURATIONS },
  { key: 'customDurationChances', label: 'Duration chances', kind: 'integers', minimum: 0, maximum: 100, defaultValue: DEFAULT_DURATION_CHANCES },
  { key: 'customDurationRandomWeighting', label: 'Weighted durations', kind: 'boolean', defaultValue: false },
];

/** Only expose settings with a working musical consumer in this buildout slice. */
export const PART_CONTROLS: Readonly<Record<ArrangedPart, readonly PartControl[]>> = {
  melody: [...fill,
    number('rangeMin', 'Melody Low MIDI', 0, 127, 48, ''),
    number('rangeMax', 'Melody High MIDI', 0, 127, 72, ''),
    number('tension', 'Melody Tension', 0, 100, 35),
    { ...choice('ending', 'Ending', ['OPEN', 'CLOSED', 'LOOP']), defaultValue: 'LOOP' },
    { ...choice('style', 'Style', ['TONAL', 'MODAL', 'JAZZ']), defaultValue: 'TONAL' },
    { ...choice('form', 'Form', ['STATEMENT_VARIATION', 'QUESTION_ANSWER', 'SENTENCE', 'CONTINUOUS']), defaultValue: 'STATEMENT_VARIATION' },
    { ...choice('rhythm', 'PATTERN', ['melody1', ...RHYTHM_PATTERNS, 'durations']), defaultValue: 'melody1',
      description: 'melody1 generates a rhythm. Grid patterns set exact attacks within each chord, with at least two attacks after Join. Durations uses the duration editor.' },
    ...rhythmControls.filter(control => ['hitsPerPattern', 'euclideanPulses', 'patternShift', 'patternFlip', 'customPattern'].includes(control.key)),
    { ...choice('patternJoinMode', 'Pattern Join', ['NOJOIN', 'EXPAND', 'JOIN']), defaultValue: 'NOJOIN',
      description: 'NOJOIN keeps one step per hit. EXPAND sustains into following rests. JOIN ties consecutive hits into one attack. Each chord starts a new grid.' },
    ...durationControls,
    { ...choice('targetDirection', 'DIRECTION', ['ANY', 'ASC', 'DESC']), defaultValue: 'ASC', advanced: true,
      description: 'Direction for this track’s prepared targets and contextual contour. Applies on Compose and Reseed.' },
    { ...number('tonicNoteTarget', 'TONIC%', 0, 100, 0), advanced: true,
      description: 'Requested tonic share before pauses; best-effort correction of nearby noninitial notes.' },
    { ...number('modeNoteTarget', 'MODE%', 0, 100, 0), advanced: true,
      description: 'Requested mode-note share before pauses; protects the first note of each chord.' },
    { ...number('chordNoteTarget', 'CHORD%', 0, 100, 0), advanced: true,
      description: 'Requested chord-tone share before pauses, using the effective progression and Chordlets.' },
    { key: 'emphasizeKey', label: 'Emphasize key', kind: 'boolean', defaultValue: false, advanced: true,
      description: 'Give tonic and mode-important pitches longer durations in new block identities.' },
    { ...number('maxDirectionChanges', 'Max direction changes', 1, 6, 2, ''), advanced: true,
      description: 'Direction-change budget for this track’s block targets and generated shapes.' },
    { ...number('newBlocksChance', 'New blocks', 0, 100, 25), advanced: true,
      description: 'Chance of generating a new block shape instead of choosing a catalogue shape.' },
    { key: 'fillPausesPerChord', label: 'Fill pauses per chord', kind: 'boolean', defaultValue: false, advanced: true,
      description: 'With Fill pauses enabled, protect each chord’s first note and keep rest filling within its chord.' },
    number('speed', 'Speed', -100, 100, 50, ''),
    { ...number('entryPlacement', 'Entry Placement', 0, 100, 0), advanced: true,
      description: 'Leave more space before the phrase enters on an offbeat. Start Note still controls whether the planned entry sounds.' },
    { ...number('rhythmicGrouping', 'Rhythmic Grouping', 0, 100, 0), advanced: true,
      description: 'Gather short attacks into bursts and leave more space between them. Speed and Pause still shape the amount of activity.' },
    { ...number('syncopation', 'Syncopation', -100, 100, 0), advanced: true,
      description: 'Negative values favor the beat. Positive values anticipate the beat. Speed and Pause still shape the underlying rhythm.' },
    { ...number('rhythmicReuse', 'Rhythmic Reuse', 0, 100, 0), advanced: true,
      description: 'Reuse more of the rhythm and rest placements when a Word returns. Phrase endings can still vary.' },
    { ...number('motifLength', 'Motif Length', 0, 8, 0, ' bars'), advanced: true,
      description: 'Repeat a rhythm cell of this length inside the phrase using Rhythmic Reuse. Zero uses the whole phrase.' },
    { ...number('variationLocation', 'Variation Location', -100, 100, 0), advanced: true,
      description: 'With Rhythmic Reuse, negative values favor variation at the opening and positive values favor the tail. Zero keeps the default placement.' },
    { ...number('pitchReuse', 'Pitch Reuse', 0, 100, 0), advanced: true,
      description: 'Favor familiar pitch intervals when a Word returns. Motifs can transpose or adapt to the harmony.' },
    { key: 'fillPauses', label: 'Fill pauses', kind: 'boolean', defaultValue: false,
      description: 'Extend preceding notes through generated pauses. Fill determines which pauses add note duration.' },
    { key: 'chordNoteChoices', label: 'TARGETS', kind: 'integers', minimum: -24, maximum: 24, defaultValue: [0, 2, 2, 4],
      description: 'Comma-separated targets interpreted by global Target mode: chord-note indices, scale-degree offsets from chord roots, or offsets from MIDI 60. The list repeats across progression chords.' },
    { key: 'melodyPatternOffsets', label: 'WORDS', kind: 'integers', minimum: -16, maximum: 16, defaultValue: [1, 2, 1, 3],
      description: 'Comma-separated block identities. Repeated numbers reuse a pattern; negative numbers invert it. This is separate from a rhythm grid.' },
    number('maxBlockChange', 'Max block change', 0, 7, 7, ''), number('blockJump', 'Block jump', 0, 4, 1, ''),
    { key: 'patternFlexible', label: 'Flex', kind: 'boolean', defaultValue: true,
      description: 'Adapt the last block of a reused pattern toward its new target.' },
    { ...number('splitChance', 'Split long', 0, 100, 0), advanced: true,
      description: 'Split skeleton notes longer than 0.7 beat into two notes, or three for selected dotted durations. Later notes are quieter.' },
    { ...number('startNoteChance', 'Start note', 0, 100, 100), advanced: true,
      description: 'Chance to keep the first note of each chord on time. Otherwise delay and shorten it, or silence very short starts; the chord timeline stays fixed.' },
    number('pauseChance', 'Pause', 0, 100, 0), number('swingPercent', 'Swing', 0, 100, 50),
    number('accents', 'Accent', 0, 100, 100),
    { ...number('velocityContrast', 'Velocity Contrast', -100, 100, 0),
      description: 'Negative values emphasize supporting notes. Positive values emphasize arrivals, pickups and strong beats. Zero preserves the seeded dynamics.' },
    { ...number('transpose', 'Transpose', -36, 36, 0, ' st'), allowedValues: MELODY_TRANSPOSES },
    number('velocityMin', 'Min velocity', 1, 127, 80, ''), number('velocityMax', 'Max velocity', 1, 127, 105, ''),
    number('noteLengthMultiplier', 'Note length', 25, 200, 100),
    { ...number('articulationContrast', 'Articulation Contrast', -100, 100, 0), advanced: true,
      description: 'Negative values clip landmarks and extend supporting notes. Positive values let landmarks ring and shorten supporting notes.' },
    ...common],
  bass: [...fill, ...rhythmControls.map(control => control.key === 'rhythm' ? { ...control, options: BASS_RHYTHMS, defaultValue: 'bass1' } : control), ...durationControls, span,
    number('noteVariation', 'Note variance', 0, 100, 20), { key: 'octaveInterval', label: 'Octave interval', kind: 'boolean' },
    { ...choice('patternJoinMode', 'JOIN', ['NOJOIN', 'EXPAND', 'JOIN']), defaultValue: 'NOJOIN', advanced: true,
      description: 'Grid rhythms only. NOJOIN keeps subdivisions; EXPAND sustains through rests; JOIN sustains through consecutive hits and suppresses their retriggers. Java also looks into the next chord within a Span group, before its flip/fill. Omission retains NOJOIN in this translation.' },
    ...pitched, number('noteLengthMultiplier', 'Note length', 25, 200, 100), ...common],
  chords: [...fill, ...rhythmControls, span, pause, swing, ...voices,
    { ...number('strum', 'Strum', 0, 2000, 0, ' /1000 beat'),
      description: 'Spread individual chord tones in time. Zero keeps simultaneous onsets. 31/62/333/666 retain Java’s fractional beat choices.' },
    { ...choice('strumType', 'STRUM↗', STRUM_TYPES), defaultValue: 'ARP_U',
      description: 'ARP rolls evenly; RAND spreads or shuffles tone onsets; HUMAN adds small offsets. U/D determines pitch direction; one tone anchors the hit.' },
    { ...number('strumPauseChance', 'Strum pause', 0, 100, 0), advanced: true,
      description: 'Chance to omit each individual chord tone, independently of the whole-hit Pause setting.' },
    { ...choice('patternJoinMode', 'JOIN', ['NOJOIN', 'EXPAND', 'JOIN']), defaultValue: 'NOJOIN', advanced: true,
      description: 'NOJOIN keeps subdivisions; EXPAND sustains through rests; JOIN sustains through consecutive hits and suppresses retriggers. Lookahead crosses into the next chord within a Span group, before its flip/fill. Long strums cap spillover at 15%.' },
    { ...number('transitionChance', 'Transition chance', 0, 100, 0), advanced: true,
      description: 'Chance to switch later rhythm hits to the next progression chord. Java draws activation and next-chord selection independently; transitions do not create extra rhythm hits.' },
    { ...number('transitionSplit', 'Transition split', 0, 1000, 625, ' /1000 chord'), advanced: true,
      description: 'Position within the current chord at which an activated transition can switch pitch. 625 means 62.5%; 0 starts immediately and 1000 leaves the chord unchanged.' },
    choice('voicing', 'VOICING', ['close', 'open']), number('noteLengthPercent', 'Note length', 25, 200), ...pitched, ...common],
  arpeggio: [...fill, ...rhythmControls.map(control => control.key === 'rhythm' ? { ...control, options: ARPEGGIO_RHYTHMS, defaultValue: 'full' } : control), ...durationControls, span,
    number('patternRepeat', 'Repeat', 1, 4, 1, ''), pause, split, swing, ...voices, choice('pattern', 'DIRECTION', ARPEGGIO_PATTERNS),
    number('arpPatternRotate', 'Rotate', 0, 8, 0, ''),
    { key: 'arpPatternCustom', label: 'Custom direction', kind: 'integers', minimum: -12, maximum: 12, defaultValue: [0, 1, 2], advanced: true,
      description: 'Chord-tone indices; negative values descend below the chord and larger values extend above it. Rotation applies before Hits and Repeat.' },
    { key: 'arpContour', label: 'Contour', kind: 'integers', minimum: -14, maximum: 14, defaultValue: [], allowEmpty: true, advanced: true,
      description: 'Diatonic contour indices replace pitches at intervals across each Span group. Clear the list to disable contour.' },
    { key: 'arpContourChordMode', label: 'Chord-relative contour', kind: 'boolean', defaultValue: false, advanced: true },
    { key: 'useOctaveAdjustments', label: 'Octave adjustments', kind: 'boolean', defaultValue: false, advanced: true,
      description: 'Apply Java’s seeded octave pattern and chord-index octave adjustments.' },
    choice('octaves', 'Octaves', [1, 2]),
    ...pitched, number('noteLengthMultiplier', 'Note length', 25, 200, 100), ...common],
  drums: [...fill, ...rhythmControls.map(control => control.key === 'hitsPerPattern' ? { ...control, defaultValue: 4 }
    : control.key === 'rhythm' ? { ...control, options: MELODY_RHYTHMS } : control),
    number('velocityMin', 'Min velocity', 1, 127, 69, ''), number('velocityMax', 'Max velocity', 1, 127, 89, ''),
    span, pause, split, swing,
    { key: 'ghosts', label: 'Ghosts', kind: 'boolean', defaultValue: false,
      description: 'Play rhythm rests at half velocity on this track’s percussion pitch. Fill and zero velocity still silence notes.' },
    { ...number('humanize', 'Humanize', 0, 100, 0, ' /10000 beat'), advanced: true,
      description: 'Seeded bounded onset and duration variation; the first event stays anchored.' },
    number('noteLengthMultiplier', 'Note length', 25, 200, 100), ...common],
};

export function settingsValues(settings: PartSettingsPatch, role: ArrangedPart): Readonly<Record<string, PartSettingValue>> {
  return Object.fromEntries(PART_CONTROLS[role].map((control) => [control.key,
    (settings as Record<string, PartSettingValue>)[control.key]
      ?? (role === 'arpeggio' && control.key === 'hitsPerPattern' && (settings as { rate?: string }).rate === 'sixteenth' ? 16 : control.defaultValue!)]));
}

/** Arrays are complete musical values, compared by content rather than reference. */
export function partValuesEqual(left: unknown, right: unknown): boolean {
  return Array.isArray(left) && Array.isArray(right)
    ? left.length === right.length && left.every((value, index) => partValuesEqual(value, right[index])) : left === right;
}

/** Patch equality includes explicit inheritance boundaries and ignores object property order. */
export function partPatchesEqual(left: PartSettingsPatch | undefined, right: PartSettingsPatch | undefined): boolean {
  const leftValues = left as Record<string, unknown> | undefined;
  const rightValues = right as Record<string, unknown> | undefined;
  return Object.keys(leftValues ?? {}).length === Object.keys(rightValues ?? {}).length
    && Object.entries(leftValues ?? {}).every(([key, value]) => partValuesEqual(value, rightValues?.[key]));
}

/** An omitted locked value must continue using the existing default. */
export function preserveLockedPartSettings<T extends PartSettingsPatch>(original: T, candidate: T, locks?: readonly string[]): T {
  if (!locks?.length) return candidate;
  const source = original as Record<string, unknown>;
  const settings: Record<string, unknown> = { ...candidate };
  for (const key of locks) {
    if (source[key] === undefined) delete settings[key];
    else settings[key] = source[key];
  }
  return settings as T;
}

/** Array-valued settings belong to their copied track/snapshot, including melody target lists. */
export function copyPartSettings<T extends PartSettingsPatch>(settings: T): T {
  return Object.fromEntries(Object.entries(settings).map(([key, value]) => [key,
    Array.isArray(value) ? value.map(item => Array.isArray(item) ? [...item] : item) : value])) as T;
}

export function decodePartPatch(role: ArrangedPart, value: unknown, enforceSteps = false): PartSettingsPatch | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const result: Record<string, PartSettingValue> = {};
  for (const [key, field] of Object.entries(value)) {
    // Existing scoped rate values remain readable. Hits replaces this coarse UI control.
    if (role === 'arpeggio' && key === 'rate') {
      if (field !== 'eighth' && field !== 'sixteenth') return undefined;
      result[key] = field;
      continue;
    }
    const control = PART_CONTROLS[role].find((candidate) => candidate.key === key);
    if (!control) return undefined;
    if ((control.kind === 'number' || control.kind === 'integer') && (!Number.isInteger(field) || (field as number) < control.minimum! || (field as number) > control.maximum!)) return undefined;
    // Saved values remain readable; new edits follow the control's allowed steps.
    if (enforceSteps && control.step && ((field as number) - control.minimum!) % control.step !== 0) return undefined;
    if (enforceSteps && control.allowedValues && !control.allowedValues.includes(field as number)) return undefined;
    if (control.kind === 'choice' && !control.options!.includes(field as string | number)) return undefined;
    if (control.kind === 'boolean' && typeof field !== 'boolean') return undefined;
    if (control.kind === 'pattern' && (!Array.isArray(field) || field.length !== 32
      || Array.from(field).some((slot) => slot !== 0 && slot !== 1))) return undefined;
    if (control.kind === 'velocities' && !isVelocityPattern(field)) return undefined;
    if (control.kind === 'durations' && !isDurations(field)) return undefined;
    if (key === 'customDurationChances' && (!Array.isArray(field) || field.length !== 10)) return undefined;
    if (control.kind === 'integers' && (!Array.isArray(field) || field.length < (control.allowEmpty ? 0 : 1) || field.length > (key === 'arpPatternCustom' ? MAX_ARPEGGIO_PATTERN_LENGTH : 32)
      || Array.from(field).some((slot) => !Number.isInteger(slot) || slot < control.minimum! || slot > control.maximum!))) return undefined;
    result[key] = Array.isArray(field) ? field.map(item => Array.isArray(item) ? [...item] : item) : field as PartSettingValue;
  }
  return result as PartSettingsPatch;
}

export function validVelocityRange(settings: PartSettingsPatch, role: ArrangedPart): boolean {
  const values = settingsValues(settings, role);
  return (values['velocityMin'] as number) <= (values['velocityMax'] as number)
    && (role !== 'melody' || (values['rangeMin'] as number) <= (values['rangeMax'] as number));
}

export function velocityBounds(settings: CommonPartSettings, defaults: readonly [number, number] = [69, 89]): readonly [number, number] {
  const minimum = settings.velocityMin ?? defaults[0];
  const maximum = settings.velocityMax ?? defaults[1];
  if (!Number.isInteger(minimum) || !Number.isInteger(maximum) || minimum < 1 || maximum > 127 || minimum > maximum) {
    throw new RangeError('Velocity bounds are outside the supported range.');
  }
  return [minimum, maximum];
}

/** Keep omitted common fields omitted on import, rather than creating implicit overrides. */
export function decodeCommonPartSettings(role: ArrangedPart, value: unknown): CommonPartSettings | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const decoded = decodePartPatch(role, value);
  return decoded && validVelocityRange(decoded, role) ? decoded : undefined;
}

export function resolvePartTrack(track: CompositionTrack, section?: ArrangementSection, globals: MelodyGlobalSettings = {}): CompositionTrack {
  if (!section) return track;
  return { ...track, generatorSettings: { ...track.generatorSettings,
    ...resolveVariationPatch(track, section, globals),
    ...section.rolePartOverrides?.[track.role], ...section.trackPartOverrides?.[track.id] } } as CompositionTrack;
}

/** Store only values that differ from the role layer so the other controls keep inheriting. */
export function sectionTrackSettingsDifferences(track: CompositionTrack, section: ArrangementSection,
  settings: PartSettingsPatch, globals?: MelodyGlobalSettings): PartSettingsPatch {
  const inherited = settingsValues(resolvePartTrack(track, { ...section, trackPartOverrides: undefined }, globals).generatorSettings, track.role);
  return copyPartSettings(Object.fromEntries(Object.entries(settingsValues(settings, track.role))
    .filter(([field, value]) => !partValuesEqual(value, inherited[field]))) as PartSettingsPatch);
}

export function hasPartOverrides(section: ArrangementSection, role: ArrangedPart, trackId?: string): boolean {
  return !!Object.keys(section.rolePartOverrides?.[role] ?? {}).length
    || !!Object.keys(trackId ? section.trackPartOverrides?.[trackId] ?? {} : {}).length;
}
