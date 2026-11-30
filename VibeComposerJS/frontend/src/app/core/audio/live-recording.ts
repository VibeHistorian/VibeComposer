/** Physical row order for phrase input. */
export const NOTE_CODES = ['Digit1','Digit2','Digit3','Digit4','Digit5','Digit6','Digit7','Digit8','Digit9','Digit0',
  ...'QWERTYUIOPASDFGHJKLZXCVBNM'.split('').map(key => 'Key' + key)];
export const FIRST_DRUM_INPUT_NOTE = 36;

function noteKeyIndex(code: string): number {
  return NOTE_CODES.indexOf(code.replace(/^Numpad([0-9])$/, 'Digit$1'));
}

export function drumKeyboardMidi(code: string, shift: boolean): number | null {
  const index = noteKeyIndex(code);
  return index < 0 ? null : FIRST_DRUM_INPUT_NOTE + index + (shift ? NOTE_CODES.length : 0);
}
/** Scale pitch classes are in degree order, shared with the phrase editor's scale/key snapping. */
/** Some desktop hosts omit the physical code on key release. */
export function keyboardCode(code: string | undefined, key: string | undefined, location?: number): string {
  if (code && code !== 'Unidentified') return code;
  if (/^[a-z]$/i.test(key ?? '')) return 'Key' + key!.toUpperCase();
  if (/^[0-9]$/.test(key ?? '')) return (location === 3 ? 'Numpad' : 'Digit') + key;
  const shifted = '!@#$%^&*()'.indexOf(key ?? '');
  if (key && shifted >= 0) return 'Digit' + ((shifted + 1) % 10);
  return key === '~' || key === '`' ? 'Backquote' : key ?? '';
}
export function keyboardMidi(code: string, shift: boolean, scale: readonly number[] = [], tonic?: number): number | null {
  const index = noteKeyIndex(code);
  if (index < 0) return null;
  if (scale.length) {
    const root = scale[0], degree = index % scale.length;
    return Math.min(127, (tonic ?? 36 + root) + Math.floor(index / scale.length) * 12 + (scale[degree] - root + 12) % 12 + Number(shift));
  }
  return 36 + Math.floor(index / 7) * 12 + [0,2,4,5,7,9,11][index % 7] + Number(shift);
}
export function keyboardLabels(scale: readonly number[] = [], tonic?: number): readonly { midi: number; label: string }[] {
  const normalPitches = new Set(NOTE_CODES.map(code => keyboardMidi(code, false, scale, tonic)!));
  return NOTE_CODES.flatMap(code => [false, true].flatMap(shift => {
    const midi = keyboardMidi(code, shift, scale, tonic)!;
    // Keep all input aliases valid; prefer unshifted keys only in the presentation.
    if (shift && normalPitches.has(midi)) return [];
    const key = code.replace('Digit', '').replace('Key', '');
    return [{ midi, label: code.startsWith('Key') ? shift ? key : key.toLowerCase() : (shift ? '⇧' : '') + key }];
  }));
}
/** Position and tick boundaries also support fractional phrase/section lengths. */
export function recordingPosition(beat: number, length: number): number { return (beat % length + length) % length; }
export function recordingTickAtOrAfter(beat: number, length: number): number {
  const cycle = Math.floor(beat / length), local = beat - cycle * length;
  return Math.min((cycle + 1) * length, cycle * length + Math.ceil(local - 1e-7));
}
export function nextRecordingTick(beat: number, length: number): number { return recordingTickAtOrAfter(beat + 1e-5, length); }
export function recordingCell(beat: number, length: number, cells: number): number {
  return Math.min(cells - 1, Math.floor(((beat % length + length) % length) / length * cells));
}
export interface RecordingPitch { midi: number; trackId?: string; }
export interface RecordedSpan extends RecordingPitch { start: number; end: number; velocity: number; }
export function recordedSegments(span: RecordedSpan, length: number, grid: number | null, live = false): RecordedSpan[] {
  const start = grid === null ? span.start : Math.floor(span.start / grid + 1e-7) * grid;
  const end = live ? Math.max(start + 0.02, span.end) : grid === null ? Math.max(start + 1 / 960, span.end) : Math.max(start + grid, Math.round(span.end / grid) * grid);
  const result: RecordedSpan[] = [];
  if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(length) || length <= 0) return result;
  const firstCycle = Math.floor(start / length);
  const lastCycle = Math.ceil(end / length);
  if (!Number.isSafeInteger(firstCycle) || !Number.isSafeInteger(lastCycle)) return result;
  for (let cycle = firstCycle; cycle < lastCycle; cycle++) {
    const origin = cycle * length;
    const localStart = Math.max(0, start - origin);
    const localEnd = Math.min(length, end - origin);
    if (localEnd > localStart) result.push({ ...span, start: localStart, end: localEnd });
  }
  return result;
}
