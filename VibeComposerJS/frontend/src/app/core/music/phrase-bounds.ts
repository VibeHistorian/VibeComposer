import type { CompositionProject } from '../project/project.model';
import type { ArrangementSection } from '../project/arrangement.model';
import type { PhraseNote } from './phrase-note';
import { sectionChordDurations, sectionDurationBeats } from './section-context';

/** The first/last section slots define the adjacent editable measures. */
export function sectionPhraseBounds(project: CompositionProject, section: ArrangementSection): { startBeat: number; endBeat: number } {
  const durations = sectionChordDurations(project, section);
  return { startBeat: -durations[0], endBeat: sectionDurationBeats(project, section)
    + durations[(section.measures - 1) % durations.length] };
}

export function includeNoteBounds(bounds: { startBeat: number; endBeat: number },
  notes: readonly PhraseNote[]): { startBeat: number; endBeat: number } {
  let { startBeat, endBeat } = bounds;
  for (const note of notes) {
    startBeat = Math.min(startBeat, note.startBeat);
    endBeat = Math.max(endBeat, note.startBeat + note.durationBeats);
  }
  return { startBeat, endBeat };
}

/** Song coordinates stay anchored at bar 01, even when a pickup precedes it. */
export function noteTimelineBounds(notes: readonly PhraseNote[], songEnd: number): { startBeat: number; endBeat: number } {
  return includeNoteBounds({ startBeat: 0, endBeat: songEnd }, notes);
}
