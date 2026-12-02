import type { Sf2Bank } from './sf2-resolver';
import type { LoudnessProfile } from './normalized-instrument-engine';
import type { InstrumentEngineKind } from './instrument-engine';
import { CHIPTUNE_LOUDNESS_PROFILE } from './chiptune-loudness';
import { TINY_SYNTH_LOUDNESS_PROFILE } from './tiny-synth-loudness';

/** TinySynth always uses the editable bundled table, never a browser cache. */
export async function calibrateInstruments(bank?: Sf2Bank, progress?: (message: string) => void,
  kind: InstrumentEngineKind = 'synth'): Promise<LoudnessProfile> {
  if (kind === 'chiptune') return CHIPTUNE_LOUDNESS_PROFILE;
  if (kind === 'sgm-prototype') {
    const { SGM_PROTOTYPE_GAINS: gains } = await import('./sgm-prototype-patches');
    return {
      melodic: Array.from({ length: 128 }, (_, program) => gains.melodic[program] ?? 1),
      drums: Array.from({ length: 128 }, (_, midi) => gains.drums[midi] ?? 1),
    };
  }
  if (!bank) return TINY_SYNTH_LOUDNESS_PROFILE;
  return (await import('./instrument-calibration')).calibrateSoundfont(bank, progress);
}
