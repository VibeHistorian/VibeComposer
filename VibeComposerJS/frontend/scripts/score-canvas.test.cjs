const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { compileFixtureSource } = require('./support/compile-fixture-source.cjs');

test('score geometry round-trips negative pickup and post-end beats', () => {
  const { scoreX, scoreBeat } = scoreHelper('score-geometry');
  const geometry = { width: 800, horizontalScale: 1, horizontalOffset: 0, totalBeats: 16, startBeat: -4 };
  assert.equal(scoreX(-4, geometry), 0);
  assert.equal(scoreX(0, geometry), 200);
  assert.equal(scoreX(12, geometry), 800);
  for (const beat of [-4, -1, 0, 4, 12]) assert.equal(scoreBeat(scoreX(beat, geometry), geometry), beat);
});

test('shared modifiers deduplicate repeats, recover from pointer events and clear on focus loss', () => {
  const { ModifierObserver } = loadHelper(path.resolve(__dirname, '../src/app/core/ui/modifier-observer.ts'));
  const document = new EventTarget();
  document.defaultView = new EventTarget();
  const observer = new ModifierObserver(document);
  const values = [];
  const stop = observer.subscribe(value => values.push(value));
  const send = (type, flags = {}) => document.dispatchEvent(Object.assign(new Event(type), flags));
  send('keydown', { ctrlKey: true });
  send('keydown', { ctrlKey: true, repeat: true });
  send('keyup', { ctrlKey: true, key: 'a' });
  send('pointermove', { ctrlKey: true });
  assert.equal(values.length, 2, 'unchanged flags do not notify consumers');
  document.defaultView.dispatchEvent(new Event('blur'));
  assert.equal(values.at(-1).active, false);
  assert.equal(values.at(-1).ctrlKey, false);
  send('pointerdown', { metaKey: true, shiftKey: true });
  assert.equal(values.at(-1).active, true);
  assert.equal(values.at(-1).metaKey, true);
  assert.equal(values.at(-1).ctrlKey, false, 'Ctrl and Meta remain distinct');
  document.hidden = true;
  send('visibilitychange');
  assert.equal(values.at(-1).active, false);
  stop();
  const count = values.length;
  send('keydown', { altKey: true });
  assert.equal(values.length, count);
  observer.destroy();
  const afterDestroy = [];
  observer.subscribe(value => afterDestroy.push(value));
  send('keyup');
  assert.equal(afterDestroy.length, 1, 'destroy removes DOM listeners');
});

test('modifier feedback updates trim hover without movement and avoids redundant rendering', () => {
  const { component: c, canvas } = editFixture();
  c.onPointerMove(pointer(300, 20));
  let renders = 0;
  c.drawDynamic = () => renders++;
  c.onModifiersChanged({ active: true, ctrlKey:true, altKey: true });
  assert.equal(c.hoveredNote.zone, 'start');
  assert.equal(canvas.style.cursor, 'ew-resize');
  c.onModifiersChanged({ active: true });
  assert.equal(c.hoveredNote.zone, 'move');
  assert.equal(canvas.style.cursor, 'grab');
  assert.equal(renders, 2, 'trim highlight follows the cursor');
  c.onModifiersChanged({ active: true });
  assert.equal(renders, 2, 'unchanged feedback does not redraw');
  c.onModifiersChanged({ active: false });
  assert.equal(c.placementPointer, null);
  assert.equal(c.hoveredNote, null);
  assert.equal(renders, 3);
});

// Plain score helpers are evaluated without Angular, Pixi, or browser globals.
function scoreHelper(name) {
  const filename = path.resolve(__dirname, '../src/app/features/score', name + '.ts');
  return loadHelper(filename);
}

test('tremolo pens fit whole waves and a final half-wave between drag extrema', () => {
  const { tremoloGlide } = scoreHelper('score-glide-pen');
  const start = { beat: 1, value: .2 }, end = { beat: 2.25, value: .8 };
  const triangle = { kind: 'tremolo', shape: 'triangle', ticks: 480 };
  const waves = tremoloGlide(start, end, triangle);
  assert.deepEqual(waves.map(s => [s.endBeat, s.endValue]), [[1.25, .8], [1.5, .2], [1.75, .8], [2, .2], [2.25, .8]]);
  assert.deepEqual(tremoloGlide(end, start, triangle), waves, 'a backward drag produces the same sorted curve');
  assert.equal(tremoloGlide(start, end, { ...triangle, ticks: 960 }).length, 3);
  const sine = tremoloGlide(start, end, { ...triangle, shape: 'sine' });
  assert.ok(sine[0].endValue < .2 + .6 / 8, 'sine eases out of each extremum');
  assert.equal(sine[7].endValue, .8);
  assert.equal(sine.at(-1).endValue, end.value);
  assert.deepEqual(tremoloGlide(start, { ...end, beat: start.beat }, triangle), []);
});

test('semitone pens shape each transition and hold the cursor target between moves', () => {
  const { semitoneGlide } = scoreHelper('score-glide-pen');
  const { glideValueAt } = require('./music-loader.cjs').loadMusic('phrase-glides.ts');
  const value = (curve, beat) => glideValueAt(curve, beat, 'pitch', 'before');
  const start = { beat: 0, value: -1 }, end = { beat: 2, value: 1 };
  const linear = { kind: 'semitone', shape: 'linear', ticks: 480 };
  for (const [shape, progress] of [['linear', .25], ['s-curve', .15625], ['convex', .0625], ['concave', .4375]]) {
    const curve = semitoneGlide(start, end, [], { ...linear, shape });
    assert.equal(value(curve, 1), -1);
    assert.equal(value(curve, 1.125), -1 + progress);
    assert.equal(value(curve, 1.5), 0);
    assert.equal(value(curve, 2), 1);
  }
  const targets = [];
  semitoneGlide(start, end, targets, linear);
  const hold = semitoneGlide(start, { beat: 3, value: 1 }, targets, linear);
  assert.equal(value(hold, 2.5), 1);
  const fall = semitoneGlide(start, { beat: 3, value: 0 }, targets, linear);
  assert.equal(value(fall, 2.75), .5);
  const rewind = semitoneGlide(start, { beat: .5, value: 1 }, targets, linear);
  assert.equal(value(rewind, .25), 0, 'short strokes still pass through the intermediate semitone');
  assert.deepEqual(semitoneGlide(start, { beat: -1, value: 1 }, targets, linear).map(s => [s.startBeat, s.startValue]),
    [[-1, 1], [-.5, 0]], 'crossing the anchor discards targets on the previous side');
});

function loadHelper(filename) {
  const compiled = compileFixtureSource(filename);
  const module = { exports: {} };
  new Function('require', 'module', 'exports', compiled)(name => {
    assert.ok(name.startsWith('.'), `Unexpected helper dependency: ${name}`);
    return loadHelper(path.resolve(path.dirname(filename), name + '.ts'));
  }, module, module.exports);
  return module.exports;
}

test('score coordinates round trip across scaled bounds, pan and fractional zoom', () => {
  const { canvasPoint, scoreX, scoreBeat } = scoreHelper('score-geometry');
  for (const width of [700, 937.5, 1501]) {
    for (const horizontalScale of [1, 2.75, 128]) {
      const geometry = { width, horizontalScale, horizontalOffset: .125, totalBeats: 73.5 };
      const bounds = { left: 35, top: 17, width: width / 1.5, height: 200 };
      for (const beat of [0, 9.1875, 32.25, 73.5]) {
        const x = scoreX(beat, geometry);
        const point = canvasPoint(bounds.left + x / 1.5, 117, bounds, { width, height: 300 });
        assert.ok(Math.abs(scoreBeat(point.x, geometry) - beat) < 1e-10);
        assert.equal(point.y, 150);
      }
    }
  }
});

test('viewport helpers preserve pitch caps, drum rows, velocity clearance and section focus', () => {
  const g = scoreHelper('score-geometry');
  const pitch = { height: 300, bottomLaneHeight: 34, harmonicHeight: 210, drumHeight: 56,
    pitchMin: 0, pitchMax: 127, verticalScale: 128, verticalOffset: 9999 };
  assert.equal(g.scoreHeight(pitch), 266);
  assert.equal(g.scoreHeight({ ...pitch, bottomLaneHeight: 170 }), 130);
  assert.equal(g.laneHeight(pitch), 30);
  assert.equal(g.maxVerticalScale(pitch, false), 8);
  assert.equal(g.maxVerticalScale(pitch, true), 3840 / 210);
  assert.equal(g.contentHeight(pitch), 3896);
  const time = { width: 800, horizontalScale: 4, horizontalOffset: 2, totalBeats: 64 };
  assert.deepEqual(g.clampViewport(time, pitch), { horizontalOffset: .75, verticalOffset: 3630 });
  assert.deepEqual(g.clampViewport({ ...time, horizontalOffset: -1 }, { ...pitch, verticalOffset: -5 }),
    { horizontalOffset: 0, verticalOffset: 0 });
  const focus = { ...time, ...g.sectionViewport(16, 24, 64) };
  assert.equal(g.scoreX(16, focus), 0);
  assert.equal(g.scoreX(24, focus), 800);
  assert.equal(g.pitchAt(210, pitch, [42, 36]), 42);
  assert.equal(g.pitchAt(265, pitch, [42, 36]), 36);
  assert.equal(g.pitchAt(15, { ...pitch, verticalOffset: 60 }, []), 125);
});

test('hit buckets cover column boundaries while separating drums, edges and velocity handles', () => {
  const { addHitArea, hitAreaAt, boxNoteIds, noteDragZone } = scoreHelper('score-hit-testing');
  const harmonic = { note: { id: 'h' }, trackIndex: 0, x: 90, y: 20, width: 110, height: 20 };
  const drum = { note: { id: 'd' }, trackIndex: 1, x: 90, y: 210, width: 110, height: 20 };
  const buckets = new Map();
  for (const area of [harmonic, drum]) addHitArea(area, 4, buckets);
  const geometry = { width: 350, height: 300, scoreHeight: 266, harmonicHeight: 210, drumHeight: 56,
    trackCount: 2, editable: true, velocityVisible: true, selectedIds: ['d'], areas: [harmonic, drum], columnCount: 4, buckets };
  for (const x of [95, 96, 192, 200]) {
    assert.equal(hitAreaAt({ x, y: 20 }, geometry), harmonic);
    assert.equal(hitAreaAt({ x, y: 210 }, geometry), drum);
  }
  for (const point of [{ x: -1, y: 20 }, { x: 350, y: 20 }, { x: 100, y: -1 }, { x: 100, y: 300 }]) {
    assert.equal(hitAreaAt(point, geometry), undefined);
  }
  assert.equal(hitAreaAt({ x: 90, y: 280 }, geometry), drum);
  assert.equal(hitAreaAt({ x: 90, y: 280 }, { ...geometry, editable: false }), undefined);
  assert.equal(hitAreaAt({ x: 90, y: 280 }, { ...geometry, velocityVisible: false }), undefined);
  assert.equal(hitAreaAt({ x: 100, y: 20 }, { ...geometry, trackCount: 0 }), undefined);
  assert.deepEqual(boxNoteIds([harmonic, drum], { x: 200, y: 230 }, { x: 100, y: 30 }), ['h', 'd']);
  assert.equal(noteDragZone(harmonic, 95), 'start');
  assert.equal(noteDragZone(harmonic, 193), 'duration');
  assert.equal(noteDragZone(harmonic, 150), 'move');
  assert.equal(noteDragZone(harmonic, 150, true), 'start');
});

test('drag helper returns musical previews without mutating the gesture or originals', () => {
  const { previewScoreDrag, scoreDragChanged } = scoreHelper('score-interaction');
  const note = Object.freeze({ id: 'a', midi: 60, startBeat: 4, durationBeats: 1, velocity: 100 });
  const drag = Object.freeze({ note, originals: Object.freeze([note]), current: note, preview: [note],
    mode: 'move', duplicate: false, lockPitch: false, x: 0, y: 0, pointerId: 1 });
  const context = { time: { width: 800, horizontalScale: 2, horizontalOffset: .25, totalBeats: 32 },
    laneHeight: 10, snapBeats: .25, shiftKey: false, scalePitchClasses: [], startBeat: 0, endBeat: 8 };
  const preview = previewScoreDrag(drag, { x: 100, y: -20 }, context);
  assert.deepEqual(preview.map(n => [n.startBeat, n.midi]), [[6, 62]]);
  assert.equal(drag.current, note);
  assert.equal(drag.preview[0], note);
  assert.equal(scoreDragChanged(drag), false);
  assert.equal(scoreDragChanged({ ...drag, current: preview[0] }), true);
  assert.equal(scoreDragChanged({ ...drag, duplicate: true }), true);
  assert.equal(previewScoreDrag({ ...drag, lockPitch: true }, { x: 1000, y: -20 }, context)[0].midi, 60);
});

function fixture(reactivity, { scheduled = false } = {}) {
  const input = value => reactivity ? reactivity.signal(value) : () => value;
  input.required = () => () => undefined;
  const viewChild = () => () => undefined;
  viewChild.required = viewChild;
  const angular = { Component: () => type => type, ChangeDetectionStrategy: { OnPush: 0 },
    computed: reactivity?.computed ?? (read => read),
    effect: reactivity?.effect ?? (() => {}), untracked: reactivity?.untracked ?? (read => read()), inject: () => Object.assign(require('./support/shortcut-preferences.cjs').shortcutPreferences(), { appearance: () => 'dark', midiPpq: () => 960, scoreChordGrid: () => false, scoreOutlineOtherTracks: () => false, scoreNoteShape: () => 'classic',
      drumMapping: () => 'general-midi',
      drumLabel: pitch => require('./music-loader.cjs').loadMusic('drum-instruments.ts').drumInstrumentLabel(pitch, 'general-midi') }), input, viewChild, signal: initial => { let value = initial; const read = () => value; read.set = next => value = next; return read; }, output: () => ({ values: [], emit(value) { this.values.push(value); } }) };
  const compiled = compileFixtureSource(path.join(__dirname, '../src/app/features/score/score-canvas.component.ts'),
    { experimentalDecorators: true });
  const module = { exports: {} };
  const phraseEdit = phraseEditLibrary();
  new Function('require', 'module', 'exports', compiled)(name => name === './score-glide-lane.component' || name === '../../shared/tooltip.directive' ? {}
    : name === './score-pixi' ? require('pixi.js')
    : name.startsWith('./score-') ? scoreHelper(name.slice(2))
    : name.includes('musical-time') ? loadHelper(path.resolve(__dirname, '../src/app/core/ui/musical-time.ts'))
    : name.includes('track-color') || name.endsWith('/appearance') ? loadHelper(path.resolve(__dirname, '../src/app/features/score', name + '.ts'))
    : name.includes('phrase-edit') ? phraseEdit
    : name.includes('phrase-glides') ? require('./music-loader.cjs').loadMusic('phrase-glides.ts')
    : name.includes('gm-instruments') ? require('./music-loader.cjs').loadMusic('gm-instruments.ts')
    : name.includes('part-role') ? require('./music-loader.cjs').loadMusic('part-role.ts')
    : name.includes('drum-instruments') ? require('./music-loader.cjs').loadMusic('drum-instruments.ts') : angular, module, module.exports);
  const component = new module.exports.ScoreCanvasComponent();
  // Synchronous drawing fixtures inspect the result of individual gestures.
  if (!scheduled) component.requestDraw = changed => angular.untracked(() => component.drawDynamic(changed));
  component.guides = { hover: {}, left: {}, right: {} };
  component.width = 800;
  component.height = 300;
  component.model = { totalBeats: 64, tracks: [{ id: 'bass', name: 'Bass' }] };
  component.horizontalOffset = .25;
  component.horizontalScale = 4;
  const canvas = { setPointerCapture() {}, releasePointerCapture() {}, hasPointerCapture: () => true, style: {}, setAttribute() {}, getBoundingClientRect: () => ({ left: 100, top: 10, width: 400, height: 150 }) };
  component.app = { canvas, render() {} };
  const strokes = [];
  const fills = [];
  component.colorClass = class { alpha = 1; toNumber() { return 123; } toHex() { return '#00007b'; } };
  component.dynamicGraphics = { clear() { strokes.length = 0; }, moveTo(x, y) { this.x = x; return this; },
    lineTo() { return this; }, roundRect() { return this; },
    fill(style) { fills.push(style); return this; },
    stroke(style) { strokes.push({ x: this.x, ...style }); return this; } };
  global.document = { documentElement: {} };
  global.getComputedStyle = () => ({ getPropertyValue: () => '#32d7f4' });
  return { component, canvas, strokes, fills };
}

test('ghost outlines paint behind draft notes at half opacity without hit areas or velocity bars', () => {
  const { component: c } = fixture();
  c.horizontalOffset = 0; c.horizontalScale = 1;
  c.editable = () => true; c.velocityVisible = () => true;
  const note = { id: 'draft', part: 'bass', color: 'bass', midi: 60, velocity: 90,
    startBeat: 1, durationBeats: 1, opacity: .8 };
  c.model = { tracks: [{ id: 'bass', color: 'bass' }], notes: [note], sections: [],
    totalBeats: 8, selectedTrackId: 'bass', hiddenTrackIds: new Set() };
  c.ghostNotes = () => [{ ...note, id: 'ghost', part: 'chords', color: 'chords' },
    { ...note, id: 'drum-ghost', part: 'drums', color: 'drums', midi: 36 }];
  const capsules = [], velocityBars = [];
  let shape;
  c.staticGraphics = {
    clear() { capsules.length = 0; velocityBars.length = 0; },
    rect(x, y, width, height) { shape = { type: 'rect', x, y, width, height }; return this; },
    roundRect(x, y, width, height) { shape = { type: 'capsule', x, y, width, height }; return this; },
    moveTo() { shape = null; return this; }, lineTo() { return this; },
    stroke(style) { if (shape?.type === 'capsule') capsules.push({ method: 'stroke', ...style }); return this; },
    fill(style) {
      if (shape?.type === 'capsule') capsules.push({ method: 'fill', ...style });
      if (shape?.type === 'rect' && shape.width === 2 && shape.y > c.scoreHeight) velocityBars.push(shape);
      return this;
    },
  };
  c.drawStatic();
  assert.deepEqual(capsules.map(({ method, alpha }) => [method, alpha]),
    [['stroke', .4], ['stroke', .4], ['fill', .15 + 90 / 127 * .65], ['stroke', .8]]);
  assert.deepEqual(c.hitAreas.map(area => area.note.id), ['draft']);
  assert.equal(velocityBars.length, 1);
  assert.ok(c.drumPitches.includes(36), 'drum ghosts have a visible drum row');
  c.ghostNotes = () => []; c.drawStatic();
  assert.equal(capsules.length, 2);
  c.editable = () => false;
  c.ghostNotes = () => [{ ...note, part: 'chords' }]; c.drawStatic();
  assert.equal(capsules.length, 2, 'overview never renders ghost inputs');
  c.model.tracks.push({ id: 'chords', color: 'chords' });
  c.model.notes.push({ ...note, id: 'other', part: 'chords', color: 'chords' });
  c.preferences.scoreOutlineOtherTracks = () => true;
  c.drawStatic();
  assert.deepEqual(capsules.map(item => item.method), ['fill', 'stroke', 'stroke']);
  assert.deepEqual(c.hitAreas.map(area => area.note.id), ['draft', 'other']);
  c.preferences.scoreOutlineOtherTracks = () => false;
  c.drawStatic();
  assert.deepEqual(capsules.map(item => item.method), ['fill', 'stroke', 'fill', 'stroke']);
});

test('phrase lanes show only the inactive glides and dim velocity bars while a glide is active', () => {
  const { Graphics } = require('pixi.js');
  const { component: c } = fixture();
  const curve = value => [{ startBeat: 0, endBeat: 3, startValue: value, endValue: value }];
  c.horizontalOffset = 0;
  c.horizontalScale = 1;
  c.editable = () => true;
  c.velocityVisible = () => true;
  c.glideOrigin = () => 2;
  c.editBounds = () => ({ startBeat: 2, endBeat: 4 });
  c.glideCurves = () => ({ pitch: curve(1), volume: curve(.25) });
  c.model = { tracks: [{ id: 'bass', color: 'bass' }], sections: [], totalBeats: 8,
    selectedTrackId: 'bass', hiddenTrackIds: new Set(), notes: [
      { id: 'draft', part: 'bass', color: 'bass', midi: 60, velocity: 90, startBeat: 2, durationBeats: 1, opacity: .8 },
    ] };
  c.staticGraphics = new Graphics();
  for (const active of [null, 'pitch', 'volume']) {
    c.glideLane = () => active;
    for (const expanded of [false, true]) {
      c.laneExpanded = () => expanded;
      c.drawStatic();
      const height = expanded ? 170 : 34;
      const instructions = c.staticGraphics.context.instructions;
      const traces = instructions.filter(({ action, data }) => action === 'stroke' && data.style.alpha === .2);
      assert.deepEqual(traces.map(({ data }) => {
        assert.equal(data.style.width, 1);
        return data.path.shapePath.shapePrimitives[0].shape.points;
      }), ['pitch', 'volume'].filter(lane => lane !== active).map(lane => {
        const y = c.height - height + 4 + (height - 8) * (lane === 'pitch' ? .25 : .75);
        return [200, y, 400, y];
      }));
      const bar = instructions.at(-1);
      assert.equal(bar.data.style.alpha, active ? .2 : .9);
      const shape = bar.data.path.shapePath.shapePrimitives[0].shape;
      assert.equal(shape.width, active ? 1 : 2);
      assert.equal(shape.height, 90 / 127 * height);
    }
  }
  c.staticGraphics.destroy();
});

test('optional chord grid draws chord colors at half the previous opacity only when enabled', () => {
  const { component: c } = fixture();
  c.horizontalOffset = 0; c.horizontalScale = 1;
  c.model = { tracks: [{ id: 'bass', color: 'bass' }], notes: [], sections: [], totalBeats: 8, selectedTrackId: 'bass', hiddenTrackIds: new Set() };
  c.chordBoundaries = () => [{ beat: 2, hue: 60 }, { beat: 6, hue: 150 }, { beat: 16, hue: 0 }];
  const lines = [], tints = [];
  c.colorClass = class extends c.colorClass { constructor(value) { super(); tints.push(value); } };
  let bounds;
  c.staticGraphics = { clear() { lines.length = 0; }, rect(x, y, width, height) { bounds = { x, y, width, height }; return this; }, roundRect() { return this; },
    moveTo() { assert.fail('static grid must not build stroked paths'); },
    fill(style) { lines.push({ ...bounds, ...style }); return this; } };
  global.getComputedStyle = () => ({ getPropertyValue: key => key === '--chordlet-foreground-tone' ? '70% 84%' : '#32d7f4' });
  c.drawStatic();
  assert.equal(lines.some(line => line.alpha === .175), false);
  c.preferences.scoreChordGrid = () => true;
  c.drawStatic();
  assert.deepEqual(lines.filter(line => line.alpha === .175).map(({ x, y, width, height }) =>
    ({ x, y, width, height })), [200, 600].map(x => ({ x, y: 0, width: 1, height: c.scoreHeight })));
  assert.ok(tints.includes('hsl(60 70% 84%)')); assert.ok(tints.includes('hsl(150 70% 84%)'));
  c.preferences.scoreChordGrid = () => false;
  c.drawStatic();
  assert.equal(lines.some(line => line.alpha === .175), false);
});

test('static redraw renders once and resolves shared note palettes once, refreshing on theme changes', () => {
  const { component: c } = fixture();
  c.horizontalOffset = 0; c.horizontalScale = 1; c.playhead = -1;
  c.model = { tracks: [{ id: 'bass', color: 'bass' }], sections: [], totalBeats: 16,
    hiddenTrackIds: new Set(), notes: Array.from({ length: 100 }, (_, id) => ({
      id: String(id), part: 'bass', color: 'bass', midi: 60, velocity: 90,
      startBeat: id / 10, durationBeats: 0.1, opacity: 1,
    })) };
  c.staticGraphics = { clear() {}, rect() { return this; }, roundRect() { return this; },
    fill() { return this; }, stroke() { return this; } };
  const parsed = [], painted = [];
  c.colorClass = class extends c.colorClass { constructor(value) { super(); this.value = value; parsed.push(value); }
    toNumber() { return this.value; } };
  c.staticGraphics.fill = function(style) { painted.push(style.color); return this; };
  let renders = 0, noteColor = '#123456', staticParses = 0;
  const request = c.requestDraw;
  c.requestDraw = changed => { staticParses = parsed.filter(value => value === noteColor).length; request(changed); };
  c.app.render = () => renders++;
  global.getComputedStyle = () => ({ getPropertyValue: key => key === '--role-bass-strong' ? noteColor : '#abcdef' });
  c.drawStatic();
  assert.equal(renders, 1);
  assert.equal(c.hitAreas.length, 100);
  assert.equal(staticParses, 1);
  assert.ok(painted.includes(noteColor));
  noteColor = '#654321'; parsed.length = 0; painted.length = 0;
  c.drawStatic();
  assert.equal(renders, 2);
  assert.equal(staticParses, 1);
  assert.ok(painted.includes(noteColor), 'a redraw never retains a stale theme palette');
});

test('horizontal panning preserves gutter values while pitch layout and scale changes refresh them', () => {
  const { component: c } = fixture();
  c.model = { tracks: [], notes: [], sections: [], totalBeats: 16, hiddenTrackIds: new Set() };
  c.staticGraphics = { clear() {}, rect() { return this; }, fill() { return this; } };
  c.drawStatic();
  const rows = c.gutterRows(), lines = c.octaveLines();
  assert.ok(rows.length > 0 && lines.length > 0);
  c.horizontalScale = 8; c.horizontalOffset = 0.5; c.drawStatic();
  assert.equal(c.gutterRows(), rows);
  assert.equal(c.octaveLines(), lines);
  c.height += 100; c.drawStatic();
  assert.notEqual(c.gutterRows(), rows);
  assert.notEqual(c.octaveLines(), lines);
  c.editable = () => true; c.snapToScale = () => true; c.scalePitchClasses = () => [0, 4, 7];
  c.drawStatic();
  const scaled = c.gutterRows();
  assert.equal(scaled.find(row => row.midi === 60).inScale, true);
  c.scalePitchClasses = () => [1, 5, 8]; c.drawStatic();
  assert.notEqual(c.gutterRows(), scaled);
  assert.equal(c.gutterRows().find(row => row.midi === 60).inScale, false);
});

test('selection updates redraw only overlays without rebuilding static geometry or hit areas', async () => {
  const { signal, computed, untracked } = await import('@angular/core');
  const { createWatch } = await import('@angular/core/primitives/signals');
  const watches = [], pending = new Set();
  const { component: c, strokes } = fixture({ signal, computed, untracked, effect: callback => {
    const watch = createWatch(callback, watch => pending.add(watch), true);
    watches.push(watch); return watch;
  } }, { scheduled: true });
  let staticDraws = 0, dynamicDraws = 0;
  c.staticGraphics = { clear() { staticDraws++; }, rect() { return this; },
    roundRect() { return this; }, fill() { return this; }, stroke() { return this; } };
  const originalClear = c.dynamicGraphics.clear;
  c.dynamicGraphics.clear = function() { dynamicDraws++; originalClear.call(this); };
  c.tracks = signal([{ id: 'bass', color: 'bass' }]);
  c.notes = signal([{ id: 'n', part: 'bass', color: 'bass', midi: 60, velocity: 90,
    startBeat: 4, durationBeats: 1, opacity: 1 }]);
  c.sections = signal([]); c.totalBeats = signal(16); c.selectedTrackId = signal('bass');
  c.hiddenTrackIds = signal(new Set()); c.playheadPercent = signal(0);
  c.horizontalOffset = 0; c.horizontalScale = 1;
  try {
    watches.forEach(watch => watch.run());
    await Promise.resolve();
    assert.equal(dynamicDraws, 1, 'model and playhead effects share their first draw');
    const areas = c.hitAreas, beforeStatic = staticDraws, beforeDynamic = dynamicDraws;
    c.selectedNoteIds.set(['n']);
    while (pending.size) { const queued = [...pending]; pending.clear(); queued.forEach(watch => watch.run()); }
    await Promise.resolve();
    assert.equal(staticDraws, beforeStatic);
    assert.ok(dynamicDraws > beforeDynamic);
    assert.equal(c.hitAreas, areas);
    assert.ok(c.selectedNoteIds().includes(c.hitAreas[0].note.id));
    assert.ok(strokes.some(stroke => stroke.width === 2 && stroke.alpha === 1));
    c.selectedNoteIds.set([]);
    while (pending.size) { const queued = [...pending]; pending.clear(); queued.forEach(watch => watch.run()); }
    await Promise.resolve();
    assert.equal(staticDraws, beforeStatic);
    assert.equal(c.hitAreas, areas);
    assert.equal(strokes.some(stroke => stroke.width === 2 && stroke.alpha === 1), false);
  } finally { watches.forEach(watch => watch.destroy()); }
});

test('overlay frames reuse one viewport snapshot until the score or viewport changes', () => {
  const { component: c } = fixture();
  const captures = [];
  const texture = { source: { resize(width, height, resolution) {
    assert.deepEqual([width, height, resolution], [c.width, c.height, 2]);
  } } };
  c.staticTextureLimit = 2048;
  c.staticSprite = { texture, visible: false };
  c.staticGraphics = { clear() {}, rect() { return this; }, fill() { return this; } };
  c.app.renderer = { resolution: 2, render({ container, target }) {
    assert.equal(container, c.staticGraphics);
    assert.equal(container.visible, true);
    assert.equal(target, texture);
    captures.push([c.model.totalBeats, c.horizontalScale]);
  } };
  c.model = { tracks: [], notes: [], sections: [], totalBeats: 64, hiddenTrackIds: new Set() };
  c.drawStatic();
  c.drawDynamic();
  c.drawDynamic();
  assert.deepEqual(captures, [[64, 4]]);
  assert.equal(c.staticGraphics.visible, false);
  assert.equal(c.recordingLayer, undefined);

  c.model.totalBeats = 128;
  c.drawStatic();
  c.pendingSectionFocus = { startBeat: 32, endBeat: 40 };
  c.drawStatic();
  assert.equal(c.staticSprite.visible, false);
  assert.equal(c.staticGraphics.visible, true);
  assert.equal(captures.length, 1, 'consecutive static redraws do not bake textures');
  c.drawDynamic();
  assert.deepEqual(captures[1], [128, 16]);

  c.width = 1200;
  c.drawStatic();
  c.drawDynamic();
  assert.equal(captures.length, 2, 'oversized render targets use direct rendering');
  assert.equal(c.staticGraphics.visible, true);
  c.width = 700;
  c.drawStatic();
  c.drawDynamic();
  c.onContextRestored();
  assert.equal(c.staticSprite.visible, false);
  c.drawDynamic();
  assert.equal(captures.length, 4);
});

test('empty score clicks seek through the zoomed and panned viewport, including scaled canvas bounds', () => {
  const { component } = fixture();
  component.onCanvasClick({ button: 0, clientX: 300, clientY: 20 });
  assert.deepEqual(component.seekRequested.values, [24]);
  assert.deepEqual(component.noteTrackSelected.values, []);
  assert.deepEqual(component.noteSelected.values, []);
  component.onCanvasClick({ button: 1, clientX: 300, clientY: 20 });
  assert.equal(component.seekRequested.values.length, 1);
});

test('Plain left click on empty phrase grid seeks globally without editing or clearing selection', () => {
  const { component: c } = fixture();
  c.editable = () => true;
  c.velocityVisible = () => true;
  c.model.timelineStartBeat = -4;
  const event = { button: 0, shiftKey: false, clientX: 303, clientY: 20, pointerId: 1, preventDefault() {} };
  c.onPointerDown(event);
  c.onPointerUp(event);
  c.onCanvasClick(event);
  assert.ok(Math.abs(c.seekRequested.values[0] - 20.12) < 1e-10, 'seek respects pan, zoom, scaled bounds and timeline origin without snapping');
  assert.equal(c.seekRequested.values.length, 1);
  assert.deepEqual(c.noteAdded.values, []);
  assert.deepEqual(c.selectionChanged.values, []);
  assert.deepEqual(c.noteChanged.values, []);
  assert.deepEqual(c.notesChanged.values, []);
  assert.equal(c.drag, null);
  c.onPointerDown({ ...event, clientY: 159 });
  assert.equal(c.seekRequested.values.length, 1, 'velocity lane is outside the grid');
  c.onPointerDown({ ...event, ctrlKey: true });
  assert.equal(c.noteAdded.values.length, 0, 'Ctrl press previews the new note');
  c.onPointerUp({ ...event, ctrlKey: true });
  assert.equal(c.noteAdded.values.length, 1, 'Ctrl click creates on release');
});

test('clicking a note emits only note selection even in a zoomed viewport', () => {
  const { component } = fixture();
  const note = { id: 'note', part: 'bass', color: 'bass', midi: 48, velocity: 100 };
  const hit = { note, x: 390, y: 15, width: 20, height: 10 };
  component.hitAreas = [hit];
  component.hitColumnCount = 9;
  component.hitAreaBuckets.set(4, [hit]);
  component.onCanvasClick({ button: 0, clientX: 300, clientY: 20 });
  assert.deepEqual(component.noteSelected.values, [note]);
  assert.deepEqual(component.seekRequested.values, []);
  assert.deepEqual(component.noteTrackSelected.values, []);
});

test('middle press on an overview note requests its track context without opening through normal selection', () => {
  const { component } = fixture();
  const note = { id: 'note', part: 'bass', color: 'bass', midi: 48, velocity: 100 };
  const hit = { note, x: 390, y: 15, width: 20, height: 10 };
  component.hitAreas = [hit]; component.hitColumnCount = 9; component.hitAreaBuckets.set(4, [hit]);
  let prevented = false;
  const event = { button: 1, clientX: 300, clientY: 20, pointerId: 1,
    preventDefault() { prevented = true; }, stopPropagation() {} };
  component.onPointerDown(event);
  assert.equal(prevented, true);
  assert.deepEqual(component.noteTrackSelected.values, [note]);
  component.onPointerUp(event); component.onAuxClick(event);
  assert.deepEqual(component.noteSelected.values, []);
  assert.deepEqual(component.applyRequested.values, []);
  component.onPointerDown({ ...event, clientX: 330 });
  assert.deepEqual(component.noteTrackSelected.values, [note], 'empty space does not select a track');
  component.editable = () => true;
  component.model.notes = [note];
  component.onPointerDown({ ...event, ctrlKey:true, shiftKey:true });
  assert.deepEqual(component.noteTrackSelected.values, [note], 'editor middle press retains its editing gesture');
  assert.equal(component.shape.mode, 'pitch');
});

test('score editing and parameter selection bindings can be swapped without changing phrase gestures', () => {
  const { component: c } = fixture();
  const note = { id: 'manual', part: 'bass', color: 'bass', midi: 48, velocity: 100 };
  c.hitAreaAt = () => ({ note });
  c.preferences.setShortcut('editScoreNote', { kind: 'mouse', input: '1', ctrl: false, shift: false, alt: false });
  c.preferences.setShortcut('selectScoreNoteTrack', { kind: 'mouse', input: '0', ctrl: false, shift: false, alt: false });
  c.onCanvasClick({ button: 0, clientX: 300, clientY: 20 });
  assert.deepEqual(c.noteTrackSelected.values, [note]);
  assert.deepEqual(c.noteSelected.values, []);
  c.onPointerDown({ button: 1, clientX: 300, clientY: 20, preventDefault() {} });
  assert.deepEqual(c.noteSelected.values, [note]);
});

test('note hover immediately shows pitch, velocity, custom track order and source, and clears on exit', () => {
  const { component, canvas } = fixture();
  const note = { id: 'note', startBeat: 4.5, part: 'bass', trackName: 'Deep bass', trackOrder: 2, color: 'bass', midi: 61, velocity: 103, phraseSource: 'section-edited' };
  const hit = { note, x: 390, y: 15, width: 20, height: 10 };
  component.hitAreas = [hit]; component.hitColumnCount = 9; component.hitAreaBuckets.set(4, [hit]);
  component.onPointerMove({ clientX: 300, clientY: 20 });
  assert.deepEqual(component.noteTooltip(), { track: 'Deep bass (#2)', color: 'var(--role-bass)', pitch: 'C♯4 [61]', velocity: 103,
    time: '02:1.480', source: 'Section edited phrase', x: 414, y: 34 });
  assert.equal(canvas.title, undefined);
  component.onPointerMove({ clientX: 330, clientY: 20 });
  assert.equal(component.noteTooltip(), null);
  assert.ok(component.timeTooltip().text.match(/^\d+:\d\.\d{3}$/));
  component.showNoteTooltip({ ...hit, note: { ...note, trackName: 'B2', midi: 0, phraseSource: 'global-generated' } }, 799, 299);
  assert.equal(component.noteTooltip().track, 'B2');
  assert.equal(component.noteTooltip().pitch, 'C-1 [0]');
  assert.ok(component.noteTooltip().x + 320 <= component.width);
  assert.ok(component.noteTooltip().y + 76 <= component.height);
  for (const [source, label] of [
    ['global-section-harmony', 'Global track [Section harmony]'],
    ['global-section-rhythm', 'Global track [Section rhythm]'],
    ['global-section-harmony-rhythm', 'Global track [Section harmony] [Section rhythm]'],
  ]) {
    component.showNoteTooltip({ ...hit, note: { ...note, phraseSource: source } }, 799, 299);
    assert.equal(component.noteTooltip().source, label);
    assert.equal(component.noteTooltip().track, 'Deep bass (#2)');
  }
  component.onPointerLeave();
  assert.equal(component.noteTooltip(), null);
});

test('a pending draw keeps the latest input and static invalidation, and skips a destroyed renderer', async () => {
  const { component: c } = fixture(undefined, { scheduled: true });
  const frames = [];
  let overlays = 0;
  c.dynamicGraphics.clear = () => overlays++;
  c.updateStaticCache = changed => frames.push([changed, c.guides.hover.x]);
  c.onPointerMove({ clientX: 250, clientY: 20 });
  c.requestDraw('static');
  c.onPointerMove({ clientX: 260, clientY: 20 });
  assert.equal(c.hoverX, 320, 'pointer state is current during the gesture');
  await Promise.resolve();
  assert.deepEqual(frames, [[true, 320]]);
  c.onPointerMove({ clientX: 280, clientY: 20 });
  await Promise.resolve();
  assert.deepEqual(frames[1], [false, 360]);
  assert.equal(overlays, 1, 'overview pointer movement retains note overlays');
  c.requestDraw('guides');
  c.requestDraw('overlay');
  c.requestDraw('guides');
  await Promise.resolve();
  assert.equal(overlays, 2, 'a pending overlay redraw survives later guide movement');
  c.onPointerLeave();
  c.app.canvas.removeEventListener = () => {};
  c.app.destroy = () => {};
  c.ngOnDestroy();
  await Promise.resolve();
  assert.equal(frames.length, 3);
});

test('guide and glow colors are read once per appearance, including count-in flash', async () => {
  const { signal, computed } = await import('@angular/core');
  const { component: c } = fixture({ signal, computed });
  let token = '#123456', reads = 0;
  c.preferences.appearance = signal({});
  global.getComputedStyle = () => { reads++; return { getPropertyValue: () => token }; };
  c.colorClass = class {
    constructor(hex) { this.hex = hex; }
    alpha = .5;
    toNumber() { return parseInt(this.hex.slice(1), 16); }
    toHex() { return this.hex; }
  };
  c.playhead = 37.5;
  c.drawDynamic();
  assert.equal(c.guides.left.tint, 0x123456);
  assert.equal(c.guides.left.alpha, .5);
  c.playheadFlashing = () => true;
  c.drawDynamic();
  assert.notEqual(c.guides.left.tint, 0x123456);
  assert.equal(c.guides.left.alpha, 1);
  assert.equal(reads, 1);
  token = '#aa4411';
  c.preferences.appearance.set({});
  c.playheadFlashing = () => false;
  c.drawDynamic();
  assert.equal(reads, 2);
  assert.equal(c.guides.left.tint, 0xaa4411);
  assert.equal(c.overlayColors().glowColors.get('bass'), 0xaa4411);
});

test('the recording column spans one beat with a theme tint and a smooth playhead', async () => {
  const { signal, computed } = await import('@angular/core');
  const { component: c } = fixture({ signal, computed });
  const { Color, Container, Graphics } = require('pixi.js');
  const stage = new Container();
  const notes = new Graphics();
  stage.addChild(notes);
  c.preferences.appearance = signal({});
  let textColor = '#101020';
  global.getComputedStyle = () => ({
    getPropertyValue: name => name === '--text-primary' ? textColor : '#3399ff',
  });
  c.colorClass = Color;
  c.recordingColumnBeat.set(16);
  c.syncRecordingLayer(stage, notes);
  const { container, grid, column } = c.recordingLayer;
  assert.deepEqual(container.children, [grid, column, notes]);
  c.playhead = 25;
  c.drawDynamic();
  assert.equal(column.alpha, 0.05);
  c.playhead = 25.78125;
  c.drawDynamic();
  assert.ok(Math.abs(column.alpha - 0.03) < 1e-12);
  c.playhead = 25.5;
  c.drawDynamic();
  assert.equal(column.visible, true);
  assert.equal(column.x, 0);
  assert.equal(column.width, 50);
  assert.equal(column.tint, 0x101020);
  assert.equal(c.guides.left.visible, true);
  assert.equal(c.guides.left.x, 16);
  c.playhead = 25.6;
  textColor = '#eceff4';
  c.preferences.appearance.set({});
  c.drawDynamic();
  assert.equal(column.tint, 0xeceff4);
  assert.equal(column.x, 0);
  assert.equal(c.guides.left.x, 19);
  assert.equal(c.guides.right.visible, true);
  c.recordingColumnBeat.set(null);
  c.syncRecordingLayer(stage, notes);
  c.drawDynamic();
  assert.equal(c.recordingLayer, undefined);
  assert.deepEqual(stage.children, [notes]);
  assert.equal(c.guides.left.visible, true);
  stage.destroy({ children: true });
});

test('the mouse guide is fainter than the playhead and disappears on pointer leave', () => {
  const { component } = fixture();
  const { hover, left, right } = component.guides;
  component.playhead = 37.5;
  component.onPointerMove({ clientX: 250, clientY: 20 });
  assert.equal(hover.x, 300);
  assert.equal(hover.alpha, .25);
  assert.equal(left.x, 400);
  assert.equal(left.alpha, 1);
  component.onPointerLeave();
  assert.equal(hover.visible, false);
  assert.equal(left.visible, true);
  assert.equal(right.visible, false);
});

test('playhead preserves approximate light intensity across adjacent columns in a zoomed viewport', () => {
  const { component } = fixture();
  const { left, right } = component.guides;
  for (const x of [400, 400.25, 400.5, 400.75, 401]) {
    component.playhead = (component.horizontalOffset + x / (component.width * component.horizontalScale)) * 100;
    component.drawDynamic();
    const columns = [left, right].filter(column => column.visible);
    assert.ok(Math.abs(columns.reduce((sum, column) => sum + Math.pow(column.alpha, 2.2), 0) - 1) < 1e-9);
    const center = columns.reduce((sum, column) => sum + column.x * Math.pow(column.alpha, 2.2), 0);
    assert.ok(Math.abs(center - x) < 1e-9);
  }
  component.playhead = 50;
  component.drawDynamic();
  assert.equal(left.x, 799);
  assert.equal(left.alpha, 1);
  assert.equal(right.visible, false);
  for (const outside of [0, 51]) {
    component.playhead = outside;
    component.drawDynamic();
    assert.equal(left.visible || right.visible, false);
  }
});

test('edit drags stay within the phrase and publish a draft change only on release', () => {
  const { component } = fixture();
  component.editable = () => true;
  component.editBounds = () => ({ startBeat: 20, endBeat: 24 });
  const note = { id: 'drag', part: 'bass', color: 'bass', midi: 48, velocity: 100, startBeat: 20, durationBeats: 1 };
  const hit = { note, x: 390, y: 15, width: 25, height: 10 };
  component.hitAreas = [hit]; component.hitColumnCount = 9; component.hitAreaBuckets.set(4, [hit]);
  component.model.notes = [note];
  component.onPointerDown({ preventDefault() {}, button: 0, clientX: 300, clientY: 20, pointerId: 1 });
  component.onPointerMove({ clientX: 700, clientY: 20, pointerId: 1 });
  assert.deepEqual(component.noteChanged.values, []);
  component.onPointerUp({ pointerId: 1 });
  assert.equal(component.noteChanged.values.length, 1);
  assert.equal(component.noteChanged.values[0].startBeat, 23);
  assert.equal(component.noteChanged.values[0].midi, 48);
});

test('middle click applies only when press and release are both empty', () => {
  const { component } = fixture();
  const event = { button: 1, clientX: 300, clientY: 20, pointerId: 1, preventDefault() {}, stopPropagation() {} };
  component.onAuxClick(event); assert.deepEqual(component.applyRequested.values, []);
  component.editable = () => true;
  component.onAuxClick(event); assert.deepEqual(component.applyRequested.values, [], 'release without a press is ignored');
  component.onPointerDown(event); component.onPointerUp(event); component.onAuxClick(event);
  assert.equal(component.applyRequested.values.length, 1);
  const note = { id: 'a', color: 'bass', startBeat: 20, durationBeats: 1, midi: 48, velocity: 90 };
  const hit = { note, x: 390, y: 15, width: 25, height: 10 };
  component.model.notes = [note];
  component.hitAreas = [hit]; component.hitColumnCount = 9; component.hitAreaBuckets.set(4, [hit]);
  component.onPointerDown(event);
  const empty = { ...event, clientX: 330, clientY: 20 };
  component.onPointerMove(empty); component.onPointerUp(empty); component.onAuxClick(empty);
  assert.equal(component.applyRequested.values.length, 1, 'note-to-empty drag cannot apply');
  component.onPointerDown(empty); component.onPointerUp(event); component.onAuxClick(event);
  assert.equal(component.applyRequested.values.length, 1, 'empty-to-note cannot apply');
  component.onPointerDown(empty); component.onPointerCancel(); component.onAuxClick(empty);
  assert.equal(component.applyRequested.values.length, 1, 'cancelled gestures cannot apply');
  component.onPointerDown(empty); component.onPointerUp({ ...empty, clientX: 1000 }); component.onAuxClick(empty);
  assert.equal(component.applyRequested.values.length, 1, 'release outside canvas cannot apply');
});

test('playhead glow follows the actual note duration independently of the enlarged hit target', () => {
  const { component, fills } = fixture();
  component.hitAreas = [{ note: { color: 'bass', startBeat: 20, durationBeats: 1 }, x: 195, y: 30, width: 60, height: 6 }];
  component.playhead = 20.5 / 64 * 100; component.drawDynamic(); assert.equal(fills.length, 1);
  component.playhead = 21 / 64 * 100; component.drawDynamic(); assert.equal(fills.length, 1, 'ending notes stop glowing at their true boundary');
});

test('selected notes retain overlapping resize zones regardless of draw order', () => {
  const { component: c } = fixture();
  c.editable = () => true;
  const note = { id: 'selected', part: 'bass', color: 'bass', midi: 48, velocity: 90, startBeat: 20, durationBeats: 1 };
  const selected = { note, x: 375, y: 15, width: 26, height: 10 };
  const neighbor = { note: { ...note, id: 'neighbor', startBeat: 21 }, x: 399, y: 15, width: 25, height: 10 };
  c.model.notes = [note, neighbor.note]; c.hitColumnCount = 9;
  c.selectedNoteIds = () => ['selected'];
  const pointer = { button: 0, clientX: 300, clientY: 20, pointerId: 1, preventDefault() {} };
  for (const candidates of [[selected, neighbor], [neighbor, selected]]) {
    c.hitAreas = candidates; c.hitAreaBuckets.set(4, candidates);
    assert.equal(c.hitAreaAt(pointer), selected);
  }
  c.hitAreas = [selected, neighbor]; c.hitAreaBuckets.set(4, c.hitAreas);
  c.onPointerDown(pointer);
  assert.equal(c.drag.note.id, 'selected');
  assert.equal(c.drag.mode, 'duration', 'the selected right edge wins over the neighboring left edge');
  assert.equal(c.hitAreaAt({ clientX: 305, clientY: 20 }), neighbor, 'selection does not expand the hit zone');
  c.selectedNoteIds = () => [];
  assert.equal(c.hitAreaAt(pointer), neighbor, 'unselected overlap keeps the existing draw-order priority');
  c.selectedNoteIds = () => ['selected']; c.editable = () => false;
  assert.equal(c.hitAreaAt(pointer), neighbor, 'overview hit detection keeps draw-order priority');
});

test('selected velocity handles take priority over overlapping neighboring handles', () => {
  const { component: c } = fixture();
  c.editable = () => true; c.velocityVisible = () => true;
  const neighbor = { note: { id: 'neighbor' }, x: 390 };
  const selected = { note: { id: 'selected' }, x: 394 };
  c.hitAreas = [neighbor, selected]; c.selectedNoteIds = () => ['selected'];
  const pointer = { clientX: 296, clientY: 150 };
  assert.equal(c.hitAreaAt(pointer), selected);
  c.selectedNoteIds = () => [];
  assert.equal(c.hitAreaAt(pointer), neighbor);
  c.selectedNoteIds = () => ['selected'];
  assert.equal(c.hitAreaAt({ ...pointer, clientX: 294 }), neighbor);
});

test('phrase hover tints only the active editing zone and glows along its exposed edges', () => {
  const { component: c, canvas } = fixture();
  c.editable = () => true;
  c.playhead = -1;
  const note = { id: 'hover', part: 'bass', color: 'bass', midi: 48, velocity: 90, startBeat: 20, durationBeats: 1 };
  const area = { note, x: 390, y: 15, width: 30, height: 10,
    visualBounds: { x: 391, y: 16, width: 28, height: 8 } };
  c.hitAreas = [area]; c.hitColumnCount = 9; c.hitAreaBuckets.set(4, [area]);
  const fills = [], strokes = [];
  let rect, from, to;
  c.dynamicGraphics = {
    clear() { fills.length = 0; strokes.length = 0; },
    rect(...value) { rect = value; return this; }, roundRect() { return this; },
    fill(style) { fills.push({ rect, ...style }); return this; },
    moveTo(x, y) { from = [x, y]; return this; }, lineTo(x, y) { to = [x, y]; return this; },
    stroke(style) { strokes.push({ from, to, ...style }); return this; },
  };
  const move = (x, extra = {}) => c.onPointerMove({ clientX: 100 + x / 2, clientY: 20, pointerType: 'mouse', ...extra });
  for (const [x, zone, expectedRect, cursor] of [
    [392, 'start', [391, 16, 4, 8], 'ew-resize'],
    [400, 'move', [395, 16, 18, 8], 'grab'],
    [418, 'duration', [413, 16, 6, 8], 'ew-resize'],
  ]) {
    move(x);
    assert.equal(c.hoveredNote.zone, zone);
    assert.equal(c.noteDragZone(area, x), zone);
    assert.equal(canvas.style.cursor, cursor);
    assert.deepEqual(fills, [{ rect: expectedRect, color: 0xffffff, alpha: 0.2 }]);
    const glow = strokes.filter(s => s.color === 0xffffff);
    assert.equal(glow.length, zone === 'move' ? 12 : 18);
    assert.ok(glow[0].alpha > glow.at(-1).alpha, 'glow fades outward');
    const sides = glow.filter(s => s.from[0] === s.to[0]);
    assert.equal(sides.length, zone === 'move' ? 0 : 6);
    assert.ok(sides.every(s => zone === 'start' ? s.from[0] < expectedRect[0] : s.from[0] > expectedRect[0] + expectedRect[2]));
  }
  move(400, { ctrlKey:true, altKey: true });
  assert.equal(c.hoveredNote.zone, 'start', 'Alt hover follows the start-trim gesture');
  move(430); assert.equal(fills.length, 0);
  move(400); c.onPointerLeave(); assert.equal(fills.length, 0);
  move(400, { pointerType: 'touch' }); assert.equal(fills.length, 0);
  c.editable = () => false; move(400); assert.equal(fills.length, 0);
});

test('playhead glow fades with the fraction played for both short and long notes', () => {
  const { component, strokes, fills } = fixture();
  for (const durationBeats of [.25, 4]) {
    component.hitAreas = [{ note: { color: 'bass', startBeat: 20, durationBeats }, x: 195, y: 30, width: 60, height: 6 }];
    for (const progress of [0, .25, .5, .75, .99]) {
      fills.length = 0;
      component.playhead = (20 + progress * durationBeats) / 64 * 100;
      component.drawDynamic();
      const glowStroke = strokes.find(stroke => stroke.width === 3);
      assert.ok(Math.abs(glowStroke.alpha - .325 * (1 - progress)) < 1e-10);
      assert.equal(fills.length, 1);
      assert.ok(Math.abs(fills[0].alpha - .4 * (1 - progress)) < 1e-10);
    }
    for (const beat of [19, 20 + durationBeats]) {
      fills.length = 0;
      component.playhead = beat / 64 * 100;
      component.drawDynamic();
      assert.equal(fills.length, 0);
      assert.ok(strokes.every(stroke => stroke.width !== 3));
    }
  }
});

function editFixture() {
  const value = fixture();
  const c = value.component;
  c.editable = () => true;
  c.editBounds = () => ({ startBeat: 20, endBeat: 28 });
  c.pitchMin = 40; c.pitchMax = 72;
  const notes = [
    { id: 'a', part: 'bass', color: 'bass', midi: 48, velocity: 80, startBeat: 20, durationBeats: 1 },
    { id: 'b', part: 'bass', color: 'bass', midi: 52, velocity: 100, startBeat: 22, durationBeats: 2 },
  ];
  c.model.notes = notes;
  c.selectedNoteIds = () => ['a', 'b'];
  c.hitAreas = notes.map((note, i) => ({ note, x: 390 + i * 100, y: 15, width: 25, height: 10 }));
  c.hitColumnCount = 9;
  c.hitAreaBuckets.set(4, [c.hitAreas[0]]); c.hitAreaBuckets.set(5, [c.hitAreas[1]]);
  value.canvas.focus = () => {};
  c.dynamicGraphics.rect = function() { return this; };
  return { ...value, notes };
}
const pointer = (x, y, extra = {}) => ({ preventDefault() {}, clientX: x, clientY: y, pointerId: 1, button: 0, ...extra });

test('score context menu captures empty-space coordinates or note ownership and is unavailable in the editor', () => {
  const { component: c } = fixture();
  c.harmonicHeight = 300; c.pitchMin = 48; c.pitchMax = 72;
  let stopped = false;
  const event = { ...pointer(300, 20), stopPropagation() { stopped = true; } };
  c.onContextMenu(event);
  c.addTrackAtPoint('bass:section');
  assert.deepEqual(c.trackAddRequested.values, [{ role: 'bass', scope: 'section', beat: 24, midi: 71 }]);
  assert.equal(stopped, false);
  assert.equal(c.trackRoleItems.length, 5);
  assert.ok(c.trackRoleItems.every(item => item.children.map(child => child.label).join(',') === 'Section,Global'));
  c.onContextMenu(event); c.addTrackAtPoint('chords:global');
  assert.deepEqual(c.trackAddRequested.values[1], { role: 'chords', scope: 'global', beat: 24, midi: 71 });
  c.editable = () => true;
  c.onContextMenu(event); c.addTrackAtPoint('melody:section');
  assert.equal(stopped, true);
  assert.equal(c.trackAddRequested.values.length, 2);
  c.editable = () => false; stopped = false;
  const note = { id: 'pickup', part: 'drums-4', sectionId: 'second', startBeat: 15 };
  c.model.sections = [{ startBeat: 0, section: { id: 'first', type: 'VERSE1' } },
    { startBeat: 16, section: { id: 'second', type: 'VERSE2' } }];
  c.hitAreaAt = () => ({ note });
  c.onContextMenu(event); c.addTrackAtPoint('chords:global');
  assert.equal(stopped, false);
  assert.equal(c.trackAddRequested.values.length, 2);
  assert.deepEqual(c.contextItems()[0].children.map(item => item.label), ['From Section 2 [VERSE2]', 'From All Sections', 'Track']);
  for (const scope of ['section', 'global', 'track']) {
    c.onContextMenu(event); c.contextAction('remove:' + scope);
  }
  assert.deepEqual(c.noteRemoveRequested.values, ['section', 'global', 'track'].map(scope => ({ note, scope })));
  c.canRemoveTrack = () => false;
  c.onContextMenu(event); c.contextAction('remove:track');
  assert.equal(c.noteRemoveRequested.values.length, 3);
  assert.equal(c.contextItems()[0].children[2].disabled, true);
  c.editable = () => true;
  c.onContextMenu(event); c.contextAction('remove:section');
  assert.equal(c.noteRemoveRequested.values.length, 3);
});

test('group moves preserve spacing at the phrase boundary and commit once', () => {
  const { component: c } = editFixture();
  c.onPointerDown(pointer(300, 20)); c.onPointerMove(pointer(700, 20));
  assert.equal(c.notesChanged.values.length, 0);
  c.onPointerUp(pointer(700, 20));
  const result = c.notesChanged.values[0];
  assert.equal(result.duplicate, false);
  assert.deepEqual(result.notes.map(n => n.startBeat), [24, 26]);
  assert.deepEqual(result.notes.map(n => n.durationBeats), [1, 2]);
  c.onPointerUp(pointer(700, 20));
  assert.equal(c.notesChanged.values.length, 1, 'a repeated release cannot commit again');
});

test('pitch and velocity painting expose previews, commit once and discard cancellation', () => {
  for (const pitch of [true, false]) {
    const { component: c } = editFixture();
    const start = pointer(212.5, 20, { button:1, ctrlKey:pitch, shiftKey:pitch, altKey:!pitch });
    c.onPointerDown(start);
    assert.equal(c.interactionPreview.active, true);
    assert.equal(c.interactionPreview.notes.length, 1);
    assert.equal(c.notesChanged.values.length, 0);
    c.onPointerCancel(start);
    assert.equal(c.interactionPreview.active, false);
    assert.deepEqual(c.interactionPreview.notes, []);
    c.onPointerUp(start);
    assert.equal(c.notesChanged.values.length, 0);
    c.onPointerDown(start);
    c.onPointerUp(start);
    c.onPointerUp(start);
    assert.equal(c.notesChanged.values.length, 1);
    assert.equal(c.interactionPreview.active, false);
  }
});

test('velocity painting respects selection and paints all notes when selection is empty', () => {
  for (const selected of [['a'], []]) {
    const { component: c, notes } = editFixture();
    c.selectedNoteIds = () => selected;
    c.beatAt = event => event.clientX;
    const start = pointer(22.5, 100, { button: 1, altKey: true });
    c.onPointerDown(start);
    assert.deepEqual(c.interactionPreview.notes.map(n => n.id), selected.length ? [] : ['b']);
    c.onPointerMove(pointer(20.5, 100, { button: 1, altKey: true }));
    c.onPointerUp(start);
    assert.equal(c.notesChanged.values.length, 1);
    const changed = c.notesChanged.values[0].notes;
    assert.deepEqual(changed.map(n => n.id).sort(), selected.length ? ['a'] : ['a', 'b']);
    assert.ok(changed.every(n => n.velocity !== notes.find(original => original.id === n.id).velocity));
    assert.deepEqual(notes.map(n => n.velocity), [80, 100], 'painting leaves source notes untouched');
  }
});

test('a second touch cancels an active note preview without committing or adding a note', () => {
  const { component: c } = editFixture();
  const first = pointer(300, 20, { pointerType: 'touch' });
  const second = pointer(350, 20, { pointerType: 'touch', pointerId: 2 });
  c.onPointerDown(first);
  c.onPointerMove(pointer(325, 20, { pointerType: 'touch' }));
  assert.equal(c.interactionPreview.active, true);
  c.onPointerDown(second);
  assert.equal(c.interactionPreview.active, false);
  assert.deepEqual(c.interactionPreview.notes, []);
  c.onPointerUp(second);
  c.onPointerUp(first);
  assert.deepEqual(c.notesChanged.values, []);
  assert.deepEqual(c.noteChanged.values, []);
  assert.deepEqual(c.noteAdded.values, []);
});

test('Ctrl drag duplicates selected notes without altering the originals', () => {
  const { component: c, notes } = editFixture();
  c.onPointerDown(pointer(300, 20, { ctrlKey: true }));
  c.onPointerMove(pointer(325, 20)); c.onPointerUp(pointer(325, 20));
  assert.equal(c.notesChanged.values[0].duplicate, true);
  assert.deepEqual(c.notesChanged.values[0].notes.map(n => n.startBeat), [21, 23]);
  assert.deepEqual(notes.map(n => n.startBeat), [20, 22]);
});

test('Shift move bypasses the grid and locks pitch; cancellation publishes no edit', () => {
  const { component: c } = editFixture();
  c.onPointerDown(pointer(300, 20, { shiftKey: true }));
  assert.deepEqual(c.seekRequested.values, [], 'Shift press on a note starts its existing edit gesture');
  c.onPointerMove(pointer(303, 40, { shiftKey: true }));
  assert.ok(Math.abs(c.drag.current.startBeat - 20.12) < 1e-10);
  assert.equal(c.drag.current.midi, 48);
  c.onPointerCancel(); assert.equal(c.notesChanged.values.length, 0);
});

test('Alt left drag adjusts selection velocity within MIDI bounds without changing timing', () => {
  const { component: c } = editFixture();
  c.onPointerDown(pointer(300, 20, { altKey:true }));
  c.onPointerMove(pointer(300, -100, { altKey:true }));
  c.onPointerUp(pointer(300, -100, { altKey:true }));
  assert.deepEqual(c.notesChanged.values[0].notes.map(n => n.velocity), [107, 127]);
  assert.deepEqual(c.notesChanged.values[0].notes.map(n => n.startBeat), [20, 22]);
});

test('velocity bar scaling uses selected note onsets and commits one batch per drag', () => {
  const { component: c, canvas, notes: [first, later] } = editFixture();
  c.velocityVisible = () => true;
  c.harmonicHeight = c.scoreHeight;
  const middle = { ...first, id: 'middle', startBeat: 21, durationBeats: 6, velocity: 107 };
  const last = { ...later, startBeat: 24, velocity: 90 };
  const unselected = { ...later, id: 'unselected', startBeat: 26 };
  c.model.notes = [last, middle, unselected, first];
  c.selectedNoteIds = () => [middle.id, first.id, last.id];
  c.hitAreas = c.model.notes.map(note => ({ note, x: c.scoreX(note.startBeat), y: 15, width: 25, height: 10 }));
  const bounds = canvas.getBoundingClientRect();
  const bar = (note, modifiers) => pointer(bounds.left + c.scoreX(note.startBeat) * bounds.width / c.width,
    bounds.top + bounds.height - 5, modifiers);
  const move = (press, dy) => ({ ...press, clientY: press.clientY + dy });
  const velocities = () => c.drag.preview.map(note => note.velocity);

  const fromFirst = bar(first, { shiftKey: true });
  c.onPointerDown(fromFirst);
  c.onPointerMove(move(fromFirst, -10));
  assert.deepEqual(velocities(), [90, 122, 100]);
  c.onPointerMove(move(fromFirst, -100));
  assert.deepEqual(velocities(), [90, 127, 127]);
  assert.deepEqual(c.notesChanged.values, []);
  c.onPointerUp({ ...move(fromFirst, -10), shiftKey: false });
  assert.deepEqual(c.notesChanged.values, [{ notes: [{ ...middle, velocity: 122 }, { ...first, velocity: 100 }], duplicate: false }]);

  const fromMiddle = bar(middle, { shiftKey: true });
  c.onPointerDown(fromMiddle);
  c.onPointerMove(move(fromMiddle, 10));
  assert.deepEqual(velocities(), [70, 87, 60], 'an interior bar uses the ordinary selection drag');
  c.onPointerCancel();

  c.preferences.setShortcut('scaleNoteVelocity', { kind: 'modifier', input: 'held', ctrl: true, shift: false, alt: false });
  const fromLast = bar(last, { ctrlKey: true });
  c.onPointerDown(fromLast);
  c.onPointerMove(move(fromLast, 20));
  assert.deepEqual(velocities(), [50, 97, 80]);
  assert.equal(c.drag.duplicate, false);
  c.onLostPointerCapture(fromLast);
  c.onPointerUp(move(fromLast, 20));
  assert.equal(c.notesChanged.values.length, 1);

  c.laneExpanded = () => true;
  const expandedBar = move(fromLast, -40);
  c.onPointerDown(expandedBar);
  c.onPointerMove(move(expandedBar, 100));
  assert.deepEqual(velocities(), [50, 97, 80], 'the newly reserved area accepts a drag with proportionate sensitivity');
  c.onPointerCancel();
});

test('left edge trims selection starts while retaining each note end', () => {
  const { component: c } = editFixture();
  c.onPointerDown(pointer(296, 20)); c.onPointerMove(pointer(308.5, 20));
  assert.equal(c.timeTooltip().text, "Start 06:1.480 (+00:0.480)");
  c.onPointerUp(pointer(308.5, 20));
  assert.deepEqual(c.notesChanged.values[0].notes.map(n => [n.startBeat, n.durationBeats]), [[20.5, .5], [22.5, 1.5]]);
});

test('right box selects notes; Alt right click requests a grid split', () => {
  const { component: c } = editFixture();
  c.onPointerDown(pointer(290, 15, { button: 2 }));
  c.onPointerMove(pointer(365, 25, { button: 2 }));
  c.onPointerUp(pointer(365, 25, { button: 2 }));
  assert.deepEqual(c.selectionChanged.values[0], ['a', 'b']);
  c.onPointerDown(pointer(300, 20, { button: 2, altKey: true }));
  c.onPointerUp(pointer(300, 20, { button: 2, altKey: true }));
  assert.deepEqual(c.splitRequested.values[0], { id: 'a', beat: 24 });
});

function phraseEditLibrary() {
  const compiled = compileFixtureSource(path.join(__dirname, '../src/app/core/music/phrase-edit.ts'));
  const module = { exports: {} };
  new Function('module', 'exports', compiled)(module, module.exports);
  return module.exports;
}

test('phrase history retains restoration intent, ignores no-op edits and discards a redo branch', () => {
  const { PhraseEditHistory } = phraseEditLibrary();
  const history = new PhraseEditHistory();
  const note = { id: 'a', midi: 60, velocity: 90, startBeat: 0, durationBeats: 1 };
  history.reset({ notes: [note], selection: [], restore: false });
  history.record({ notes: [note], selection: ['a'], restore: false });
  assert.equal(history.canUndo, false);
  history.record({ notes: [{ ...note, midi: 72 }], selection: ['a'], restore: false });
  history.record({ notes: [note], selection: [], restore: true });
  assert.equal(history.undo().notes[0].midi, 72);
  assert.equal(history.redo().restore, true);
  history.undo();
  history.record({ notes: [], selection: [], restore: false });
  assert.equal(history.canRedo, false);
  assert.equal(history.undo().notes[0].midi, 72);
  const initial = history.undo(); initial.notes[0].midi = 0;
  assert.equal(history.redo().notes[0].midi, 72, 'returned snapshots cannot mutate history');
});

test('group pitch and duration changes respect MIDI limits and shortest selected note', () => {
  const { dragPhraseNotes } = phraseEditLibrary();
  const notes = [
    { id: 'a', midi: 2, velocity: 90, startBeat: 0, durationBeats: .5 },
    { id: 'b', midi: 125, velocity: 110, startBeat: 2, durationBeats: 1 },
  ];
  assert.deepEqual(dragPhraseNotes(notes, 'pitch', 0, 12, 0, 0, 4).map(n => n.midi), [4, 127]);
  assert.deepEqual(dragPhraseNotes(notes, 'pitch', 0, -12, 0, 0, 4).map(n => n.midi), [0, 123]);
  const shortened = dragPhraseNotes(notes, 'duration', -10, 0, 0, 0, 4);
  assert.ok(Math.abs(shortened[0].durationBeats - .05) < 1e-10);
  assert.ok(Math.abs(shortened[1].durationBeats - .55) < 1e-10);
});

test('scale snapping stays within MIDI bounds and respects shifted scale pitch classes', () => {
  const { snapMidiToScale } = phraseEditLibrary();
  const cMajor = [0, 2, 4, 5, 7, 9, 11];
  assert.equal(snapMidiToScale(61, cMajor), 60);
  assert.equal(snapMidiToScale(61, [1, 3, 5, 6, 8, 10, 0]), 61);
  assert.equal(snapMidiToScale(61, []), 61);
  assert.equal(snapMidiToScale(0, [11]), 11);
  assert.equal(snapMidiToScale(127, [8]), 116);
});

test('phrase change detection ignores ordering and IDs while detecting musical edits', () => {
  const { phraseNotesEqual } = phraseEditLibrary();
  const notes = [{ id: 'a', midi: 60, velocity: 90, startBeat: 0, durationBeats: 1 },
    { id: 'b', midi: 64, velocity: 90, startBeat: 1, durationBeats: 1 }];
  assert.equal(phraseNotesEqual(notes, [...notes].reverse().map(n => ({ ...n, id: 'different-' + n.id }))), true);
  assert.equal(phraseNotesEqual(notes, notes.map(n => ({ ...n, velocity: 100 }))), false);
  assert.equal(phraseNotesEqual(notes, notes.slice(1)), false);
});

test('scale snapping constrains pitch drags and can be disabled for chromatic edits', () => {
  const { component: c, notes } = editFixture();
  c.scalePitchClasses = () => [0, 2, 4, 5, 7, 9, 11];
  c.model.notes = [notes[0]]; c.selectedNoteIds = () => ['a'];
  c.onPointerDown(pointer(300, 20));
  c.onPointerMove(pointer(300, 20 - c.laneHeight / 2));
  assert.equal(c.drag.current.midi, 48, 'C sharp snaps to C');
  c.snapToScale = () => false;
  c.onPointerMove(pointer(300, 20 - c.laneHeight / 2));
  assert.equal(c.drag.current.midi, 49);
});

test('drag audition follows each snapped cyan preview immediately, including returning to the original pitch', () => {
  const { component: c, notes } = editFixture();
  c.harmonicHeight = 264;
  c.scalePitchClasses = () => [0, 2, 4, 5, 7, 9, 11];
  c.model.notes = [notes[0]];
  c.selectedNoteIds = () => ['a'];
  c.playhead = 0;
  const shapes = [];
  c.dynamicGraphics.roundRect = function(x, y, width, height) { shapes.push({ x, y, width, height }); return this; };
  // Grab below the note center; the canvas is displayed at half its rendering size.
  c.onPointerDown(pointer(300, 22));
  const move = (semitones, expectedPitch, shouldAudition) => {
    const before = c.auditionRequested.values.length;
    c.lastAudition = performance.now(); // Every move happens inside the former throttle window.
    shapes.length = 0;
    c.onPointerMove(pointer(300, 22 - semitones * c.laneHeight / 2));
    assert.equal(c.drag.current.midi, expectedPitch);
    const cyan = shapes.find(shape => shape.height === c.laneHeight * .75);
    assert.ok(cyan);
    const drawnPitch = c.pitchMax + .5 - (cyan.y + cyan.height / 2 + c.verticalOffset) / c.laneHeight;
    assert.equal(drawnPitch, expectedPitch, 'cyan preview uses the snapped pitch');
    assert.equal(c.auditionRequested.values.length, before + Number(shouldAudition));
    const request = c.auditionRequested.values.at(-1);
    assert.equal(request.held, true);
    assert.equal(request.notes[0].midi, expectedPitch, 'audio uses the cyan preview pitch');
  };
  move(1.6, 50, true);
  move(2.2, 50, false);
  move(3.6, 52, true);
  move(0, 48, true);
  move(-1.6, 45, true);
  c.onPointerUp(pointer(300, 30));
  assert.equal(c.auditionRequested.values.at(-1), 'release');
  assert.equal(c.noteChanged.values[0].midi, 45, 'the committed pitch also matches');
});

test('holding a selection starts one audition and capture loss cancels it without an edit', () => {
  const { component: c, notes } = editFixture();
  const press = pointer(300, 20);
  c.onPointerDown(press);
  assert.deepEqual(c.auditionRequested.values, [{ notes, held: true }]);
  c.onPointerMove(pointer(325, 20));
  assert.equal(c.auditionRequested.values.length, 1, 'a horizontal drag keeps the same audition');
  c.onLostPointerCapture(press);
  assert.equal(c.auditionRequested.values.at(-1), 'cancel');
  c.onPointerUp(press);
  assert.deepEqual(c.notesChanged.values, []);
});

test('drum-only editing renders every unselected drum note at visible row-based thickness', () => {
  const { component: c } = fixture();
  c.editable = () => true; c.velocityVisible = () => true;
  c.horizontalOffset = 0; c.horizontalScale = 1;
  const tracks = [82, 60, 40, 36, 35].map((drumPitch, index) => ({ id: 'drum-' + index, color: 'drums', drumPitch }));
  const notes = tracks.flatMap((track, index) => [0, 2, 4].map(beat => ({ id: track.id + '-' + beat, part: track.id,
    color: 'drums', midi: track.drumPitch, velocity: 90, startBeat: beat + index * .125, durationBeats: .125, opacity: 1 })));
  c.model = { tracks, notes, sections: [], totalBeats: 8, selectedTrackId: tracks[3].id, hiddenTrackIds: new Set() };
  const shapes = [];
  c.staticGraphics = { clear() { shapes.length = 0; }, rect() { return this; }, moveTo() { return this; },
    lineTo() { return this; }, fill() { return this; }, stroke() { return this; },
    roundRect(x, y, width, height) { shapes.push({ x, y, width, height }); return this; } };
  c.drawStatic();
  assert.ok(c.harmonicHeight > 0, 'space above the drums remains available');
  assert.equal(c.gutterRows().filter(row => row.drum).length, 5);
  assert.equal(shapes.length, notes.length, 'all drum tracks draw before any selection or click');
  assert.ok(shapes.every(shape => Math.abs(shape.height - c.drumHeight / tracks.length * .75) < 1e-9), 'notes fill 75% of their drum row');
  assert.equal(c.hitAreas.length, notes.length, 'all rendered drum notes remain editable');
  c.model.selectedTrackId = tracks[0].id; c.drawStatic();
  assert.ok(shapes.every(shape => Math.abs(shape.height - c.drumHeight / tracks.length * .75) < 1e-9), 'changing active tracks preserves row-based note height');
  for (const editable of [false, true]) {
    c.editable = () => editable;
    for (const height of [180, 600, 1000]) {
      c.height = height;
      c.model.tracks = tracks;
      c.drawStatic();
      const drumRows = c.gutterRows().filter(row => row.drum);
      assert.ok(drumRows.every(row => row.height <= 14), 'drums remain compact');
      assert.equal(drumRows.at(-1).y + drumRows.at(-1).height, c.scoreHeight, 'drums sit above velocity at the bottom');
      c.model.tracks = [...tracks, { id: 'bass', color: 'bass' }];
      c.drawStatic();
      assert.deepEqual(c.gutterRows().filter(row => row.drum), drumRows, 'drum layout matches a score with other roles');
    }
  }
});

test('note fills follow velocity while outlines retain selection and editor opacity', () => {
  const { component: c } = fixture();
  c.horizontalOffset = 0; c.horizontalScale = 1;
  c.model = { tracks: [{ id: 'selected', color: 'drums', drumPitch: 36 }, { id: 'other', color: 'drums', drumPitch: 38 }],
    notes: ['selected', 'other'].flatMap(part => [0, 127].map((velocity, index) => ({ id: part + index,
      part, color: 'drums', midi: part === 'selected' ? 36 : 38, velocity, startBeat: 4 + index * 4,
      durationBeats: 1, opacity: .5 + velocity / 127 * .5 }))),
    sections: [], totalBeats: 16, selectedTrackId: 'selected', hiddenTrackIds: new Set() };
  const notes = [], glow = [], outlines = [];
  let shape;
  c.staticGraphics = { clear() { notes.length = 0; glow.length = 0; outlines.length = 0; },
    rect(x, y, width, height) { shape = { type: 'rect', x, width }; return this; },
    roundRect() { shape = { type: 'note' }; return this; },
    moveTo() { return this; }, lineTo() { return this; },
    stroke(style) { if (shape?.type === 'note') outlines.push(style.alpha); return this; },
    fill(style) {
      if (shape?.type === 'note') notes.push(style.alpha);
      else if (shape?.x === c.scoreX(4) - 6 || shape?.x === c.scoreX(8) - 6) glow.push(style.alpha);
      return this;
    } };
  for (const editable of [false, true]) {
    c.editable = () => editable;
    c.model.notes = c.model.notes.map(note => ({ ...note,
      opacity: editable ? .5 + note.velocity / 127 * .5 : .4 + note.velocity / 127 * .6 }));
    c.drawStatic();
    assert.deepEqual(notes, [.15, .8, .15, .8]);
    assert.deepEqual(outlines, editable ? [.5, 1, .3, .3] : [.4, 1, .3, .8]);
    assert.equal(glow.length, 2);
    assert.equal(glow[0], glow[1], 'both velocities keep the same selected-track glow');
  }
  c.editable = () => false;
  c.preferences.scoreOutlineOtherTracks = () => true;
  c.drawStatic();
  assert.deepEqual(notes, [.15, .8], 'non-selected notes remain outline-only');
  assert.deepEqual(outlines, [.5, 1, .3, .8]);
});

test('selected track glow fades outward over 5px and stays centered in short and tall score canvases', () => {
  const { component: c } = fixture();
  c.horizontalOffset = 0; c.horizontalScale = 1;
  c.model = { tracks: [{ id: 'bass', color: 'bass' }],
    notes: [12, 48, 96].map((midi, index) => ({ id: String(index), part: 'bass', color: 'bass',
      midi, velocity: 90, startBeat: 4 + index * 4, durationBeats: 1, opacity: 1 })),
    sections: [], totalBeats: 16, selectedTrackId: 'bass', hiddenTrackIds: new Set() };
  const rectangles = [], notes = [];
  c.staticGraphics = { clear() { rectangles.length = 0; notes.length = 0; },
    rect(x, y, width, height) { rectangles.push({ x, y, width, height }); return this; },
    roundRect(x, y, width, height) { notes.push({ x, y, width, height }); return this; },
    moveTo() { return this; }, lineTo() { return this; },
    fill(style) { if (rectangles.length) rectangles.at(-1).alpha = style.alpha; return this; }, stroke() { return this; } };
  for (const height of [50, 100, 600]) {
    c.height = height; c.drawStatic();
    const note = notes.find(shape => shape.x === c.scoreX(8));
    assert.ok(Math.abs(note.height - c.laneHeight * .75) < 1e-9, 'notes fill 75% of their pitch row');
    let previousAlpha = 0;
    for (let radius = 5; radius >= 1; radius--) {
      const glow = rectangles.find(shape => shape.x === note.x - radius && shape.width === note.width + radius * 2);
      assert.ok(glow, 'selected track has a glow at radius ' + radius);
      assert.ok(Math.abs(glow.y + glow.height / 2 - note.y - note.height / 2) < 1e-9,
        'glow stays centered at canvas height ' + height);
      assert.ok(Math.abs(glow.height - note.height - radius * 2) < 1e-9, 'glow keeps equal padding around the note');
      assert.ok(glow.alpha > previousAlpha, 'glow layers become stronger toward the note');
      previousAlpha = glow.alpha;
    }
  }
});

test('opening and resizing a phrase editor keeps its full pitch range visible', () => {
  const { component: c } = fixture();
  c.editable = () => true; c.velocityVisible = () => true;
  c.pendingEditPitchFocus = true;
  c.model = { tracks: [{ id: 'bass', color: 'bass' }],
    notes: [36, 48, 60].map((midi, index) => ({ id: String(index), part: 'bass', color: 'bass',
      midi, velocity: 90, startBeat: 20 + index, durationBeats: 1, opacity: 1 })),
    sections: [], totalBeats: 64, selectedTrackId: 'bass', hiddenTrackIds: new Set() };
  c.staticGraphics = { clear() {}, rect() { return this; }, moveTo() { return this; }, lineTo() { return this; },
    fill() { return this; }, stroke() { return this; }, roundRect() { return this; } };
  let hostHeight = 300;
  c.rendererHost = () => ({ nativeElement: { clientWidth: 800, get clientHeight() { return hostHeight; } } });
  c.app.renderer = { resize() {} };
  const phrase = c.model.notes;
  c.notesReady = () => false;
  c.model.notes = [];
  c.drawStatic();
  assert.equal(c.pendingEditPitchFocus, true, 'an unloaded draft must not consume the initial pitch fit');
  c.model.notes = phrase;
  c.notesReady = () => true;
  c.drawStatic();
  assert.equal(c.pendingEditPitchFocus, false, 'the loaded draft consumes the initial pitch fit once');
  for (const height of [190, 440, 300]) {
    hostHeight = height;
    c.resizeRenderer();
    const pitches = c.gutterRows().map(row => row.midi);
    assert.ok(pitches.includes(62) && pitches.includes(34), 'the padded phrase range stays visible at height ' + height);
    assert.equal(c.hitAreas.length, 3, 'all phrase notes remain visible');
  }
});

test('Alt-wheel reveals pitches outside the fitted phrase and allows adding notes there', () => {
  const { component: c } = fixture();
  c.velocityVisible = () => true;
  c.editable = () => true; c.snapToScale = () => false;
  c.pendingEditPitchFocus = true;
  c.model = { tracks: [{ id: 'bass', color: 'bass' }, { id: 'drum', color: 'drums', drumPitch: 36 }],
    notes: [{ id: 'a', part: 'bass', color: 'bass', midi: 48, velocity: 90, startBeat: 20, durationBeats: 1, opacity: 1 }],
    sections: [], totalBeats: 64, selectedTrackId: 'bass', hiddenTrackIds: new Set() };
  c.staticGraphics = { clear() {}, rect() { return this; }, moveTo() { return this; }, lineTo() { return this; },
    fill() { return this; }, stroke() { return this; }, roundRect() { return this; } };
  c.drawStatic();
  const fittedNote = c.hitAreas.find(area => area.note.id === 'a');
  assert.ok(Math.abs(fittedNote.y + fittedNote.height / 2 - c.harmonicHeight / 2) < 1e-10,
    'a single note is centered above the pinned drum rows');
  const cursorY = c.harmonicHeight / 2;
  const anchor = c.pitchMax - (c.verticalOffset + cursorY) / c.laneHeight;
  const wheel = { preventDefault() {}, stopPropagation() {}, altKey: true, deltaMode: 0,
    deltaX: 0, deltaY: Math.log(2) / .002, clientX: 200, clientY: 10 + cursorY / 2 };
  c.onCanvasWheel(wheel);
  assert.ok(Math.abs(c.laneHeight - 15) < 1e-10, 'zooming out halves the capped 30px rows');
  assert.ok(Math.abs(c.pitchMax - (c.verticalOffset + cursorY) / c.laneHeight - anchor) < 1e-10,
    'the pitch under the cursor stays anchored even with pinned drum rows');
  const higher = c.gutterRows().find(row => !row.drum && row.midi > 50);
  const lower = c.gutterRows().find(row => !row.drum && row.midi < 46);
  assert.ok(higher && lower, 'zooming out exposes pitches on both sides of the phrase');
  const placement = pointer(300, 10 + (higher.y + higher.height / 2) / 2, { ctrlKey: true });
  c.onPointerDown(placement);
  c.onPointerUp(placement);
  assert.deepEqual(c.noteAdded.values, [{ midi: higher.midi, startBeat: 24, durationBeats: 0.5 }]);
  c.drawStatic();
  assert.ok(c.gutterRows().some(row => row.midi === higher.midi), 'redrawing keeps the expanded pitch viewport');
  c.onCanvasWheel({ ...wheel, deltaY: 10000 });
  assert.equal(c.verticalScale, 1);
  assert.equal(c.verticalOffset, 0);
  assert.deepEqual(c.gutterRows().filter(row => !row.drum).map(row => row.midi),
    Array.from({ length: 128 }, (_, i) => 127 - i));
  c.onCanvasWheel({ ...wheel, deltaY: -10000 });
  assert.equal(c.laneHeight, 30);
});

test('phrase auto-fit centers its min/max pitches when row height is capped', () => {
  const { component: c } = fixture();
  c.height = 600; c.editable = () => true; c.velocityVisible = () => true;
  c.pendingEditPitchFocus = true;
  c.model = { tracks: [{ id: 'bass', color: 'bass' }],
    notes: [48, 52, 52].map((midi, index) => ({ id: String(index), part: 'bass', color: 'bass',
      midi, velocity: 90, startBeat: 20 + index, durationBeats: 1, opacity: 1 })),
    sections: [], totalBeats: 64, selectedTrackId: 'bass', hiddenTrackIds: new Set() };
  c.staticGraphics = { clear() {}, rect() { return this; }, moveTo() { return this; }, lineTo() { return this; },
    fill() { return this; }, stroke() { return this; }, roundRect() { return this; } };
  c.drawStatic();
  assert.equal(c.laneHeight, 30);
  const centers = c.hitAreas.map(area => area.y + area.height / 2);
  assert.equal(centers.length, 3);
  assert.ok(Math.abs((Math.min(...centers) + Math.max(...centers)) / 2 - c.harmonicHeight / 2) < 1e-10,
    'center uses the pitch bounds, regardless of how many notes share a pitch');
});

test('pitch rows cap at 30px during fitting, repeated zooming and resizing in overview and edit mode', () => {
  const { component: c } = fixture();
  c.model = { tracks: [{ id: 'bass', color: 'bass' }],
    notes: [{ id: 'a', part: 'bass', color: 'bass', midi: 60, velocity: 90, startBeat: 20, durationBeats: 1, opacity: 1 }],
    sections: [], totalBeats: 64, selectedTrackId: 'bass', hiddenTrackIds: new Set() };
  c.staticGraphics = { clear() {}, rect() { return this; }, moveTo() { return this; }, lineTo() { return this; },
    fill() { return this; }, stroke() { return this; }, roundRect() { return this; } };
  const wheel = { preventDefault() {}, stopPropagation() {}, altKey: true, deltaMode: 0,
    deltaX: 0, deltaY: -10000, clientX: 200, clientY: 60 };
  for (const editable of [false, true]) {
    c.editable = () => editable;
    c.height = 600; c.verticalScale = 1; c.pendingEditPitchFocus = editable;
    c.drawStatic();
    assert.equal(c.laneHeight, 30, 'initial phrase fit respects the cap');
    c.onCanvasWheel(wheel);
    const offset = c.verticalOffset;
    c.onCanvasWheel(wheel);
    assert.equal(c.laneHeight, 30);
    assert.equal(c.verticalOffset, offset, 'zooming at the cap does not move the viewport');
    c.height = 1000; c.drawStatic(true);
    assert.ok(c.laneHeight <= 30, 'growing the canvas cannot exceed the cap');
    assert.ok(c.gutterRows().every(row => row.height <= 30));
    assert.equal(c.contentHeight, c.laneHeight * (c.pitchMax - c.pitchMin + 1), 'scroll range follows capped rows');
    c.onCanvasWheel({ ...wheel, deltaY: 10000 });
    assert.equal(c.verticalScale, 1, 'zooming out still reaches the full pitch range');
  }
});

test('remapped phrase seek uses the configured mouse combination and leaves the draft untouched', () => {
  const { component: c } = fixture();
  c.editable = () => true;
  c.model.notes = [];
  c.preferences.setShortcut('seek', { kind: 'mouse', input: '1', ctrl: false, shift: true, alt: true });
  const event = { button: 1, shiftKey: true, altKey: true, clientX: 300, clientY: 20, pointerId: 1,
    preventDefault() {}, stopPropagation() {} };
  c.onPointerDown(event);
  assert.equal(c.seekRequested.values.length, 1);
  assert.deepEqual(c.noteAdded.values, []);
  assert.deepEqual(c.selectionChanged.values, []);
  assert.equal(c.drag, null);
  c.onPointerDown({ ...event, altKey: false });
  assert.equal(c.seekRequested.values.length, 1, 'a partial modifier combination cannot seek');
});

test('musical time carries ticks and formats signed differences', () => {
  const { musicalTime, elapsedTime } = loadHelper(path.resolve(__dirname, '../src/app/core/ui/musical-time.ts'));
  assert.equal(musicalTime(0), '01:1.000');
  assert.equal(musicalTime(3.9999), '02:1.000');
  assert.equal(musicalTime(1/3), '01:1.320');
  assert.equal(musicalTime(-5.5, true), '-01:1.480');
  assert.equal(musicalTime(0, true), '+00:0.000');
  assert.equal(elapsedTime(59.9999), '01:00.000');
});

 test('duplicate drum instruments keep separate track rows in overview and phrase editing', () => {
  const { component: c } = fixture();
  c.horizontalOffset = 0; c.horizontalScale = 1;
  c.staticGraphics = { clear() {}, rect() { return this; }, moveTo() { return this; }, lineTo() { return this; }, fill() { return this; }, stroke() { return this; }, roundRect() { return this; } };
  const tracks = [2, 5, 8].map(trackOrder => ({ id: 'drum-' + trackOrder, color: 'drums', drumPitch: 54, trackOrder }));
  const notes = tracks.map(track => ({ id: track.id, part: track.id, color: 'drums', midi: 54, velocity: 90, startBeat: 1, durationBeats: 1, opacity: 1 }));
  c.model = { tracks, notes, sections: [], totalBeats: 8, selectedTrackId: tracks[0].id, hiddenTrackIds: new Set() };
  for (const editable of [false, true]) {
    c.editable = () => editable;
    c.drawStatic();
    assert.equal(c.gutterRows().filter(row => row.drum).length, 3);
    assert.ok(c.gutterRows().filter(row => row.drum).every(row => row.tooltip.includes('54')));
    assert.equal(new Set(c.hitAreas.map(area => area.y)).size, 3);
    assert.deepEqual(c.gutterRows().filter(row => row.drum).map(row => row.label), ['TAMBOURINE[8]', 'TAMBOURINE[5]', 'TAMBOURINE[2]']);
  }
 });

 test('native vertical scroll range matches canvas overflow at fractional heights with pinned drum and velocity rows', () => {
  const { component: c } = fixture();
  c.height = 300.6;
  c.drumHeight = 70;
  c.harmonicHeight = c.height - c.drumHeight;
  c.pitchMin = 48; c.pitchMax = 72;
  const scroll = { clientHeight: 301, scrollTop: 0, style: {}, getBoundingClientRect: () => ({ height: 300.6 }) }, content = { style: {} };
  c.verticalScroll = () => ({ nativeElement: scroll });
  c.verticalContent = () => ({ nativeElement: content });
  for (const velocity of [false, true]) {
    c.velocityVisible = () => velocity;
    c.harmonicHeight = c.scoreHeight - c.drumHeight;
    c.verticalScale = 1;
    c.updateViewport();
    assert.equal(Number.parseFloat(content.style.height), 300, 'fitted content stays within the fractional viewport');
    assert.equal(scroll.style.overflowY, 'hidden');
    c.verticalScale = 2;
    c.verticalOffset = 10000;
    c.updateViewport();
    const nativeRange = Number.parseFloat(content.style.height) - scroll.getBoundingClientRect().height;
    assert.ok(Math.abs(nativeRange - c.verticalOffset) < 1e-6, 'scrollbar reaches the same bottom as the canvas clamp');
    assert.ok(nativeRange > 0, 'zoomed harmonic rows remain scrollable');
  }
 });

test('placement hover and click share snapped or free coordinates and never edit on hover', () => {
  const { component: c } = fixture();
  c.editable = () => true;
  c.model.notes = [];
  c.model.timelineStartBeat = -4;
  const event = pointer(303, 20, { ctrlKey: true });
  c.onPointerMove(event);
  assert.equal(c.placementPreview.startBeat, 20);
  assert.deepEqual(c.noteAdded.values, []);
  const snapped = c.placementPreview;
  c.onPointerDown(event);
  c.onPointerUp(event);
  assert.deepEqual(c.noteAdded.values, [{ ...snapped, durationBeats: 0.5 }]);
  c.onPointerMove(pointer(303, 20, { shiftKey: true }));
  assert.ok(Math.abs(c.placementPreview.startBeat - 20.12) < 1e-10);
  const free = c.placementPreview;
  const freeClick = pointer(303, 20, { shiftKey: true });
  c.onPointerDown(freeClick);
  c.onPointerUp(freeClick);
  assert.deepEqual(c.noteAdded.values, [snapped, free].map(position => ({ ...position, durationBeats: 0.5 })));
  c.onPointerMove(freeClick);
  c.onModifiersChanged({ active: true, ctrlKey: false, shiftKey: false });
  assert.equal(c.placementPreview, null);
  c.onModifiersChanged({ active: true, ctrlKey: true });
  assert.deepEqual(c.placementPreview, snapped, 'modifier press updates a stationary pointer');
  c.onPointerLeave();
  assert.equal(c.placementPreview, null);
  c.onPointerMove(pointer(303, 20, { ctrlKey: true, shiftKey: true }));
  assert.equal(c.placementPreview, null, 'drawing gesture does not preview note insertion');
  c.onPointerDown(pointer(303, 20, { ctrlKey: true, shiftKey: true }));
  assert.equal(c.shape, null);
  c.onPointerDown(pointer(303, 20, { button: 1, ctrlKey:true, shiftKey:true }));
  assert.equal(c.shape.mode, 'pitch');
  assert.equal(c.noteAdded.values.length, 2);
});

test('placement drag previews a new length, follows the configured grid bypass and adds once', () => {
  const { component: c, canvas } = fixture();
  c.editable = () => true;
  c.editBounds = () => ({ startBeat: 16, endBeat: 25.1 });
  c.preferences.setShortcut('freeGrid', { kind: 'modifier', input: 'held', ctrl: false, shift: false, alt: true });
  const press = pointer(300, 20, { ctrlKey: true, isTrusted: true });
  const captured = [];
  canvas.setPointerCapture = id => captured.push(id);
  c.onPointerDown(press);
  assert.deepEqual(captured, [press.pointerId]);
  assert.equal(c.placementDrag.durationBeats, 0.5);
  const position = c.placementDrag.position;
  assert.deepEqual(c.auditionRequested.values, [{ placement: position }]);
  const left = pointer(294, 80);
  c.onPointerMove(left);
  assert.equal(c.placementDrag.durationBeats, 0.25, 'dragging left shortens the note');
  const right = pointer(311, 100, { shiftKey: true });
  c.onPointerMove(right);
  assert.equal(c.placementDrag.durationBeats, 1, 'dragging right lengthens the note and snaps to the grid');
  c.onModifiersChanged({ active: true, altKey: true });
  assert.equal(c.placementDrag.durationBeats, 0.94, 'remapped bypass updates the preview with the pointer held still');
  const finish = pointer(500, 140);
  c.onPointerMove(finish);
  assert.equal(c.placementDrag.durationBeats, 1, 'snapped length stays within the edit bounds');
  assert.deepEqual(c.noteAdded.values, []);
  assert.deepEqual(c.auditionRequested.values, [{ placement: position }], 'resizing sustains the initial audition');
  c.onPointerUp({ ...finish, altKey: true });
  c.onPointerUp(finish);
  assert.deepEqual(c.noteAdded.values, [{ ...position, startBeat: 24, durationBeats: 25.1 - 24 }]);
  assert.deepEqual(c.noteChanged.values, []);
  assert.deepEqual(c.auditionRequested.values, [{ placement: position }, 'release']);
});

test('cancelled placement drags leave the draft and selection untouched', () => {
  const { component: c } = fixture();
  c.editable = () => true;
  const press = pointer(300, 20, { ctrlKey: true });
  for (const cancel of [c.onPointerCancel, c.onLostPointerCapture]) {
    c.onPointerDown(press);
    const position = c.placementDrag.position;
    c.onPointerMove(pointer(320, 20));
    cancel(press);
    c.onPointerUp(press);
    assert.equal(c.placementDrag, null);
    assert.deepEqual(c.noteAdded.values, []);
    assert.deepEqual(c.selectionChanged.values, []);
    assert.deepEqual(c.auditionRequested.values.slice(-2), [{ placement: position }, 'cancel']);
  }
});

test('duplication keeps pitch and time locks independent throughout the drag', () => {
  const { component:c, notes } = editFixture();
  c.onPointerDown(pointer(300,20,{ctrlKey:true}));
  assert.equal(c.drag.duplicate,true);
  c.onPointerMove(pointer(303,40,{ctrlKey:true}));
  assert.equal(c.drag.current.startBeat,20); assert.equal(c.drag.current.midi,48);
  c.onModifiersChanged({active:true});
  assert.notEqual(c.drag.current.midi,48); assert.equal(c.drag.current.startBeat,20);
  c.onModifiersChanged({active:true,shiftKey:true});
  assert.notEqual(c.drag.current.midi,48,'grid bypass does not retain pitch');
  assert.ok(Math.abs(c.drag.current.startBeat-20.12)<1e-10);
  c.onModifiersChanged({active:true,ctrlKey:true,shiftKey:true});
  assert.equal(c.drag.current.midi,48); assert.ok(Math.abs(c.drag.current.startBeat-20.12)<1e-10);
  c.onModifiersChanged({active:true,metaKey:true});
  assert.equal(c.drag.current.midi,48); assert.equal(c.drag.current.startBeat,20);
  c.preferences.setShortcut('freeGrid',{kind:'modifier',input:'held',ctrl:false,shift:false,alt:true});
  c.onPointerMove(pointer(303,40,{altKey:true}));
  assert.ok(Math.abs(c.drag.current.startBeat-20.12)<1e-10); assert.notEqual(c.drag.current.midi,48);
  c.onPointerUp(pointer(303,40,{altKey:true})); c.onPointerUp(pointer(303,40));
  assert.equal(c.notesChanged.values.length,1); assert.equal(c.notesChanged.values[0].duplicate,true);
  assert.deepEqual(notes.map(n=>[n.midi,n.startBeat]),[[48,20],[52,22]]);
});

test('soloed narrow overview fills the piano gutter and grid while centering notes at every height', () => {
  const { component: c } = fixture();
  c.horizontalOffset = 0; c.horizontalScale = 1;
  c.editable = () => false;
  c.staticGraphics = { clear() {}, rect() { return this; }, moveTo() { return this; }, lineTo() { return this; },
    fill() { return this; }, stroke() { return this; }, roundRect() { return this; } };
  for (const height of [200, 600, 1000]) for (const pitches of [[60], [60, 62]]) for (const drums of [false, true]) {
    c.height = height; c.verticalScale = 1; c.verticalOffset = 0;
    c.model = { tracks: [{ id: 'bass', color: 'bass' }, { id: 'hidden', color: 'melody' },
        ...(drums ? [{ id: 'drum', color: 'drums', drumPitch: 36 }] : [])],
      notes: [...pitches.map((midi, i) => ({ id: String(i), part: 'bass', color: 'bass', midi, velocity: 90,
        startBeat: i, durationBeats: 1, opacity: 1 })),
        { id: 'hidden', part: 'hidden', color: 'melody', midi: 100, velocity: 90, startBeat: 0, durationBeats: 1, opacity: 1 }],
      sections: [], totalBeats: 16, selectedTrackId: 'bass', hiddenTrackIds: new Set(['hidden']) };
    c.drawStatic();
    const rows = c.gutterRows().filter(row => !row.drum);
    assert.equal(rows[0].y, 0);
    assert.ok(Math.abs(rows.at(-1).y + rows.at(-1).height - c.harmonicHeight) < 1e-8, 'piano keys fill the harmonic height');
    for (let i = 1; i < rows.length; i++) assert.ok(Math.abs(rows[i].y - rows[i-1].y - rows[i-1].height) < 1e-8, 'no gaps between pitch rows');
    assert.ok(c.laneHeight <= 30);
    assert.equal(c.hitAreas.length, pitches.length, 'the centered notes are inside the visible time window');
    const centers = c.hitAreas.map(area => area.y + area.height / 2);
    assert.ok(Math.abs((Math.min(...centers) + Math.max(...centers)) / 2 - c.harmonicHeight / 2) <= c.laneHeight / 2 + 1e-8,
      'visible notes center within half a pitch row');
  }
});

test('overview fitting stays inside MIDI limits and retains wide phrase ranges', () => {
  const { overviewPitchRange } = scoreHelper('score-geometry');
  for (const [min, max] of [[0,0],[127,127],[0,127],[36,96]]) {
    const range = overviewPitchRange(min, max, 600);
    assert.ok(range.pitchMin >= 0 && range.pitchMax <= 127);
    assert.ok(range.pitchMin <= min && range.pitchMax >= max);
    assert.ok(range.pitchMax - range.pitchMin + 1 >= 20);
  }
});
test('triangle geometry tapers to the right center and leaves phrase notes rounded', () => {
  const { component: c } = fixture();
  const calls = [];
  const graphics = {};
  for (const method of ['moveTo', 'lineTo', 'closePath', 'roundRect']) {
    graphics[method] = (...args) => { calls.push([method, ...args]); return graphics; };
  }
  c.preferences.scoreNoteShape = () => 'triangle';
  c.noteShape(graphics, 10, 20, 40, 12, 3);
  assert.deepEqual(calls, [['moveTo', 10, 20], ['lineTo', 50, 26], ['lineTo', 10, 32], ['closePath']]);
  calls.length = 0;
  c.editable = () => true;
  c.noteShape(graphics, 10, 20, 40, 12, 3);
  assert.deepEqual(calls, [['roundRect', 10, 20, 40, 12, 3]]);
});

test('score glides dim notes at onset and bend pointed notes and their hit targets at both ends', () => {
  const { Graphics } = require('pixi.js');
  const { hitAreaAt } = scoreHelper('score-hit-testing');
  const { component: c } = fixture();
  c.staticGraphics = new Graphics();
  c.dynamicGraphics = new Graphics();
  c.horizontalOffset = 0;
  c.horizontalScale = 1;
  c.playhead = 25;
  const note = { id: 'bent', part: 'bass', color: 'bass', midi: 60, instrumentProgram: 48,
    startBeat: 2, durationBeats: 2, velocity: 100, opacity: 0.4 + 100 / 127 * 0.6 };
  c.model = { notes: [note], tracks: [{ id: 'bass', color: 'bass' }], sections: [],
    totalBeats: 8, selectedTrackId: 'bass', hiddenTrackIds: new Set() };
  const segment = (startBeat, endBeat, startValue, endValue) => ({ startBeat, endBeat, startValue, endValue });
  const byTrack = new Map([['bass', {
    pitch: [segment(0, 2, -1, -1), segment(2, 4, 0.75, 1.5), segment(4, 8, -2, 0)],
    volume: [segment(0, 2, 1, 1), segment(2, 4, 0.25, 0.75)],
  }]]);
  c.trackGlides = () => byTrack;
  for (const mode of ['triangle', 'instrument-log', 'classic', 'instrument']) {
    c.preferences.scoreNoteShape = () => mode;
    c.drawStatic();
    const [fill, stroke] = c.staticGraphics.context.instructions.slice(-2);
    assert.equal(fill.data.style.alpha, 0.15 + 25 / 127 * 0.65);
    assert.ok(Math.abs(stroke.data.style.alpha - (0.4 + 25 / 127 * 0.6)) < 1e-12);
    const [area] = c.hitAreas;
    const { x, y, width, height } = area.visualBounds;
    const pointed = mode === 'triangle' || mode === 'instrument-log';
    const writtenPitchY = (c.pitchMax - note.midi + 0.5) * c.laneHeight - c.verticalOffset;
    assert.equal(y + height / 2, writtenPitchY - (pointed ? 0.75 * c.laneHeight : 0));
    assert.equal(area.tipOffset, pointed ? -0.75 * c.laneHeight : 0);
    assert.equal(c.dynamicGraphics.context.instructions.at(-1).data.style.alpha, 0.4 * area.glideBrightness);
    if (!pointed) continue;
    const tipX = x + width, tipY = y + height / 2 + area.tipOffset;
    const [polygon] = stroke.data.path.shapePath.shapePrimitives;
    const pointIndex = polygon.shape.points.findIndex((point, index) => index % 2 === 0 && point === tipX);
    assert.equal(polygon.shape.points[pointIndex + 1], tipY);
    const geometry = { width: c.width, height: c.height, scoreHeight: c.scoreHeight, harmonicHeight: c.harmonicHeight,
      drumHeight: c.drumHeight, trackCount: 1, editable: false, areas: c.hitAreas, columnCount: c.hitColumnCount,
      buckets: c.hitAreaBuckets };
    assert.equal(hitAreaAt({ x: tipX, y: tipY }, geometry), area);
    assert.equal(hitAreaAt({ x, y: y + height / 2 }, geometry), area);
    assert.equal(hitAreaAt({ x, y: writtenPitchY }, geometry), undefined);
    assert.equal(hitAreaAt({ x: tipX, y: y + height / 2 }, geometry), undefined);
  }
  c.preferences.scoreNoteShape = () => 'triangle';
  byTrack.set('bass', { pitch: [segment(3, 4, -1, -2)], volume: [] });
  c.drawStatic();
  assert.equal(c.hitAreas[0].tipOffset, 2 * c.laneHeight);
  assert.equal(c.hitAreas[0].glideBrightness, 1);
  const originalY = c.hitAreas[0].visualBounds.y;
  byTrack.set('bass', { pitch: [segment(2, 4, 1, 1)], volume: [] });
  c.drawStatic();
  assert.equal(c.hitAreas[0].tipOffset, 0, 'constant bend shifts the whole note');
  assert.equal(c.hitAreas[0].visualBounds.y, originalY - c.laneHeight);
  assert.equal(note.velocity, 100);
  assert.equal(note.midi, 60);
  c.staticGraphics.destroy();
  c.dynamicGraphics.destroy();
});

const mouseBinding = (button, shift = false) => ({ kind: 'mouse', input: String(button), ctrl: false, shift, alt: false });
test('snapped and free placement customize modifiers on fixed left mouse', () => {
  const { component: c } = fixture();
  c.editable = () => true; c.model.notes = []; c.model.timelineStartBeat = -4; c.preferences.setShortcut('seek', null);
  c.preferences.setShortcut('addNote', mouseBinding(4, true));
  c.preferences.setShortcut('addNoteFree', mouseBinding(3));
  c.onPointerMove(pointer(303, 20));
  assert.ok(Math.abs(c.placementPreview.startBeat - 20.12) < 1e-10);
  c.onPointerDown(pointer(303, 20, { button: 0 }));
  c.onPointerUp(pointer(303, 20, { button: 0 }));
  assert.ok(Math.abs(c.noteAdded.values[0].startBeat - 20.12) < 1e-10);
  c.onPointerDown(pointer(303, 20, { button: 0, shiftKey: true }));
  c.onPointerUp(pointer(303, 20, { button: 0, shiftKey: true }));
  assert.equal(c.noteAdded.values[1].startBeat, 20);
  c.preferences.setShortcut('addNoteFree', null);
  c.onPointerDown(pointer(303, 20, { button: 3 })); assert.equal(c.noteAdded.values.length, 2);
});
test('left dragging moves and resizes notes independently of start-trim modifier', () => {
  const { component: c } = editFixture();
  c.preferences.setShortcut('seek', null);
  c.preferences.setShortcut('trimStart', null);
  for (const [x, mode] of [[300, 'move'], [296, 'start'], [307, 'duration']]) {
    c.onPointerDown(pointer(x, 20)); assert.equal(c.drag.mode, mode); c.onPointerCancel();
  }
  c.preferences.setShortcut('dragVelocity', null);
  c.preferences.setShortcut('trimStart', { kind:'modifier', input:'held', ctrl:false, shift:false, alt:true });
  c.onPointerDown(pointer(300, 20, { altKey:true })); assert.equal(c.drag.mode, 'start'); c.onPointerCancel();
  c.preferences.setShortcut('trimStart', { kind:'modifier', input:'held', ctrl:true, shift:false, alt:false });
  c.onPointerDown(pointer(300, 20, { ctrlKey:true, shiftKey:true }));
  // The explicit duplicate gesture takes precedence on selected notes.
  assert.equal(c.drag.mode, 'pitch'); c.onPointerCancel();
  c.preferences.setShortcut('duplicateNotes', null);
  c.onPointerDown(pointer(300, 20, { ctrlKey:true })); assert.equal(c.drag.mode, 'start'); c.onPointerCancel();
  c.onPointerDown(pointer(300, 20, { altKey:true })); assert.equal(c.drag.mode, 'move');
});
test('box selection does not delete after the delete gesture is reassigned', () => {
  const { component: c } = editFixture(); c.preferences.setShortcut('deleteNote', { ...mouseBinding(2), alt:true, ctrl:true });
  const right = pointer(300, 20, { button: 2 });
  c.onPointerDown(right); c.onPointerUp(right); assert.deepEqual(c.deleteRequested.values, []);
  const remove = pointer(300, 20, { button:2, altKey:true, ctrlKey:true });
  c.onPointerDown(remove); c.onPointerUp(remove); assert.deepEqual(c.deleteRequested.values, ['a']);
  c.onPointerDown(pointer(290, 15, { button: 2 }));
  c.onPointerMove(pointer(365, 25, { button: 2 })); c.onPointerUp(pointer(365, 25, { button: 2 }));
  assert.deepEqual(c.selectionChanged.values.at(-1), ['a', 'b']);
});
test('duplicate and finish remapping leaves pitch painting and velocity dragging independent', () => {
  const { component: c } = editFixture(); c.preferences.setShortcut('duplicateNotes', mouseBinding(3));
  c.onPointerDown(pointer(300, 20)); assert.equal(c.drag.duplicate, true); c.onPointerCancel();
  c.onPointerDown(pointer(300, 20, { ctrlKey: true, shiftKey: true })); assert.equal(c.drag?.duplicate ?? false, false); c.onPointerCancel();
  c.preferences.setShortcut('applyPhrase', mouseBinding(4));
  c.onPointerDown(pointer(300, 20, { altKey:true })); assert.equal(c.drag.mode, 'velocity'); c.onPointerCancel();
  const empty = pointer(200, 20, { button: 1 });
  c.onPointerDown(empty); c.onPointerUp(empty); c.onAuxClick(empty); assert.deepEqual(c.applyRequested.values, []);
  const finish = pointer(200, 20, { button: 4, stopPropagation() {} });
  c.onPointerDown(finish); c.onPointerUp(finish); c.onAuxClick(finish); assert.equal(c.applyRequested.values.length, 1);
});

test('drag snapping, pitch retention and velocity bars have independent bindings', () => {
  const { component: c } = editFixture();
  c.preferences.setShortcut('retainPitch', null);
  c.onPointerDown(pointer(300, 20, { shiftKey: true }));
  c.onPointerMove(pointer(303, 40, { shiftKey: true }));
  assert.ok(Math.abs(c.drag.current.startBeat - 20.12) < 1e-10);
  assert.notEqual(c.drag.current.midi, 48); c.onPointerCancel();
  c.preferences.setShortcut('freeGrid', null);
  c.preferences.setShortcut('retainPitch', { kind:'modifier', input:'held', ctrl:false, shift:true, alt:false });
  c.onPointerDown(pointer(300, 20, { shiftKey: true }));
  c.onPointerMove(pointer(303, 40, { shiftKey: true }));
  assert.equal(c.drag.current.startBeat, 20); assert.equal(c.drag.current.midi, 48); c.onPointerCancel();
  const hit = c.hitAreas[0];
  c.hitAreaAt = () => hit;
  c.velocityVisible = () => true;
  c.onPointerDown(pointer(300, c.scoreHeight + 10));
  assert.equal(c.drag.mode, 'velocity'); c.onPointerCancel();
  c.preferences.setShortcut('dragVelocity', null);
  c.onPointerDown(pointer(300, c.scoreHeight + 10)); assert.equal(c.drag.mode, 'velocity');
});


test('one remapped grid modifier bypasses snapping for splitting and start trimming', () => {
  const { component: c } = editFixture();
  c.preferences.setShortcut('freeGrid', { kind:'modifier', input:'held', ctrl:true, shift:false, alt:false });
  const split = pointer(303, 20, { button:2, altKey:true, ctrlKey:true });
  c.onPointerDown(split); c.onPointerUp(split);
  assert.ok(Math.abs(c.splitRequested.values.at(-1).beat - 24.12) < 1e-10);
  const snapped = pointer(303, 20, { button:2, altKey:true });
  c.onPointerDown(snapped); c.onPointerUp(snapped);
  assert.equal(c.splitRequested.values.at(-1).beat, 24);
  c.preferences.setShortcut('dragVelocity', null);
  c.preferences.setShortcut('trimStart',{kind:'mouse',input:'0',ctrl:false,shift:false,alt:true});
  c.onPointerDown(pointer(300, 20, { altKey:true, ctrlKey:true }));
  assert.equal(c.drag.mode, 'start');
  c.onPointerMove(pointer(303, 20, { altKey:true, ctrlKey:true }));
  assert.ok(Math.abs(c.drag.current.startBeat - 20.12) < 1e-10);
});


test('drag defaults keep left mouse and select each editing mode without consuming grid bypass', () => {
  for (const [modifiers, mode, duplicate] of [
    [{altKey:true},'velocity',false], [{shiftKey:true,altKey:true},'duration',false],
    [{ctrlKey:true,shiftKey:true},'pitch',false], [{ctrlKey:true,altKey:true},'start',false], [{ctrlKey:true},'move',true],
  ]) {
    const { component:c } = editFixture();
    c.onPointerDown(pointer(300,20,modifiers));
    assert.equal(c.drag.mode,mode); assert.equal(c.drag.duplicate,duplicate);
    c.onPointerMove(pointer(303,20,modifiers));
    if (mode==='duration') assert.equal(c.drag.current.durationBeats,1,'length modifier does not also bypass snapping');
  }
});

test('selection time scaling keeps the opposite edge fixed and commits one batch on release', () => {
  const { component: c, notes } = editFixture();
  const modifiers = { ctrlKey: true, shiftKey: true };
  assert.equal(c.hoverDragZone(c.hitAreas[1], 514, modifiers), 'duration');
  c.onPointerDown(pointer(357, 20, modifiers));
  assert.ok(c.drag.timeScale);
  c.onPointerMove(pointer(407, 40, modifiers));
  const expanded = [
    { ...notes[0], durationBeats: 1.5 },
    { ...notes[1], startBeat: 23, durationBeats: 3 },
  ];
  assert.deepEqual(c.drag.preview, expanded);
  assert.deepEqual(c.notesChanged.values, []);
  c.onPointerMove(pointer(607, 20, modifiers));
  assert.equal(c.drag.current.startBeat + c.drag.current.durationBeats, 28, 'expansion stops at the edit bound');
  c.onPointerUp(pointer(407, 40, modifiers));
  assert.deepEqual(c.notesChanged.values, [{ notes: expanded, duplicate: false }]);

  c.onPointerDown(pointer(296, 20, modifiers));
  c.onPointerMove(pointer(346, 20, modifiers));
  assert.deepEqual(c.drag.preview, [
    { ...notes[0], startBeat: 22, durationBeats: .5 },
    { ...notes[1], startBeat: 23, durationBeats: 1 },
  ]);
  c.onPointerMove(pointer(696, 20, modifiers));
  assert.equal(c.drag.preview[0].durationBeats, .05 / 4);
  assert.ok(c.drag.preview[0].startBeat < c.drag.preview[1].startBeat);
  c.onPointerCancel();
  assert.equal(c.notesChanged.values.length, 1);

  c.onPointerDown(pointer(306, 20, modifiers));
  assert.equal(c.drag.mode, 'pitch', 'the first note tail is inside the selection');
  c.onPointerCancel();
  c.selectedNoteIds = () => ['a'];
  c.onPointerDown(pointer(296, 20, modifiers));
  assert.equal(c.drag.mode, 'pitch', 'a single note retains its pitch gesture');
});

test('scaling compresses short imported notes proportionally', () => {
  const { scalePhraseNotes } = phraseEditLibrary();
  const notes = [
    { id: 'a', startBeat: 0, durationBeats: .01, midi: 48, velocity: 80 },
    { id: 'b', startBeat: 1, durationBeats: 1, midi: 52, velocity: 100 },
  ];
  assert.deepEqual(scalePhraseNotes(notes, 0, 2, 1, 0, 4), [
    { ...notes[0], durationBeats: .005 },
    { ...notes[1], startBeat: .5, durationBeats: .5 },
  ]);
});

test('releasing Shift during selection scaling snaps a stationary edge to grid or nearby onsets', () => {
  const { component: c } = editFixture();
  c.harmonicHeight = 264;
  c.laneHeight = 10;
  const held = { ctrlKey: true, shiftKey: true };
  const end = () => c.drag.current.startBeat + c.drag.current.durationBeats;
  const expectEnd = beat => assert.ok(Math.abs(end() - beat) < 1e-10, `expected edge ${beat}, got ${end()}`);
  const updateModifiers = shiftKey => c.onModifiersChanged({ active: true, ctrlKey: true, shiftKey, altKey: false, metaKey: false });
  c.onPointerDown(pointer(357, 20, held));
  c.onPointerMove(pointer(385, 20, held));
  expectEnd(25.12);
  updateModifiers(false);
  expectEnd(25);

  const beat = 25.1875;
  const x = c.scoreX(beat);
  c.seekOnsets = [
    { id: 'a', x: c.scoreX(25.12), beat: 25.12, midi: 70, drum: false },
    { id: 'far-pitch', x: c.scoreX(25.13), beat: 25.13, midi: 50, drum: false },
    { id: 'nearby', x, beat, midi: 64, drum: false },
  ];
  updateModifiers(true);
  expectEnd(25.12);
  updateModifiers(false);
  expectEnd(beat);
  c.onPointerUp(pointer(385, 20));
  assert.equal(c.notesChanged.values.length, 1);
  c.onPointerDown(pointer(357, 20, held));
  c.onPointerUp(pointer(357, 20));
  assert.equal(c.notesChanged.values.length, 1, 'press and release without horizontal motion leaves the draft unchanged');
});

test('velocity drag feedback reports the clamped value and signed change, including velocity bars', () => {
  const { component:c } = editFixture(); c.harmonicHeight=264;
  c.onPointerDown(pointer(300,20,{altKey:true}));
  for(const [y,value,delta] of [[10,100,'+20'],[30,60,'-20'],[-100,107,'+27'],[1000,1,'-79'],[20,80,'+0']]) {
    c.onPointerMove(pointer(300,y,{altKey:true}));
    assert.equal(c.timeTooltip().text,'Velocity '+value+' ['+delta+']');
  }
  c.onPointerCancel();
  c.hitAreaAt=()=>c.hitAreas[0];
  c.velocityVisible=()=>true;
  c.onPointerDown(pointer(300,c.scoreHeight+10));
  c.onPointerMove(pointer(300,c.scoreHeight));
  assert.equal(c.timeTooltip().text,'Velocity 100 [+20]');
});

test('move and copy feedback show the actual signed semitone change and react to the copy pitch lock', () => {
  for(const duplicate of [false,true]) {
    const { component:c } = editFixture(); c.harmonicHeight=264; c.snapToScale=()=>false;
    c.onPointerDown(pointer(300,20,duplicate?{ctrlKey:true}:{}));
    for(const [y,delta] of [[8,3],[32,-3],[20,0]]) {
      c.onPointerMove(pointer(303,y));
      assert.equal(c.drag.current.midi-48,delta);
      assert.ok(c.timeTooltip().text.endsWith(' ['+(delta<0?'':'+')+delta+' st.]'));
    }
    if(duplicate) {
      c.onPointerMove(pointer(303,8));
      c.onModifiersChanged({active:true,ctrlKey:true});
      assert.ok(c.timeTooltip().text.endsWith(' [+0 st.]'));
      c.onModifiersChanged({active:true});
      assert.ok(c.timeTooltip().text.endsWith(' [+3 st.]'));
    }
  }
});

test('the velocity modifier highlights the top of the note and follows remapping without pointer movement', () => {
  const { component:c,canvas } = editFixture(); c.harmonicHeight=264; c.playhead=-1;
  const area=c.hitAreas[0]; area.visualBounds={x:391,y:16,width:23,height:8};
  const fills=[]; let rect;
  c.dynamicGraphics.rect=function(...args){rect=args;return this;};
  c.dynamicGraphics.fill=function(style){fills.push({rect,...style});return this;};
  c.onPointerMove(pointer(300,20)); fills.length=0;
  c.onModifiersChanged({active:true,altKey:true});
  assert.equal(c.hoveredNote.zone,'velocity'); assert.equal(canvas.style.cursor,'ns-resize');
  assert.deepEqual(fills.filter(f=>f.color===0xffffff),[{rect:[391,16,23,4],color:0xffffff,alpha:.2}]);
  c.preferences.setShortcut('dragVelocity',{kind:'mouse',input:'0',ctrl:true,shift:true,alt:true});
  c.onModifiersChanged({active:true,altKey:true}); assert.notEqual(c.hoveredNote.zone,'velocity');
  c.onModifiersChanged({active:true,ctrlKey:true,shiftKey:true,altKey:true});
  assert.equal(c.hoveredNote.zone,'velocity');
});

test('velocity drag and drawing accents fill from the note bottom in proportion to every preview velocity', () => {
  for(const drawing of [false,true]) {
    const { component:c,notes } = editFixture(); c.harmonicHeight=264; c.playhead=-1; c.beatAt=()=>20.5;
    const fills=[]; let rect;
    c.dynamicGraphics.roundRect=function(...args){rect=args;return this;};
    c.dynamicGraphics.fill=function(style){fills.push({rect,...style});return this;};
    const event=y=>pointer(300,y,{altKey:true,button:drawing?1:0});
    c.onPointerDown(event(20));
    for(const y of [-100,85,1000]) {
      c.onPointerMove(event(y)); fills.length=0; c.drawDynamic();
      const previews=c.interactionPreview.notes;
      const accents=fills.filter(f=>f.alpha===.9);
      assert.equal(accents.length,previews.length);
      previews.forEach((note,i)=>{
        const height=c.laneHeight*.75;
        const bottom=(c.pitchMax-note.midi+.5)*c.laneHeight-c.verticalOffset+height/2;
        assert.ok(Math.abs(accents[i].rect[3]/height-note.velocity/127)<1e-10);
        assert.ok(Math.abs(accents[i].rect[1]+accents[i].rect[3]-bottom)<1e-10);
        if(note.velocity<127) assert.ok(accents[i].rect[3]<height,'the role color remains above the accent');
      });
    }
    c.onPointerCancel(); fills.length=0; c.drawDynamic(); assert.equal(fills.filter(f=>f.alpha===.9).length,0);
    assert.deepEqual(notes.map(n=>n.velocity),[80,100]);
  }
});

test('instrument shapes follow sound character and log envelopes surround the triangle', () => {
  const { component: c } = fixture();
  const calls = [], graphics = {};
  for (const method of ['moveTo', 'lineTo', 'closePath', 'roundRect', 'poly']) {
    graphics[method] = (...args) => { calls.push([method, ...args]); return graphics; };
  }
  const draw = (program, mode, drums = false) => {
    calls.length = 0;
    c.preferences.scoreNoteShape = () => mode;
    c.noteShape(graphics, 0, 0, 120, 20, 3, { instrumentProgram: program, color: drums ? 'drums' : 'melody' });
    return calls.map(call => [...call]);
  };
  // Family exceptions matter: pizzicato decays while bowed strings sustain.
  for (const program of [0, 8, 24, 32, 45, 46, 55, 104, 112]) assert.equal(draw(program, 'instrument')[1][0], 'lineTo');
  for (const program of [16, 29, 38, 40, 48, 56, 64, 73, 80, 88, 105 + 4]) assert.equal(draw(program, 'instrument')[0][0], 'roundRect');
  assert.equal(draw(48, 'instrument', true)[1][0], 'lineTo');
  for (const [program, thin] of [[0, true], [48, false]]) {
    const polygon = draw(program, 'instrument-log').find(call => call[0] === 'poly')[1];
    const tip = polygon.findIndex((value, index) => index % 2 === 0 && value === 120);
    for (let i = 2; i < tip; i += 2) {
      const x = polygon[i], y = polygon[i + 1], triangleY = x / 12;
      assert.ok(thin ? y > triangleY : y < triangleY);
      assert.ok(y >= 0 && y <= 10);
    }
    assert.deepEqual(polygon.slice(tip, tip + 2), [120, 10]);
    assert.deepEqual(polygon.slice(-2), [0, 20]);
    c.editable = () => true;
    assert.equal(draw(program, 'instrument-log')[0][0], 'roundRect');
    c.editable = () => false;
  }
});

test('short log note outlines stay within compact pitch rows after Pixi tessellation', () => {
  const { Graphics, buildLine } = require('pixi.js');
  const { component: c } = fixture();
  c.staticGraphics = new Graphics();
  c.dynamicGraphics = new Graphics();
  c.horizontalOffset = 0;
  c.horizontalScale = 1;
  c.playhead = 5;
  c.overviewNotePitchBounds = () => ({ notePitchMin: 0, notePitchMax: 127 });
  c.preferences.scoreNoteShape = () => 'instrument-log';
  c.preferences.scoreOutlineOtherTracks = () => true;
  const notes = [0, 48].map((instrumentProgram, index) => ({
    id: String(index), part: String(index), color: 'melody', midi: 60 + index, instrumentProgram,
    startBeat: 4, durationBeats: .4, velocity: 90, opacity: 1,
  }));
  c.model = {
    tracks: notes.map(note => ({ id: note.part, color: note.color })),
    notes, sections: [], totalBeats: 80, selectedTrackId: '0', hiddenTrackIds: new Set(),
  };
  const polygonStrokeBounds = graphics => graphics.context.instructions.flatMap(({ action, data }) => {
    if (action !== 'stroke') return [];
    return data.path.shapePath.shapePrimitives.filter(({ shape }) => shape.type === 'polygon' && shape.closePath !== false).map(({ shape }) => {
      const vertices = [];
      buildLine(shape.points, data.style, false, true, vertices, []);
      const y = vertices.filter((_, index) => index % 2 === 1);
      return { top: Math.min(...y), bottom: Math.max(...y) };
    });
  });
  for (const rowHeight of [2, 10]) {
    c.height = 128 * rowHeight;
    c.drawStatic();
    const outlines = polygonStrokeBounds(c.staticGraphics);
    const highlights = polygonStrokeBounds(c.dynamicGraphics);
    assert.equal(outlines.length, notes.length);
    assert.equal(highlights.length, notes.length);
    notes.forEach((note, index) => {
      const row = c.gutterRows().find(row => row.midi === note.midi);
      const bounds = c.hitAreas[index].visualBounds;
      assert.ok(outlines[index].top >= row.y && outlines[index].bottom <= row.y + row.height,
        `program ${note.instrumentProgram} fits in its ${rowHeight}px row`);
      assert.ok(highlights[index].top >= bounds.y - 3.5 && highlights[index].bottom <= bounds.y + bounds.height + 3.5,
        'playback highlight stays within its padding and centered stroke');
    });
  }
  c.staticGraphics.destroy();
  c.dynamicGraphics.destroy();
});

test('log note polygons keep subpixel envelope error across zoom levels and cache by height', () => {
  const { logNoteContour, logNotePolygon, LOG_NOTE_MAX_ERROR } = scoreHelper('score-note-shape');
  assert.equal(logNoteContour(13, true), logNoteContour(16, true));
  assert.equal(logNoteContour(16, true).length / 2, 11);
  for (const height of [1, 3, 8, 13, 16, 24, 64, 257, 1024]) for (const plucky of [true, false]) {
    const contour = logNoteContour(height, plucky);
    assert.ok(Object.isFrozen(contour));
    let segment = 0;
    for (let i = 0; i <= 10000; i++) {
      const t = i / 10000;
      while (contour[segment + 2] < t) segment += 2;
      const a = contour[segment], b = contour[segment + 2];
      const y = contour[segment + 1] + (contour[segment + 3] - contour[segment + 1]) * (t - a) / (b - a);
      const envelope = plucky ? 1 - Math.log1p(15 * t) / Math.log(16) : Math.log1p(15 * (1 - t)) / Math.log(16);
      assert.ok(Math.abs(y - (1 - envelope) / 2) * height <= LOG_NOTE_MAX_ERROR + 1e-9, `${height}px, plucky=${plucky}, t=${t}`);
    }
    for (const width of [3, 120, 4000]) {
      const polygon = logNotePolygon(-10, 20, width, height, plucky);
      assert.deepEqual(polygon.slice(0, 2), [-10, 20]);
      assert.deepEqual(polygon.slice(-2), [-10, 20 + height]);
      for (let i = 0; i < polygon.length; i += 2) {
        assert.ok(polygon[i] >= -10 && polygon[i] <= -10 + width);
        assert.ok(polygon[i + 1] >= 20 && polygon[i + 1] <= 20 + height);
      }
    }
  }
});
