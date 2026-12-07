import { type GlideSegment, type PhraseGlideEdit } from '../music/phrase-glides';
import { MAX_PITCH_GLIDE_RANGE } from '../music/pitch-glide-range';
import { decodeGlideRuns } from './project-glide-storage';

const MAX_GLIDE_SEGMENTS = 4096;

export function decodePhraseGlideEdits(value: unknown): PhraseGlideEdit[] | undefined {
  return decodeGlideEdits(value, false);
}

export function decodeStoredPhraseGlideEdits(value: unknown): PhraseGlideEdit[] | undefined {
  return decodeGlideEdits(value, true);
}

function decodeGlideEdits(value: unknown, stored: boolean): PhraseGlideEdit[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_GLIDE_SEGMENTS) return undefined;
  let count = 0;
  const edits: PhraseGlideEdit[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') return undefined;
    const { lane, startBeat, endBeat, pickupBeats, tailBeats, runs, segments: legacySegments } =
      raw as PhraseGlideEdit & { runs?: unknown };
    if ((lane !== 'pitch' && lane !== 'volume') || !Number.isFinite(startBeat) || !Number.isFinite(endBeat)
      || startBeat < 0 || endBeat <= startBeat || endBeat > 2048
      || pickupBeats !== undefined && (startBeat !== 0 || !validMargin(pickupBeats))
      || tailBeats !== undefined && !validMargin(tailBeats)) return undefined;
    if (runs !== undefined && (!stored || legacySegments !== undefined)) return undefined;
    // TODO: Remove the legacy segment fallback for stored project files and workspace snapshots.
    const segments = runs === undefined ? legacySegments : decodeGlideRuns(runs, MAX_GLIDE_SEGMENTS - count);
    if (!Array.isArray(segments)) return undefined;
    count += segments.length;
    if (count > MAX_GLIDE_SEGMENTS) return undefined;
    const min = lane === 'pitch' ? -MAX_PITCH_GLIDE_RANGE : 0, max = lane === 'pitch' ? MAX_PITCH_GLIDE_RANGE : 1;
    let edge = startBeat - (pickupBeats ?? 0);
    const decoded: GlideSegment[] = [];
    for (const segment of segments) {
      if (!segment || typeof segment !== 'object' || !Number.isFinite(segment.startBeat) || !Number.isFinite(segment.endBeat)
        || segment.startBeat < edge || segment.endBeat <= segment.startBeat || segment.endBeat > endBeat + (tailBeats ?? 0)
        || ![segment.startValue, segment.endValue].every(value => Number.isFinite(value) && value >= min && value <= max)) return undefined;
      edge = segment.endBeat;
      decoded.push({ startBeat: segment.startBeat, endBeat: edge, startValue: segment.startValue, endValue: segment.endValue });
    }
    edits.push({ lane, startBeat, endBeat, ...(pickupBeats !== undefined ? { pickupBeats } : {}),
      ...(tailBeats !== undefined ? { tailBeats } : {}), segments: decoded });
  }
  return edits;
}

function validMargin(value: number): boolean { return Number.isFinite(value) && value > 0 && value <= 64; }
