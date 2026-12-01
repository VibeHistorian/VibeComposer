import type { ArrangedPart } from './part-role';
import type { ArrangementSection } from '../project/arrangement.model';
import type { CompositionProject } from '../project/project.model';
import type { CompositionTrack } from '../project/track.model';
import { flattenProgression, soundingHarmony, voicedSoundingChords, type GenerationHarmony } from './harmony-voicing';
import { BASE_KEY, chordPitches, getPitchClass, progressionChords } from './harmony';
import { sectionChordDurations, sectionDegrees, sectionHasChordOverride, sectionProject } from './section-context';
import { melodyRepairChords, melodyRootChords } from './melody-chord-targets';
import { generateMelody } from './melody-generator';
import { inferMelodyChordDegrees, type MelodySkeleton } from './melody-chord-inference';
import { hasManualPhrase } from './phrase-range-edit';

export interface ResolvedHarmony extends GenerationHarmony {
  readonly durations: readonly number[];
  readonly degrees: readonly number[];
  readonly customChords: CompositionProject['progressionChords'];
  readonly inferred: boolean;
}
export interface MelodyHarmonyInference {
  readonly available: boolean;
  readonly sourceTrackId?: string;
  readonly manualSource: boolean;
  readonly harmony: ResolvedHarmony;
}
const bases = new WeakMap<CompositionProject, Map<ArrangementSection | undefined, ResolvedHarmony>>();
const alternates = new WeakMap<CompositionProject, MelodyHarmonyInference>();

/** Preserve the translation's track-ID stream, including exact Java long project seeds. */
export function trackGenerationSeed(project: CompositionProject, track: CompositionTrack): bigint {
  const seed = BigInt(project.seed);
  if (track.id === `track-${track.role}-1`) return seed;
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < track.id.length; index++) {
    hash ^= BigInt(track.id.charCodeAt(index)); hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return BigInt.asIntN(64, seed ^ hash);
}

export function withTrackSeed(project: CompositionProject, track: CompositionTrack): CompositionProject {
  if (track.id === `track-${track.role}-1`) return project;
  return { ...project, seed: trackGenerationSeed(project, track).toString() };
}

export function baseGenerationHarmony(project: CompositionProject, section?: ArrangementSection): ResolvedHarmony {
  let cache = bases.get(project);
  if (!cache) { cache = new Map(); bases.set(project, cache); }
  const cached = cache.get(section);
  if (cached) return cached;
  const contextual = sectionProject(project, section);
  const baseDegrees = section ? sectionDegrees(project, section) : project.progression;
  const degrees = section?.customDurations ? section.customDurations.map((_, index) => baseDegrees[index % baseDegrees.length]) : baseDegrees;
  let customChords = section?.customChords ?? (section?.chordDegrees ? undefined : project.progressionChords);
  if (customChords && customChords.length !== degrees.length) customChords = degrees.map((_, index) => customChords![index % customChords!.length]);
  if (section?.context?.keyChangeType === 'two-five-one' && !section.chordDegrees && !section.customChords && degrees.length > 2) {
    const tonic = getPitchClass(BASE_KEY)!;
    customChords = degrees.map((_, index) => index === degrees.length - 2 ? { root: (tonic + 2) % 12, spice: 'm', inversion: 0 }
      : index === degrees.length - 1 ? { root: (tonic + 7) % 12, spice: '7', inversion: 0 } : customChords?.[index] ?? null);
  }
  project = contextual;
  const roots = melodyRootChords(BASE_KEY, project.scale, degrees, customChords);
  const raw = melodyRepairChords(BASE_KEY, project.scale, degrees, customChords);
  const inversions = customChords?.flatMap((chord,index) => chord && (chord.inversion || chord.explicitZeroInversion) ? [index] : []) ?? [];
  const definitions = progressionChords(BASE_KEY, project.scale, degrees, customChords);
  const soundingRoots = definitions.map(chord => chordPitches({ ...chord,inversion:0 },60));
  const originalSounding = definitions.map(chord => chordPitches(chord,60));
  const voicings = flattenProgression(raw, roots, BigInt(project.seed), project.harmonySettings, inversions);
  const durations = section ? sectionChordDurations(project, section) : degrees.map(() => 4);
  const result = { degrees, customChords, roots, durations, inferred: false,
    voicings, soundingRoots, soundingVoicings: voicedSoundingChords(raw,voicings,originalSounding) };
  cache.set(section, result);
  return result;
}

/** Infer from base skeleton only: never recurse through selected alternate section harmony. */
export function projectMelodyHarmony(project: CompositionProject): MelodyHarmonyInference {
  const cached = alternates.get(project);
  if (cached) return cached;
  const base = baseGenerationHarmony(project), source = project.tracks.find(track => track.role === 'melody');
  let result: MelodyHarmonyInference = { available: false, sourceTrackId: source?.id,
    manualSource: source !== undefined && hasManualPhrase(source), harmony: base };
  if (source?.role === 'melody') {
    let skeleton: MelodySkeleton | undefined;
    generateMelody(trackGenerationSeed(project, source), BASE_KEY, project.scale, base.degrees,
      source.generatorSettings, 0, undefined, project.melodyGlobal, base.customChords, base,
      notes => { skeleton = notes; });
    if (skeleton) {
      const inferred = inferMelodyChordDegrees(skeleton);
      const degrees = base.degrees.map((degree,index) => index > 0 && index < inferred.length - 1 ? inferred[index] : degree);
      const interiorRoots = melodyRootChords(BASE_KEY, 'major', degrees);
      const roots = base.roots.map((chord,index) => [...(index > 0 && index < degrees.length - 1 ? interiorRoots[index] : chord)]);
      const raw = base.voicings.map((chord,index) => [...(index > 0 && index < degrees.length - 1 ? interiorRoots[index] : chord)]);
      // Java inference always uses ordinary squish and protects no inversion slots.
      // One/two-chord recovery retains the base progression without Java's duplicate endpoint.
      const voicings = degrees.length <= 2 ? base.voicings.map(chord => [...chord])
        : flattenProgression(raw, roots, BigInt(project.seed), { ...project.harmonySettings, progressiveVoicing: false });
      const inferredSounding = soundingHarmony(interiorRoots, BASE_KEY, project.scale);
      const soundingRoots = roots.map((_,index) => [...(index > 0 && index < degrees.length - 1 ? inferredSounding[index] : base.soundingRoots![index])]);
      const rawSounding = raw.map((_,index) => [...(index > 0 && index < degrees.length - 1 ? inferredSounding[index] : base.soundingVoicings![index])]);
      const soundingVoicings = voicedSoundingChords(raw,voicings,rawSounding);
      const customChords = base.customChords?.map((chord,index) => index > 0 && index < degrees.length - 1 ? null : chord);
      result = { ...result, available: true, harmony: { degrees, customChords, roots, durations: base.durations, voicings, soundingRoots, soundingVoicings, inferred: true } };
    }
  }
  alternates.set(project, result);
  return result;
}

export function sectionGenerationHarmony(project: CompositionProject, section: ArrangementSection, role?: ArrangedPart): ResolvedHarmony {
  const base = baseGenerationHarmony(project, section);
  if (!section.useMelodyHarmony || section.context?.keyChangeType === 'two-five-one'
    || sectionHasChordOverride(project, section)) return base;
  const inference = projectMelodyHarmony(project);
  if (!inference.available) return base;
  if (section.context?.scale !== undefined || section.context?.keyChange !== undefined
    || base.degrees.length !== inference.harmony.degrees.length) {
    const contextual = sectionProject(project, section);
    const degrees = base.degrees.map((_, index) => inference.harmony.degrees[index % inference.harmony.degrees.length]);
    const roots = melodyRootChords(BASE_KEY, contextual.scale, degrees);
    const raw = melodyRepairChords(BASE_KEY, contextual.scale, degrees);
    const voicings = flattenProgression(raw, roots, BigInt(project.seed), { ...project.harmonySettings, progressiveVoicing: false });
    const soundingRoots = soundingHarmony(roots, BASE_KEY, contextual.scale);
    return { degrees, customChords: undefined, roots, durations: base.durations, voicings, soundingRoots,
      soundingVoicings: soundingHarmony(voicings, BASE_KEY, contextual.scale), inferred: true };
  }
  return { ...inference.harmony, durations: base.durations };
}
