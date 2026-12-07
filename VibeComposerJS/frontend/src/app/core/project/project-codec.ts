import { validVolumePercent } from '../audio/mix-values';
import { validDrumKit, reconcileDrumKit } from './project-drum-kit';
import { validVariationPolicy } from '../music/arrangement-variations';
import type { ArrangedPart } from '../music/part-role';
import { PROJECT_SCHEMA_VERSION, type CompositionProject } from './project.model';
import type { TrackGenerationPolicies } from '../music/generation-policy.model';
import { validProgressionChords } from '../music/harmony';
import { isScaleMode } from '../music/scales';
import { decodeTrackGenerationPolicy, validTrackGenerationMetadata } from '../music/track-generation';
import { decodeInstrumentPolicy, validInstrumentPolicies } from '../music/instrument-generation';
import { decodeTracks, decodeEditedPhrases } from './project-track-decoder';
import { decodeArrangement } from './project-arrangement-decoder';
import { decodeStoredArrangement } from './project-storage';
import { decodeStoredPhraseGlideEdits } from './project-glide-decoder';
import type { SectionTypeChanceSettings } from './section-type-chances';
import { melodyGrid } from '../music/melody-grid';
import { decodeProjectBehavior, decodeProjectSoundSettings } from './project-settings';
import { DEFAULT_PITCH_GLIDE_RANGE, decodePitchGlideRanges, validPitchGlideRanges } from '../music/pitch-glide-range';

/** Check inherited grids even when a manual phrase currently masks generation. */
export function validateMelodyGrids(project: Pick<CompositionProject, 'tracks' | 'arrangement'>): void {
  for (const track of project.tracks) {
    if (track.role !== 'melody') continue;
    melodyGrid(track.generatorSettings);
    for (const section of project.arrangement) {
      const rolePatch = section.rolePartOverrides?.melody;
      const trackPatch = section.trackPartOverrides?.[track.id];
      if (rolePatch || trackPatch) melodyGrid({ ...track.generatorSettings, ...rolePatch, ...trackPatch });
    }
  }
}

/** Decode imported/session data, retaining the existing optional-field defaults and recovery rules. */
export function decodeProject(value: unknown, chances: SectionTypeChanceSettings, random: () => number): CompositionProject | undefined {
  if (!value || typeof value !== 'object') {
    return undefined;
  }

  const project = value as Partial<CompositionProject>;
  const soundSettings = decodeProjectSoundSettings(project);
  const pitchGlideRanges = decodePitchGlideRanges(project.pitchGlideRanges, soundSettings?.defaultPitchGlideRange);
  if (!pitchGlideRanges) return undefined;
  const behaviorSettings = project.behaviorSettings === undefined ? undefined : decodeProjectBehavior(project.behaviorSettings);
  const validBase = typeof project.name === 'string'
    && (isScaleMode(project.scale))
    && soundSettings !== undefined
    && (project.behaviorSettings === undefined || behaviorSettings !== undefined)
    && (project.masterVolumePercent === undefined || validVolumePercent(project.masterVolumePercent))
    && (project.soundbankName === undefined || typeof project.soundbankName === 'string')
    && (project.transposeSemitones === undefined || (Number.isInteger(project.transposeSemitones) && project.transposeSemitones >= -24 && project.transposeSemitones <= 24))
    && (project.randomizeTempoOnCompose === undefined || typeof project.randomizeTempoOnCompose === 'boolean')
    && (project.randomizeModeOnCompose === undefined || typeof project.randomizeModeOnCompose === 'boolean')
    && (project.randomizeHarmonyOnCompose === undefined || typeof project.randomizeHarmonyOnCompose === 'boolean')
    && (project.randomizeArrangementOnCompose === undefined || typeof project.randomizeArrangementOnCompose === 'boolean')
    && (project.arrangementPreview === undefined || typeof project.arrangementPreview === 'boolean')
    && (project.arrangementManual === undefined || typeof project.arrangementManual === 'boolean')
    && (project.arrangementVariationPolicy === undefined || validVariationPolicy(project.arrangementVariationPolicy, Array.isArray(project.tracks) ? project.tracks.length : 0))
    && (project.randomizeTransposeOnCompose === undefined || typeof project.randomizeTransposeOnCompose === 'boolean')
    && Number.isInteger(project.tempoBpm) && (project.tempoBpm ?? 0) >= 30 && (project.tempoBpm ?? 0) <= 240
    && typeof project.seed === 'string' && /^-?\d+$/.test(project.seed)
    && BigInt(project.seed) >= -(1n << 63n) && BigInt(project.seed) <= (1n << 63n) - 1n
    && Array.isArray(project.progression)
    && project.progression.length > 0 && project.progression.length <= 32
    && project.progression.every((degree) => Number.isInteger(degree) && degree >= 1 && degree <= 7)
    && validProgressionChords(project.progressionChords, project.progression.length);
  if (!validBase || !validTrackGenerationMetadata(project.trackGenerationPolicies, project.trackRerollCounts)
    || !validInstrumentPolicies(project.instrumentGenerationPolicies)) {
    return undefined;
  }

  const editedPhrases = decodeEditedPhrases(project.editedPhrases);
  const tracks = decodeTracks(project.tracks, decodeStoredPhraseGlideEdits);
  const arrangement = tracks ? decodeArrangement(decodeStoredArrangement(project.arrangement, tracks), tracks,
    BigInt(project.seed!), behaviorSettings?.sectionTypeChances ?? chances, random, decodeStoredPhraseGlideEdits) : undefined;
  if (!arrangement || !editedPhrases || !tracks) {
    return undefined;
  }
  try { validateMelodyGrids({ tracks, arrangement }); }
  catch { return undefined; }
  const trackIds = new Set(tracks.map((track) => track.id));
  if (arrangement.some((section) => Object.keys(section.trackPresence).some((trackId) => !trackIds.has(trackId)))) return undefined;
  const decoded: CompositionProject = {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    name: project.name!,
    scale: project.scale!,
    transposeSemitones: project.transposeSemitones ?? 0,
    tempoBpm: project.tempoBpm!,
    ...(project.masterVolumePercent !== undefined ? { masterVolumePercent: project.masterVolumePercent } : {}),
    ...(project.soundbankName !== undefined ? { soundbankName: project.soundbankName } : {}),
    ...soundSettings,
    defaultPitchGlideRange: soundSettings.defaultPitchGlideRange ?? DEFAULT_PITCH_GLIDE_RANGE,
    pitchGlideRanges,
    ...(behaviorSettings ? { behaviorSettings } : {}),
    ...(project.randomizeTempoOnCompose !== undefined ? { randomizeTempoOnCompose: project.randomizeTempoOnCompose } : {}),
    ...(project.randomizeModeOnCompose !== undefined ? { randomizeModeOnCompose: project.randomizeModeOnCompose } : {}),
    ...(project.randomizeHarmonyOnCompose !== undefined ? { randomizeHarmonyOnCompose: project.randomizeHarmonyOnCompose } : {}),
    ...(project.randomizeTransposeOnCompose !== undefined ? { randomizeTransposeOnCompose: project.randomizeTransposeOnCompose } : {}),
    seed: project.seed!,
    ...(project.randomizeArrangementOnCompose !== undefined ? { randomizeArrangementOnCompose: project.randomizeArrangementOnCompose } : {}),
    ...(project.arrangementPreview !== undefined ? { arrangementPreview: project.arrangementPreview } : {}),
    ...(project.arrangementManual !== undefined ? { arrangementManual: project.arrangementManual } : {}),
    ...(project.arrangementVariationPolicy !== undefined ? { arrangementVariationPolicy: structuredClone(project.arrangementVariationPolicy) } : {}),
    progression: [...project.progression!],
    ...(project.progressionChords ? { progressionChords: project.progressionChords.map(chord => chord ? { ...chord } : null) } : {}),
    editedPhrases,
    tracks,
    arrangement,
    ...(project.drumSlots !== undefined ? { drumSlots: project.drumSlots } : {}),
    ...(project.trackGenerationPolicies !== undefined ? { trackGenerationPolicies: Object.fromEntries(
      Object.entries(project.trackGenerationPolicies).map(([role, policy]) => [role, decodeTrackGenerationPolicy(role as ArrangedPart, policy)!])
    ) as Partial<TrackGenerationPolicies> } : {}),
    ...(project.trackRerollCounts !== undefined ? { trackRerollCounts: { ...project.trackRerollCounts } } : {}),
    ...(project.instrumentGenerationPolicies !== undefined ? { instrumentGenerationPolicies: Object.fromEntries(
      Object.entries(project.instrumentGenerationPolicies).map(([role, policy]) => [role, decodeInstrumentPolicy(role as ArrangedPart, policy)!])
    ) } : {}),
  };
  return reconcileDrumKit(decoded);
}

/** Validate a complete command candidate without normalizing it or adding import defaults. */
export function isProject(value: unknown, chances: SectionTypeChanceSettings, random: () => number): value is CompositionProject {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const project = value as Partial<CompositionProject>;
  const tracks = decodeTracks(project.tracks);
  const behaviorSettings = project.behaviorSettings === undefined ? undefined : decodeProjectBehavior(project.behaviorSettings);
  return typeof project.name === 'string'
    && !Object.hasOwn(project, 'key')
    && (isScaleMode(project.scale))
    && decodeProjectSoundSettings(project) !== undefined
    && validPitchGlideRanges(project.pitchGlideRanges)
    && (project.behaviorSettings === undefined || behaviorSettings !== undefined)
    && (project.masterVolumePercent === undefined || validVolumePercent(project.masterVolumePercent))
    && (project.soundbankName === undefined || typeof project.soundbankName === 'string')
    && (project.transposeSemitones === undefined || (Number.isInteger(project.transposeSemitones) && project.transposeSemitones >= -24 && project.transposeSemitones <= 24))
    && (project.randomizeTempoOnCompose === undefined || typeof project.randomizeTempoOnCompose === 'boolean')
    && (project.randomizeModeOnCompose === undefined || typeof project.randomizeModeOnCompose === 'boolean')
    && (project.randomizeHarmonyOnCompose === undefined || typeof project.randomizeHarmonyOnCompose === 'boolean')
    && (project.randomizeArrangementOnCompose === undefined || typeof project.randomizeArrangementOnCompose === 'boolean')
    && (project.arrangementPreview === undefined || typeof project.arrangementPreview === 'boolean')
    && (project.arrangementManual === undefined || typeof project.arrangementManual === 'boolean')
    && (project.arrangementVariationPolicy === undefined || validVariationPolicy(project.arrangementVariationPolicy, Array.isArray(project.tracks) ? project.tracks.length : 0))
    && (project.randomizeTransposeOnCompose === undefined || typeof project.randomizeTransposeOnCompose === 'boolean')
    && Number.isInteger(project.tempoBpm) && (project.tempoBpm ?? 0) >= 30 && (project.tempoBpm ?? 0) <= 240
    && typeof project.seed === 'string' && /^-?\d+$/.test(project.seed)
    && BigInt(project.seed) >= -(1n << 63n) && BigInt(project.seed) <= (1n << 63n) - 1n
    && Array.isArray(project.progression)
    && project.progression.length > 0
    && project.progression.length <= 32
    && project.progression.every((degree) => Number.isInteger(degree) && degree >= 1 && degree <= 7)
    && validProgressionChords(project.progressionChords, project.progression.length)
    && tracks !== undefined
    && decodeArrangement(project.arrangement, tracks, BigInt(project.seed!), behaviorSettings?.sectionTypeChances ?? chances, random) !== undefined
    && decodeEditedPhrases(project.editedPhrases) !== undefined
    && validTrackGenerationMetadata(project.trackGenerationPolicies, project.trackRerollCounts)
    && validInstrumentPolicies(project.instrumentGenerationPolicies)
    && validDrumKit(project as CompositionProject);
}
