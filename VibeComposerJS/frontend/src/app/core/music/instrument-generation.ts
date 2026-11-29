import { ARRANGED_PARTS, type ArrangedPart } from './part-role';
import { clearInstrumentTone, type CompositionTrack } from '../project/track.model';
import type { DrumSettings } from './part-settings.model';
import type { InstrumentGenerationPolicy, InstrumentPool } from './generation-policy.model';
import { JavaRandom } from './java-random';
import { CLASSIC_DRUM_INSTRUMENTS, DRUM_INSTRUMENTS, MAX_DRUM_SOUNDS, drumFamily } from './drum-instruments';
import { chooseDrumPitches, type DrumRerollContext } from './drum-reroll';

/** Ordered production InstUtils catalogues. ALL excludes Java's effects/noise programs 120–127. */
export const INSTRUMENT_POOLS: Readonly<Record<Exclude<InstrumentPool, 'AUTO'>, readonly number[]>> = {
  ALL: Array.from({ length: 120 }, (_, index) => index),
  MELODY: [0,1,3,4,5,6,7,8,10,11,12,14,16,17,18,20,21,23,24,25,26,28,29,32,33,34,36,37,38,41,42,43,44,45,46,48,49,50,52,53,54,56,57,58,59,60,63,64,69,70,71,72,73,74,75,76,77,78,79,80,81,82,85,87,88,89,90,91,92,93,94,96,98,99,100,103,105,106,107,108],
  BASS: [0,1,4,53,54,73,74,75,82,85,91,102],
  CHORD: [4,16,17,32,44,48,49,52,70],
  PLUCK: [1,3,5,8,10,11,12,13,15,25,27,32,33,34,35,36,45,46,88],
  LONG_PAD: [16,17,20,21,22,23,40,41,42,43,44,48,49,51,56,57,58,60,61,64,65,67,68,69,70,71,72,74,76,91,92,93,94,95],
  DRUM: CLASSIC_DRUM_INSTRUMENTS.map(instrument => instrument.midi),
  DRUM_FULL: DRUM_INSTRUMENTS.map(instrument => instrument.midi),
  DRUM_ACOUSTIC: DRUM_INSTRUMENTS.filter(instrument => instrument.family !== 'other').map(instrument => instrument.midi),
  DRUM_HAND: DRUM_INSTRUMENTS.filter(instrument => instrument.family === 'other').map(instrument => instrument.midi),
};
export const DEFAULT_INSTRUMENT_POLICIES: Readonly<Record<ArrangedPart, InstrumentGenerationPolicy>> = {
  melody: { randomize: true, pool: 'MELODY' }, bass: { randomize: true, pool: 'BASS' },
  chords: { randomize: true, pool: 'AUTO', sustainChance: 50 },
  arpeggio: { randomize: true, pool: 'PLUCK', sameInstrument: false },
  drums: { randomize: true, pool: 'DRUM' },
};

/** Pool identity disambiguates programs that can serve as either plucks or sustained sounds. */
export function chordInstrumentArticulation(program: number, pool: CompositionTrack['instrumentPool']): 'pluck' | 'pad' | 'other' {
  if (pool !== undefined && pool !== 'ALL') return pool === 'PLUCK' ? 'pluck' : pool === 'LONG_PAD' ? 'pad' : 'other';
  if ([1, 3, 5, 8, 10, 11, 12, 13, 15, 25, 27, 33, 34, 35, 36, 45, 46, 88].includes(program)) return 'pluck';
  return program >= 89 && program <= 95 ? 'pad' : 'other';
}

export function instrumentPoolOptions(role: ArrangedPart): readonly InstrumentPool[] {
  return role === 'drums' ? ['DRUM', 'DRUM_FULL', 'DRUM_ACOUSTIC', 'DRUM_HAND'] : [...(role === 'chords' ? ['AUTO' as const] : []),
    'ALL', 'MELODY', 'BASS', 'CHORD', 'PLUCK', 'LONG_PAD'];
}
export function decodeInstrumentPolicy(role: ArrangedPart, value: unknown): InstrumentGenerationPolicy | undefined {
  if (!ARRANGED_PARTS.includes(role) || !value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const policy = value as InstrumentGenerationPolicy;
  const keys = Object.keys(DEFAULT_INSTRUMENT_POLICIES[role]);
  if (Object.keys(value).length !== keys.length || Object.keys(value).some(key => !keys.includes(key))
    || typeof policy.randomize !== 'boolean' || !instrumentPoolOptions(role).includes(policy.pool)
    || (role === 'arpeggio' && typeof policy.sameInstrument !== 'boolean')
    || (role === 'chords' && (!Number.isInteger(policy.sustainChance) || policy.sustainChance! < 0 || policy.sustainChance! > 100))) return undefined;
  return { ...policy };
}
export function validInstrumentPolicies(value: unknown): boolean {
  return value === undefined || !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.entries(value).every(([role, policy]) => !!decodeInstrumentPolicy(role as ArrangedPart, policy));
}

/** Separate deterministic stream: instrument permission never shifts parameter reroll draws.
 * Java uses unseeded Random here; pool membership/order is ported, not full GUI draw parity.
 * Shared Arp instruments apply to eligible targets only; locked/non-target tracks never anchor them.
 */
export function rerollInstruments(seed: bigint, role: ArrangedPart, policy: InstrumentGenerationPolicy,
  tracks: readonly CompositionTrack[], force = false, drumContext: DrumRerollContext = {}): CompositionTrack[] {
  if (!decodeInstrumentPolicy(role, policy) || tracks.some(track => track.role !== role)) throw new RangeError('Invalid instrument reroll.');
  if (!force && !policy.randomize) return [...tracks];
  const random = new JavaRandom(BigInt.asIntN(64, seed ^ 0x494e535452554d45n));
  if (role === 'drums') {
    const eligible = tracks.filter(track => !track.rerollLocked && !track.instrumentLocked);
    const remaining = [...(drumContext.remaining ?? []), ...tracks.filter(track => track.rerollLocked || track.instrumentLocked)
      .map(track => track.generatorSettings as DrumSettings)];
    const reserved = [...remaining.map(settings => settings.pitch), ...(drumContext.reservedPitches ?? [])];
    const candidates = INSTRUMENT_POOLS[policy.pool as Exclude<InstrumentPool, 'AUTO'>];
    const pitches = policy.pool === 'DRUM'
      ? chooseDrumPitches(random, eligible.length, remaining.map(settings => settings.pitch), drumContext.onlyAdd)
      : Array.from({ length: eligible.length }, () => candidates[random.nextInt(candidates.length)]);
    const used = new Set(reserved);
    if (policy.pool !== 'DRUM') {
      let index = 0;
      for (const family of ['kicks', 'snares'] as const) {
        const core = candidates.filter(pitch => drumFamily(pitch) === family);
        if (index < pitches.length && core.length && !reserved.some(pitch => drumFamily(pitch) === family)) {
          pitches[index++] = core[random.nextInt(core.length)];
        }
      }
    }
    for (let index = 0; index < pitches.length; index++) {
      const allowed = candidates.filter(pitch => used.has(pitch) || used.size < MAX_DRUM_SOUNDS);
      // A full project with no sounds in the selected pool cannot change its retained data.
      if (!allowed.length) {
        const original = (eligible[index].generatorSettings as DrumSettings).pitch;
        pitches[index] = used.has(original) || used.size < MAX_DRUM_SOUNDS ? original : [...used][0];
      }
      else if (!allowed.includes(pitches[index])) pitches[index] = allowed[random.nextInt(allowed.length)];
      used.add(pitches[index]);
    }
    let index = 0;
    return tracks.map(track => {
      if (track.rerollLocked || track.instrumentLocked) return track;
      const pitch = pitches[index++];
      return (track.generatorSettings as DrumSettings).pitch === pitch ? track
        : { ...track, generatorSettings: { ...track.generatorSettings, pitch } as DrumSettings } as CompositionTrack;
    });
  }
  let shared: number | undefined;
  return tracks.map(track => {
    if (track.rerollLocked || track.instrumentLocked) return track;
    const pool = policy.pool === 'AUTO' ? random.nextInt(100) < policy.sustainChance! ? 'CHORD' : 'PLUCK' : policy.pool;
    const candidates = INSTRUMENT_POOLS[pool];
    const instrument = shared ?? candidates[random.nextInt(candidates.length)];
    if (role === 'arpeggio' && policy.sameInstrument) shared = instrument;
    if (track.mix.program === instrument) return track.instrumentPool === pool ? track : { ...track, instrumentPool: pool };
    return { ...clearInstrumentTone(track), instrumentPool: pool, mix: { ...track.mix, program: instrument } };
  });
}
