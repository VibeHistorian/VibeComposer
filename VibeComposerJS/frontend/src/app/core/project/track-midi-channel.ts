import { type ArrangedPart, ARRANGED_PARTS } from '../music/part-role';
import type { CompositionTrack } from './track.model';

export function assignTrackMidiChannel(role: ArrangedPart, tracks: readonly CompositionTrack[]): number {
  if (role === 'drums') return 10;
  const used = new Set(tracks.filter(track => track.role !== 'drums').map(track => track.midiChannel));
  for (let channel = 1; channel <= 16; channel++) if (channel !== 10 && !used.has(channel)) return channel;
  return 1;
}

export type MidiChannelAssignmentMode = 'track-order-rotate' | 'track-order-stretch' | 'legacy';

/** Return a complete channel map while keeping percussion on channel 10. */
export function reassignTrackMidiChannels(tracks: readonly CompositionTrack[], mode: MidiChannelAssignmentMode): ReadonlyMap<string, number> {
  const displayOrder: readonly ArrangedPart[] = ARRANGED_PARTS;
  const roleOrder = new Map(displayOrder.map((role, index) => [role, index]));
  const orderedTracks = tracks.map((track, index) => ({ track, index }))
    .sort((left, right) => roleOrder.get(left.track.role)! - roleOrder.get(right.track.role)! || left.index - right.index)
    .map(({ track }) => track);
  const melodic = orderedTracks.filter(track => track.role !== 'drums');
  const channels = [1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 15, 16];
  const assignments = new Map<string, number>();
  for (const track of orderedTracks) {
    if (track.role === 'drums') assignments.set(track.id, 10);
  }

  if (mode === 'legacy') {
    const roleChannels: Record<Exclude<ArrangedPart, 'drums'>, readonly number[]> = {
      melody: [1, 7, 8, 16], arpeggio: [2, 3, 4, 5, 6], chords: [11, 12, 13, 14, 15], bass: [9],
    };
    const indices = new Map<string, number>();
    for (const track of melodic) {
      const options = roleChannels[track.role];
      const index = indices.get(track.role) ?? 0;
      assignments.set(track.id, options[index % options.length]);
      indices.set(track.role, index + 1);
    }
    return assignments;
  }

  const excess = mode === 'track-order-stretch' ? Math.max(0, melodic.length - channels.length) : 0;
  const baseCopies = 1 + Math.floor(excess / channels.length);
  let remainder = excess % channels.length;
  const counts = channels.map(() => baseCopies);
  for (let index = counts.length - 1; index >= 0 && remainder > 0; index--, remainder--) counts[index]++;
  const channelEnds = counts.map((_, index) => counts.slice(0, index + 1).reduce((sum, count) => sum + count, 0));
  let trackIndex = 0;
  for (let index = 0; index < melodic.length; index++) {
    if (mode === 'track-order-rotate') assignments.set(melodic[index].id, channels[index % channels.length]);
    else {
      while (trackIndex < counts.length - 1 && index >= channelEnds[trackIndex]) trackIndex++;
      assignments.set(melodic[index].id, channels[trackIndex]);
    }
  }
  return assignments;
}
