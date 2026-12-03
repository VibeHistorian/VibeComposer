import { BASE_KEY, progressionChords, type ProgressionChord } from './harmony';
import { sectionGenerationHarmony } from './project-harmony';
import { sectionProject } from './section-context';
import type { ArrangementSection } from '../project/arrangement.model';
import type { CompositionProject } from '../project/project.model';

export interface HarmonySlot {
  readonly chord: ProgressionChord;
  readonly durationBeats: number;
}

export type SectionHarmonyState = Pick<ArrangementSection,
  'measures' | 'chordDegrees' | 'customChords' | 'customDurations' | 'useMelodyHarmony'>;

/** Expand any repeating progression to the actual section, in sounding beat units. */
export function sectionHarmonySlots(project: CompositionProject, section: ArrangementSection): HarmonySlot[] {
  const harmony = sectionGenerationHarmony(project, section, 'chords');
  const chords = progressionChords(BASE_KEY, sectionProject(project, section).scale, harmony.degrees, harmony.customChords);
  return Array.from({ length: section.measures }, (_, index) => ({
    chord: chords[index % chords.length],
    durationBeats: harmony.durations[index % harmony.durations.length],
  }));
}

export function sectionHarmonyState(section: ArrangementSection): SectionHarmonyState {
  const { measures, chordDegrees, customChords, customDurations, useMelodyHarmony } = section;
  return { measures, chordDegrees, customChords, customDurations, useMelodyHarmony };
}

export function harmonyStateFromSlots(project: CompositionProject, section: ArrangementSection,
  slots: readonly HarmonySlot[]): SectionHarmonyState {
  const diatonic = progressionChords(BASE_KEY, sectionProject(project, section).scale, [1, 2, 3, 4, 5, 6, 7]);
  const multiplier = section.context?.beatDurationMultiplier ?? 1;
  const durations = slots.map(slot => slot.durationBeats / multiplier);
  return {
    measures: slots.length,
    chordDegrees: slots.map(({ chord }) => diatonic.findIndex(candidate => candidate.root === chord.root) + 1 || 1),
    customChords: slots.map(slot => slot.chord),
    customDurations: durations.every(duration => duration === 4) ? undefined : durations,
  };
}
