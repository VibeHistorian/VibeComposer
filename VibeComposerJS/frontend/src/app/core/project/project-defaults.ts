import { PROJECT_SCHEMA_VERSION, type CompositionProject } from './project.model';
import type { CompositionTrack, MixChannelSettings } from './track.model';
import type { ArrangedPart } from '../music/part-role';
import type { MelodySettings, BassSettings, ChordSettings, ArpeggioSettings, DrumSettings } from '../music/part-settings.model';
import type { ProjectSoundSettings } from './project-settings';
import { decodePitchGlideRanges, DEFAULT_PITCH_GLIDE_RANGE } from '../music/pitch-glide-range';

export const DEFAULT_MELODY_SETTINGS: MelodySettings = { algorithm: 'block' };

export const DEFAULT_BASS_SETTINGS: BassSettings = {
  rhythm: 'bass1',
  noteVariation: 20,
  octaveInterval: false,
};

export const DEFAULT_CHORD_SETTINGS: ChordSettings = {
  rhythm: 'full',
  voicing: 'close',
  noteLengthPercent: 100,
};

export const DEFAULT_ARPEGGIO_SETTINGS: ArpeggioSettings = {
  pattern: 'up',
  rate: 'eighth',
  octaves: 1,
};

export const DEFAULT_DRUM_SETTINGS: DrumSettings = {
  pitch: 36,
  rhythm: 'full',
  hitsPerPattern: 4,
  swingPercent: 50,
};

export const DEFAULT_MIX: Readonly<Record<ArrangedPart, MixChannelSettings>> = {
  melody: { program: 73, volumePercent: 100, panPercent: 0, muted: false, solo: false },
  bass: { program: 33, volumePercent: 100, panPercent: 0, muted: false, solo: false },
  chords: { program: 0, volumePercent: 100, panPercent: 0, muted: false, solo: false },
  arpeggio: { program: 11, volumePercent: 100, panPercent: 0, muted: false, solo: false },
  drums: { program: 0, volumePercent: 100, panPercent: 0, muted: false, solo: false },
};

export const DEFAULT_TRACKS: readonly CompositionTrack[] = [
  { id: 'track-melody-1', role: 'melody', name: 'M1', midiChannel: 4, generatorSettings: DEFAULT_MELODY_SETTINGS, mix: DEFAULT_MIX.melody },
  { id: 'track-bass-1', role: 'bass', name: 'B1', midiChannel: 1, generatorSettings: DEFAULT_BASS_SETTINGS, mix: DEFAULT_MIX.bass },
  { id: 'track-chords-1', role: 'chords', name: 'C1', midiChannel: 2, generatorSettings: DEFAULT_CHORD_SETTINGS, mix: DEFAULT_MIX.chords },
  { id: 'track-arpeggio-1', role: 'arpeggio', name: 'A1', midiChannel: 3, generatorSettings: DEFAULT_ARPEGGIO_SETTINGS, mix: DEFAULT_MIX.arpeggio },
  { id: 'track-drums-1', role: 'drums', name: 'D1', midiChannel: 10, generatorSettings: DEFAULT_DRUM_SETTINGS, mix: DEFAULT_MIX.drums },
];

const starterTracks: readonly CompositionTrack[] = [
  ...DEFAULT_TRACKS.map<CompositionTrack>(track => track.role === 'chords'
    ? { ...track, generatorSettings: { ...track.generatorSettings, rhythm: 'single', patternJoinMode: 'EXPAND' } }
    : track),
  { id: 'track-drums-2', role: 'drums', name: 'D2', midiChannel: 10, generatorSettings: { ...DEFAULT_DRUM_SETTINGS, pitch: 38 }, mix: DEFAULT_MIX.drums },
  { id: 'track-drums-3', role: 'drums', name: 'D3', midiChannel: 10, generatorSettings: { ...DEFAULT_DRUM_SETTINGS, pitch: 42 }, mix: DEFAULT_MIX.drums },
];

export const DEFAULT_PROJECT: CompositionProject = {
  defaultPitchGlideRange: DEFAULT_PITCH_GLIDE_RANGE,
  pitchGlideRanges: decodePitchGlideRanges(undefined)!,
  drumSlots: { 36: 37, 38: 39, 42: 43 },
  schemaVersion: PROJECT_SCHEMA_VERSION,
  name: 'Untitled vibe',
  scale: 'major',
  transposeSemitones: 0,
  tempoBpm: 120,
  seed: '0',
  progression: [1, 5, 6, 4],
  arrangement: [{
    id: 'section-1',
    type: 'CLIMAX',
    measures: 4,
    trackPresence: Object.fromEntries(starterTracks.map(track => [track.id, true])),
  }],
  editedPhrases: {},
  tracks: starterTracks,
};

export function copyDefaultProject(
  settings: ProjectSoundSettings & Pick<CompositionProject, 'behaviorSettings'> = {},
): CompositionProject {
  const defaultPitchGlideRange = settings.defaultPitchGlideRange ?? DEFAULT_PITCH_GLIDE_RANGE;
  return {
    ...structuredClone(DEFAULT_PROJECT),
    ...settings,
    defaultPitchGlideRange,
    pitchGlideRanges: decodePitchGlideRanges(undefined, defaultPitchGlideRange)!,
  };
}
