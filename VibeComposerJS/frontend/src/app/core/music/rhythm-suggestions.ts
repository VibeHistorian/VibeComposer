import { joinDurationPauses } from './durations';
import type { DrumJob } from './drum-kit-pattern';
import type { JavaRandom } from './java-random';
import { melodyGridSteps, MIN_MELODY_GRID_ATTACKS } from './melody-grid';
import type { ArrangedPart } from './part-role';
import type { PatternJoinMode } from './part-settings.model';
import { euclideanPatternMask } from './rhythm-pattern';

export interface DurationSuggestionOptions {
  readonly grid: number;
  readonly density: number;
  readonly space: number;
  readonly syncopation: number;
  readonly flipped: boolean;
}

function beatStrength(step: number, steps: number): number {
  if (step === 0) return 1;
  if (step * 4 % steps === 0) return 0.8;
  if (step * 8 % steps === 0) return 0.45;
  return 0.15;
}

function durationStarts(random: JavaRandom, options: DurationSuggestionOptions, motif: readonly number[] = []): number[] {
  const steps = Math.round(4 / options.grid);
  const maximum = options.flipped ? Math.floor(steps / 2) : steps;
  const count = 1 + Math.round((maximum - 1) * options.density / 100);
  const syncopation = options.syncopation / 100;
  // Keep the first half of the motif while allowing the ending to answer it.
  const starts = motif.filter(step => step < steps / 2).slice(0, Math.floor(count / 2));
  const ranked = Array.from({ length: steps }, (_, step) => ({
    step, score: random.nextDouble() + (1 - 2 * syncopation) * beatStrength(step, steps)
      + (starts.length && step >= steps / 2 ? 0.3 : 0),
  })).sort((a, b) => b.score - a.score);
  for (const { step } of ranked) {
    if (starts.length === count) break;
    if (starts.every(start => Math.abs(start - step) > (options.flipped ? 1 : 0))) starts.push(step);
  }
  starts.sort((a, b) => a - b);
  return starts;
}

export function suggestDurationRows(random: JavaRandom, options: DurationSuggestionOptions, count: number): number[][] {
  const motif = durationStarts(random, options);
  const steps = Math.round(4 / options.grid);
  const lengths = (starts: readonly number[]) => {
    const gaps = starts.map((start, index) => (starts[index + 1] ?? steps) - start);
    const notes = gaps.map(() => 1);
    let remaining = Math.max(0, Math.round(steps * (1 - options.space / 100)) - starts.length);
    // Let some notes ring longer, while distributing silence across the lane.
    const ranking = gaps.map((_, index) => ({ index, score: random.nextDouble() })).sort((a, b) => b.score - a.score);
    while (remaining > 0) {
      let extended = false;
      for (const { index } of ranking) {
        const rest = options.flipped && index < starts.length - 1 ? 1 : 0;
        if (notes[index] >= gaps[index] - rest) continue;
        notes[index]++;
        extended = true;
        if (--remaining === 0) break;
      }
      if (!extended) break;
    }
    const cells = [-starts[0], ...notes.flatMap((note, index) => [note, note - gaps[index]])];
    return joinDurationPauses(cells.filter(Boolean).map(value => value * options.grid * (options.flipped ? -1 : 1)));
  };
  return Array.from({ length: count }, (_, lane) => lengths(lane ? durationStarts(random, options, motif) : motif));
}

export const HIT_FEELS = [
  { value: 'even', label: 'Even' }, { value: 'beat-led', label: 'Beat-led' }, { value: 'offbeat', label: 'Offbeat' },
] as const;
export type HitFeel = typeof HIT_FEELS[number]['value'];

export function suggestHitPattern(random: JavaRandom, steps: number, density: number, feel: HitFeel,
  role: ArrangedPart, join: PatternJoinMode, drumJob?: DrumJob): number[] {
  const melody = role === 'melody';
  const minimum = melody ? MIN_MELODY_GRID_ATTACKS : 1;
  // Join needs room for a rest between runs, even at full density.
  const maximum = melody && join === 'JOIN' ? steps - 1 : steps;
  const count = Math.min(maximum, Math.max(minimum, Math.round(steps * density / 100)));
  let pattern: number[];
  if (feel === 'even') {
    const pulse = euclideanPatternMask(steps, count);
    const phase = random.nextInt(steps);
    pattern = pulse.map((_, index) => pulse[(index + phase) % steps]);
  } else {
    const anchors = drumJob === 'answer' ? [1, 3] : drumJob === 'pulse' ? [0, 2] : [];
    const anchorSteps = anchors.map(beat => Math.round(beat * steps / 4) % steps);
    const ranked = Array.from({ length: steps }, (_, step) => ({
      step, score: random.nextDouble() + (feel === 'beat-led'
        ? 1.15 * beatStrength(step, steps) + (anchorSteps.includes(step) ? 1 : 0)
        : 1.15 * (1 - beatStrength(step, steps))),
    })).sort((a, b) => b.score - a.score);
    pattern = Array(steps).fill(0);
    for (const { step } of ranked.slice(0, count)) pattern[step] = 1;
  }
  if (melody && join === 'JOIN' && melodyGridSteps(pattern, join).filter(value => value > 0).length < minimum) {
    const first = pattern.indexOf(1), last = pattern.lastIndexOf(1);
    if (last < steps - 1) { pattern[last] = 0; pattern[last + 1] = 1; }
    else { pattern[first] = 0; pattern[first - 1] = 1; }
  }
  return pattern;
}
