import type { DrumMappingPreference } from '../music/drum-instruments';
import type { HarmonyModeScope } from '../music/harmony-mode';
import { decodeHarmonySettings } from '../music/harmony-voicing';
import { decodeMelodyGlobal } from '../music/melody-global-settings';
import { validOutputSettings } from '../music/output-processing';
import { decodeVariationRerolls, defaultVariationRerolls, type VariationRerollSettings } from '../music/variation-reroll-settings';
import type { CompositionProject } from './project.model';
import { DEFAULT_PITCH_GLIDE_RANGE, validPitchGlideRange } from '../music/pitch-glide-range';
import { decodeSectionTypeChances, DEFAULT_SECTION_TYPE_CHANCES, type SectionTypeChanceSettings } from './section-type-chances';

export type DrumRerollMode = 'kit' | 'legacy';

export interface ProjectBehaviorSettings {
  readonly composeBpmMin: number;
  readonly composeBpmMax: number;
  readonly accompanimentFitting: boolean;
  readonly drumRerollMode: DrumRerollMode;
  readonly generateArrangementVariations: boolean;
  readonly rerollPresenceWithVariations: boolean;
  readonly variationRerolls: VariationRerollSettings;
  readonly sectionTypeChances: SectionTypeChanceSettings;
  readonly harmonyFollowsMode: HarmonyModeScope;
  readonly manualPhrasesFollowMode: boolean;
  readonly drumMapping: DrumMappingPreference;
  readonly normalizeInstrumentLoudness: boolean;
}

export const DEFAULT_PROJECT_BEHAVIOR: ProjectBehaviorSettings = {
  composeBpmMin: 60,
  composeBpmMax: 100,
  accompanimentFitting: true,
  drumRerollMode: 'kit',
  generateArrangementVariations: false,
  rerollPresenceWithVariations: false,
  variationRerolls: defaultVariationRerolls(),
  sectionTypeChances: DEFAULT_SECTION_TYPE_CHANCES,
  harmonyFollowsMode: 'all',
  manualPhrasesFollowMode: true,
  drumMapping: 'auto',
  normalizeInstrumentLoudness: true,
};

const behaviorKeys = Object.keys(DEFAULT_PROJECT_BEHAVIOR) as (keyof ProjectBehaviorSettings)[];

export function resolveProjectBehavior(project: Pick<CompositionProject, 'behaviorSettings'>): ProjectBehaviorSettings {
  return { ...DEFAULT_PROJECT_BEHAVIOR, ...project.behaviorSettings };
}

/** Store overrides only. Missing fields always resolve to the built-in defaults. */
export function projectBehaviorOverrides(settings: ProjectBehaviorSettings): Partial<ProjectBehaviorSettings> | undefined {
  const overrides = behaviorKeys.filter(key => settings[key] !== DEFAULT_PROJECT_BEHAVIOR[key]
    && JSON.stringify(settings[key]) !== JSON.stringify(DEFAULT_PROJECT_BEHAVIOR[key]));
  return overrides.length ? Object.fromEntries(overrides.map(key => [key, settings[key]])) : undefined;
}

export function decodeProjectBehavior(value: unknown, allowOtherFields = false): Partial<ProjectBehaviorSettings> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  if (!allowOtherFields && Object.keys(value).some(key => !Object.hasOwn(DEFAULT_PROJECT_BEHAVIOR, key))) return undefined;
  const fields = value as Partial<ProjectBehaviorSettings>;
  const keys = behaviorKeys.filter(key => Object.hasOwn(fields, key) && fields[key] !== undefined);
  const settings = { ...DEFAULT_PROJECT_BEHAVIOR, ...Object.fromEntries(keys.map(key => [key, fields[key]])) };
  const { composeBpmMin, composeBpmMax, drumRerollMode, drumMapping, harmonyFollowsMode } = settings;
  if (!Number.isInteger(composeBpmMin) || !Number.isInteger(composeBpmMax)
    || composeBpmMin < 30 || composeBpmMax > 240 || composeBpmMin > composeBpmMax
    || !['kit', 'legacy'].includes(drumRerollMode)
    || !['auto', 'general-midi', 'chromatic'].includes(drumMapping)
    || !['off', 'global', 'all'].includes(harmonyFollowsMode)
    || [settings.accompanimentFitting, settings.generateArrangementVariations,
      settings.rerollPresenceWithVariations, settings.manualPhrasesFollowMode,
      settings.normalizeInstrumentLoudness].some(field => typeof field !== 'boolean')) return undefined;
  const variationRerolls = keys.includes('variationRerolls') ? decodeVariationRerolls(settings.variationRerolls) : settings.variationRerolls;
  const sectionTypeChances = keys.includes('sectionTypeChances') ? decodeSectionTypeChances(settings.sectionTypeChances) : settings.sectionTypeChances;
  if (!variationRerolls || !sectionTypeChances) return undefined;
  const decoded = { ...settings, variationRerolls, sectionTypeChances };
  return Object.fromEntries(keys.map(key => [key, decoded[key]]));
}

export type ProjectSoundSettings = Pick<CompositionProject, 'humanization' | 'midiPadding' | 'midiExportTrackOrder' | 'midiExportChannelPadding' | 'midiCombineDrumTracks' | 'harmonySettings' | 'melodyGlobal'>
  & { readonly defaultPitchGlideRange?: number };

export const FACTORY_PROJECT_SETTINGS = {
  behaviorSettings: {
    composeBpmMax: 120,
    generateArrangementVariations: true,
    rerollPresenceWithVariations: true,
  },
  harmonySettings: { progressiveVoicing: true },
} satisfies ProjectSoundSettings & Pick<CompositionProject, 'behaviorSettings'>;

export function decodeProjectSoundSettings(value: unknown): ProjectSoundSettings | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { humanization, midiPadding, midiExportTrackOrder, midiExportChannelPadding, midiCombineDrumTracks, harmonySettings, melodyGlobal } = value as ProjectSoundSettings;
  const rawPitchGlideRange = (value as Partial<ProjectSoundSettings>).defaultPitchGlideRange;
  const defaultPitchGlideRange = rawPitchGlideRange === undefined ? DEFAULT_PITCH_GLIDE_RANGE : rawPitchGlideRange;
  if (!validPitchGlideRange(defaultPitchGlideRange)) return undefined;
  if (midiExportTrackOrder !== undefined && !['midi-channel', 'track-role'].includes(midiExportTrackOrder)
    || midiExportChannelPadding !== undefined && typeof midiExportChannelPadding !== 'boolean'
    || midiCombineDrumTracks !== undefined && typeof midiCombineDrumTracks !== 'boolean') return undefined;
  if (!validOutputSettings({ humanization, midiPadding })) return undefined;
  const harmony = harmonySettings === undefined ? undefined : decodeHarmonySettings(harmonySettings);
  const melody = melodyGlobal === undefined ? undefined : decodeMelodyGlobal(melodyGlobal);
  if (harmonySettings !== undefined && !harmony || melodyGlobal !== undefined && !melody) return undefined;
  return {
    ...(humanization ? { humanization: { ...humanization } } : {}),
    ...(midiPadding ? { midiPadding: { ...midiPadding } } : {}),
    ...(midiExportTrackOrder ? { midiExportTrackOrder } : {}),
    ...(midiExportChannelPadding !== undefined ? { midiExportChannelPadding } : {}),
    ...(midiCombineDrumTracks !== undefined ? { midiCombineDrumTracks } : {}),
    ...(harmony ? { harmonySettings: harmony } : {}),
    ...(melody ? { melodyGlobal: melody } : {}),
    defaultPitchGlideRange,
  };
}
