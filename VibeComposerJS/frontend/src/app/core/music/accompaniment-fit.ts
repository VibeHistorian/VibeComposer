import type { AccompanimentJob, AccompanimentTrack } from './accompaniment-pattern';
import { drumFamily } from './drum-instruments';
import type { ArrangedPart } from './part-role';
import type { PhraseNote } from './phrase-note';

const ATTACK_GRID = 8;
const SUSTAIN_GRID = 4;
type Pulse = Partial<Record<ArrangedPart, number>>;

export interface AccompanimentTexture {
  readonly chordStarts: readonly number[];
  readonly endBeat: number;
  readonly attacks: Map<number, Pulse>;
  readonly heldPitches: Map<number, Map<number, number>>;
  readonly coveredArrivals: Set<number>;
}

function attacksFor(notes: readonly PhraseNote[], role: ArrangedPart, end: number): Map<number, number> {
  const attacks = new Map<number, number>();
  for (const { startBeat, velocity, midi } of notes) {
    if (startBeat < -.125 || startBeat >= end) continue;
    const bin = Math.round(startBeat * ATTACK_GRID);
    const drum = role === 'drums' ? drumFamily(midi) : undefined;
    const strength = Math.min(1, velocity / 85) * (drum && drum !== 'kicks' && drum !== 'snares' ? .45 : 1);
    attacks.set(bin, Math.max(strength, attacks.get(bin) ?? 0));
  }
  if (role === 'chords') {
    // Close strummed onsets are one rhythmic gesture, while their pitches still ring independently.
    let previous = -Infinity;
    for (const bin of [...attacks.keys()].sort((a, b) => a - b)) {
      if (bin - previous > 1) previous = bin;
      else {
        attacks.set(previous, Math.max(attacks.get(previous)!, attacks.get(bin)!));
        attacks.delete(bin);
      }
    }
  }
  return attacks;
}

/** Build a lightweight view of what already occupies the time and pitch space. */
export function addAccompanimentReference(texture: AccompanimentTexture, role: ArrangedPart,
  notes: readonly PhraseNote[], volume: number): void {
  const gain = volume / 100;
  if (gain === 0) return;
  for (const [bin, strength] of attacksFor(notes, role, texture.endBeat)) {
    const pulse = texture.attacks.get(bin) ?? {};
    pulse[role] = (pulse[role] ?? 0) + strength * gain;
    texture.attacks.set(bin, pulse);
  }
  if (role === 'drums') return;
  if (role === 'chords') for (const [index, start] of texture.chordStarts.entries()) {
    const length = (texture.chordStarts[index + 1] ?? texture.endBeat) - start;
    if (notes.some(note => Math.abs(start - note.startBeat) <= .2 && note.durationBeats >= Math.min(1.5, length * .6))) {
      texture.coveredArrivals.add(start);
    }
  }
  for (const { midi, startBeat, durationBeats, velocity } of notes) {
    const first = Math.max(0, Math.floor(startBeat * SUSTAIN_GRID));
    const last = Math.ceil(Math.min(texture.endBeat, startBeat + durationBeats) * SUSTAIN_GRID);
    for (let bin = first; bin < last; bin++) {
      const overlap = Math.min((bin + 1) / SUSTAIN_GRID, startBeat + durationBeats) - Math.max(bin / SUSTAIN_GRID, startBeat);
      const weighted = velocity / 90 * gain * overlap * SUSTAIN_GRID;
      const pitches = texture.heldPitches.get(bin) ?? new Map<number, number>();
      pitches.set(midi, (pitches.get(midi) ?? 0) + weighted);
      texture.heldPitches.set(bin, pitches);
    }
  }
}

function nearAttack(texture: AccompanimentTexture, bin: number, role: ArrangedPart): number {
  const at = (index: number) => texture.attacks.get(index)?.[role] ?? 0;
  return at(bin) + .5 * (at(bin - 1) + at(bin + 1));
}

const JOB_PROFILE: Readonly<Record<AccompanimentJob, { attacks: number; register: number; priority: number; reuseCost: number }>> = {
  sustain: { attacks: 1, register: 62, priority: 2.6, reuseCost: 5.2 },
  comp: { attacks: 1.6, register: 65, priority: 2, reuseCost: 2.5 },
  accent: { attacks: .7, register: 68, priority: .8, reuseCost: .7 },
  ostinato: { attacks: 2.8, register: 61, priority: 3.35, reuseCost: 3.65 },
  reply: { attacks: 1.3, register: 66, priority: 1.55, reuseCost: 2.3 },
  pickup: { attacks: .75, register: 69, priority: .8, reuseCost: .7 },
};

/** Favor harmonic arrivals, gaps around the lead, and the bass/drum pulse where it supports the role. */
export function accompanimentFit(texture: AccompanimentTexture, track: AccompanimentTrack, job: AccompanimentJob,
  notes: readonly PhraseNote[], previous: number): number {
  const attacks = attacksFor(notes, track.role, texture.endBeat);
  if (!attacks.size) return -9;
  const sustain = job === 'sustain';
  const otherGroup = track.role === 'chords' ? 'arpeggio' : 'chords';
  const { attacks: desired, register, priority, reuseCost } = JOB_PROFILE[job];
  let rhythmFit = 0;
  for (const [bin, strength] of attacks) {
    const bass = Math.min(1, nearAttack(texture, bin, 'bass'));
    const drums = Math.min(1, nearAttack(texture, bin, 'drums'));
    const lead = Math.min(2, nearAttack(texture, bin, 'melody'));
    const partner = Math.min(3, nearAttack(texture, bin, otherGroup));
    const siblings = Math.min(4, nearAttack(texture, bin, track.role));
    rhythmFit += strength * ((sustain ? bass * .8 : -bass * .14) + drums * (job === 'ostinato' ? .65 : .36)
      - lead * (sustain ? .35 : job === 'ostinato' ? 1.25 : 1.8) - partner * (sustain ? .35 : .7) - siblings * 1.3);
  }
  let clash = 0, registerCost = 0;
  for (const { midi, startBeat, durationBeats } of notes) {
    const pitchesAt = (position: number) => texture.heldPitches.get(Math.floor(position * SUSTAIN_GRID));
    const atAttack = pitchesAt(startBeat);
    const atHold = pitchesAt(startBeat + Math.min(durationBeats / 2, 1));
    const interference = (pitches: ReadonlyMap<number, number> | undefined) => Math.min(4, (pitches?.get(midi) ?? 0)
      + .7 * ((pitches?.get(midi - 1) ?? 0) + (pitches?.get(midi + 1) ?? 0)));
    clash += interference(atAttack) + .65 * interference(atHold);
    registerCost += Math.abs(register - midi) * .065 + Math.max(0, 53 - midi) * .18 + Math.max(0, midi - 83) * .16;
  }
  const measures = texture.chordStarts.length;
  const arrivalFit = sustain ? 2.35 * texture.chordStarts.filter(start => {
    const bin = Math.round(start * ATTACK_GRID);
    return !texture.coveredArrivals.has(start) && (attacks.has(bin) || attacks.has(bin + 1) || attacks.has(bin - 1));
  }).length / measures : 0;
  const meanDuration = notes.reduce((total, note) => total + note.durationBeats, 0) / notes.length;
  const articulation = sustain ? Math.min(1.35, meanDuration * .62) : -.3 * Math.max(0, meanDuration - .75);
  const densityCost = Math.abs(attacks.size / measures - desired / (1 + .25 * previous)) * (sustain ? 1.6 : 1.15);
  return priority - reuseCost * previous + arrivalFit + articulation + rhythmFit / measures
    - densityCost - (clash * 1.15 + registerCost) / notes.length;
}
