import { dragPhraseNotes, MIN_DRAG_DURATION, scalePhraseNotes, scalePhraseVelocities, snapMidiToScale, type PhraseDragMode } from '../../core/music/phrase-edit';
import type { PhraseNote } from '../../core/music/phrase-note';
import type { ScorePoint, ScoreTimeGeometry } from './score-geometry';
import { includeNoteBounds } from '../../core/music/phrase-bounds';

/** The renderer reads this snapshot; only pointer handlers own gesture state and edits. */
export interface ScoreInteractionPreview {
  readonly notes: readonly PhraseNote[];
  readonly selectionBox: { readonly x: number; readonly y: number; readonly endX: number; readonly endY: number } | null;
  readonly active: boolean;
}

/** Gesture state stores musical previews only; rendering consumes these without committing. */
export interface ScoreDrag<Note extends PhraseNote = PhraseNote> {
  readonly note: Note;
  readonly x: number;
  readonly y: number;
  readonly pointerId: number;
  readonly mode: PhraseDragMode;
  readonly originals: readonly Note[];
  readonly duplicate: boolean;
  readonly timeScale?: { readonly anchor: number; readonly edge: number; readonly selectedIds: ReadonlySet<string> };
  readonly velocityAnchor?: number;
  readonly gestureModifiers?: { readonly ctrl: boolean; readonly shift: boolean; readonly alt: boolean };
  readonly lockPitch: boolean;
  currentPointer?: ScorePoint;
  current: PhraseNote;
  preview: readonly PhraseNote[];
}

export interface ScoreDragContext {
  readonly time: ScoreTimeGeometry;
  readonly laneHeight: number;
  readonly snapBeats: number;
  readonly shiftKey: boolean;
  readonly retainPitch?: boolean;
  readonly scalePitchClasses: readonly number[];
  readonly startBeat: number;
  readonly endBeat: number;
  readonly snapSelectionEdge?: (beat: number) => number;
}

export function placementDragDuration(duration: number, maxDuration: number, grid: number): number {
  if (grid > 0) {
    const maxSteps = Math.floor(maxDuration / grid);
    return maxSteps > 0 ? Math.max(1, Math.min(maxSteps, Math.round(duration / grid))) * grid : maxDuration;
  }
  return Math.min(maxDuration, Math.max(MIN_DRAG_DURATION, duration));
}

export function previewScoreDrag(drag: ScoreDrag, delta: ScorePoint, context: ScoreDragContext): readonly PhraseNote[] {
  if (drag.velocityAnchor !== undefined) {
    return scalePhraseVelocities(drag.originals, drag.note, drag.velocityAnchor, -Math.round(delta.y));
  }
  const rawDelta = delta.x / (context.time.width * context.time.horizontalScale) * context.time.totalBeats;
  const bounds = drag.duplicate ? context : includeNoteBounds(context, drag.originals);
  if (drag.timeScale) {
    const { anchor, edge } = drag.timeScale;
    const target = edge + rawDelta;
    return scalePhraseNotes(drag.originals, anchor, edge, context.snapSelectionEdge?.(target) ?? target,
      bounds.startBeat, bounds.endBeat);
  }
  const grid = context.shiftKey ? 0 : context.snapBeats;
  const anchor = drag.mode === 'duration' ? drag.note.durationBeats : drag.note.startBeat;
  const beatDelta = grid ? Math.round((anchor + rawDelta) / grid) * grid - anchor : rawDelta;
  const pitchDelta = drag.lockPitch || ((context.retainPitch ?? context.shiftKey) && drag.mode === 'move') ? 0 : -Math.round(delta.y / context.laneHeight);
  let preview = dragPhraseNotes(drag.originals, drag.mode, beatDelta, pitchDelta, -Math.round(delta.y), bounds.startBeat, bounds.endBeat);
  if (drag.duplicate && preview.some(note => note.startBeat < bounds.startBeat || note.startBeat >= bounds.endBeat
    || note.durationBeats > bounds.endBeat - note.startBeat)) return [];
  if ((drag.mode === 'pitch' || drag.mode === 'move') && pitchDelta !== 0 && !drag.lockPitch) {
    preview = preview.map(note => ({ ...note, midi: snapMidiToScale(note.midi, context.scalePitchClasses) }));
  }
  return preview;
}

/** Called on release only. Cancellation discards the state without producing an edit. */
export function scoreDragChanged(drag: ScoreDrag): boolean {
  const { note, current, duplicate } = drag;
  return duplicate || current.startBeat !== note.startBeat || current.durationBeats !== note.durationBeats
    || current.midi !== note.midi || current.velocity !== note.velocity;
}
