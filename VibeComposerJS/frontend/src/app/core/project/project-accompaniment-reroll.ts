import { accompanimentFit, addAccompanimentReference, type AccompanimentTexture } from '../music/accompaniment-fit';
import { accompanimentCandidates, type AccompanimentJob, type AccompanimentRole, type AccompanimentTrack } from '../music/accompaniment-pattern';
import { shouldGenerateTrackInSection } from '../music/arrangement-generator';
import { durationError } from '../music/durations';
import { chordInstrumentArticulation } from '../music/instrument-generation';
import { JavaRandom } from '../music/java-random';
import { partPatchesEqual, partValuesEqual, preserveLockedPartSettings, resolvePartTrack, sectionTrackSettingsDifferences, settingsValues } from '../music/part-settings';
import type { CommonPartSettings, PartSettingsPatch } from '../music/part-settings.model';
import { resolvedTrackPhrase } from '../music/phrase';
import type { PhraseNote } from '../music/phrase-note';
import { sectionChordDurations } from '../music/section-context';
import { DEFAULT_TRACK_POLICIES, rerollRoleSettings } from '../music/track-generation';
import type { ArrangementSection } from './arrangement.model';
import type { CompositionProject } from './project.model';
import type { CompositionTrack } from './track.model';

export const ACCOMPANIMENT_ROLES = ['chords', 'arpeggio'] as const;

interface ListeningWindow {
  readonly project: CompositionProject;
  readonly section: ArrangementSection;
  readonly weight: number;
  readonly texture: AccompanimentTexture;
  readonly jobs: Map<AccompanimentJob, number>;
}

function generatesIn(track: CompositionTrack, section?: ArrangementSection): boolean {
  return section?.trackPhrases?.[track.id] === undefined
    && (track.editedPhrase === undefined || !!section?.generatedTrackIds?.includes(track.id));
}

/** Small rerolls use the existing per-track path. A complete manual replacement is a reference voice. */
export function accompanimentTargets(project: CompositionProject, role: CompositionTrack['role'], tracks: readonly CompositionTrack[],
  section?: ArrangementSection): AccompanimentTrack[] {
  if (tracks.length < 3 || role !== 'chords' && role !== 'arpeggio') return [];
  const targets = tracks.filter((track): track is AccompanimentTrack => track.role === role && !track.rerollLocked
    && (section ? generatesIn(track, section) : generatesIn(track) || project.arrangement.some(item => generatesIn(track, item))));
  return targets.length >= 3 ? targets : [];
}

function listeningWindows(project: CompositionProject, targets: readonly AccompanimentTrack[], section?: ArrangementSection): ListeningWindow[] {
  const present = (item: ArrangementSection) => targets.filter(track => item.trackPresence[track.id] && generatesIn(track, item)).length;
  const ranked = project.arrangement.map(item => ({ item, count: present(item) })).filter(({ count }) => count > 0)
    .sort((a, b) => b.count - a.count);
  const authored = ranked.slice(1).find(({ item }) => item.customChords || item.chordDegrees || item.customDurations
    || item.context?.keyChange !== undefined || item.context?.scale || item.context?.swingPercent !== undefined
    || Object.keys(item.trackPhrases ?? {}).length || Object.keys(item.rolePartOverrides ?? {}).length
    || Object.keys(item.trackPartOverrides ?? {}).length);
  const selected = section ? [section] : [...new Set([ranked[0]?.item, authored?.item, ranked.at(-1)?.item])]
    .filter(item => item !== undefined);
  const base: ArrangementSection = { id: 'accompaniment-cycle', type: 'VERSE1', measures: project.progression.length,
    trackPresence: Object.fromEntries(project.tracks.map(track => [track.id, true])),
    generatedTrackIds: targets.filter(track => track.editedPhrase !== undefined).map(track => track.id) };
  const extra = section ? { ...section, trackPresence: { ...section.trackPresence,
    ...Object.fromEntries(targets.map(track => [track.id, true])) } } : base;
  if (!section || present(section) < targets.length) selected.push(extra);
  return selected.map(item => {
    // Compare a few recurring and arranged windows regardless of song length.
    const window = item.measures <= 8 ? item : { ...item, measures: 8 };
    const durations = sectionChordDurations(project, window);
    let endBeat = 0;
    const chordStarts = Array.from({ length: window.measures }, (_, index) => {
      const start = endBeat;
      endBeat += durations[index % durations.length];
      return start;
    });
    return { project: { ...project, arrangement: [window] }, section: window,
      weight: item === extra && selected.length > 1 ? .55 : item === ranked[0]?.item ? 1.3 : 1,
      texture: { chordStarts, endBeat, attacks: new Map(), heldPitches: new Map(), coveredArrivals: new Set() }, jobs: new Map() };
  });
}

/** Preserve explicit section ownership for values the plan leaves in place, including locked fields. */
export function accompanimentSectionPatch(project: CompositionProject, section: ArrangementSection, source: AccompanimentTrack,
  candidate: AccompanimentTrack): PartSettingsPatch {
  const previous = { ...section.trackPartOverrides?.[source.id] } as Record<string, unknown>;
  const inherited = sectionTrackSettingsDifferences(source, section, candidate.generatorSettings, project.melodyGlobal) as Record<string, unknown>;
  const before = settingsValues(resolvePartTrack(source, section, project.melodyGlobal).generatorSettings, source.role);
  for (const [key, value] of Object.entries(settingsValues(candidate.generatorSettings, source.role))) {
    if (partValuesEqual(value, before[key])) continue;
    if (Object.hasOwn(inherited, key)) previous[key] = inherited[key];
    else delete previous[key];
  }
  return previous as PartSettingsPatch;
}

function inheritedVelocityLimits(source: CompositionTrack, sections: readonly ArrangementSection[]) {
  let cap = 127, floor = 1;
  for (const section of sections) {
    const { velocityMin, velocityMax }: CommonPartSettings = { ...section.rolePartOverrides?.[source.role], ...section.trackPartOverrides?.[source.id] };
    if (velocityMin === undefined && velocityMax !== undefined) cap = Math.min(cap, velocityMax);
    if (velocityMax === undefined && velocityMin !== undefined) floor = Math.max(floor, velocityMin);
  }
  return { cap, floor };
}

function requiresDurationFlip(project: CompositionProject, source: AccompanimentTrack, section?: ArrangementSection): boolean {
  if (source.role !== 'arpeggio' || !source.generatorSettings.patternFlip || source.parameterLocks?.includes('patternFlip')) return false;
  const dependsOnFlip = (settings: CommonPartSettings & { rhythm?: string }) => settings.rhythm === 'durations'
    && !durationError(settings) && !!durationError({ ...settings, patternFlip: false });
  if (dependsOnFlip(source.generatorSettings)) return true;
  return !section && project.arrangement.some(item => item.trackPartOverrides?.[source.id]?.patternFlip === undefined
    && item.rolePartOverrides?.arpeggio?.patternFlip === undefined
    && dependsOnFlip(resolvePartTrack(source, item, project.melodyGlobal).generatorSettings));
}

function fitSettings(source: AccompanimentTrack, candidate: AccompanimentTrack, { cap, floor }: { cap: number; floor: number }): AccompanimentTrack {
  const locks = source.parameterLocks ?? [];
  // Keep a locked grid in its existing rhythm, including an omitted Arp rhythm that follows the default.
  const settings = preserveLockedPartSettings(source.generatorSettings, candidate.generatorSettings,
    locks.includes('customPattern') ? [...locks, 'rhythm'] : locks);
  let minimum = Math.min(settings.velocityMin ?? 69, cap);
  let maximum = Math.max(settings.velocityMax ?? 89, floor);
  if (minimum > maximum) {
    if (locks.includes('velocityMin')) maximum = minimum;
    else minimum = maximum;
  }
  return { ...candidate, generatorSettings: { ...settings,
    ...(minimum !== (settings.velocityMin ?? 69) ? { velocityMin: minimum } : {}),
    ...(maximum !== (settings.velocityMax ?? 89) ? { velocityMax: maximum } : {}),
  } } as AccompanimentTrack;
}

/** The search only writes part settings. Effective section notes use the same resolver as playback and export. */
export function planAccompanimentReroll(project: CompositionProject, role: AccompanimentRole, targets: readonly AccompanimentTrack[],
  seed: bigint, section?: ArrangementSection, pendingTrackIds: readonly string[] = []): AccompanimentTrack[] {
  const windows = listeningWindows(project, targets, section);
  const pending = new Set([...targets.map(track => track.id), ...pendingTrackIds]);
  const random = new JavaRandom(BigInt.asIntN(64, seed ^ 0x4143434f4d50414en));
  const roleTracks = project.tracks.filter(track => track.role === role);
  const sources = targets.map(track => resolvePartTrack(track, section, project.melodyGlobal) as AccompanimentTrack);
  const settings = rerollRoleSettings(seed, role, project.trackGenerationPolicies?.[role] ?? DEFAULT_TRACK_POLICIES[role],
    sources, sources.map(track => roleTracks.findIndex(item => item.id === track.id) + 1), { totalTracks: roleTracks.length });
  const baseline = sources.map((track, index) => ({ ...track, generatorSettings: settings[index] }) as AccompanimentTrack);

  for (const window of windows) for (const track of project.tracks) {
    if (!shouldGenerateTrackInSection(window.section, track) || pending.has(track.id) && generatesIn(track, window.section)) continue;
    addAccompanimentReference(window.texture, track.role, resolvedTrackPhrase(window.project, track), track.mix.volumePercent);
  }
  const swing = section ? undefined : project.tracks.find(track => track.role === 'drums'
    && track.generatorSettings.swingPercent !== 50 && windows.some(window => shouldGenerateTrackInSection(window.section, track)))
    ?.generatorSettings.swingPercent;
  const activeWindows = (track: AccompanimentTrack) => windows.filter(window => shouldGenerateTrackInSection(window.section, track)
    && generatesIn(track, window.section));
  // Give the recurring roles to tracks that are heard in the most actual contexts.
  const ordered = sources.map((source, index) => {
    const active = activeWindows(source);
    const coverage = active.reduce((total, window) => total + window.weight, 0);
    const pad = role === 'chords' && chordInstrumentArticulation(source.mix.program, source.instrumentPool) === 'pad';
    return { source, index, active, priority: coverage + (pad ? .25 : 0) };
  }).sort((left, right) => right.priority - left.priority);
  const result = [...targets];
  for (const { source, index, active } of ordered) {
    const original = targets[index];
    const limits = inheritedVelocityLimits(source, section ? [] : project.arrangement);
    // Some authored duration lanes sound only after Flip. Preserve the inherited value during the search.
    const fittedSource = requiresDurationFlip(project, source, section)
      ? { ...source, parameterLocks: [...source.parameterLocks ?? [], 'patternFlip'] } : source;
    const candidates = accompanimentCandidates(fittedSource, baseline[index], project.trackGenerationPolicies, swing);
    const weight = active.reduce((sum, window) => sum + window.weight, 0);
    let choice: { track: AccompanimentTrack; job: AccompanimentJob; notes: readonly (readonly PhraseNote[])[]; score: number } | undefined;
    for (const { track, job, bias } of candidates) {
      const adjusted = fitSettings(fittedSource, track, limits);
      const notes = active.map(window => {
        if (!section) return resolvedTrackPhrase(window.project, adjusted);
        const patch = accompanimentSectionPatch(project, window.section, original, adjusted);
        const local = { ...window.section, trackPartOverrides: { ...window.section.trackPartOverrides, [source.id]: patch } };
        return resolvedTrackPhrase({ ...window.project, arrangement: [local] }, original);
      });
      const fit = active.reduce((sum, window, i) => sum + window.weight
        * accompanimentFit(window.texture, adjusted, job, notes[i], window.jobs.get(job) ?? 0), 0);
      const score = fit / (weight || 1) + bias + random.nextDouble() * .38;
      if (!choice || score > choice.score) choice = { track: adjusted, job, notes, score };
    }
    if (!choice) continue;
    result[index] = partPatchesEqual(choice.track.generatorSettings, source.generatorSettings) ? source : choice.track;
    for (const [i, window] of active.entries()) {
      const notes = choice.notes[i];
      if (notes.length) window.jobs.set(choice.job, (window.jobs.get(choice.job) ?? 0) + 1);
      addAccompanimentReference(window.texture, role, notes, choice.track.mix.volumePercent);
    }
  }
  return result;
}
