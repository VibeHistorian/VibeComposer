import type { InstrumentEngine, InstrumentEngineKind } from './instrument-engine';
import type { Sf2Bank } from './sf2-resolver';
import { TinySynthEngine } from './tiny-synth-engine';
import { customSynthKind, loadCustomSynthPatches } from './built-in-soundbanks';
import { calibrateInstruments } from './instrument-loudness';
import { NormalizedInstrumentEngine } from './normalized-instrument-engine';
export async function createInstrumentEngine(context: BaseAudioContext, kind: InstrumentEngineKind, bank?: Sf2Bank,
  normalize = false, progress?: (message: string) => void): Promise<InstrumentEngine> {
  const soundfont = kind.startsWith('sf2:');
  if (soundfont && !bank) throw new Error('The selected soundfont is no longer loaded.');
  // Complete calibration before creating the playback/export graph. All callers
  // receive the same fixed correction table, never a partially calibrated bank.
  const profile = normalize ? await calibrateInstruments(soundfont ? bank : undefined, progress, kind) : undefined;
  const custom = customSynthKind(kind);
  const patches = custom ? await loadCustomSynthPatches(custom) : undefined;
  const engine = soundfont
    ? new (await import('./sf2-instrument-engine')).Sf2InstrumentEngine(context, bank!) : new TinySynthEngine(context, patches);
  try {
    await engine.prepare();
    return profile ? new NormalizedInstrumentEngine(engine, profile) : engine;
  }
  catch (error) { engine.dispose(); throw error; }
}
