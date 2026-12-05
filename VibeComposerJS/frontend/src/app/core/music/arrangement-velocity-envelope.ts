import type { ArrangementSection } from '../project/arrangement.model';
import type { CompositionTrack } from '../project/track.model';
import type { PhraseNote } from './phrase-note';
import { velocityDelta } from './arrangement-variation-catalogue';
import { hasManualSectionPhrase, manualEditsOverlapEvent, type SectionEventWindow } from './arrangement-boundary-events';
import { processManualPhrase } from './manual-phrase-processing';

export const VELOCITY_ENVELOPE_KEYS = ['velocityMin', 'velocityMax', 'useCustomVelocities', 'customVelocities'] as const;

/** Sampled at note onsets; this is a velocity envelope, not continuous volume automation. */
export function velocityEnvelopeWindow(section: ArrangementSection): SectionEventWindow | undefined {
  const durations = section.customDurations ?? [4], multiplier = section.context?.beatDurationMultiplier ?? 1;
  const endBeat = Array.from({ length: section.measures }, (_, i) => durations[i % durations.length] * multiplier)
    .reduce((sum, value) => sum + value, 0);
  return endBeat > 4 ? { startBeat: endBeat - Math.min(8, endBeat / 2), endBeat } : undefined;
}

export function velocityEnvelopeEligibility(track: CompositionTrack, section: ArrangementSection,
  amount: -1 | 1, delta = amount > 0 ? 15 : 20): 'manual' | 'overridden' | 'incompatible' | undefined {
  if (VELOCITY_ENVELOPE_KEYS.some(key => Object.hasOwn(section.rolePartOverrides?.[track.role] ?? {}, key)
    || Object.hasOwn(section.trackPartOverrides?.[track.id] ?? {}, key))
    || Object.hasOwn(section.context?.velocityPercent ?? {}, track.role)) return 'overridden';
  if (hasManualSectionPhrase(track, section)) return 'manual';
  const window = velocityEnvelopeWindow(section);
  if (!window || track.role !== 'chords' && track.role !== 'arpeggio' || track.generatorSettings.useCustomVelocities) return 'incompatible';
  const settings = { ...track.generatorSettings, ...section.rolePartOverrides?.[track.role], ...section.trackPartOverrides?.[track.id] };
  if (manualEditsOverlapEvent(track, section, window, note => processManualPhrase([note], settings, track.role))) return 'manual';
  const low = track.generatorSettings.velocityMin ?? 69, high = track.generatorSettings.velocityMax ?? 89;
  // Reject ranges whose rounded velocities cannot move in the requested direction.
  return amount > 0 ? low >= 127 || Math.round(high * (1 + delta / 100)) === high ? 'incompatible' : undefined
    : Math.round(high * (1 - delta / 100)) === high ? 'incompatible' : undefined;
}

export function resolveVelocityEnvelope(track: CompositionTrack, section: ArrangementSection):
  (SectionEventWindow & { readonly amount: -1 | 1; readonly delta: number }) | undefined {
  const choice = section.variations?.choices.find(c => c.trackId === track.id);
  const window = velocityEnvelopeWindow(section);
  return choice?.kind === 'accompaniment-velocity-ramp' && choice.enabled && section.trackPresence[track.id] && window
    && velocityEnvelopeEligibility(track, section, choice.amount, velocityDelta(choice)) === undefined ? { ...window, amount: choice.amount, delta: velocityDelta(choice) } : undefined;
}

export function applyVelocityEnvelope<T extends PhraseNote>(notes: readonly T[], window: SectionEventWindow, amount: -1 | 1,
  delta = amount > 0 ? 15 : 20): T[] {
  return notes.map(note => {
    if (note.startBeat < window.startBeat || note.startBeat >= window.endBeat || note.velocity <= 0) return note;
    const progress = (note.startBeat - window.startBeat) / (window.endBeat - window.startBeat);
    const gain = 1 + amount * delta / 100 * progress;
    return { ...note, velocity: Math.max(1, Math.min(127, Math.round(note.velocity * gain))) };
  });
}
