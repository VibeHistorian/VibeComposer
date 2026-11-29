import type { InstrumentEngineKind } from './instrument-engine';
import type { SynthPatchBank } from './tiny-synth-engine';

export const BUILT_IN_SOUNDBANKS = [
  { value: 'synth', label: 'TinySynth' },
  { value: 'chiptune', label: 'Chiptune (TinySynth)' },
  { value: 'sgm-prototype', label: 'SGM (TinySynth)' },
] as const satisfies readonly { value: InstrumentEngineKind; label: string }[];

export type CustomSynthKind = Exclude<(typeof BUILT_IN_SOUNDBANKS)[number]['value'], 'synth'>;

export function customSynthKind(kind: InstrumentEngineKind): CustomSynthKind | undefined {
  return kind === 'chiptune' || kind === 'sgm-prototype' ? kind : undefined;
}

export async function loadCustomSynthPatches(kind: CustomSynthKind): Promise<SynthPatchBank> {
  return kind === 'chiptune' ? (await import('./chiptune-patches')).CHIPTUNE_PATCHES
    : (await import('./sgm-prototype-patches')).SGM_PROTOTYPE_PATCHES;
}
