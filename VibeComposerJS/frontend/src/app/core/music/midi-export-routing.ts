import { midiPanValue } from '../audio/mix-values';
import type { CompositionTrack } from '../project/track.model';
import { GLIDE_LANES, glideValue, type GlideSegment, type PhraseGlides } from './phrase-glides';
import type { VoiceMode } from './track-voicing';

export type MidiExportRouting = 'project' | 'spare-channels';

export interface MidiInterval { start: number; end: number; }

export interface MidiSetup {
  readonly program: number | null;
  readonly volume: number;
  readonly pan: number;
  readonly voiceMode: VoiceMode;
  readonly glideMs: number;
  readonly explicitVoiceMode: boolean;
}

export interface MidiRoute {
  readonly track: CompositionTrack;
  readonly index: number;
  readonly intervals: readonly MidiInterval[];
  readonly setup: MidiSetup;
  readonly glides?: PhraseGlides;
}

export function midiExportVolume(percent: number): number {
  return Math.max(0, Math.min(127, Math.floor(percent * 127 / 100)));
}

export function midiExportSetup(track: CompositionTrack, drumVolume: number | undefined): MidiSetup {
  const drums = track.role === 'drums';
  const voiceMode = drums ? 'poly' : track.voiceMode ?? 'poly';
  return {
    program: drums ? null : track.mix.program,
    volume: drumVolume ?? midiExportVolume(track.mix.volumePercent),
    pan: midiPanValue(track.mix.panPercent),
    voiceMode, glideMs: voiceMode === 'poly' ? 0 : track.glideMs ?? 0,
    explicitVoiceMode: !drums && track.voiceMode !== undefined,
  };
}

export function mergeMidiIntervals(intervals: MidiInterval[]): MidiInterval[] {
  const merged: MidiInterval[] = [];
  for (const interval of intervals.sort((a, b) => a.start - b.start)) {
    const previous = merged.at(-1);
    if (previous && previous.end >= interval.start) previous.end = Math.max(previous.end, interval.end);
    else merged.push(interval);
  }
  return merged;
}

function sameSetup(a: MidiSetup, b: MidiSetup): boolean {
  return a.program === b.program && a.volume === b.volume && a.pan === b.pan
    && a.voiceMode === b.voiceMode && a.glideMs === b.glideMs;
}

function conflictingGlides(a: readonly GlideSegment[], b: readonly GlideSegment[]): boolean {
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    const left = a[i], right = b[j];
    const start = Math.max(left.startBeat, right.startBeat);
    const end = Math.min(left.endBeat, right.endBeat);
    if (start < end && (Math.abs(glideValue(left, start) - glideValue(right, start)) > 1e-9
      || Math.abs(glideValue(left, end) - glideValue(right, end)) > 1e-9)) return true;
    if (left.endBeat <= right.endBeat) i++;
    else j++;
  }
  return false;
}

function conflicts(a: MidiRoute, b: MidiRoute): boolean {
  if (sameSetup(a.setup, b.setup)) {
    // A single lane on a shared route already controls the channel. Distinct,
    // simultaneous curves need separate routes, except for the shared drum kit.
    const left = a.glides, right = b.glides;
    return a.setup.program !== null && !!left && !!right && left !== right
      && GLIDE_LANES.some(lane => conflictingGlides(left[lane], right[lane]));
  }
  let i = 0, j = 0;
  while (i < a.intervals.length && j < b.intervals.length) {
    const left = a.intervals[i], right = b.intervals[j];
    // At a shared tick, an earlier physical track can release a note before
    // the later track's setup. The reverse order needs separate channels.
    if (left.end < right.start || left.end === right.start && a.index < b.index) i++;
    else if (right.end < left.start || right.end === left.start && b.index < a.index) j++;
    else return true;
  }
  return false;
}

export function planMidiRoutes(routes: readonly MidiRoute[], mode: MidiExportRouting) {
  const used = new Set(routes.map(route => route.track.midiChannel));
  const spares = Array.from({ length: 16 }, (_, index) => index + 1).filter(channel => channel !== 10 && !used.has(channel));
  const byChannel = new Map<number, MidiRoute[]>();
  const assignments = new Map<string, number>();
  const conflictsByChannel = new Set<number>();
  // Channel 10 is the only destination for drums. Give the kit priority when
  // a melodic track also requests that channel in spare-channel mode.
  const priority = mode === 'spare-channels'
    ? [...routes.filter(route => route.track.role === 'drums'), ...routes.filter(route => route.track.role !== 'drums')]
    : routes;
  for (const route of priority) {
    const original = route.track.midiChannel;
    let channel = original;
    if (byChannel.get(original)?.some(other => conflicts(route, other))) {
      if (mode === 'spare-channels' && route.track.role !== 'drums') {
        channel = spares.find(spare => !byChannel.get(spare)?.some(other => conflicts(route, other))) ?? original;
      }
      if (channel === original) conflictsByChannel.add(channel);
    }
    const group = byChannel.get(channel);
    if (group) group.push(route);
    else byChannel.set(channel, [route]);
    assignments.set(route.track.id, channel);
  }
  return { byChannel, assignments, conflictsByChannel };
}

/** Keep the setup for an overlapping group until its last occupied tick. */
export function midiSetupTransitions(routes: readonly MidiRoute[], emit: (tick: number, route: MidiRoute, previous?: MidiSetup) => void): void {
  const first = routes.reduce((earliest, route) => route.intervals[0].start < earliest.intervals[0].start
    || route.intervals[0].start === earliest.intervals[0].start && route.index < earliest.index ? route : earliest);
  if (routes.every(route => sameSetup(first.setup, route.setup))) {
    const explicit = first.setup.explicitVoiceMode ? first : routes.find(route => route.setup.explicitVoiceMode);
    emit(0, explicit ? { ...first, setup: explicit.setup } : first);
    return;
  }
  const starts = routes.flatMap(route => route.intervals.map(interval => ({ ...interval, route })))
    .sort((a, b) => a.start - b.start || a.route.index - b.route.index);
  let occupiedUntil = -Infinity;
  let lastReleaseTrack = -1;
  let previous: MidiSetup | undefined;
  for (const { start, end, route } of starts) {
    const free = start > occupiedUntil || start === occupiedUntil && route.index >= lastReleaseTrack;
    if (free && (!previous || !sameSetup(previous, route.setup)
      || route.setup.explicitVoiceMode && !previous.explicitVoiceMode)) {
      emit(previous ? start : 0, route, previous);
      previous = route.setup;
    }
    if (end > occupiedUntil || end === occupiedUntil && route.index > lastReleaseTrack) {
      occupiedUntil = end;
      lastReleaseTrack = route.index;
    }
  }
}
