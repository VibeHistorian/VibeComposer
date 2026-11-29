import type { CompositionTrack } from '../project/track.model';
import type { ArpeggioPattern } from './arpeggio-pattern';
import type { ChordSpanFill } from './chord-span-fill';
import type { TrackGenerationPolicies } from './generation-policy.model';
import { chordInstrumentArticulation } from './instrument-generation';
import type { RhythmSettings } from './part-settings.model';
import { DEFAULT_TRACK_POLICIES } from './track-generation';

export type AccompanimentRole = 'chords' | 'arpeggio';
export type AccompanimentTrack = Extract<CompositionTrack, { role: AccompanimentRole }>;
export type AccompanimentJob = 'sustain' | 'comp' | 'accent' | 'ostinato' | 'reply' | 'pickup';

interface Motif {
  readonly job: AccompanimentJob;
  /** Eighth-note positions within one chord. Each row is an alternative placement. */
  readonly patterns: readonly (readonly number[])[];
  readonly fills: readonly ChordSpanFill[];
}

const MOTIFS: Readonly<Record<AccompanimentRole, readonly Motif[]>> = {
  chords: [
    { job: 'sustain', patterns: [[0], [0], [0], [0, 4]], fills: ['ALL', 'ALL', 'ALL', 'ALL'] },
    { job: 'comp', patterns: [[1, 5], [2, 5], [3, 6], [1, 4, 7]], fills: ['ALL', 'EVEN', 'ALL', 'ODD'] },
    { job: 'accent', patterns: [[5], [6], [7], [3]], fills: ['EVEN', 'ODD', 'F4', 'ALL'] },
  ],
  arpeggio: [
    { job: 'ostinato', patterns: [[0, 2, 4, 6], [1, 3, 5, 7], [0, 3, 6], [2, 4, 6]], fills: ['ALL', 'ALL', 'ALL', 'ALL'] },
    { job: 'reply', patterns: [[1, 3], [3, 5], [2, 4, 5], [4, 6]], fills: ['EVEN', 'ODD', 'ALL', 'F34'] },
    { job: 'pickup', patterns: [[6, 7], [5, 7], [7], [6]], fills: ['ODD', 'EVEN', 'F4', 'ALL'] },
  ],
};

export interface AccompanimentCandidate {
  readonly track: AccompanimentTrack;
  readonly job: AccompanimentJob;
  readonly bias: number;
}

function motifGrid(hits: number, span: number, pattern: readonly number[], shift: number, flipped: boolean): number[] {
  const cells = Array<number>(32).fill(0);
  // Store the motif before Shift and Flip so even locked transformations realize the fitted attacks.
  for (let step = 0; step < hits; step++) cells[(step - shift + 32) % 32] = Number(flipped);
  for (let chord = 0; chord < span; chord++) {
    for (const eighth of pattern) {
      const step = Math.min(hits - 1, Math.round((chord + eighth / 8) * hits / span));
      cells[(step - shift + 32) % 32] = Number(!flipped);
    }
  }
  return cells;
}

function rhythmPatch(hits: number, span: number, pattern: readonly number[], shift: number, flipped: boolean, swing?: number): Partial<RhythmSettings> & {
  pauseChance: number; swingPercent?: number;
} {
  return { rhythm: 'custom', hitsPerPattern: hits, customPattern: motifGrid(hits, span, pattern, shift, flipped), patternShift: shift,
    patternFlip: flipped, pauseChance: 0, ...(swing === undefined ? {} : { swingPercent: swing }) };
}

const CHORD_REGISTERS = [0, -12, 12, 0];
const ARP_REGISTERS = [12, 24, 0, 12];
const ARP_DIRECTIONS: readonly (readonly ArpeggioPattern[])[] = [
  ['up', 'up-down', 'up', 'down'], ['down', 'up-down', 'down-up', 'up'], ['up', 'down', 'up', 'down-up'],
];

/** Build candidates from ordinary part settings. Policy switches gate each changed musical dimension. */
export function accompanimentCandidates(source: AccompanimentTrack, baseline: AccompanimentTrack,
  policies: Partial<TrackGenerationPolicies> | undefined, swing?: number): AccompanimentCandidate[] {
  const locks = new Set(source.parameterLocks);
  const fixedGrid = locks.has('customPattern') || locks.has('rhythm') && source.generatorSettings.rhythm !== 'custom';
  const keepVelocities = locks.has('customVelocities') && source.generatorSettings.useCustomVelocities === true;
  const flipped = locks.has('patternFlip') && !!source.generatorSettings.patternFlip;
  const candidates = MOTIFS[source.role].flatMap(({ job, patterns, fills }, motifIndex) => patterns.map((pattern, index): AccompanimentCandidate => {
    const shift = locks.has('patternShift') ? source.generatorSettings.patternShift ?? 0
      : index === 3 ? baseline.generatorSettings.patternShift ?? 0 : 0;
    if (source.role === 'chords' && baseline.role === 'chords') {
      const policy = policies?.chords ?? DEFAULT_TRACK_POLICIES.chords;
      const settings = baseline.generatorSettings;
      const articulation = chordInstrumentArticulation(baseline.mix.program, baseline.instrumentPool);
      const sustain = job === 'sustain';
      const span = settings.chordSpan ?? 1;
      const hits = locks.has('hitsPerPattern') ? source.generatorSettings.hitsPerPattern ?? 8 : sustain && index < 3 ? span : 8;
      const track: AccompanimentTrack = { ...baseline, generatorSettings: {
        ...settings,
        ...(policy.patterns && !fixedGrid ? rhythmPatch(hits, span, pattern, shift, flipped, swing) : {}),
        ...(policy.fills ? { chordSpanFill: fills[index], fillFlip: false } : {}),
        ...(policy.transpose ? { transpose: CHORD_REGISTERS[(index + motifIndex) % 4] } : {}),
        ...(policy.varyLength ? { noteLengthPercent: sustain ? 100 : articulation === 'pad' ? 95 : job === 'comp' ? 72 : 82 } : {}),
        ...(keepVelocities ? { useCustomVelocities: true } : {}),
        strum: Math.min(settings.strum ?? 0, 125),
        strumPauseChance: Math.min(settings.strumPauseChance ?? 0, sustain ? 0 : 5),
        transitionChance: Math.min(settings.transitionChance ?? 0, job === 'accent' ? 12 : 0),
      } };
      return { track, job, bias: articulation === 'pad' ? sustain ? 1.2 : -.35 : articulation === 'pluck' && job === 'comp' ? .45 : 0 };
    }

    if (source.role !== 'arpeggio' || baseline.role !== 'arpeggio') throw new RangeError('Invalid accompaniment roles.');
    const policy = policies?.arpeggio ?? DEFAULT_TRACK_POLICIES.arpeggio;
    const settings = baseline.generatorSettings;
    const original = source.generatorSettings;
    const span = locks.has('chordSpan') ? original.chordSpan ?? 1 : policy.randomSpan && !fixedGrid && policy.patterns && index < 3
      ? 1 : settings.chordSpan ?? 1;
    const hits = locks.has('hitsPerPattern') ? original.hitsPerPattern ?? (original.rate === 'sixteenth' ? 16 : 8)
      : policy.randomHits ? settings.hitsPerPattern ?? 8 : policy.fixedHits;
    const repeat = !policy.patterns || fixedGrid ? settings.patternRepeat ?? 1
      : job === 'ostinato' && hits <= 4 && span === 1 && index >= 2 ? Math.min(2, policy.maxRepeat) : 1;
    const keepDirection = locks.has('arpPatternCustom') && original.pattern === 'custom';
    const track: AccompanimentTrack = { ...baseline, generatorSettings: {
      ...settings, hitsPerPattern: hits, chordSpan: span, patternRepeat: repeat,
      ...(policy.patterns && !fixedGrid ? rhythmPatch(hits, span, pattern, shift, flipped, swing) : {}),
      ...(policy.patterns ? { pattern: keepDirection ? 'custom' : ARP_DIRECTIONS[motifIndex][index], arpPatternRotate: index % 3 } : {}),
      ...(policy.fills ? { chordSpanFill: fills[index], fillFlip: false } : {}),
      ...(policy.transpose ? { transpose: ARP_REGISTERS[(index + motifIndex) % 4] } : {}),
      ...(keepVelocities ? { useCustomVelocities: true } : {}),
      noteLengthMultiplier: Math.max(policy.lengthMin, Math.min(policy.lengthMax, job === 'ostinato' ? 95 : job === 'reply' ? 82 : 72)),
      exceptionChance: Math.min(settings.exceptionChance ?? 0, job === 'ostinato' ? 3 : 8),
    } };
    return { track, job, bias: 0 };
  }));

  // A legacy candidate covers constraints where none of the written motifs fits the effective grid.
  const fixedHits = policies?.arpeggio && !policies.arpeggio.randomHits;
  const fallback = fixedGrid || keepVelocities || locks.has('arpPatternCustom') || source.role === 'arpeggio' && fixedHits ? [] : [
    { track: baseline, job: source.role === 'chords' ? 'comp' as const : 'reply' as const, bias: -1.5 },
  ];
  const transpose = (policies?.[source.role] ?? DEFAULT_TRACK_POLICIES[source.role]).transpose;
  const voicings = transpose && !locks.has('transpose') ? candidates.flatMap(candidate => {
    const { track } = candidate;
    // Let the same rhythm compete in an alternate octave.
    const center = track.role === 'chords' ? 0 : 12;
    const alternate = track.generatorSettings.transpose === center ? center + (track.role === 'chords' ? -12 : 12) : center;
    return [candidate, { ...candidate, track: { ...track, generatorSettings: { ...track.generatorSettings, transpose: alternate } } as AccompanimentTrack }];
  }) : candidates;
  return [...voicings, ...fallback];
}
