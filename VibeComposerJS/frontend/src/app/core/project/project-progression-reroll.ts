import { generateHarmony, type ProgressionRoots } from '../music/contextual-harmony';
import { BASE_KEY, progressionChords } from '../music/harmony';
import { sectionChordDurations, sectionProject } from '../music/section-context';
import type { HarmonySlot } from '../music/section-harmony-slots';
import type { ArrangementSection } from './arrangement.model';
import type { CompositionProject } from './project.model';

export function progressionRerollDurations(project: CompositionProject, section?: ArrangementSection): number[] {
  return section ? sectionChordDurations(project, section) : project.progression.map(() => 4);
}

export function rollProgression(project: CompositionProject, section: ArrangementSection | undefined,
  seed: bigint, soundingRoots: ProgressionRoots, rank: number) {
  const { scale } = sectionProject(project, section);
  const durations = progressionRerollDurations(project, section);
  const transpose = (project.transposeSemitones ?? 0) + (section?.context?.keyChange ?? 0);
  const basePitch = (root: number | undefined) => root === undefined ? undefined : ((root - transpose) % 12 + 12) % 12;
  const generated = generateHarmony(seed, durations.length, BASE_KEY, scale, project.harmonySettings, project.melodyGlobal,
    undefined, { roots: { start: basePitch(soundingRoots.start), end: basePitch(soundingRoots.end) }, rank });
  const slots = progressionChords(BASE_KEY, scale, generated.degrees, generated.chords)
    .map((chord, index): HarmonySlot => ({ chord, durationBeats: durations[index] }));
  return { ...generated, seed, rank, slots };
}

export function rollProgressionChoices(project: CompositionProject, section: ArrangementSection | undefined,
  roots: ProgressionRoots, nextSeed: () => bigint, previous: readonly (readonly HarmonySlot[])[]) {
  const choices: ReturnType<typeof rollProgression>[] = [], repeats: typeof choices = [];
  const previousKeys = new Set(previous.map(slots => JSON.stringify(slots)));
  const seen = new Set<string>();
  // Prefer each seed's best-scoring plan before sampling lower-ranked paths for variety.
  for (let attempt = 0; attempt < 24 && choices.length < 4; attempt++) {
    const rank = attempt < 8 ? 0 : 1 + (attempt - 8) % 4;
    const choice = rollProgression(project, section, nextSeed(), roots, rank);
    const key = JSON.stringify(choice.slots);
    if (seen.has(key)) continue;
    seen.add(key);
    (previousKeys.has(key) ? repeats : choices).push(choice);
  }
  return [...choices, ...repeats].slice(0, 4);
}
