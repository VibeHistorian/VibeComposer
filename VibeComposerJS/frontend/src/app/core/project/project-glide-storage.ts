import type { GlideSegment, PhraseGlideEdit } from '../music/phrase-glides';

type StoredGlideEdit = Omit<PhraseGlideEdit, 'segments'> & { readonly runs: readonly (readonly number[])[] };

export function encodePhraseGlideEdits(edits: readonly PhraseGlideEdit[]): StoredGlideEdit[] {
  return edits.map(({ segments, ...edit }) => {
    const runs: number[][] = [];
    for (const { startBeat, startValue, endBeat, endValue } of segments) {
      const current = runs.at(-1);
      if (current && Object.is(current.at(-2), startBeat) && Object.is(current.at(-1), startValue)) {
        current.push(endBeat, endValue);
      } else {
        runs.push([startBeat, startValue, endBeat, endValue]);
      }
    }
    return { ...edit, runs: runs.map(encodeGridRun) };
  });
}

/** Even rows store beat/value pairs. Odd rows prefix a grid step to index/value pairs. */
function encodeGridRun(points: number[]): number[] {
  if (points.length <= 4) return points;
  const beats = points.filter((_, index) => index % 2 === 0);
  const firstGap = beats[1] - beats[0];
  const smallestGap = beats.slice(1).reduce((min, beat, index) => Math.min(min, beat - beats[index]), firstGap);
  const candidates = new Set([smallestGap, firstGap]);
  // Subtracting grid beats can round the step. Recover candidates from the absolute beats as well.
  for (const beat of beats.slice(0, 8)) {
    const index = Math.round(beat / smallestGap);
    if (index) candidates.add(beat / index);
  }
  for (const step of candidates) {
    if (!Number.isFinite(step) || step <= 0) continue;
    const indices = beats.map(beat => Math.round(beat / step));
    if (!indices.every((index, i) => Number.isSafeInteger(index) && Object.is(index * step, beats[i]))) continue;
    const packed = [step, ...points.map((value, i) => i % 2 === 0 ? indices[i / 2] : value)];
    // The formatted JSON adds one extra space for the step's comma.
    if (JSON.stringify(packed).length + 1 < JSON.stringify(points).length) return packed;
  }
  return points;
}

export function decodeGlideRuns(value: unknown, segmentLimit: number): GlideSegment[] | undefined {
  if (!Array.isArray(value) || value.length > segmentLimit) return undefined;
  const segments: GlideSegment[] = [];
  for (const row of value) {
    if (!Array.isArray(row)) return undefined;
    const grid = row.length % 2 === 1;
    const first = grid ? 1 : 0;
    const step: unknown = grid ? row[0] : 1;
    const count = (row.length - first) / 2 - 1;
    if (count < 1 || count > segmentLimit - segments.length
      || typeof step !== 'number' || !Number.isFinite(step) || step <= 0) return undefined;
    let startBeat = 0;
    let startValue = 0;
    for (let i = first; i < row.length; i += 2) {
      const time = row[i], endValue = row[i + 1];
      if (typeof time !== 'number' || typeof endValue !== 'number' || grid && !Number.isSafeInteger(time)) return undefined;
      const endBeat = time * step;
      if (i > first) segments.push({ startBeat, endBeat, startValue, endValue });
      startBeat = endBeat;
      startValue = endValue;
    }
  }
  return segments;
}
