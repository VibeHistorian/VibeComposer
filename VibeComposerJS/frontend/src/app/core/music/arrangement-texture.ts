import type { ArrangementSection } from '../project/arrangement.model';
import type { CompositionProject } from '../project/project.model';
import type { CompositionTrack } from '../project/track.model';
import type { ArrangementIntent, PresenceTexture } from './arrangement-intent';
import { drumProfile } from './drum-kit-pattern';
import { chordInstrumentArticulation } from './instrument-generation';
import { resolvedTrackPhrase } from './phrase';
import { sectionDurationBeats } from './section-context';

const BANDS = 3;
const BEATS_PER_WINDOW = .5;
const ATTACKS_PER_BEAT = 8;

interface TrackTexture {
  readonly attacks: number;
  readonly sustain: number;
  readonly bands: Float64Array;
}

function pitchedBands(midi: number, harmonicWeights: readonly number[]): number[] {
  const bands = [0, 0, 0];
  for (const [index, offset] of [0, 12, 19, 24].entries()) {
    const pitch = midi + offset;
    const low = Math.max(0, Math.min(1, (54 - pitch) / 8));
    const high = Math.max(0, Math.min(1, (pitch - 68) / 8));
    const weight = harmonicWeights[index];
    bands[0] += weight * low;
    bands[1] += weight * (1 - low - high);
    bands[2] += weight * high;
  }
  return bands;
}

function measureTrack(project: CompositionProject, track: CompositionTrack, section: ArrangementSection,
  beats: number, windows: number): TrackTexture {
  const bands = new Float64Array(windows * BANDS);
  const sounding = new Float64Array(windows);
  const attacks = new Map<number, number>();
  const gain = track.mix.volumePercent / 100;
  if (gain === 0) return { attacks: 0, sustain: 0, bands };
  const articulation = chordInstrumentArticulation(track.mix.program, track.instrumentPool);
  const harmonics = articulation === 'pluck' ? [.55, .22, .14, .09]
    : articulation === 'pad' ? [.72, .16, .08, .04] : [.65, .19, .1, .06];
  const pitchProfiles = new Map<number, readonly number[]>();
  const tempo = section.context?.tempoBpm ?? project.tempoBpm;
  for (const note of resolvedTrackPhrase(project, track)) {
    if (note.velocity <= 0 || note.durationBeats <= 0 || note.startBeat >= beats) continue;
    const strength = (note.velocity / 127) ** 2 * gain;
    const drum = track.role === 'drums' ? drumProfile(note.midi) : undefined;
    if (note.startBeat >= 0) {
      const bin = Math.floor(note.startBeat * ATTACKS_PER_BEAT + 1e-8);
      attacks.set(bin, Math.max(strength, attacks.get(bin) ?? 0));
    }
    const duration = drum ? drum.decay * tempo / 60_000 : note.durationBeats;
    const start = Math.max(0, note.startBeat);
    const end = Math.min(beats, note.startBeat + duration);
    if (end <= start) continue;
    let profile = pitchProfiles.get(note.midi);
    if (!profile) {
      profile = drum?.bands ?? pitchedBands(note.midi, harmonics);
      pitchProfiles.set(note.midi, profile);
    }
    for (let window = Math.floor(start / BEATS_PER_WINDOW); window < Math.ceil(end / BEATS_PER_WINDOW); window++) {
      const from = Math.max(start, window * BEATS_PER_WINDOW);
      const to = Math.min(end, (window + 1) * BEATS_PER_WINDOW);
      const decay = drum ? 1 - ((from + to) / 2 - note.startBeat) / duration : 1;
      const weight = strength * (to - from) / BEATS_PER_WINDOW;
      sounding[window] += weight;
      for (let band = 0; band < BANDS; band++) bands[window * BANDS + band] += weight * decay * profile[band];
    }
  }
  let attackTotal = 0;
  let previousBin = -Infinity;
  let groupedAttack = 0;
  for (const [bin, strength] of [...attacks].sort(([left], [right]) => left - right)) {
    if (track.role === 'chords' && bin - previousBin <= 1) {
      groupedAttack = Math.max(groupedAttack, strength);
      continue;
    }
    attackTotal += groupedAttack;
    groupedAttack = strength;
    previousBin = bin;
  }
  // Soft compression keeps additional held chord voices from counting as full new layers.
  const sustain = sounding.reduce((sum, weight) => sum + 4 * Math.log1p(weight / 4), 0);
  return { attacks: (attackTotal + groupedAttack) / beats, sustain: sustain * BEATS_PER_WINDOW / beats, bands };
}

/** Trial phrases use a single section and stable performance settings. The score is a MIDI estimate. */
export function arrangementTexture(project: CompositionProject) {
  return (index: number, intent: ArrangementIntent, eligible: readonly CompositionTrack[]): PresenceTexture => {
    const source = project.arrangement[index];
    const section = { ...source, trackPresence: Object.fromEntries(eligible.map(track => [track.id, true])) };
    const trial = { ...project, arrangement: [section] };
    const beats = sectionDurationBeats(trial, section);
    const windows = Math.ceil(beats / BEATS_PER_WINDOW);
    const byTrack = new Map(eligible.map(track => [track.id, measureTrack(trial, track, section, beats, windows)]));
    const occupied = new Float64Array(windows * BANDS);
    const build = intent.tension >= .7;
    const release = intent.motion === 'release';
    const energies = [...byTrack.values()].map(({ attacks, sustain }) => attacks + sustain);
    const total = energies.reduce((sum, value) => sum + value, 0);
    const typical = total / Math.max(1, energies.filter(value => value > 0).length) || 1;
    let energy = 0;
    return {
      get energy() { return energy; },
      get buildupLimit() { return total * (intent.tension >= .9 ? .72 : .6); },
      add(track) {
        const texture = byTrack.get(track.id)!;
        energy += texture.attacks + texture.sustain;
        for (let bin = 0; bin < occupied.length; bin++) occupied[bin] += texture.bands[bin];
      },
      benefit(track) {
        const { attacks, sustain, bands } = byTrack.get(track.id)!;
        if (attacks + sustain === 0) return -2;
        let coverage = 0;
        for (let bin = 0; bin < occupied.length; bin++) {
          // A band already carrying energy has lower marginal value in this window.
          coverage += Math.log1p(bands[bin] * 5 / (1 + occupied[bin] * 5));
        }
        const movement = build ? attacks - .35 * sustain
          : (release ? .8 : .55) * attacks + (intent.energy >= .65 ? 1.3 : .5) * sustain;
        return Math.max(-1, Math.min(3, movement / typical))
          + coverage / Math.max(1, windows) * (build ? .45 : 1.5);
      },
    };
  };
}
