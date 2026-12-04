/** UI-only bindings; mouse inputs also describe the start of a drag. */
export interface Shortcut {
  readonly kind: 'key' | 'mouse' | 'wheel' | 'modifier';
  readonly input: string;
  readonly ctrl: boolean;
  readonly shift: boolean;
  readonly alt: boolean;
}
const binding = (kind: Shortcut['kind'], input: string, ctrl = false, shift = false, alt = false): Shortcut => ({ kind, input, ctrl, shift, alt });
const key = (input: string, ctrl = false, shift = false) => binding('key', input, ctrl, shift);
const mouse = (button: number, ctrl = false, shift = false, alt = false) => binding('mouse', String(button), ctrl, shift, alt);
const wheel = (ctrl = false, shift = false, alt = false) => binding('wheel', 'scroll', ctrl, shift, alt);
const modifier = (ctrl = false, shift = false, alt = false) => binding('modifier', 'held', ctrl, shift, alt);
export const SHORTCUTS = [
  { id: 'togglePhraseRecording', group: 'Recording', label: 'Start / stop phrase recording', description: 'Arm or start recording; press again to stop.', defaults: [key('`')] },
  { id: 'cancelPhraseRecording', group: 'Recording', label: 'Cancel last phrase recording', description: 'Stop and remove the last recorded batch of notes.', defaults: [key('`', false, true)] },
  { id: 'recordRhythm', group: 'Recording', label: 'Tap recording rhythm', description: 'Tap or hold while recording durations or hit patterns.', defaults: [key('`')] },
  { id: 'extendSections', group: 'Section selection', label: 'Extend / trim sections', description: 'Hold while selecting a section. Extends a contiguous selection or trims it at the chosen section.', defaults: [modifier(true)] },
  { id: 'rangeSections', group: 'Section selection', label: 'Select section range', description: 'Hold while selecting a section to select from the selection anchor.', defaults: [modifier(false, true)] },
  { id: 'freeGrid', group: 'Editing modifiers', label: 'Bypass time grid', description: 'Hold while moving, resizing or splitting notes, or while drawing glides, to bypass time snapping.', defaults: [modifier(false, true)] },
  { id: 'fineGlide', group: 'Editing modifiers', label: 'Draw glides with fine adjustment', description: 'Hold when starting a pitch or volume glide stroke to make smaller changes to the existing glide values.', defaults: [modifier(true)] },
  { id: 'retainPitch', group: 'Editing modifiers', label: 'Retain pitch while moving', description: 'Hold while moving notes to retain their pitch.', defaults: [modifier(false, true)] },
  { id: 'scaleNoteVelocity', group: 'Editing modifiers', label: 'Scale selected velocities', description: 'Hold when starting a drag on the first or last selected note’s velocity bar. The change tapers to zero at the opposite note.', defaults: [modifier(false, true)] },
  { id: 'addNote', group: 'Placement', label: 'Place note on grid', description: 'Place a note at a snapped start. Drag horizontally before releasing to set its length.', defaults: [mouse(0, true)] },
  { id: 'addNoteFree', group: 'Placement', label: 'Place note off grid', description: 'Place a note at an unsnapped start. Drag horizontally before releasing to set its length.', defaults: [mouse(0, false, true)] },
  { id: 'controlWheel', group: 'Controls', label: 'Adjust value', description: 'Scroll over a knob, dropdown, or sequence step to change its value.', defaults: [wheel()] },
  { id: 'controlFineWheel', group: 'Controls', label: 'Fine adjustment', description: 'Scroll over a knob to change its value in smaller steps.', defaults: [wheel(false, true)] },
  { id: 'controlReset', group: 'Controls', label: 'Reset value', description: 'On a knob or dropdown, restore the default value.', defaults: [mouse(2)] },
  { id: 'controlFreeze', group: 'Controls', label: 'Toggle parameter lock', description: 'On a global track control, toggle its reroll/Compose lock. Combined members can be targeted individually.', defaults: [mouse(2, false, true)] },
  { id: 'controlUnfreeze', group: 'Controls', label: 'Unfreeze section parameter', description: 'On a section control, remove its existing freeze. Combined members can be targeted individually.', defaults: [mouse(2, false, true)] },
  { id: 'fineDrag', group: 'Control modifiers', label: 'Fine knob dragging', description: 'Hold while dragging a knob for finer changes.', defaults: [modifier(false, true)] },
  { id: 'playback', group: 'Global', label: 'Play / pause', description: 'Toggle playback, including a phrase draft.', defaults: [key(' ')] },
  { id: 'undo', group: 'Global', label: 'Undo', description: 'Undo in the project or active phrase draft.', defaults: [key('z', true)] },
  { id: 'redo', group: 'Global', label: 'Redo', description: 'Redo in the project or active phrase draft.', defaults: [key('y', true), key('z', true, true)] },
  { id: 'overviewZoom', group: 'Arrangement', label: 'Zoom timeline', description: 'Scroll over the overview to zoom at the pointer.', defaults: [wheel(true)] },
  { id: 'presence', group: 'Arrangement', label: 'Toggle presence', description: 'On a track: toggle inclusion. On a role: include all or clear all tracks.', defaults: [mouse(1), key('i')] },
  { id: 'reroll', group: 'Arrangement', label: 'Reroll settings', description: 'Reroll the track, role cell or section under the pointer or keyboard focus.', defaults: [mouse(1, false, true)] },
  { id: 'reset', group: 'Arrangement', label: 'Reset settings and notes', description: 'Reset targeted settings and restore generated notes.', defaults: [mouse(2, false, true)] },
  { id: 'duplicateSection', group: 'Section headers', label: 'Duplicate section', description: 'On a section header, insert a copy.', defaults: [mouse(1)] },
  { id: 'removeSection', group: 'Section headers', label: 'Remove section', description: 'On a section header, remove that section.', defaults: [mouse(2)] },
  { id: 'clearSections', group: 'Arrangement', label: 'Clear section selection', description: 'While the overview has focus.', defaults: [key('escape')] },
  { id: 'zoomTime', group: 'Score', label: 'Zoom time', description: 'Scroll over the score to zoom horizontally at the pointer.', defaults: [wheel(true)] },
  { id: 'editScoreNote', group: 'Score', label: 'Edit notes', description: 'Open the clicked note in the phrase editor.', defaults: [mouse(0)] },
  { id: 'selectScoreNoteTrack', group: 'Score', label: 'Select note track parameters', description: 'Select global or section track parameters without opening the phrase editor.', defaults: [mouse(1)] },
  { id: 'zoomPitch', group: 'Score', label: 'Zoom pitch', description: 'Scroll over pitched lanes to zoom vertically.', defaults: [wheel(false, false, true)] },
  { id: 'panTime', group: 'Score', label: 'Scroll horizontally', description: 'Scroll over the score to move along the timeline.', defaults: [wheel(false, true)] },
  { id: 'panPitch', group: 'Score', label: 'Scroll vertically', description: 'Scroll over the score to move through pitch lanes.', defaults: [wheel()] },
  { id: 'selectAllNotes', group: 'Phrase editor', label: 'Select all notes', description: 'Select all notes in the current draft.', defaults: [key('a', true)] },
  { id: 'copyNotes', group: 'Phrase editor', label: 'Copy notes', description: 'Copy the selected notes to the phrase editor clipboard.', defaults: [key('c', true)] },
  { id: 'pasteNotes', group: 'Phrase editor', label: 'Paste notes', description: 'Paste copied notes at the playhead.', defaults: [key('v', true)] },
  { id: 'transposeNotes', group: 'Phrase editor', label: 'Open transpose', description: 'Open transpose controls for selected notes.', defaults: [key('t', false, true)] },
  { id: 'deleteNotes', group: 'Phrase editor', label: 'Delete selected notes', description: 'Remove the current note selection.', defaults: [key('delete'), key('backspace')] },
  { id: 'seek', group: 'Selection and navigation', label: 'Set playback position', description: 'Click empty grid space to seek.', defaults: [mouse(0)] },
  { id: 'boxSelect', group: 'Selection and navigation', label: 'Box select notes', description: 'Drag a selection box.', defaults: [mouse(2)] },
  { id: 'deleteNote', group: 'Destructive actions', label: 'Delete note', description: 'Click a note to delete it.', defaults: [mouse(2)] },
  { id: 'boxExtend', group: 'Selection and navigation', label: 'Extend box selection', description: 'Add a box selection to the current selection.', defaults: [mouse(2, true)] },
  { id: 'splitNote', group: 'Destructive actions', label: 'Split note', description: 'Click a note to split it at the pointer.', defaults: [mouse(2, false, false, true)] },
  { id: 'shapePitch', group: 'Drawing', label: 'Draw note pitches', description: 'Draw pitches across notes.', defaults: [mouse(1, true, true)] },
  { id: 'shapeVelocity', group: 'Drawing', label: 'Draw velocities', description: 'Draw velocities across notes.', defaults: [mouse(1, false, false, true)] },
  { id: 'dragVelocity', group: 'Drag actions', label: 'Drag note velocity', description: 'Drag notes to change velocity.', defaults: [mouse(0, false, false, true)] },
  { id: 'applyPhrase', group: 'Selection and navigation', label: 'Finish phrase editing', description: 'Click empty space to apply edits and exit, or exit an unchanged draft.', defaults: [mouse(1)] },
  { id: 'dragDuration', group: 'Drag actions', label: 'Drag note length', description: 'Drag notes to change their length.', defaults: [mouse(0, false, true, true)] },
  { id: 'scaleNoteSelection', group: 'Drag actions', label: 'Scale selection in time', description: 'Drag the start or end of a multi-note selection to scale its timing. Release Shift to snap to the grid and nearby notes.', defaults: [mouse(0, true, true)] },
  { id: 'dragPitch', group: 'Drag actions', label: 'Drag pitch', description: 'Drag notes to change pitch.', defaults: [mouse(0, true, true)] },
  { id: 'trimStart', group: 'Drag actions', label: 'Drag note start', description: 'Hold while left-dragging anywhere on a note to trim its start.', defaults: [mouse(0, true, false, true)] },
  { id: 'duplicateNotes', group: 'Drag actions', label: 'Duplicate notes', description: 'Drag notes to duplicate them. During the drag, hold Ctrl/Cmd to retain pitch; hold the time-grid bypass modifier for free timing.', defaults: [mouse(0, true)] },
] as const;
/** Visible settings pages. Global and section-selection bindings remain available internally. */
export const SHORTCUT_PAGES = [
  { id: 'shortcuts-general', label: 'General', groups: ['Controls', 'Control modifiers', 'Recording'] },
  { id: 'shortcuts-arrangement', label: 'Arrangement', groups: ['Arrangement', 'Section headers'] },
  { id: 'shortcuts-score', label: 'Score', groups: ['Score'] },
  { id: 'shortcuts-phrase-editor', label: 'Phrase editor', groups: ['Drag actions', 'Drawing', 'Destructive actions', 'Placement', 'Selection and navigation', 'Editing modifiers', 'Phrase editor'] },
] as const;
/** These actions customize modifiers while retaining their standard mouse button. */
export const FIXED_MOUSE_BUTTONS = {
  dragVelocity: 0, dragDuration: 0, scaleNoteSelection: 0, dragPitch: 0, trimStart: 0, duplicateNotes: 0,
  shapePitch: 1, shapeVelocity: 1, deleteNote: 2, splitNote: 2, addNote: 0, addNoteFree: 0,
} as const;
export function fixedMouseButton(id: ShortcutId): number | undefined {
  return (FIXED_MOUSE_BUTTONS as Partial<Record<ShortcutId, number>>)[id];
}
export type ShortcutId = typeof SHORTCUTS[number]['id'];
/** A context is a conjunction of constraints; an omitted axis matches every value.
 * Multiple contexts on an action are alternatives (OR). Groups are presentation only.
 * Targets partition a surface, while selection is an independent axis: a selected
 * note body still overlaps an action that accepts any note body.
 */
export interface ShortcutContext {
  readonly surface?: readonly ('knob' | 'dropdown' | 'overview' | 'score')[];
  readonly mode?: readonly ('arrangement' | 'phrase-editor' | 'rhythm-editor')[];
  readonly scope?: readonly ('global' | 'section')[];
  readonly target?: readonly ('section-header' | 'role-cell' | 'track-cell' | 'empty-grid' | 'note-body' | 'note-start' | 'note-end' | 'velocity-bar' | 'glide-lane')[];
  readonly selection?: readonly ('selected' | 'unselected')[];
  /** An exact selection-edge gesture can take precedence over a note drag with the same binding. */
  readonly dragPriority?: readonly ('selection-edge' | 'fallback')[];
  /** Only constrain phase when the shared handler actually distinguishes it.
   * Actions claiming a pointer on press overlap both click and drag. */
  readonly phase?: readonly ('click' | 'drag')[];
  /** Held modifiers compose across effects, but compete within the same effect. */
  readonly effect?: readonly ('section-selection' | 'time-snap' | 'pitch-retention' | 'velocity-scale' | 'precision')[];
}
const parameterContext: ShortcutContext = { surface: ['knob', 'dropdown'] };
const overviewContext: ShortcutContext = { surface: ['overview'] };
const scoreContext: ShortcutContext = { surface: ['score'] };
const phraseContext: ShortcutContext = { surface: ['score'], mode: ['phrase-editor'] };
const noteTargets = ['note-body', 'note-start', 'note-end'] as const;
const phraseNotes: ShortcutContext = { ...phraseContext, target: noteTargets };
const emptyPhrase: ShortcutContext = { ...phraseContext, target: ['empty-grid'] };
const overviewNotes: ShortcutContext = { ...scoreContext, mode: ['arrangement'], target: [...noteTargets, 'velocity-bar'], phase: ['click'] };
/** Exhaustive: every action must declare its activation contexts. Never infer them
 * from its settings page, label, shortcut modifiers, or a list of action pairs.
 */
export const SHORTCUT_CONTEXTS = {
  extendSections: [{ ...overviewContext, target: ['section-header'], effect: ['section-selection'] }],
  rangeSections: [{ ...overviewContext, target: ['section-header'], effect: ['section-selection'] }],
  freeGrid: [{ ...phraseContext, effect: ['time-snap'] }],
  fineGlide: [{ ...phraseContext, target: ['glide-lane'], phase: ['drag'], effect: ['precision'] }],
  retainPitch: [{ ...phraseNotes, effect: ['pitch-retention'] }],
  scaleNoteVelocity: [{ ...phraseContext, target: ['velocity-bar'], selection: ['selected'], effect: ['velocity-scale'] }],
  addNote: [emptyPhrase],
  addNoteFree: [emptyPhrase],
  controlWheel: [parameterContext],
  controlFineWheel: [{ surface: ['knob'] }],
  controlReset: [parameterContext],
  controlFreeze: [{ ...parameterContext, scope: ['global'] }],
  controlUnfreeze: [{ ...parameterContext, scope: ['section'] }],
  fineDrag: [{ surface: ['knob'], phase: ['drag'], effect: ['precision'] }],
  playback: [{}], undo: [{}], redo: [{}],
  overviewZoom: [overviewContext],
  presence: [{ ...overviewContext, target: ['role-cell', 'track-cell'] }],
  reroll: [{ ...overviewContext, target: ['section-header', 'role-cell', 'track-cell'] }],
  reset: [{ ...overviewContext, target: ['section-header', 'role-cell', 'track-cell'] }],
  duplicateSection: [{ ...overviewContext, target: ['section-header'] }],
  removeSection: [{ ...overviewContext, target: ['section-header'] }],
  clearSections: [overviewContext],
  zoomTime: [scoreContext], editScoreNote: [overviewNotes], selectScoreNoteTrack: [overviewNotes],
  zoomPitch: [scoreContext], panTime: [scoreContext], panPitch: [scoreContext],
  selectAllNotes: [{ mode: ['phrase-editor'] }],
  copyNotes: [{ mode: ['phrase-editor'] }],
  pasteNotes: [{ mode: ['phrase-editor'] }],
  transposeNotes: [{ mode: ['phrase-editor'] }],
  deleteNotes: [{ mode: ['phrase-editor'] }],
  seek: [emptyPhrase],
  boxSelect: [{ ...phraseContext, phase: ['drag'] }],
  deleteNote: [{ ...phraseContext, target: noteTargets, phase: ['click'] }],
  boxExtend: [{ ...phraseContext, phase: ['drag'] }],
  splitNote: [{ ...phraseContext, target: noteTargets, phase: ['click'] }],
  shapePitch: [phraseContext],
  duplicateNotes: [phraseNotes],
  shapeVelocity: [phraseContext],
  dragVelocity: [{ ...phraseNotes, target: [...noteTargets, 'velocity-bar'] }],
  applyPhrase: [emptyPhrase],
  dragDuration: [phraseNotes],
  scaleNoteSelection: [{ ...phraseContext, target: ['note-start', 'note-end'], selection: ['selected'], dragPriority: ['selection-edge'] }],
  dragPitch: [{ ...phraseNotes, dragPriority: ['fallback'] }],
  trimStart: [phraseNotes],
  togglePhraseRecording: [phraseContext],
  cancelPhraseRecording: [phraseContext],
  recordRhythm: [{ mode: ['rhythm-editor'] }],
} as const satisfies Record<ShortcutId, readonly [ShortcutContext, ...ShortcutContext[]]>;

/** Product contexts intersect unless at least one constrained axis is disjoint.
 * This is deliberately conservative: broad/global contexts overlap narrower ones.
 */
export function shortcutContextsOverlap(a: ShortcutContext, b: ShortcutContext): boolean {
  return (Object.keys(a) as (keyof ShortcutContext)[]).every(axis => {
    const left: readonly string[] | undefined = a[axis];
    const right: readonly string[] | undefined = b[axis];
    return !left || !right || left.some(value => right.includes(value));
  });
}
export function canShareShortcut(a: ShortcutId, b: ShortcutId): boolean {
  return !SHORTCUT_CONTEXTS[a].some(left => SHORTCUT_CONTEXTS[b].some(right => shortcutContextsOverlap(left, right)));
}
export function shortcutsConflict(a: ShortcutId, b: ShortcutId, bindings: ShortcutBindings, candidate: Shortcut): boolean {
  return a !== b && !canShareShortcut(a, b) && bindings[b].some(binding => sameShortcut(binding, candidate));
}
export type ShortcutBindings = Readonly<Record<ShortcutId, readonly Shortcut[]>>;
export function defaultShortcuts(): ShortcutBindings {
  return Object.fromEntries(SHORTCUTS.map(action => [action.id, action.defaults.map(value => ({ ...value }))])) as unknown as ShortcutBindings;
}
export function shortcutFromEvent(event: KeyboardEvent | MouseEvent | WheelEvent): Shortcut | null {
  const modifiers = { ctrl: !!(event.ctrlKey || event.metaKey), shift: !!event.shiftKey, alt: !!event.altKey };
  if ('key' in event) {
    if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'].includes(event.key) || event.isComposing) return null;
    return { kind: 'key', input: event.code === 'Backquote' ? '`' : event.key.toLowerCase(), ...modifiers };
  }
  if ('deltaY' in event) return event.deltaY || event.deltaX ? { kind: 'wheel', input: 'scroll', ...modifiers } : null;
  return { kind: 'mouse', input: String(event.button), ...modifiers };
}
export function sameShortcut(a: Shortcut, b: Shortcut): boolean {
  return a.kind === b.kind && a.input === b.input && a.ctrl === b.ctrl && a.shift === b.shift && a.alt === b.alt;
}
export function shortcutLabel(value: Shortcut): string {
  const input = value.kind === 'modifier' ? '' : value.kind === 'mouse' ? ['Left mouse', 'Middle mouse', 'Right mouse'][Number(value.input)] ?? `Mouse ${Number(value.input) + 1}`
    : value.kind === 'wheel' ? 'Wheel' : value.input === ' ' ? 'Space' : value.input.length === 1 ? value.input.toUpperCase() : value.input;
  return [value.ctrl ? 'Ctrl/Cmd' : '', value.shift ? 'Shift' : '', value.alt ? 'Alt' : '', input].filter(Boolean).join(' + ');
}
export function acceptsShortcut(action: typeof SHORTCUTS[number], value: Shortcut): boolean {
  const fixed = fixedMouseButton(action.id);
  if (fixed !== undefined) return value.kind === 'mouse' && value.input === String(fixed);
  return action.defaults[0].kind === 'modifier' ? value.kind === 'modifier'
    : action.defaults[0].kind === 'wheel' ? value.kind === 'wheel'
    : action.group === 'Selection and navigation' || ['controlReset', 'controlFreeze', 'controlUnfreeze'].includes(action.id) ? value.kind === 'mouse'
    : action.group === 'Global' || action.group === 'Phrase editor' || action.id === 'clearSections' ? value.kind === 'key' : value.kind === 'key' || value.kind === 'mouse';
}
export function decodeShortcuts(value: unknown): ShortcutBindings | null {
  if (value === undefined) return defaultShortcuts();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const result = { ...defaultShortcuts() };
  for (const action of SHORTCUTS) {
    const bindings = (value as Record<string, unknown>)[action.id];
    if (bindings === undefined) continue;
    if (!Array.isArray(bindings) || bindings.length > 4 || bindings.some(b => !b || typeof b !== 'object'
      || !['key', 'mouse', 'wheel', 'modifier'].includes(b.kind) || typeof b.input !== 'string' || !b.input.length
      || b.input.length > 40 || ['ctrl', 'shift', 'alt'].some(k => typeof b[k] !== 'boolean')
      || (b.kind === 'mouse' && !/^[0-4]$/.test(b.input)) || (b.kind === 'wheel' && b.input !== 'scroll')
      || (b.kind === 'modifier' && (b.input !== 'held' || !(b.ctrl || b.shift || b.alt)))
      || !(acceptsShortcut(action, b) || (fixedMouseButton(action.id) !== undefined && b.kind === 'mouse') || (action.id === 'trimStart' && b.kind === 'modifier')))) return null;
    result[action.id] = bindings.map(({ kind, input, ctrl, shift, alt }) => ({ kind, input, ctrl, shift, alt }));
  }
  // Old start-trim defaults also listed ordinary edge drags. Drop those alternatives.
  const legacyTrimDefaults = [mouse(0, false, false, true), mouse(0), mouse(0, true), mouse(0, false, true)];
  if (result.trimStart.length === legacyTrimDefaults.length && result.trimStart.every((b, i) => sameShortcut(b, legacyTrimDefaults[i]))) {
    result.trimStart = defaultShortcuts().trimStart;
  }
  result.trimStart = result.trimStart
    .map(b => ({ ...b, kind: 'mouse', input: '0' }));
  // Preferences save the full map, including defaults. Refresh the unchanged
  // previous phrase gesture set while retaining explicitly customized bindings.
  const previousPhraseDefaults = { addNote: mouse(0), seek: mouse(0, false, true), shapePitch: mouse(0, true) } as const;
  const phraseIds = ['addNote', 'seek', 'shapePitch'] as const;
  if (phraseIds.every(id => result[id].length === 1 && sameShortcut(result[id][0], previousPhraseDefaults[id]))) {
    const defaults = defaultShortcuts();
    for (const id of phraseIds) result[id] = defaults[id];
  }
  const saved = value as Record<string, unknown>;
  // Older maps stored one binding for several operations. Carry customized
  // bindings to their new operations, but never overwrite an explicit new entry.
  const inherited = {
    controlUnfreeze: 'controlFreeze', retainPitch: 'freeGrid', deleteNote: 'boxSelect',
  } as const;
  for (const [target, source] of Object.entries(inherited) as [keyof typeof inherited, ShortcutId][]) {
    if (saved[target] === undefined && saved[source] !== undefined) result[target] = result[source].map(b => ({ ...b }));
  }
  if (saved['addNoteFree'] === undefined && saved['addNote'] !== undefined) {
    const free = result.addNote.filter(b => result.freeGrid.some(m => (!m.ctrl || b.ctrl) && (!m.shift || b.shift) && (!m.alt || b.alt)));
    if (free.length || !result.addNote.length) result.addNoteFree = free;
    result.addNote = result.addNote.filter(b => !free.includes(b));
  }
  // Refresh unchanged old defaults, then preserve custom modifiers on the fixed button.
  const previousDefaults = {
    shapePitch: [mouse(0, true, true), mouse(1)], shapeVelocity: [mouse(1, true)],
    dragVelocity: [mouse(1), mouse(0, true, false, true)], dragDuration: [mouse(1, false, false, true)],
    dragPitch: [mouse(1, false, true), mouse(0, true)], trimStart: [mouse(0, false, false, true)],
    duplicateNotes: [mouse(0, true, true)], applyPhrase: [mouse(1, false, false, true)],
  } as const;
  for (const id of Object.keys(previousDefaults) as (keyof typeof previousDefaults)[]) {
    if (result[id].length === 1 && previousDefaults[id].some(previous => sameShortcut(result[id][0], previous))) result[id] = defaultShortcuts()[id];
  }
  for (const action of SHORTCUTS) {
    const button = fixedMouseButton(action.id);
    if (button !== undefined) result[action.id] = result[action.id].map(b => ({ ...b, kind: 'mouse', input: String(button) }));
  }
  return result;
}
