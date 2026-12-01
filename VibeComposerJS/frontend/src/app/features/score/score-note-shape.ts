const LOG_K = 15;
const LOG_SCALE = Math.log1p(LOG_K);
// CSS pixels: at the renderer's maximum 2x resolution this is a quarter device pixel.
export const LOG_NOTE_MAX_ERROR = 0.125;
const contours = new Map<number, readonly number[]>();

/** Normalized contour, cached by height bucket and envelope family, independent of note length.
 * Equal intervals in log(1 + k*t) have the same maximum vertical interpolation error.
 * Use the fewest such segments within tolerance for Pixi's fills and strokes. */
export function logNoteContour(height: number, plucky: boolean): readonly number[] {
  const bucket = 2 ** Math.ceil(Math.log2(Math.max(1, height)));
  if (!Number.isFinite(bucket)) throw new RangeError('Note height must have a finite height bucket.');
  const key = plucky ? bucket : -bucket;
  const cached = contours.get(key);
  if (cached) return cached;
  let segments = 1;
  for (;;) {
    const step = LOG_SCALE / segments;
    // On the first segment the secant and tangent slopes match at 1 + k*t = ratio.
    const ratio = Math.expm1(step) / step;
    const maxError = (Math.log(ratio) - (ratio - 1) / ratio) * bucket / (2 * LOG_SCALE);
    if (maxError <= LOG_NOTE_MAX_ERROR) break;
    segments++;
  }
  const top: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const fraction = (plucky ? i : segments - i) / segments;
    const t = fraction === 1 ? 1 : Math.expm1(fraction * LOG_SCALE) / LOG_K;
    top.push(plucky ? t : 1 - t, i / (2 * segments));
  }
  const polygon = [...top];
  // The two sides share the pointed tip; close at the vertical left edge.
  for (let i = top.length - 4; i >= 0; i -= 2) polygon.push(top[i], 1 - top[i + 1]);
  Object.freeze(polygon);
  contours.set(key, polygon);
  return polygon;
}

export function logNotePolygon(x: number, y: number, width: number, height: number, plucky: boolean, tipOffset = 0): number[] {
  const contour = logNoteContour(height, plucky);
  const polygon = new Array<number>(contour.length);
  for (let i = 0; i < contour.length; i += 2) {
    polygon[i] = x + contour[i] * width;
    polygon[i + 1] = y + contour[i + 1] * height + contour[i] * tipOffset;
  }
  return polygon;
}

/** Clip a bent note to one horizontal edge of the pitch grid. */
export function clipNotePolygon(points: readonly number[], edge: number, keepBelow: boolean): number[] {
  const result: number[] = [];
  let x0 = points[points.length - 2], y0 = points[points.length - 1];
  let inside0 = keepBelow ? y0 >= edge : y0 <= edge;
  for (let i = 0; i < points.length; i += 2) {
    const x1 = points[i], y1 = points[i + 1];
    const inside1 = keepBelow ? y1 >= edge : y1 <= edge;
    if (inside0 !== inside1 && y0 !== edge && y1 !== edge) {
      result.push(x0 + (x1 - x0) * (edge - y0) / (y1 - y0), edge);
    }
    if (inside1) result.push(x1, y1);
    x0 = x1; y0 = y1; inside0 = inside1;
  }
  return result;
}
