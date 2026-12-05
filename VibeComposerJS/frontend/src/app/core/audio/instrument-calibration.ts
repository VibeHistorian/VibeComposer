import lufs from '@audio/loudness-lufs';
import { INSTRUMENT_POOLS } from '../music/instrument-generation';
import type { InstrumentEngine, InstrumentVoice } from './instrument-engine';
import type { Sf2Bank, Sf2Preset } from './sf2-resolver';
import type { LoudnessProfile } from './normalized-instrument-engine';
import { TinySynthEngine } from './tiny-synth-engine';

// Bump when probe, renderer dependencies, target, or gain policy changes.
const CACHE_KEY = 'vibecomposer.instrument-loudness.v2';
const RATE = 24000;
const PROBE_VELOCITY = 100;
const TARGET_LUFS = -24;
export const MAX_CALIBRATION_GAIN = 10 ** (12 / 20);
const MIN_GAIN = 10 ** (-12 / 20);
const PEAK_CEILING = 10 ** (-3 / 20);
const banks = new WeakMap<Sf2Bank, Promise<LoudnessProfile>>();

export function melodicCalibrationPitches(program: number): readonly number[] {
  // Generators anchor bass around C2, arpeggios around C3, and chord voicings
  // and melody around C4. Probe through the range above each anchor as well.
  const pitches = new Set<number>();
  if (INSTRUMENT_POOLS.BASS.includes(program)) [36, 41, 47].forEach(pitch => pitches.add(pitch));
  if (INSTRUMENT_POOLS.PLUCK.includes(program)) [48, 55, 62].forEach(pitch => pitches.add(pitch));
  if (INSTRUMENT_POOLS.CHORD.includes(program) || INSTRUMENT_POOLS.LONG_PAD.includes(program)) {
    [55, 62, 69].forEach(pitch => pitches.add(pitch));
  }
  if (INSTRUMENT_POOLS.MELODY.includes(program)) [60, 67, 74].forEach(pitch => pitches.add(pitch));
  if (!pitches.size) return [48, 60, 72];
  // Spread the same three notes over the combined registers of shared programs.
  const sorted = [...pitches].sort((a, b) => a - b);
  return [sorted[0], sorted[Math.floor((sorted.length - 1) / 2)], sorted[sorted.length - 1]];
}

export function soundfontCalibrationPitches(preset: Sf2Preset): readonly number[] {
  const ranges = preset.regions.filter(r => PROBE_VELOCITY >= r.velRange![0] && PROBE_VELOCITY <= r.velRange![1])
    .map(r => r.keyRange!);
  if (!ranges.length) return [];
  // Some presets only sound over a few keys. Keep each probe as close as possible
  // to its intended register, with lower keys winning ties between regions.
  return melodicCalibrationPitches(preset.program).map(target => {
    let closest = Infinity;
    for (const [low, high] of ranges) {
      const pitch = Math.max(low, Math.min(high, target));
      const distance = Math.abs(pitch - target), best = Math.abs(closest - target);
      if (distance < best || (distance === best && pitch < closest)) closest = pitch;
    }
    return closest;
  });
}

export function calibrationGain(level: number | null, peak: number): number {
  if (level === null || !Number.isFinite(level) || !Number.isFinite(peak) || peak <= 0) return 1;
  return Math.min(MAX_CALIBRATION_GAIN, Math.max(MIN_GAIN, 10 ** ((TARGET_LUFS - level) / 20)), PEAK_CEILING / peak);
}

function validProfile(value: unknown): value is LoudnessProfile {
  const p = value as LoudnessProfile | null;
  return !!p && [p.melodic, p.drums].every(a => Array.isArray(a) && a.length === 128
    && a.every(g => typeof g === 'number' && Number.isFinite(g) && g > 0 && g <= MAX_CALIBRATION_GAIN));
}
function readCache(): Record<string, LoudnessProfile> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(CACHE_KEY) ?? '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter(([, value]) => validProfile(value)));
  } catch { return {}; }
}

/** Content-addressed persistent cache plus in-flight deduplication. Failure is retryable. */
export function calibrateSoundfont(bank: Sf2Bank, progress?: (message: string) => void): Promise<LoudnessProfile> {
  const existing = banks.get(bank);
  if (existing) return existing;
  const pending = (async () => {
    progress?.('Preparing instrument loudness calibration…');
    const key = await bank.contentHash();
    const cached = readCache()[key];
    if (cached) return cached;
    const profile = await measureInstrumentLoudness(bank, progress);
    // Keep at most eight small profiles; storage denial never prevents playback.
    try {
      const entries = Object.entries(readCache()).filter(([id]) => id !== key);
      localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries([...entries.slice(-7), [key, profile]])));
    } catch { /* Memory cache still works. */ }
    return profile;
  })();
  banks.set(bank, pending);
  void pending.catch(() => banks.delete(bank));
  return pending;
}

/** Raw measurement, also used by the explicit synth precomputation script. */
export async function measureInstrumentLoudness(bank?: Sf2Bank, progress?: (message: string) => void,
  chiptune = false): Promise<LoudnessProfile> {
  const patches = chiptune ? (await import('./chiptune-patches')).CHIPTUNE_PATCHES : undefined;
  const melodic = Array<number>(128).fill(1), drums = Array<number>(128).fill(1);
  const programs = bank ? [...new Set(bank.presets.filter(p => p.bank === 0 && p.regions.length).map(p => p.program))]
    .filter(p => p >= 0 && p < 128) : Array.from({ length: 128 }, (_, i) => i);
  const kit = bank?.presets.find(p => p.bank === 128 && p.program === 0);
  const notes = bank ? Array.from({ length: 128 }, (_, i) => i).filter(note => kit?.regions.some(r =>
    note >= r.keyRange![0] && note <= r.keyRange![1] && PROBE_VELOCITY >= r.velRange![0] && PROBE_VELOCITY <= r.velRange![1]))
    : Array.from({ length: 47 }, (_, i) => i + 35);
  // Both renderers map absent shaker 82 to maracas 70.
  if ((!bank || kit) && !notes.includes(82) && notes.includes(70)) notes.push(82);
  const probes: { program: number; drum?: number; pitches?: readonly number[] }[] = [
    ...programs.flatMap(program => {
      const pitches = bank ? soundfontCalibrationPitches(bank.resolve(0, program)) : melodicCalibrationPitches(program);
      return pitches.length ? [{ program, pitches }] : [];
    }),
    ...notes.map(drum => ({ program: 0, drum })),
  ];
  const Sf2Engine = bank ? (await import('./sf2-instrument-engine')).Sf2InstrumentEngine : undefined;
  for (let index = 0; index < probes.length; index++) {
    const { program, drum, pitches } = probes[index];
    progress?.(`Calibrating instrument loudness: ${index + 1}/${probes.length}`);
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    (drum === undefined ? melodic : drums)[drum ?? program] = await measureInstrumentProbe(program, drum,
      context => bank && Sf2Engine ? new Sf2Engine(context, bank) : new TinySynthEngine(context, patches), pitches);
  }
  return { melodic, drums };
}

/** Apply the same calibration probe to a single replacement patch. */
export async function measureInstrumentProbe(program: number, drum: number | undefined,
  createEngine: (context: OfflineAudioContext) => InstrumentEngine, melodicPitches?: readonly number[]): Promise<number> {
  const percussion = drum !== undefined;
  const context = new OfflineAudioContext(2, RATE * (percussion ? 2.5 : 6), RATE);
  const engine = createEngine(context);
  const voices: InstrumentVoice[] = [];
  try {
    await engine.prepare();
    const pitches = drum === undefined ? melodicPitches ?? melodicCalibrationPitches(program) : [drum, drum, drum, drum];
    pitches.forEach((pitch, i) => voices.push(...engine.schedule(context.destination, program, percussion,
      pitch, PROBE_VELOCITY, 0.05 + i * (percussion ? 0.5 : 2), percussion ? 0.2 : 1.2)));
    await engine.flush();
    const buffer = await context.startRendering();
    const channels = [buffer.getChannelData(0), buffer.getChannelData(1)];
    let peak = 0;
    for (const channel of channels) for (const value of channel) peak = Math.max(peak, Math.abs(value));
    return calibrationGain(lufs(channels, { fs: RATE }), peak);
  } finally {
    for (const voice of voices) voice.dispose();
    engine.dispose();
  }
}
