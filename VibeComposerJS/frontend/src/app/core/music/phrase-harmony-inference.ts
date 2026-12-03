import { BASE_KEY, chordIntervals, chordPitches, progressionChords, scaleNotes, type ChordSpice,
  type ProgressionChord, type ScaleMode } from './harmony';
import type { HarmonySlot } from './section-harmony-slots';
import type { PhraseNote } from './phrase-note';
import { MAX_SECTION_CHORD_BEATS, MIN_SECTION_CHORD_BEATS, sameBeatDuration, sectionValuesEqual } from './section-context';

const SPICES: readonly ChordSpice[] = ['', 'm', 'dim', '7', 'maj7', 'm7', 'sus2', 'sus4'];
const BEAM_WIDTH = 16;
const WINDOW_CHOICES = 6;
const SUGGESTIONS = 4;
const pitchClass = (pitch: number) => (pitch % 12 + 12) % 12;

interface ChordChoice {
  readonly chord: ProgressionChord;
  readonly pitches: readonly number[];
  readonly keyFit: number;
}

interface Path {
  readonly slots: readonly HarmonySlot[];
  readonly score: number;
}

interface InferenceOptions {
  readonly scale: ScaleMode;
  readonly transpose: number;
  readonly multiplier: number;
  readonly maxSlots: number;
  readonly bass: boolean;
}

function chordChoices(scale: ScaleMode): ChordChoice[] {
  const inKey = new Set(scaleNotes(scale).map(pitchClass));
  const diatonic = progressionChords(BASE_KEY, scale, [1, 2, 3, 4, 5, 6, 7]);
  const chords = [...diatonic, ...Array.from({ length: 12 }, (_, root) =>
    SPICES.map(spice => ({ root, spice, inversion: 0 }))).flat()];
  const unique = new Map<string, ChordChoice>();
  for (const chord of chords) {
    const pitches = [...new Set(chordIntervals(chord).map(interval => pitchClass(chord.root + interval)))];
    const keyFit = pitches.filter(pitch => inKey.has(pitch)).length / pitches.length;
    const key = `${chord.root}/${[...pitches].sort((a, b) => a - b).join(',')}`;
    if (!unique.has(key)) unique.set(key, { chord, pitches, keyFit });
  }
  return [...unique.values()];
}

function rankWindow(notes: readonly PhraseNote[], start: number, end: number, choices: readonly ChordChoice[], bass: boolean) {
  const evidence = Array<number>(12).fill(0);
  const attacks = Math.min(0.5, (end - start) / 4);
  for (const note of notes) {
    const overlap = Math.min(end, note.startBeat + note.durationBeats) - Math.max(start, note.startBeat);
    if (overlap <= 0) continue;
    const accent = note.startBeat >= start && note.startBeat < start + attacks ? Math.min(overlap, 0.5) * 0.18 : 0;
    evidence[note.midi] += (overlap + accent) * (0.55 + note.velocity / 282);
  }
  const mass = evidence.reduce((sum, weight) => sum + weight, 0);
  return choices.map(({ chord, pitches, keyFit }) => {
    const fit = pitches.reduce((sum, pitch) => sum + evidence[pitch], 0);
    const missing = pitches.filter(pitch => evidence[pitch] < mass * 0.045).length;
    const score = fit - 0.6 * (mass - fit) + (bass ? 0.85 : 0.22) * evidence[chord.root]
      + mass * (0.16 * keyFit - 0.08 * missing - 0.05 * Math.max(0, pitches.length - 3));
    return { chord, score };
  }).sort((a, b) => b.score - a.score).slice(0, WINDOW_CHOICES);
}

function transition(previous: ProgressionChord | undefined, next: ProgressionChord): number {
  if (!previous) return next.root === 0 ? 0.12 : 0;
  const movement = pitchClass(next.root - previous.root);
  return movement === 0 || movement === 5 || movement === 7 ? 0.1 : 0;
}

function search(notes: readonly PhraseNote[], boundaries: readonly number[], choices: readonly ChordChoice[],
  options: InferenceOptions, anchors: ReadonlySet<number>, stepLimit: number): Path[] {
  const at: Path[][] = boundaries.map(() => []);
  at[0].push({ slots: [], score: 0 });
  const minimum = MIN_SECTION_CHORD_BEATS * options.multiplier;
  const maximum = MAX_SECTION_CHORD_BEATS * options.multiplier;
  const last = boundaries.length - 1;
  for (let from = 0; from < last; from++) {
    const paths = at[from].sort((a, b) => b.score - a.score).slice(0, BEAM_WIDTH);
    for (let to = from + 1; paths.length && to <= Math.min(last, from + stepLimit); to++) {
      const span = boundaries[to] - boundaries[from];
      if (span < minimum && !sameBeatDuration(span, minimum)) continue;
      if (span > maximum && !sameBeatDuration(span, maximum)) break;
      const durationBeats = Math.max(minimum, Math.min(maximum, span));
      const ranked = rankWindow(notes, boundaries[from], boundaries[to], choices, options.bass);
      for (const path of paths) {
        if (path.slots.length >= options.maxSlots || (path.slots.length + 1 === options.maxSlots && to < last)) continue;
        const previous = path.slots.at(-1)?.chord;
        for (const { chord, score } of ranked) {
          if (previous === chord && !anchors.has(boundaries[from])) continue;
          at[to].push({ slots: [...path.slots, { chord, durationBeats }],
            score: path.score + score + transition(previous, chord) - 0.55 * options.multiplier });
        }
      }
    }
  }
  return at[last].sort((a, b) => b.score - a.score).slice(0, BEAM_WIDTH);
}

/** Search the existing changes and a finer grid. Extra changes must earn their place with note evidence. */
export function inferPhraseHarmony(phrase: readonly PhraseNote[], current: readonly HarmonySlot[],
  options: InferenceOptions): readonly (readonly HarmonySlot[])[] {
  const fixed = [0], flexible = [0];
  for (const { durationBeats: duration } of current) {
    const start = fixed.at(-1)!;
    const divisions = Math.max(1, Math.min(4, Math.floor(duration / (2 * options.multiplier))));
    for (let part = 1; part < divisions; part++) flexible.push(start + duration * part / divisions);
    fixed.push(start + duration);
    flexible.push(fixed.at(-1)!);
  }
  const end = fixed.at(-1)!;
  const notes = phrase.filter(note => note.velocity > 0 && note.midi >= 0
    && note.startBeat < end && note.startBeat + note.durationBeats > 0)
    .map(note => ({ ...note, midi: pitchClass(note.midi - options.transpose) }));
  if (!notes.length) return [];
  const choices = chordChoices(options.scale);
  const anchors = new Set(fixed);
  const fixedPaths = search(notes, fixed, choices, options, anchors, 1);
  const flexiblePaths = search(notes, flexible, choices, options, anchors, 5);
  const seen = new Set<string>();
  const distinct = new Map<string, readonly HarmonySlot[]>();
  const alternateQualities: (readonly HarmonySlot[])[] = [];
  for (const { slots } of [...fixedPaths, ...flexiblePaths].sort((a, b) => b.score - a.score)) {
    if (slots.length === current.length && slots.every(({ chord, durationBeats }, index) => {
      const existing = current[index];
      return sameBeatDuration(durationBeats, existing.durationBeats) && chord.root === existing.chord.root
        && sectionValuesEqual(chordPitches(chord, 0), chordPitches(existing.chord, 0));
    })) continue;
    const key = JSON.stringify(slots.map(({ chord, durationBeats }) => [chord.root, chord.spice, chord.intervals, durationBeats]));
    if (seen.has(key)) continue;
    seen.add(key);
    const shape = JSON.stringify(slots.map(({ chord, durationBeats }) => [chord.root, durationBeats]));
    if (distinct.has(shape)) alternateQualities.push(slots);
    else distinct.set(shape, slots);
  }
  return [...distinct.values(), ...alternateQualities].slice(0, SUGGESTIONS);
}
