import type { ArrangedPart } from '../../core/music/part-role';
import { PITCH_GLIDE_SEMITONES, type GlideLane } from '../../core/music/phrase-glides';

/** Canvas coordinates are CSS pixels; offsets are fractions of the full song. */
export interface ScoreTimeGeometry {
  readonly width: number;
  readonly horizontalScale: number;
  readonly horizontalOffset: number;
  readonly totalBeats: number;
  readonly startBeat?: number;
}

export interface ScorePitchGeometry {
  readonly height: number;
  readonly bottomLaneHeight: number;
  readonly harmonicHeight: number;
  readonly drumHeight: number;
  readonly pitchMin: number;
  readonly pitchMax: number;
  readonly verticalScale: number;
  readonly verticalOffset: number;
}

export interface ScorePoint { readonly x: number; readonly y: number }
export interface ScoreRect extends ScorePoint { readonly width: number; readonly height: number }
export interface CanvasBounds { readonly left: number; readonly top: number; readonly width: number; readonly height: number }

export const COLLAPSED_LANE_HEIGHT = 34;
const GLIDE_PADDING = 4;
const MAX_PITCH_ROW_HEIGHT = 30;

export function glideLaneY(lane: GlideLane, value: number, height: number, pitchRange = PITCH_GLIDE_SEMITONES): number {
  const fraction = lane === 'pitch' ? (1 - value / pitchRange) / 2 : 1 - value;
  return GLIDE_PADDING + (height - GLIDE_PADDING * 2) * fraction;
}

export function glideLaneFraction(y: number, height: number): number {
  return (height - GLIDE_PADDING - y) / (height - GLIDE_PADDING * 2);
}

export function canvasPoint(clientX: number, clientY: number, bounds: CanvasBounds, size: { width: number; height: number }): ScorePoint {
  return { x: (clientX - bounds.left) * size.width / Math.max(1, bounds.width),
    y: (clientY - bounds.top) * size.height / Math.max(1, bounds.height) };
}

export function scoreX(beat: number, geometry: ScoreTimeGeometry): number {
  return ((beat - (geometry.startBeat ?? 0)) / Math.max(1, geometry.totalBeats) - geometry.horizontalOffset) * geometry.width * geometry.horizontalScale;
}

export function scoreBeat(x: number, geometry: ScoreTimeGeometry): number {
  return (geometry.horizontalOffset + x / geometry.width / geometry.horizontalScale) * geometry.totalBeats + (geometry.startBeat ?? 0);
}

export function scoreHeight(geometry: Pick<ScorePitchGeometry, 'height' | 'bottomLaneHeight'>): number {
  return Math.max(1, geometry.height - geometry.bottomLaneHeight);
}

export function laneHeight(geometry: ScorePitchGeometry): number {
  return Math.min(MAX_PITCH_ROW_HEIGHT, Math.max(1, geometry.harmonicHeight) * geometry.verticalScale / (geometry.pitchMax - geometry.pitchMin + 1));
}

export interface NotePitchBounds {
  readonly notePitchMin: number;
  readonly notePitchMax: number;
}

export function harmonicNotePitchBounds(notes: readonly { midi: number; color: ArrangedPart }[]): NotePitchBounds {
  let notePitchMin = Infinity;
  let notePitchMax = -Infinity;
  for (const note of notes) {
    if (note.color !== 'drums') {
      notePitchMin = Math.min(notePitchMin, note.midi);
      notePitchMax = Math.max(notePitchMax, note.midi);
    }
  }
  return notePitchMin === Infinity ? { notePitchMin: 48, notePitchMax: 72 } : { notePitchMin, notePitchMax };
}

/** Fill the overview with pitch rows even when the visible phrase spans only one note. */
export function overviewPitchRange(noteMin: number, noteMax: number, height: number): { pitchMin: number; pitchMax: number } {
  const paddedMin = Math.max(0, noteMin - 2);
  const paddedMax = Math.min(127, noteMax + 2);
  const count = Math.min(128, Math.max(paddedMax - paddedMin + 1, Math.ceil(height / MAX_PITCH_ROW_HEIGHT)));
  const pitchMin = Math.max(0, Math.min(128 - count, Math.floor((paddedMin + paddedMax + 1 - count) / 2)));
  return { pitchMin, pitchMax: pitchMin + count - 1 };
}

export function maxVerticalScale(geometry: ScorePitchGeometry, editable: boolean): number {
  return Math.min(editable ? 128 : 8,
    Math.max(1, MAX_PITCH_ROW_HEIGHT * (geometry.pitchMax - geometry.pitchMin + 1) / Math.max(1, geometry.harmonicHeight)));
}

export function contentHeight(geometry: ScorePitchGeometry): number {
  return laneHeight(geometry) * (geometry.pitchMax - geometry.pitchMin + 1) + geometry.drumHeight;
}

export function clampViewport(time: ScoreTimeGeometry, pitch: ScorePitchGeometry): { horizontalOffset: number; verticalOffset: number } {
  return {
    horizontalOffset: Math.min(1 - 1 / time.horizontalScale, Math.max(0, time.horizontalOffset)),
    verticalOffset: Math.min(Math.max(0, contentHeight(pitch) - scoreHeight(pitch)), Math.max(0, pitch.verticalOffset)),
  };
}

export function sectionViewport(startBeat: number, endBeat: number, totalBeats: number): { horizontalScale: number; horizontalOffset: number } {
  const length = Math.max(0.001, endBeat - startBeat);
  const horizontalScale = Math.max(1, totalBeats / length);
  return { horizontalScale, horizontalOffset: (startBeat + length / 2) / totalBeats - 0.5 / horizontalScale };
}

export function pitchAt(y: number, geometry: ScorePitchGeometry, drumPitches: readonly number[]): number {
  return y >= geometry.harmonicHeight && drumPitches.length
    ? drumPitches[Math.min(drumPitches.length - 1, Math.floor((y - geometry.harmonicHeight) / geometry.drumHeight * drumPitches.length))]
    : geometry.pitchMax - Math.floor((y + geometry.verticalOffset) / laneHeight(geometry));
}
