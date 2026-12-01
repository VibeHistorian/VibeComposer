import type { DrumSettings } from './part-settings.model';
import { JavaRandom } from './java-random';
import { partFillMask } from './chord-span-fill';
import { partRhythmMask } from './rhythm-pattern';
import { partVelocityPattern } from './velocity-pattern';
import { decodePartPatch, velocityBounds } from './part-settings';
import { isDrumPitch } from './drum-instruments';
import { swingNotes } from './phrase-swing';
import { effectivePartSeed } from './part-processing';
import { melodyRhythm, type MelodyContext } from './melody-context';
import { drumHumanize } from './drum-humanize';

export interface DrumHitEvent {
  readonly midi: number;
  readonly startBeat: number;
  readonly durationBeats: number;
  readonly velocity: number;
  readonly barIndex: number;
  readonly step: number;
}

// Kit trials change pitches and patterns while reusing one track seed. The shuffled
// timing offsets depend only on seed, amount and event count (including rests).
let timingSeed: bigint | number | undefined, timingAmount: number | undefined;
const timingByCount = new Map<number, ReturnType<typeof drumHumanize>>();
function drumTiming(count: number, amount: number, seed: bigint | number) {
  if (seed !== timingSeed || amount !== timingAmount) {
    timingByCount.clear();
    timingSeed = seed;
    timingAmount = amount;
  }
  const cached = timingByCount.get(count);
  if (cached) return cached;
  const timing = drumHumanize(count, amount, seed);
  if (count <= 2048) {
    if (timingByCount.size >= 32) timingByCount.delete(timingByCount.keys().next().value!);
    timingByCount.set(count, timing);
  }
  return timing;
}

/** Single-pitch DrumPhraseGenerator path, including spans, pauses and split hits. */
export function generateDrumPart(seed: bigint | number, barCount: number, settings: DrumSettings, melody?: MelodyContext): DrumHitEvent[] {
  if (typeof seed === 'number' && !Number.isSafeInteger(seed)) {
    throw new RangeError('Numeric seeds must be safe integers; use bigint for 64-bit seeds.');
  }
  const { pitch, ...fields } = settings;
  if (!Number.isInteger(barCount) || barCount < 1 || barCount > 32 || !isDrumPitch(pitch)
    || !decodePartPatch('drums', fields) || !fields.rhythm || fields.swingPercent === undefined) {
    throw new RangeError('Drum generation settings are outside the supported range.');
  }
  const follows = settings.rhythm === 'melody';
  const rhythmSettings = { ...settings, hitsPerPattern: settings.hitsPerPattern ?? 4 };
  const seedValue = effectivePartSeed(seed, settings);
  const patternRandom = new JavaRandom(BigInt.asIntN(32, seedValue + 40_000n));
  const pattern = (follows ? melodyRhythm(melody, barCount) : partRhythmMask({ ...rhythmSettings, patternFlip: false })).map(slot => {
    let blank = patternRandom.nextInt(100) < (settings.pauseChance ?? 0) || slot < 1;
    if (settings.patternFlip) blank = !blank;
    // Preserve Java's random stream while keeping this track's selected pitch.
    if (!blank && pitch === 42) patternRandom.nextInt(100);
    return blank ? 0 : 1;
  });
  const custom = follows ? pattern.length <= 32 ? partVelocityPattern({ ...rhythmSettings, hitsPerPattern: pattern.length }) : undefined
    : partVelocityPattern(rhythmSettings);
  const [minimum, maximum] = velocityBounds(settings);
  // Java's first drum has orderOffset 1; velocity pattern uses part seed + 40000 + orderOffset.
  const random = new JavaRandom(BigInt.asIntN(32, seedValue + 40_001n));
  const velocities = custom ?? pattern.map(() => random.nextInt(maximum - minimum + 1) + minimum);
  const fill = partFillMask(barCount, settings);
  const span = follows ? barCount : settings.chordSpan ?? 1;
  const stepDuration = follows ? 0.25 : 4 * span / pattern.length;
  const exceptions = new JavaRandom(BigInt.asIntN(32, seedValue + 40_001n));
  const notes: Array<{ midi: number; barIndex: number; step: number; velocity: number; rhythm: number; duration: number }> = [];
  for (let group = 0; group < barCount; group += span) {
    const total = Math.min(span, barCount - group) * 4;
    for (let time = 0, step = 0; time + 0.01 < total; step++, time += stepDuration) {
      const slot = step % pattern.length;
      const barIndex = group + Math.floor((time + 0.01) / 4);
      const duration = Math.min(stepDuration, total - time);
      const velocity = pattern[slot] < 1 && settings.ghosts ? Math.trunc(velocities[slot] / 2) : velocities[slot];
      const midi = fill[barIndex] && (pattern[slot] > 0 || settings.ghosts) && velocity > 0 && duration >= 0.05 ? pitch : -1;
      const split = exceptions.nextInt(100) < (settings.exceptionChance ?? 0);
      notes.push({ midi, barIndex, step, velocity, rhythm: duration / (split ? 2 : 1),
        duration: duration / (split ? 2 : 1) * 0.5 * 0.95 });
      if (split) notes.push({ midi, barIndex, step, velocity: Math.trunc(velocity * 0.8),
        rhythm: duration / 2, duration: duration / 2 * 0.5 * 0.95 });
    }
  }
  // Java suppresses swing for odd Hits and swings rests alongside sounded notes.
  swingNotes(notes, pattern.length % 2 === 0 ? settings.swingPercent : 50);
  const events: DrumHitEvent[] = [];
  const humanized = settings.humanize ? drumTiming(notes.length, settings.humanize, seed) : undefined;
  let time = 0;
  for (const [index, note] of notes.entries()) {
    if (note.midi >= 0 && note.velocity > 0) events.push({ midi: note.midi, barIndex: note.barIndex, step: note.step,
      startBeat: Math.max(0, time + (humanized?.offsets[index] ?? 0)),
      durationBeats: Math.max(0.001, note.duration + (humanized?.durations[index] ?? 0)), velocity: note.velocity });
    time += note.rhythm;
  }
  return events;
}
