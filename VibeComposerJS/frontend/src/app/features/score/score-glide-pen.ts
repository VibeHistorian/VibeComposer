import { DEFAULT_MIDI_PPQ } from '../../core/music/midi-resolution';
import type { GlideSegment } from '../../core/music/phrase-glides';

type TremoloShape = 'sine' | 'triangle';
export type PitchGlideShape = 's-curve' | 'linear' | 'convex' | 'concave';

export type GlidePen = { readonly kind: 'freehand' }
  | { readonly kind: 'tremolo'; readonly shape: TremoloShape; readonly ticks: number }
  | { readonly kind: 'semitone'; readonly shape: PitchGlideShape; readonly ticks: number };

export interface GlidePoint { readonly beat: number; readonly value: number; }

export const FREEHAND_GLIDE_PEN: GlidePen = { kind: 'freehand' };

const SEMITONE_CURVES: Record<PitchGlideShape, (t: number) => number> = {
  's-curve': t => t * t * (3 - 2 * t),
  linear: t => t,
  convex: t => t * t,
  concave: t => t * (2 - t),
};
const CURVE_SUBDIVISIONS = 8;
const RAMP_CURVE_SUBDIVISIONS = 32;
// Leave space for other strokes and the other lane within the project segment budget.
const TREMOLO_SEGMENT_LIMIT = 2048;

/** Create one continuous pitch ramp over a selected time span, without semitone latch points. */
export function shapedPitchGlide(start: GlidePoint, end: GlidePoint, shape: PitchGlideShape): GlideSegment[] {
  if (end.beat === start.beat) return [];
  const append = (from: GlidePoint, to: GlidePoint) => ({
    startBeat: Math.min(from.beat, to.beat), endBeat: Math.max(from.beat, to.beat),
    startValue: from.beat < to.beat ? from.value : to.value,
    endValue: from.beat < to.beat ? to.value : from.value,
  });
  if (shape === 'linear') return [append(start, end)];
  const segments: GlideSegment[] = [];
  let previous = start;
  for (let index = 1; index <= RAMP_CURVE_SUBDIVISIONS; index++) {
    const progress = index / RAMP_CURVE_SUBDIVISIONS;
    const point = index === RAMP_CURVE_SUBDIVISIONS ? end : {
      beat: start.beat + (end.beat - start.beat) * progress,
      value: start.value + (end.value - start.value) * SEMITONE_CURVES[shape](progress),
    };
    segments.push(append(previous, point));
    previous = point;
  }
  return segments;
}

export function tremoloGlide(start: GlidePoint, end: GlidePoint, pen: Extract<GlidePen, { kind: 'tremolo' }>): GlideSegment[] {
  if (start.beat === end.beat) return [];
  const [left, right] = start.beat < end.beat ? [start, end] : [end, start];
  if (left.value === right.value) return [{ startBeat: left.beat, endBeat: right.beat, startValue: left.value, endValue: right.value }];
  const length = right.beat - left.beat;
  const steps = pen.shape === 'sine' ? CURVE_SUBDIVISIONS : 1;
  const maxCycles = Math.floor((TREMOLO_SEGMENT_LIMIT / steps - 1) / 2);
  // Fit whole waves plus a half-wave so both ends land on opposite extrema.
  const cycles = Math.min(maxCycles, Math.floor(length * DEFAULT_MIDI_PPQ / pen.ticks));
  const halfWaves = 2 * cycles + 1;
  const segments: GlideSegment[] = [];
  let previous = left;
  for (let index = 1; index <= halfWaves * steps; index++) {
    const phase = index / steps;
    const amount = pen.shape === 'sine' ? (1 - Math.cos(Math.PI * phase)) / 2 : phase % 2;
    const point = index === halfWaves * steps ? right : {
      beat: left.beat + length * phase / halfWaves,
      value: left.value * (1 - amount) + right.value * amount,
    };
    segments.push({ startBeat: previous.beat, endBeat: point.beat, startValue: previous.value, endValue: point.value });
    previous = point;
  }
  return segments;
}

export function semitoneGlide(start: GlidePoint, end: GlidePoint, targets: GlidePoint[],
  pen: Extract<GlidePen, { kind: 'semitone' }>): GlideSegment[] {
  const direction = Math.sign(end.beat - start.beat);
  const distance = (beat: number) => (beat - start.beat) * direction;
  // Rewinding the cursor replaces the part of the preview that it has passed.
  if (targets.length && distance(targets[0].beat) <= 0) targets.length = 0;
  while (targets.length && distance(targets.at(-1)!.beat) >= distance(end.beat)) targets.pop();
  if (!direction) return [];
  if ((targets.at(-1) ?? start).value !== end.value) targets.push(end);

  const segments: GlideSegment[] = [];
  const append = (from: GlidePoint, to: GlidePoint) => {
    if (from.beat === to.beat) return;
    const [left, right] = direction > 0 ? [from, to] : [to, from];
    segments.push({ startBeat: left.beat, endBeat: right.beat, startValue: left.value, endValue: right.value });
  };
  const steps = pen.shape === 'linear' ? 1 : CURVE_SUBDIVISIONS;
  const duration = pen.ticks / DEFAULT_MIDI_PPQ;
  let previous = start;
  for (let targetIndex = 0; targetIndex < targets.length;) {
    let groupEnd = targetIndex;
    const first = targets[targetIndex];
    const groupDirection = Math.sign(first.value - previous.value);
    let joined = Math.abs(first.value - previous.value) > 1
      && Math.abs(first.beat - previous.beat) / Math.abs(first.value - previous.value) < duration;
    // Join adjacent semitone changes while their spacing is shorter than one
    // configured transition width. A joined run gets one shape across its full
    // pitch span, which can naturally take longer than the width setting.
    while (groupEnd + 1 < targets.length) {
      const from = targets[groupEnd], to = targets[groupEnd + 1];
      const delta = Math.abs(to.value - from.value);
      if (Math.sign(to.value - from.value) !== groupDirection || !delta
        || Math.abs(to.beat - from.beat) / delta >= duration) break;
      groupEnd++;
      joined = true;
    }
    const target = targets[groupEnd];
    if (groupEnd === targetIndex && !joined) {
      const delta = target.value - previous.value;
      const count = Math.abs(delta);
      const sign = Math.sign(delta);
      const available = Math.abs(target.beat - previous.beat);
      const transition = Math.min(duration, available / count);
      const rampStart = transition * count < available ? target.beat - direction * transition * count : previous.beat;
      append(previous, { beat: rampStart, value: previous.value });
      let point = { beat: rampStart, value: previous.value };
      for (let index = 1; index <= count * steps; index++) {
        const progress = ((index - 1) % steps + 1) / steps;
        const semitone = Math.floor((index - 1) / steps);
        const next = index === count * steps ? target : {
          beat: rampStart + direction * transition * index / steps,
          value: previous.value + sign * (semitone + SEMITONE_CURVES[pen.shape](progress)),
        };
        append(point, next);
        point = next;
      }
      previous = target;
      targetIndex = groupEnd + 1;
      continue;
    }
    const count = Math.abs(target.value - previous.value);
    const available = Math.abs(target.beat - previous.beat);
    const rampStart = available > duration * count
      ? target.beat - direction * duration * count : previous.beat;
    const rampFrom = { beat: rampStart, value: previous.value };
    append(previous, rampFrom);
    const ramp = shapedPitchGlide(rampFrom, target, pen.shape);
    segments.push(...ramp);
    previous = target;
    targetIndex = groupEnd + 1;
  }
  append(previous, end);
  return direction > 0 ? segments : segments.reverse();
}
