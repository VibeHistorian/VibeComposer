import { adjustColor } from '../../core/ui/appearance';
import { keyboardLabelLayout } from './score-keyboard-labels';
import { clipNotePolygon, logNotePolygon } from './score-note-shape';
import { instrumentEnvelope } from '../../core/music/gm-instruments';
import type { DrumSlots } from '../../core/music/drum-instruments';
import { drumInstrumentName } from '../../core/music/drum-instruments';
import { ContextMenuComponent, type ContextMenuItem } from '../../shared/context-menu.component';
import { TooltipDirective } from '../../shared/tooltip.directive';
import { ARRANGED_PARTS } from '../../core/music/part-role';
import { musicalTime } from '../../core/ui/musical-time';
import { trackColor } from '../../core/ui/track-color';
import { UiPreferencesService } from '../../core/ui/ui-preferences.service';
import { ModifierKeysService } from '../../core/ui/modifier-keys.service';
import type { ModifierState } from '../../core/ui/modifier-observer';
import {
  AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, effect, inject, input, output, signal, untracked, viewChild,
} from '@angular/core';
import type { Application as PixiApplication, Color as PixiColor, Container, Graphics as PixiGraphics, Sprite, StrokeStyle, Text as PixiText } from 'pixi.js';
import * as pixi from './score-pixi';
import { MidiOutputService } from '../../core/audio/midi-output.service';
import type { PhraseSource } from '../../core/music/phrase';
import { snapMidiToScale, type PhraseDragMode } from '../../core/music/phrase-edit';
import type { ArrangedPart } from '../../core/music/part-role';
import type { PhraseNote } from '../../core/music/phrase-note';
import { clipGlideSegments, GLIDE_LANES, glideValueAt, PITCH_GLIDE_SEMITONES, type GlideLane, type GlideSegment, type PhraseGlides } from '../../core/music/phrase-glides';
import { ScoreGlideLaneComponent, type ScoreGlideReference } from './score-glide-lane.component';
import type { GlidePen } from './score-glide-pen';
import {
  canvasPoint, clampViewport, COLLAPSED_LANE_HEIGHT, contentHeight, glideLaneY, harmonicNotePitchBounds, laneHeight, maxVerticalScale,
  overviewPitchRange, pitchAt, scoreBeat, scoreHeight, scoreX, sectionViewport,
  type NotePitchBounds, type ScorePitchGeometry, type ScoreTimeGeometry,
} from './score-geometry';
import {
  addHitArea, boxNoteIds, HIT_BUCKET_WIDTH, hitAreaAt, noteDragZone, type NoteHitArea as HitArea,
} from './score-hit-testing';
import { placementDragDuration, previewScoreDrag, scoreDragChanged, type ScoreDrag, type ScoreInteractionPreview } from './score-interaction';

interface ScorePlacement {
  readonly trackId?: string;
  readonly midi: number;
  readonly startBeat: number;
}

interface ScorePlacementDrag {
  readonly position: ScorePlacement;
  readonly pointerId: number;
  readonly clientX: number;
  readonly initialDuration: number;
  currentX?: number;
  durationBeats: number;
}

export type ScoreAudition = { readonly notes: readonly PhraseNote[]; readonly held: boolean }
  | { readonly placement: ScorePlacement } | 'release' | 'cancel';

export interface ScoreCanvasTrack {
  readonly id: string;
  readonly name: string;
  readonly color: ArrangedPart;
  /** A combined score lane retains the IDs of its independent source tracks. */
  readonly drumPitch?: number;
  readonly trackOrder?: number;
  readonly trackIds?: readonly string[];
}

export interface ScoreCanvasNote extends PhraseNote {
  readonly part: string;
  readonly instrumentProgram?: number;
  readonly trackName?: string;
  readonly trackOrder?: number;
  readonly trackCount?: number;
  readonly phraseSource?: PhraseSource;
  readonly sectionId?: string;
  readonly color: ArrangedPart;
  readonly topPercent: number;
  readonly opacity: number;
}

export interface ScoreCanvasSection {
  readonly startBeat: number;
  readonly section?: { readonly id: string; readonly type: string };
}

export interface ScoreSectionFocus {
  readonly startBeat: number;
  readonly endBeat: number;
}

export type ScoreTimeFocus = ScoreSectionFocus | { readonly fullScore: true };

export interface ScoreViewport {
  readonly scale: number;
  readonly offsetPercent: number;
  readonly width: number;
  readonly laneHeight: number;
  readonly verticalOffset: number;
  readonly scoreHeight: number;
}

type NoteHitArea = HitArea<ScoreCanvasNote> & { readonly glideBrightness?: number; readonly pitchShifted?: boolean };
type ScoreDraw = 'guides' | 'overlay' | 'static';

interface NoteGlideSamples {
  readonly curves: PhraseGlides;
  readonly onsetPitch: number;
  readonly releasePitch: number;
  readonly volume: number;
}

interface ScoreCanvasModel {
  readonly tracks: readonly ScoreCanvasTrack[];
  readonly notes: readonly ScoreCanvasNote[];
  readonly sections: readonly ScoreCanvasSection[];
  readonly totalBeats: number;
  readonly timelineStartBeat?: number;
  readonly selectedTrackId: string;
  readonly hiddenTrackIds: ReadonlySet<string>;
}

const MIN_TIME_GRID_SPACING = 8;
const LANE_GHOST_ALPHA = 0.2;
const COLORS: Readonly<Record<ArrangedPart, { note: string; velocity: string; glow: string }>> = {
  melody: { note: '--role-melody-strong', velocity: '--role-melody-strong', glow: '--role-melody-glow' },
  bass: { note: '--role-bass-strong', velocity: '--role-bass-strong', glow: '--role-bass-glow' },
  chords: { note: '--role-chords-strong', velocity: '--role-chords-strong', glow: '--role-chords-glow' },
  arpeggio: { note: '--role-arpeggio-strong', velocity: '--role-arpeggio-strong', glow: '--role-arpeggio-glow' },
  drums: { note: '--role-snare', velocity: '--role-drums', glow: '--role-snare-glow' },
};

@Component({
  selector: 'vc-score-canvas',
  imports: [ContextMenuComponent, ScoreGlideLaneComponent, TooltipDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './score-canvas.component.html',
  styleUrl: './score-canvas.component.css',
})
export class ScoreCanvasComponent implements AfterViewInit, OnDestroy {
  readonly drumSlots = input<DrumSlots>();
  readonly tracks = input.required<readonly ScoreCanvasTrack[]>();
  readonly notes = input.required<readonly ScoreCanvasNote[]>();
  readonly overviewNotePitchBounds = input<NotePitchBounds | null>(null);
  readonly ghostNotes = input<readonly ScoreCanvasNote[]>([]);
  readonly recordingPitches = input<readonly number[]>([]);
  readonly soundingPitches = input<readonly number[]>([]);
  readonly soundingDrums = input(false);
  readonly keyboardLabels = input<readonly { midi: number; label: string }[]>([]);
  readonly keyboardLabelsByPitch = computed(() => {
    const labels = new Map<number, string[]>();
    for (const item of this.keyboardLabels()) labels.set(item.midi, [...(labels.get(item.midi) ?? []), item.label]);
    return new Map([...labels].map(([midi, values]) => [midi, values.join(' ')]));
  });
  readonly notesReady = input(true);
  readonly sections = input.required<readonly ScoreCanvasSection[]>();
  readonly chordBoundaries = input<readonly { beat: number; hue: number }[]>([]);
  readonly totalBeats = input.required<number>();
  readonly timelineStartBeat = input(0);
  readonly playheadFlashing = input(false);
  readonly playheadPercent = input.required<number>();
  readonly recordingColumnBeat = input<number | null>(null);
  readonly selectedTrackId = input.required<string>();
  readonly hiddenTrackIds = input.required<ReadonlySet<string>>();
  readonly editBounds = input<ScoreSectionFocus | null>(null);
  readonly editable = input(false);
  readonly velocityVisible = input(false);
  readonly glideLane = input<GlideLane | null>(null);
  readonly laneExpanded = input(false);
  readonly bottomLaneHeight = computed(() => this.velocityVisible() || this.glideLane()
    ? COLLAPSED_LANE_HEIGHT * (this.laneExpanded() ? 5 : 1) : 0);
  readonly glideCurves = input<PhraseGlides>();
  readonly glideSegments = computed(() => {
    const lane = this.glideLane();
    return lane ? this.glideCurves()?.[lane] ?? [] : [];
  });
  readonly trackGlides = input<ReadonlyMap<string, PhraseGlides>>(new Map());
  readonly glideReference = input<ScoreGlideReference | null>(null);
  readonly glideOrigin = input(0);
  readonly glideDisabled = input(false);
  readonly glidePen = input<GlidePen>();
  readonly glidePitchRange = input(2);
  readonly glideStroke = output<readonly GlideSegment[]>();
  private readonly viewportTime = signal<ScoreTimeGeometry>({ width: 0, horizontalScale: 1, horizontalOffset: 0, totalBeats: 1 });
  readonly glideTime = computed(() => {
    const time = this.viewportTime();
    return { ...time, startBeat: (time.startBeat ?? 0) - this.glideOrigin() };
  });
  readonly glideBounds = computed(() => {
    const bounds = this.editBounds();
    const origin = this.glideOrigin();
    return bounds ? { startBeat: bounds.startBeat - origin, endBeat: bounds.endBeat - origin } : { startBeat: 0, endBeat: 0 };
  }, { equal: (left, right) => left.startBeat === right.startBeat && left.endBeat === right.endBeat });
  readonly glidePlayhead = computed(() => {
    const geometry = this.glideTime();
    return (geometry.startBeat ?? 0) + this.playheadPercent() / 100 * Math.max(1, geometry.totalBeats);
  });
  readonly selectedNoteIds = input<readonly string[]>([]);
  readonly snapBeats = input(0.25);
  readonly placementDuration = input(0.5);
  private placementPreview: ScorePlacement | null = null;
  private placementPointer: { clientX: number; clientY: number } | null = null;
  private placementDrag: ScorePlacementDrag | null = null;
  readonly snapToScale = input(true);
  readonly scalePitchClasses = input<readonly number[]>([]);
  private middlePress: { pointerId: number; startedEmpty: boolean; canApply: boolean } | null = null;
  readonly selectionChanged = output<readonly string[]>();
  readonly notesChanged = output<{ notes: readonly PhraseNote[]; duplicate: boolean }>();
  readonly splitRequested = output<{ id: string; beat: number }>();
  readonly deleteRequested = output<string>();
  readonly auditionRequested = output<ScoreAudition>();
  private lastAudition = 0;
  readonly noteChanged = output<PhraseNote>();
  readonly applyRequested = output<void>();
  readonly noteAdded = output<ScorePlacement & { durationBeats: number }>();
  readonly keyboardLabelRows = computed(() => keyboardLabelLayout(this.gutterRows(), this.keyboardLabelsByPitch()));
  readonly gutterRows = signal<readonly { midi: number; label: string; tooltip?: string; y: number; height: number; drum: boolean; black: boolean; inScale: boolean }[]>([]);
  readonly octaveLines = signal<readonly { midi: number; y: number; height: number; opacity: number }[]>([]);
  readonly timeTooltip = signal<{ text: string; x: number; y: number } | null>(null);
  readonly noteTooltip = signal<{ time: string; track: string; color: string; pitch: string; velocity: number; source: string; x: number; y: number } | null>(null);
  private pitchMin = 48;
  private pitchMax = 72;
  private drumPitches: number[] = [];
  private drumRows: { trackId: string; midi: number; label: string }[] = [];
  private harmonicHeight = 0;
  private drumHeight = 0;
  private seekOnsets: { id: string; x: number; beat: number; midi: number; drum: boolean }[] = [];
  private seekDrag: { pointerId: number; x: number; y: number; moved: boolean; beat?: number } | null = null;
  private drag: (ScoreDrag<ScoreCanvasNote> & { readonly heldAudition: boolean; readonly velocityBarScale?: number }) | null = null;
  private box: { x: number; y: number; endX: number; endY: number; anchorPitch: number; pointerId: number; previous: readonly string[]; split?: boolean; delete?: boolean; select?: boolean } | null = null;
  private shape: { mode: 'pitch' | 'velocity'; pointerId: number; notes: Map<string, PhraseNote> } | null = null;
  private readonly touches = new Map<number, { x: number; y: number }>();
  private pinch: { distance: number; x: number; y: number } | null = null;
  private touchGesture = false;
  private touchTap: { x: number; y: number } | null = null;
  readonly trackAddRequested = output<{ role: ArrangedPart; beat: number; midi: number; scope: 'section' | 'global' }>();
  readonly trackRoleItems = ARRANGED_PARTS.map(role => ({ id: role,
    label: role === 'arpeggio' ? 'Arpeggio' : role[0].toUpperCase() + role.slice(1),
    children: [{ id: `${role}:section`, label: 'Section' }, { id: `${role}:global`, label: 'Global' }] }));
  readonly canRemoveTrack = input(true);
  readonly contextItems = signal<readonly ContextMenuItem[]>(this.trackRoleItems);
  readonly noteRemoveRequested = output<{ note: ScoreCanvasNote; scope: 'section' | 'global' | 'track' }>();
  private contextNote: ScoreCanvasNote | null = null;
  private trackAddPoint: { beat: number; midi: number } | null = null;
  private readonly onContextMenu = (event: MouseEvent): void => {
    this.trackAddPoint = null;
    this.contextNote = null;
    if (this.editable()) event.preventDefault();
    if (this.editable() || !this.app || !this.model) {
      event.stopPropagation();
      return;
    }
    const area = this.hitAreaAt(event);
    if (area) {
      this.contextNote = area.note;
      const sectionIndex = this.model.sections.findIndex((entry, index, sections) => area.note.sectionId
        ? entry.section?.id === area.note.sectionId
        : area.note.startBeat >= entry.startBeat && area.note.startBeat < (sections[index + 1]?.startBeat
          ?? this.model!.totalBeats + (this.model!.timelineStartBeat ?? 0)));
      const section = this.model.sections[sectionIndex]?.section;
      this.contextItems.set([{ id: 'remove', label: 'Remove', children: [
        { id: 'remove:section', label: section ? `From Section ${sectionIndex + 1} [${section.type}]` : 'From Section' },
        { id: 'remove:global', label: 'From All Sections' },
        { id: 'remove:track', label: 'Track', disabled: !this.canRemoveTrack() },
      ] }]);
      this.noteTooltip.set(null); this.timeTooltip.set(null);
      return;
    }
    if (!this.emptyCanvasPoint(event)) { event.stopPropagation(); return; }
    const { y } = canvasPoint(event.clientX, event.clientY, this.app.canvas.getBoundingClientRect(), { width: this.width, height: this.height });
    if (y >= this.scoreHeight) { event.stopPropagation(); return; }
    this.trackAddPoint = { beat: this.beatAt(event), midi: Math.max(0, Math.min(127, pitchAt(y, this.pitchGeometry, this.drumPitches))) };
    this.contextItems.set(this.trackRoleItems);
    this.noteTooltip.set(null); this.timeTooltip.set(null);
  };
  addTrackAtPoint(action: string): void {
    const [role, scope] = action.split(':');
    if (this.editable() || !this.trackAddPoint || !ARRANGED_PARTS.includes(role as ArrangedPart)
      || (scope !== 'section' && scope !== 'global')) return;
    this.trackAddRequested.emit({ role: role as ArrangedPart, scope, ...this.trackAddPoint });
    this.trackAddPoint = null;
  }
  contextAction(action: string): void {
    if (this.editable()) return;
    const [command, scope] = action.split(':');
    if (command === 'remove' && this.contextNote && (scope === 'section' || scope === 'global' || scope === 'track')) {
      if (scope === 'track' && !this.canRemoveTrack()) return;
      this.noteRemoveRequested.emit({ note: this.contextNote, scope });
      this.contextNote = null;
    } else this.addTrackAtPoint(action);
  }
  private suppressClick = false;
  readonly sectionFocus = input<ScoreTimeFocus | null>(null);
  readonly noteSelected = output<ScoreCanvasNote>();
  readonly noteTrackSelected = output<ScoreCanvasNote>();
  readonly superSoloRequested = output<string | null>();
  readonly seekRequested = output<number>();
  readonly viewportChanged = output<ScoreViewport>();

  private readonly rendererHost = viewChild.required<ElementRef<HTMLDivElement>>('rendererHost');
  private readonly horizontalScroll = viewChild<ElementRef<HTMLDivElement>>('horizontalScroll');
  private readonly horizontalContent = viewChild<ElementRef<HTMLDivElement>>('horizontalContent');
  private readonly verticalScroll = viewChild<ElementRef<HTMLDivElement>>('verticalScroll');
  private readonly verticalContent = viewChild<ElementRef<HTMLDivElement>>('verticalContent');
  private recordingLayer?: { container: Container; grid: PixiGraphics; column: Sprite };
  private staticGraphics?: PixiGraphics;
  private staticSprite?: Sprite;
  private staticTextureLimit = 0;
  private dynamicGraphics?: PixiGraphics;
  private noteLabels?: Container;
  private guides?: { hover: Sprite; left: Sprite; right: Sprite };
  private pendingDraw: ScoreDraw | null = null;
  private colorClass?: typeof PixiColor;
  private readonly preferences = inject(UiPreferencesService);
  private readonly overlayColors = computed(() => {
    this.preferences.appearance();
    const Color = this.colorClass!;
    const style = getComputedStyle(document.documentElement);
    const parse = (token: string) => new Color(style.getPropertyValue(token).trim() || '#3ee3fa');
    const accent = parse('--accent-primary');
    const flash = adjustColor(accent.toHex(), { brightness: 0, hueShift: 50, saturation: 0 });
    const glowColors = new Map(ARRANGED_PARTS.map(role => [role, parse(COLORS[role].note).toNumber()]));
    return { accent: accent.toNumber(), alpha: accent.alpha, flash: new Color(flash).toNumber(), glowColors };
  });
  private readonly recordingColumnActive = computed(() => this.recordingColumnBeat() !== null);
  private readonly recordingColumnTint = computed(() => {
    this.preferences.appearance();
    const Color = this.colorClass!;
    return new Color(getComputedStyle(document.documentElement).getPropertyValue('--text-primary').trim()).toNumber();
  });
  private readonly modifiers = inject(ModifierKeysService);
  private stopModifiers?: () => void;
  private readonly midi = inject(MidiOutputService);
  private readonly modelEffect = effect(() => {
    this.preferences.appearance();
    this.midi.drumMapping();
    this.drumSlots();
    const editable = this.editable();
    if (!editable && (this.placementDrag || this.drag)) this.onPointerCancel();
    if (editable && !this.wasEditable) {
      this.overviewViewport = { horizontalScale: this.horizontalScale, horizontalOffset: this.horizontalOffset,
        verticalScale: this.verticalScale, verticalOffset: this.verticalOffset };
      this.verticalScale = 1;
      this.verticalOffset = 0;
      this.pendingEditPitchFocus = true;
    } else if (!editable && this.wasEditable && this.overviewViewport) {
      Object.assign(this, this.overviewViewport);
      this.overviewViewport = null;
      this.pendingSectionFocus = null;
      this.pendingEditPitchFocus = false;
    }
    const focus = this.sectionFocus();
    if (focus !== this.lastSectionFocus) {
      this.pendingSectionFocus = !editable && this.wasEditable ? null : focus;
      this.lastSectionFocus = focus;
    }
    const bottomLaneHeight = this.bottomLaneHeight();
    const preservePitchPosition = editable && this.wasEditable && bottomLaneHeight !== this.lastBottomLaneHeight;
    this.wasEditable = editable;
    this.lastBottomLaneHeight = bottomLaneHeight;
    this.glideLane();
    this.glideCurves();
    this.glideOrigin();
    this.editBounds();
    this.trackGlides();
    this.snapBeats();
    this.snapToScale();
    this.scalePitchClasses();
    this.recordingPitches();
    this.recordingColumnActive();
    this.notesReady();
    this.ghostNotes();
    this.overviewNotePitchBounds();
    this.chordBoundaries();
    this.preferences.scoreChordGrid();
    this.preferences.scoreOutlineOtherTracks();
    this.preferences.scoreNoteShape();
    this.model = {
      tracks: this.tracks(),
      notes: this.notes(),
      sections: this.sections(),
      totalBeats: this.totalBeats(),
      timelineStartBeat: this.timelineStartBeat(),
      selectedTrackId: this.selectedTrackId(),
      hiddenTrackIds: this.hiddenTrackIds(),
    };
    this.noteTooltip.set(null); this.timeTooltip.set(null);
    this.drawStatic(preservePitchPosition);
  });
  private readonly editHoldEffect = effect(() => {
    if (this.editable()) this.endNoteTrackHold();
  });
  private readonly playheadEffect = effect(() => {
    this.playhead = this.playheadPercent();
    this.playheadFlashing();
    this.recordingColumnBeat();
    this.selectedNoteIds();
    this.placementDuration();
    this.requestDraw();
  });

  private app?: PixiApplication;
  private resizeObserver?: ResizeObserver;
  private model?: ScoreCanvasModel;
  private lastBottomLaneHeight = 0;
  private hitAreas: NoteHitArea[] = [];
  private readonly glideSamples = new WeakMap<ScoreCanvasNote, NoteGlideSamples>();
  private hitAreaBuckets = new Map<number, NoteHitArea[]>();
  private hitColumnCount = 0;
  private playhead = 0;
  private hoverX: number | null = null;
  private hoveredNote: { area: NoteHitArea; zone: 'start' | 'move' | 'duration' | 'velocity' } | null = null;
  private destroyed = false;
  private width = 0;
  private height = 0;
  private horizontalScale = 1;
  // Offset in fractions of the full song, independent of canvas size.
  private horizontalOffset = 0;
  private verticalScale = 1;
  private verticalOffset = 0;
  private lastSectionFocus: ScoreTimeFocus | null = null;
  private wasEditable = false;
  private overviewViewport: { horizontalScale: number; horizontalOffset: number; verticalScale: number; verticalOffset: number } | null = null;
  private pendingSectionFocus: ScoreTimeFocus | null = null;
  private pendingEditPitchFocus = false;
  private noteTrackHold?: { pointerId: number; trackId: string; timer: ReturnType<typeof setTimeout>; active: boolean };

  ngAfterViewInit(): void {
    const host = this.rendererHost().nativeElement;
    this.stopModifiers = this.modifiers.subscribe(this.onModifiersChanged);
    this.resizeObserver = new ResizeObserver(() => this.resizeRenderer());
    this.resizeObserver.observe(host);
    void this.initializeRenderer(host);
  }

  ngOnDestroy(): void {
    this.endNoteTrackHold();
    this.stopModifiers?.();
    if (this.placementDrag || this.drag?.heldAudition) this.auditionRequested.emit('cancel');
    this.destroyed = true;
    this.resizeObserver?.disconnect();
    const canvas = this.app?.canvas;
    canvas?.removeEventListener('click', this.onCanvasClick);
    canvas?.removeEventListener('contextmenu', this.onContextMenu);
    canvas?.removeEventListener('pointerdown', this.onPointerDown);
    canvas?.removeEventListener('pointerup', this.onPointerUp);
    canvas?.removeEventListener('pointercancel', this.onPointerCancel);
    canvas?.removeEventListener('lostpointercapture', this.onLostPointerCapture);
    canvas?.removeEventListener('auxclick', this.onAuxClick);
    canvas?.removeEventListener('pointermove', this.onPointerMove);
    canvas?.removeEventListener('pointerleave', this.onPointerLeave);
    canvas?.removeEventListener('wheel', this.onCanvasWheel);
    canvas?.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.staticSprite?.destroy({ texture: true, textureSource: true });
    this.app?.destroy({ removeView: true }, { children: true, context: true });
    this.app = undefined;
  }

  private async initializeRenderer(host: HTMLDivElement): Promise<void> {
    let app: PixiApplication | undefined;
    try {
      if (this.destroyed) return;
      this.colorClass = pixi.Color;
      app = new pixi.Application();
      await app.init({
        width: Math.max(1, host.clientWidth),
        height: Math.max(1, host.clientHeight),
        backgroundAlpha: 0,
        antialias: true,
        autoDensity: true,
        autoStart: false,
        clearBeforeRender: true,
        preference: 'webgl',
        resolution: Math.min(globalThis.devicePixelRatio || 1, 2),
      });
      if (this.destroyed) {
        app.destroy({ removeView: false }, { children: true });
        return;
      }
      this.app = app;
      this.staticGraphics = new pixi.Graphics({ roundPixels: false });
      this.dynamicGraphics = new pixi.Graphics({ roundPixels: false });
      this.noteLabels = new pixi.Container();
      app.stage.addChild(this.staticGraphics);
      if ('gl' in app.renderer && app.renderer.context.supports.msaa) {
        const gl = app.renderer.gl;
        this.staticTextureLimit = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
        this.staticSprite = new pixi.Sprite(pixi.RenderTexture.create({
          width: 1, height: 1, resolution: app.renderer.resolution, antialias: true, dynamic: true,
        }));
        // Capture with the screen's Y orientation to preserve its antialias sample positions.
        // Flip the sprite back around its bottom edge when displaying the texture.
        this.staticSprite.anchor.y = 1;
        this.staticSprite.scale.y = -1;
        this.staticSprite.visible = false;
        app.stage.addChild(this.staticSprite);
      }
      const makeGuide = () => {
        const guide = new pixi.Sprite(pixi.Texture.WHITE);
        guide.width = 1;
        guide.visible = false;
        return guide;
      };
      this.guides = { hover: makeGuide(), left: makeGuide(), right: makeGuide() };
      app.stage.addChild(this.guides.hover, this.guides.left, this.guides.right, this.dynamicGraphics, this.noteLabels);
      const canvas = app.canvas;
      // Pixi creates this element outside Angular's scoped template styles.
      // Absolute positioning prevents its backing size from growing the grid.
      canvas.style.position = 'absolute';
      canvas.style.inset = '0';
      canvas.style.touchAction = 'none';
      canvas.style.display = 'block';
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      canvas.style.outline = 'none';
      canvas.setAttribute('role', 'application');
      canvas.setAttribute('tabindex', '0');
      canvas.setAttribute('aria-label', 'Song score');
      canvas.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight');
      host.appendChild(canvas);
      canvas.addEventListener('click', this.onCanvasClick);
      canvas.addEventListener('contextmenu', this.onContextMenu);
      canvas.addEventListener('pointerdown', this.onPointerDown);
      canvas.addEventListener('pointerup', this.onPointerUp);
      canvas.addEventListener('pointercancel', this.onPointerCancel);
      canvas.addEventListener('lostpointercapture', this.onLostPointerCapture);
      canvas.addEventListener('auxclick', this.onAuxClick);
      canvas.addEventListener('pointermove', this.onPointerMove);
      canvas.addEventListener('pointerleave', this.onPointerLeave);
      // A non-passive listener is required to suppress browser Ctrl+wheel zoom.
      canvas.addEventListener('wheel', this.onCanvasWheel, { passive: false });
      canvas.addEventListener('webglcontextrestored', this.onContextRestored);
      this.resizeRenderer();
    } catch (error: unknown) {
      this.staticSprite?.destroy({ texture: true, textureSource: true });
      this.staticSprite = undefined;
      if (app?.renderer) app.destroy({ removeView: true }, { children: true, context: true });
      this.app = undefined;
      console.error('Could not initialize the score renderer.', error);
    }
  }

  private readonly onContextRestored = (): void => this.requestDraw('static');

  readonly onCanvasWheel = (event: WheelEvent): void => {
    this.noteTooltip.set(null); this.timeTooltip.set(null);
    event.preventDefault();
    event.stopPropagation();
    if (!this.app || this.width <= 0) return;
    const zoomTime = this.preferences.matchesShortcut('zoomTime', event);
    const zoomPitch = this.preferences.matchesShortcut('zoomPitch', event);
    const panTime = this.preferences.matchesShortcut('panTime', event);
    if (!zoomTime && !zoomPitch && !panTime && !this.preferences.matchesShortcut('panPitch', event)) return;
    const horizontal = zoomTime || panTime;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? (horizontal ? this.width : this.scoreHeight) : 1;
    const delta = (event.deltaY || event.deltaX) * unit;
    if (zoomTime) {
      const bounds = this.app.canvas.getBoundingClientRect();
      const cursor = Math.min(1, Math.max(0, (event.clientX - bounds.left) / Math.max(1, bounds.width)));
      const anchor = this.horizontalOffset + cursor / this.horizontalScale;
      this.horizontalScale = Math.min(128, Math.max(1, this.horizontalScale * Math.exp(-delta * 0.002)));
      this.horizontalOffset = anchor - cursor / this.horizontalScale;
    } else if (zoomPitch) {
      if (this.harmonicHeight <= 0) return;
      const bounds = this.app.canvas.getBoundingClientRect();
      const cursorY = Math.min(this.harmonicHeight, Math.max(0, (event.clientY - bounds.top) * this.height / Math.max(1, bounds.height)));
      const anchor = (this.verticalOffset + cursorY) / this.laneHeight;
      this.verticalScale = Math.min(this.maxVerticalScale, Math.max(1, this.verticalScale * Math.exp(-delta * 0.002)));
      this.verticalOffset = anchor * this.laneHeight - cursorY;
    } else if (panTime) {
      this.horizontalOffset += delta / (this.width * this.horizontalScale);
    } else {
      this.verticalOffset += event.deltaY * unit;
      this.horizontalOffset += event.deltaX * unit / (this.width * this.horizontalScale);
    }
    this.updateViewport();
    this.drawStatic();
  };

  private updateViewport(): void {
    Object.assign(this, clampViewport(this.timeGeometry, this.pitchGeometry));
    this.syncBoxToViewport();
    const horizontalScroll = this.horizontalScroll()?.nativeElement;
    const horizontalContent = this.horizontalContent()?.nativeElement;
    const verticalScroll = this.verticalScroll()?.nativeElement;
    const verticalContent = this.verticalContent()?.nativeElement;
    if (horizontalScroll && horizontalContent) {
      horizontalContent.style.width = `${this.width * this.horizontalScale}px`;
      horizontalScroll.scrollLeft = this.horizontalOffset * this.width * this.horizontalScale;
    }
    if (verticalScroll && verticalContent) {
      // Use the measured box: clientHeight can round up and create subpixel overflow.
      // Drums and velocity controls stay pinned; only harmonic overflow scrolls.
      const overflow = Math.max(0, this.contentHeight - this.scoreHeight);
      const scrollable = overflow > 1e-6;
      verticalScroll.style.overflowY = scrollable ? 'auto' : 'hidden';
      const viewportHeight = verticalScroll.getBoundingClientRect().height;
      verticalContent.style.height = `${scrollable ? viewportHeight + overflow : Math.floor(viewportHeight)}px`;
      verticalScroll.scrollTop = this.verticalOffset;
    }
    this.viewportChanged.emit({ scale: this.horizontalScale, offsetPercent: this.horizontalOffset * 100,
      width: this.width, laneHeight: this.laneHeight, verticalOffset: this.verticalOffset, scoreHeight: this.scoreHeight });
    if (this.glideLane()) this.viewportTime.set(this.timeGeometry);
  }

  private get timeGeometry(): ScoreTimeGeometry {
    return { width: this.width, horizontalScale: this.horizontalScale, horizontalOffset: this.horizontalOffset,
      totalBeats: this.model?.totalBeats ?? 1, startBeat: this.model?.timelineStartBeat ?? 0 };
  }

  private get pitchGeometry(): ScorePitchGeometry {
    return { height: this.height, bottomLaneHeight: this.bottomLaneHeight(), harmonicHeight: this.harmonicHeight,
      drumHeight: this.drumHeight, pitchMin: this.pitchMin, pitchMax: this.pitchMax,
      verticalScale: this.verticalScale, verticalOffset: this.verticalOffset };
  }

  private get scoreHeight(): number { return scoreHeight(this.pitchGeometry); }
  private get maxVerticalScale(): number { return maxVerticalScale(this.pitchGeometry, this.editable()); }
  private get contentHeight(): number { return contentHeight(this.pitchGeometry); }
  private get laneHeight(): number { return laneHeight(this.pitchGeometry); }

  private get interactionPreview(): ScoreInteractionPreview {
    return {
      notes: this.drag?.preview ?? (this.shape ? [...this.shape.notes.values()] : []),
      selectionBox: this.box,
      active: !!(this.drag || this.box || this.shape),
    };
  }

  onHorizontalScroll(): void {
    const offset = (this.horizontalScroll()?.nativeElement.scrollLeft ?? 0) / Math.max(1, this.width * this.horizontalScale);
    if (Math.abs(offset - this.horizontalOffset) * this.width * this.horizontalScale < 1) return;
    this.horizontalOffset = offset;
    this.drawStatic();
  }

  onVerticalScroll(): void {
    const offset = this.verticalScroll()?.nativeElement.scrollTop ?? 0;
    if (Math.abs(offset - this.verticalOffset) < 1) return;
    this.verticalOffset = offset;
    this.syncBoxToViewport();
    this.drawStatic();
  }

  private syncBoxToViewport(): void {
    if (!this.box) return;
    this.box.y = this.box.anchorPitch * this.laneHeight - this.verticalOffset;
  }

  private boxSelectionNoteIds(box: NonNullable<typeof this.box>): string[] {
    const selected = new Set(boxNoteIds(this.hitAreas, box, { x: box.endX, y: box.endY }));
    const model = this.model;
    if (!model) return [...selected];
    const left = Math.min(box.x, box.endX);
    const right = Math.max(box.x, box.endX);
    const top = Math.min(box.y, box.endY);
    const bottom = Math.max(box.y, box.endY);
    const beatWidth = this.width * this.horizontalScale / Math.max(1, model.totalBeats);
    for (const note of model.notes) {
      if (selected.has(note.id) || note.color === 'drums' || model.hiddenTrackIds.has(note.part)
        || !model.tracks.some(track => (track.trackIds ?? [track.id]).includes(note.part))) continue;
      const x = this.scoreX(note.startBeat);
      const noteWidth = Math.max(3, note.durationBeats * beatWidth);
      const hitLeft = Math.max(0, x - 1);
      const hitRight = Math.min(this.width, x + Math.max(5, noteWidth + 2));
      if (hitRight < left || hitLeft > right) continue;
      const centerY = (this.pitchMax - note.midi + 0.5) * this.laneHeight - this.verticalOffset;
      const hitHalfHeight = Math.max(3, this.laneHeight * 0.375);
      if (centerY + hitHalfHeight >= top && centerY - hitHalfHeight <= bottom) selected.add(note.id);
    }
    return [...selected];
  }

  private scoreX(beat: number): number {
    return scoreX(beat, this.timeGeometry);
  }

  private readonly onCanvasClick = (event: MouseEvent): void => {
    if (this.suppressClick) { this.suppressClick = false; return; }
    if (this.editable()) return;
    if (event.button && event.button !== 0) return;
    const area = this.hitAreaAt(event);
    if (area) {
      if (this.preferences.matchesShortcut('editScoreNote', event)) this.noteSelected.emit(area.note);
      else if (this.preferences.matchesShortcut('selectScoreNoteTrack', event)) this.noteTrackSelected.emit(area.note);
    }
    else if (this.app && this.model && this.width > 0) {
      const bounds = this.app.canvas.getBoundingClientRect();
      const fraction = (event.clientX - bounds.left) / Math.max(1, bounds.width);
      const beat = (this.horizontalOffset + fraction / this.horizontalScale) * this.model.totalBeats;
      this.seekRequested.emit(beat + (this.model.timelineStartBeat ?? 0));
    }
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (this.touches.has(event.pointerId)) {
      this.touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (this.touchTap && Math.hypot(event.clientX - this.touchTap.x, event.clientY - this.touchTap.y) > 8) this.touchTap = null;
      const next = this.pinchPosition();
      if (next && this.pinch && this.app) {
        const bounds = this.app.canvas.getBoundingClientRect();
        const previousX = (this.pinch.x - bounds.left) / Math.max(1, bounds.width);
        const nextX = (next.x - bounds.left) / Math.max(1, bounds.width);
        const anchor = this.horizontalOffset + previousX / this.horizontalScale;
        const ratio = next.distance / Math.max(1, this.pinch.distance);
        const previousY = (this.pinch.y - bounds.top) * this.height / Math.max(1, bounds.height);
        const nextY = (next.y - bounds.top) * this.height / Math.max(1, bounds.height);
        const pitchAnchor = (this.verticalOffset + previousY) / this.laneHeight;
        this.horizontalScale = Math.min(128, Math.max(1, this.horizontalScale * ratio));
        this.horizontalOffset = anchor - nextX / this.horizontalScale;
        if (this.harmonicHeight > 0) {
          this.verticalScale = Math.min(this.maxVerticalScale, Math.max(1, this.verticalScale * ratio));
          this.verticalOffset = pitchAnchor * this.laneHeight - nextY;
        }
        this.pinch = next;
        this.updateViewport();
        this.drawStatic();
      }
      if (this.touchGesture) return;
    }
    const canvas = this.app?.canvas;
    if (!canvas) return;
    if (this.placementDrag) {
      if (this.placementDrag.pointerId === event.pointerId) {
        this.updatePlacementDrag(this.placementDrag, event.clientX, event);
        this.requestDraw('overlay');
      }
      return;
    }
    const bounds = canvas.getBoundingClientRect();
    if (this.seekDrag && this.seekDrag.pointerId === event.pointerId) {
      this.updateSeekDrag(event, bounds);
      return;
    }
    this.hoverX = Math.min(this.width, Math.max(0, (event.clientX - bounds.left) * this.width / Math.max(1, bounds.width)));
    const y = (event.clientY - bounds.top) * this.height / Math.max(1, bounds.height);
    this.syncBoxToViewport();
    if (this.drag && this.drag.pointerId === event.pointerId
      && (!this.drag.timeScale || this.drag.currentPointer || event.clientX !== this.drag.x)) {
      const drag = this.drag;
      drag.currentPointer = { x: event.clientX, y: event.clientY };
      const dx = (event.clientX - drag.x) * this.width / Math.max(1, bounds.width);
      const dy = (event.clientY - drag.y) * this.height / Math.max(1, bounds.height);
      const previousPreview = drag.preview;
      const effectModifiers = { ctrlKey: event.ctrlKey && !drag.gestureModifiers?.ctrl,
        metaKey: event.metaKey && !drag.gestureModifiers?.ctrl,
        shiftKey: event.shiftKey && !drag.gestureModifiers?.shift,
        altKey: event.altKey && !drag.gestureModifiers?.alt };
      const scale = drag.timeScale;
      const snapSelectionEdge = scale && !event.shiftKey
        ? (beat: number) => this.snapBeatNearNotes(beat, this.scoreX(beat), y, scale.selectedIds)
        : undefined;
      drag.preview = previewScoreDrag(drag, { x: dx, y: dy * (drag.velocityBarScale ?? 1) }, {
        time: this.timeGeometry, laneHeight: this.laneHeight, snapBeats: this.snapBeats(),
        shiftKey: this.preferences.matchesModifiers('freeGrid', drag.duplicate ? event : effectModifiers),
        retainPitch: drag.duplicate ? !!(event.ctrlKey || event.metaKey) : this.preferences.matchesModifiers('retainPitch', effectModifiers),
        scalePitchClasses: this.snapToScale() ? this.scalePitchClasses() : [],
        startBeat: this.editBounds()?.startBeat ?? 0,
        endBeat: this.editBounds()?.endBeat ?? this.model?.totalBeats ?? 1,
        snapSelectionEdge,
      });
      drag.current = drag.preview.find(note => note.id === drag.note.id) ?? drag.note;
      const pitchChanged = drag.preview.length !== previousPreview.length
        || drag.preview.some((note, index) => note.midi !== previousPreview[index]?.midi);
      if (pitchChanged || (drag.mode === 'velocity' && performance.now() - this.lastAudition > 300)) {
        this.auditionRequested.emit({ notes: drag.preview, held: drag.heldAudition });
        this.lastAudition = performance.now();
      }
      this.suppressClick ||= Math.abs(dx) + Math.abs(dy) > 3;
    }
    if (this.box) {
      this.box.endX = this.hoverX;
      this.box.endY = y;
    }
    if (this.shape) {
      const beat = this.beatAt(event);
      const selectedIds = new Set(this.selectedNoteIds());
      for (const note of this.model?.notes ?? []) {
        if (this.shape.mode === 'velocity' && selectedIds.size && !selectedIds.has(note.id)) continue;
        if (note.startBeat <= beat && beat < note.startBeat + note.durationBeats) {
          const midi = note.color === 'drums' ? note.midi : this.snapPitch(this.pitchMax - Math.floor((y + this.verticalOffset) / this.laneHeight));
          const velocity = Math.max(1, Math.min(127, Math.round(127 * (1 - y / this.scoreHeight))));
          this.shape.notes.set(note.id, { ...note, ...(this.shape.mode === 'pitch' ? { midi } : { velocity }) });
        }
      }
    }
    this.placementPointer = { clientX: event.clientX, clientY: event.clientY };
    this.updatePlacement(event);
    const area = this.hitAreaAt(event);
    this.hoveredNote = this.editable() && area && y < this.scoreHeight
      && !this.drag && !this.box && !this.shape && event.pointerType !== 'touch'
      ? { area, zone: this.hoverDragZone(area, this.hoverX, event) } : null;
    canvas.style.cursor = this.drag?.timeScale ? 'ew-resize'
      : this.hoveredNote ? (this.hoveredNote.zone === 'move' ? 'grab' : this.hoveredNote.zone === 'velocity' ? 'ns-resize' : 'ew-resize')
      : area ? 'pointer' : 'default';
    this.requestDraw(this.editable() ? 'overlay' : 'guides');
    const hidden = this.box || this.shape || event.pointerType === 'touch' || (y >= this.scoreHeight && this.drag?.mode !== 'velocity');
    if (hidden) this.timeTooltip.set(null);
    else if (this.drag) {
      const drag = this.drag;
      const end = drag.mode === 'duration';
      const current = drag.current.startBeat + (end ? drag.current.durationBeats : 0);
      const original = drag.note.startBeat + (end ? drag.note.durationBeats : 0);
      const signed = (value: number) => (value < 0 ? '' : '+') + value;
      const text = drag.mode === 'velocity' ? 'Velocity ' + drag.current.velocity + ' [' + signed(drag.current.velocity - drag.note.velocity) + ']'
        : (end ? 'End ' : 'Start ') + musicalTime(current, false, this.preferences.midiPpq()) + ' (' + musicalTime(current - original, true, this.preferences.midiPpq()) + ')'
          + (drag.mode === 'move' || drag.mode === 'pitch' ? ' [' + signed(drag.current.midi - drag.note.midi) + ' st.]' : '');
      this.timeTooltip.set({ text,
        x: Math.max(8, Math.min(this.hoverX + 14, this.width - 280)), y: Math.max(8, y > this.height - 60 ? y - 38 : y + 14) });
    } else if (!area) this.timeTooltip.set({ text: musicalTime(this.beatAt(event), false, this.preferences.midiPpq()),
      x: Math.max(8, Math.min(this.hoverX + 14, this.width - 140)), y: Math.max(8, y > this.height - 60 ? y - 38 : y + 14) });
    else this.timeTooltip.set(null);
    this.showNoteTooltip(this.drag || this.box || this.shape || event.pointerType === 'touch' ? undefined : area,
      this.hoverX, y);
  };

  private showNoteTooltip(area: NoteHitArea | undefined, x: number, y: number): void {
    if (!area) { this.noteTooltip.set(null); return; }
    const note = area.note;
    const name = note.trackName ?? this.model?.tracks.find(track => track.id === note.part)?.name ?? note.color;
    const order = note.trackOrder;
    const defaultName = `${note.color[0].toUpperCase()}${order}`;
    const sources: Record<PhraseSource, string> = {
      'global-generated': 'Global generated', 'global-edited': 'Global edited phrase',
      'section-generated': 'Section generated', 'section-edited': 'Section edited phrase',
      'global-section-harmony': 'Global track [Section harmony]',
      'global-section-rhythm': 'Global track [Section rhythm]',
      'global-section-harmony-rhythm': 'Global track [Section harmony] [Section rhythm]',
    };
    this.noteTooltip.set({
      time: musicalTime(note.startBeat, false, this.preferences.midiPpq()),
      track: order && name !== defaultName ? `${name} (#${order})` : name,
      color: `var(--role-${note.color})`,
      pitch: note.color === 'drums' ? this.midi.drumLabel(note.midi, this.drumSlots())
        : `${['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'][note.midi % 12]}${Math.floor(note.midi / 12) - 1} [${note.midi}]`,
      velocity: note.velocity, source: sources[note.phraseSource ?? 'global-generated'],
      x: Math.max(8, Math.min(x + 14, this.width - 328)),
      y: y + 110 <= this.height ? y + 14 : Math.max(8, y - 102),
    });
  }

  private readonly onPointerLeave = (): void => {
    this.noteTooltip.set(null); this.timeTooltip.set(null);
    this.placementPointer = null;
    this.placementPreview = null;
    this.hoverX = null;
    this.hoveredNote = null;
    this.requestDraw(this.editable() ? 'overlay' : 'guides');
  };

  private hitAreaAt(event: MouseEvent | PointerEvent): NoteHitArea | undefined {
    const canvas = this.app?.canvas;
    if (!canvas) return undefined;
    const bounds = canvas.getBoundingClientRect();
    return hitAreaAt(canvasPoint(event.clientX, event.clientY, bounds, { width: this.width, height: this.height }), {
      width: this.width, height: this.height, scoreHeight: this.scoreHeight, harmonicHeight: this.harmonicHeight,
      drumHeight: this.drumHeight, trackCount: this.model?.tracks.length ?? 0,
      editable: this.editable(), velocityVisible: this.velocityVisible() && !this.glideLane(), selectedIds: this.selectedNoteIds(),
      areas: this.hitAreas, columnCount: this.hitColumnCount, buckets: this.hitAreaBuckets,
    });
  }

  private beatAt(event: MouseEvent): number {
    const bounds = this.app!.canvas.getBoundingClientRect();
    return scoreBeat(canvasPoint(event.clientX, event.clientY, bounds, { width: this.width, height: this.height }).x, this.timeGeometry);
  }

  private updateSeekDrag(event: PointerEvent, bounds: DOMRect): void {
    const drag = this.seekDrag;
    if (!drag || (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 3)) return;
    drag.moved = true;
    const point = canvasPoint(event.clientX, event.clientY, bounds, { width: this.width, height: this.height });
    const x = Math.max(0, Math.min(this.width, point.x));
    const target = this.snapBeatNearNotes(scoreBeat(x, this.timeGeometry), x, point.y);
    if (target === drag.beat) return;
    drag.beat = target;
    this.seekRequested.emit(target);
  }

  private snapBeatNearNotes(beat: number, x: number, y: number, excludedIds?: ReadonlySet<string>): number {
    const grid = this.snapBeats();
    let target = grid > 0 ? Math.round(beat / grid) * grid : beat;
    const inDrums = y >= this.harmonicHeight && y < this.scoreHeight;
    const inPitches = y >= 0 && y < this.harmonicHeight;
    const midi = inPitches ? pitchAt(y, this.pitchGeometry, []) : null;
    let distance = 8;
    for (const onset of this.seekOnsets) {
      const nearby = onset.drum ? inDrums : midi !== null && Math.abs(onset.midi - midi) <= 6;
      const delta = Math.abs(onset.x - x);
      if (!nearby || delta >= distance || excludedIds?.has(onset.id)) continue;
      distance = delta;
      target = onset.beat;
    }
    return target;
  }

  private snapPitch(midi: number): number {
    return snapMidiToScale(midi, this.snapToScale() ? this.scalePitchClasses() : []);
  }
  private inScale(midi: number): boolean {
    return this.editable() && this.snapToScale() && this.scalePitchClasses().includes(midi % 12);
  }
  scaleColoringActive(): boolean {
    return this.editable() && this.snapToScale() && this.scalePitchClasses().length > 0;
  }
  private emptyCanvasPoint(event: MouseEvent): boolean {
    const bounds = this.app?.canvas.getBoundingClientRect();
    return !!bounds && event.clientX >= bounds.left && event.clientX < bounds.left + bounds.width
      && event.clientY >= bounds.top && event.clientY < bounds.top + bounds.height && !this.hitAreaAt(event);
  }
  private readonly onPointerDown = (event: PointerEvent): void => {
    this.noteTooltip.set(null); this.timeTooltip.set(null);
    if (event.pointerType === 'touch' && this.app) {
      event.preventDefault();
      this.touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      this.app.canvas.setPointerCapture(event.pointerId);
      if (this.touches.size > 1) {
        this.touchGesture = true;
        this.suppressClick = true;
        this.touchTap = null;
        if (this.placementDrag || this.drag?.heldAudition) this.auditionRequested.emit('cancel');
        if (this.placementDrag) this.app.canvas.style.cursor = 'default';
        this.placementDrag = null;
        this.drag = null;
        this.box = null;
        this.shape = null;
        this.seekDrag = null;
        this.pinch = this.pinchPosition();
        this.requestDraw();
        return;
      }
      if (this.touchGesture) return;
      // Defer empty-space touch seeking so a pinch cannot move the playhead.
      if (!this.placementDrag && this.editable() && !this.hitAreaAt(event)) {
        this.touchTap = { x: event.clientX, y: event.clientY };
        return;
      }
    }
    if (this.placementDrag) return;
    if (event.button === 0) this.suppressClick = false;
    if (!this.editable() && this.preferences.matchesShortcut('selectScoreNoteTrack', event)) {
      const area = this.hitAreaAt(event);
      if (area) {
        event.preventDefault();
        this.suppressClick = true;
        this.noteTrackSelected.emit(area.note);
        this.beginNoteTrackHold(event, area.note.part);
      }
      return;
    }
    if (event.button === 1) {
      event.preventDefault();
      if (!this.editable()) {
        const area = this.hitAreaAt(event);
        if (area && this.preferences.matchesShortcut('editScoreNote', event)) this.noteSelected.emit(area.note);
        return;
      }
    }
    if (!this.editable() || !this.app) return;
    event.preventDefault();
    this.app.canvas.focus?.();
    const area = this.hitAreaAt(event);
    if (this.preferences.matchesShortcut('applyPhrase', event)) this.middlePress = { pointerId: event.pointerId, startedEmpty: this.emptyCanvasPoint(event), canApply: false };
    const bounds = this.app.canvas.getBoundingClientRect();
    const { x, y } = canvasPoint(event.clientX, event.clientY, bounds, { width: this.width, height: this.height });
    if (!area && x >= 0 && x < this.width && y >= 0 && y < this.scoreHeight) {
      const clickSeek = this.preferences.matchesShortcut('seek', event);
      const plainLeft = event.pointerType !== 'touch' && event.button === 0
        && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
      const claimsEmptyGrid = ['addNote', 'addNoteFree', 'shapePitch', 'shapeVelocity', 'boxSelect', 'boxExtend', 'applyPhrase'] as const;
      if (plainLeft && !this.preferences.capturingShortcut()
        && (clickSeek || !claimsEmptyGrid.some(action => this.preferences.matchesShortcut(action, event)))) {
        const beat = clickSeek ? scoreBeat(x, this.timeGeometry) : undefined;
        this.seekDrag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, moved: false, beat };
        if (event.isTrusted) this.app.canvas.setPointerCapture(event.pointerId);
        if (beat !== undefined) this.seekRequested.emit(beat);
        return;
      }
      if (clickSeek) {
        this.seekRequested.emit(scoreBeat(x, this.timeGeometry));
        return;
      }
    }
    const edge = area ? this.noteDragZone(area, x) : null;
    const leftDrag = event.button === 0 && !this.preferences.capturingShortcut();
    const velocityBar = y >= this.scoreHeight && leftDrag;
    const selectedIds = this.selectedNoteIds();
    const ids = area && !selectedIds.includes(area.note.id) ? [area.note.id] : selectedIds;
    const velocitySelection = area && velocityBar && ids.length > 1 && this.preferences.matchesModifiers('scaleNoteVelocity', event)
      ? (this.model?.notes ?? []).filter(note => ids.includes(note.id)) : undefined;
    let velocityAnchor: number | undefined;
    if (area && velocitySelection && velocitySelection.length > 1) {
      const onsets = velocitySelection.map(note => note.startBeat);
      const first = Math.min(...onsets);
      const last = Math.max(...onsets);
      if (first < last) {
        if (area.note.startBeat === first) velocityAnchor = last;
        else if (area.note.startBeat === last) velocityAnchor = first;
      }
    }
    const timeScale = area && edge && y < this.scoreHeight && this.preferences.matchesShortcut('scaleNoteSelection', event)
      ? this.selectionTimeScale(area.note, edge) : undefined;
    const noteGestures = ['dragVelocity', 'dragDuration', 'dragPitch', 'trimStart', 'duplicateNotes', 'shapePitch', 'shapeVelocity', 'splitNote', 'deleteNote', 'boxSelect', 'boxExtend'] as const;
    const exactGesture = timeScale || noteGestures.some(id => this.preferences.matchesShortcut(id, event));
    const matches = (id: import('../../core/ui/shortcuts').ShortcutId) => velocityAnchor === undefined
      && (exactGesture || id === 'addNote' || id === 'addNoteFree'
        ? this.preferences.matchesShortcut(id, event) : this.preferences.matchesGesture(id, event));
    const trimStart = leftDrag && (matches('trimStart') || edge === 'start');
    const trimEnd = leftDrag && edge === 'duration';
    const velocity = velocityBar || matches('dragVelocity');
    if (matches('boxSelect') || matches('boxExtend') || (area && (matches('splitNote') || matches('deleteNote')))) {
      this.box = { x, y, endX: x, endY: y, anchorPitch: (y + this.verticalOffset) / this.laneHeight, pointerId: event.pointerId, previous: matches('boxExtend') ? this.selectedNoteIds() : [], split: matches('splitNote'), delete: matches('deleteNote'), select: matches('boxSelect') || matches('boxExtend') };
    } else if (!area && (matches('addNote') || matches('addNoteFree')) && !matches('shapePitch')) {
      const position = this.placementAt(event);
      if (!position) return;
      const duration = Math.min(this.placementDuration(), this.placementRoom(position));
      this.placementDrag = { position, pointerId: event.pointerId, clientX: event.clientX,
        initialDuration: duration, durationBeats: duration };
      this.app.canvas.style.cursor = 'ew-resize';
      this.auditionRequested.emit({ placement: position });
    } else if (matches('shapePitch') || matches('shapeVelocity')) {
      this.shape = { mode: matches('shapeVelocity') ? 'velocity' : 'pitch', pointerId: event.pointerId, notes: new Map() };
      this.onPointerMove(event);
    } else if (area && (velocity || (y < this.scoreHeight && (leftDrag || matches('duplicateNotes') || trimStart || trimEnd || matches('dragDuration') || matches('dragPitch'))))) {
      this.selectionChanged.emit(ids);
      const mode: PhraseDragMode = timeScale ? (edge === 'start' ? 'start' : 'duration')
        : velocity ? 'velocity' : matches('dragDuration') ? 'duration' : matches('dragPitch') ? 'pitch'
        : matches('duplicateNotes') ? 'move'
        : trimStart ? 'start'
        : trimEnd ? 'duration' : 'move';
      const originals = velocitySelection ?? (this.model?.notes ?? []).filter(note => ids.includes(note.id));
      const gesture = noteGestures.find(id => matches(id));
      const gestureModifiers = gesture ? this.preferences.shortcuts()[gesture].find(b => b.kind === 'mouse'
        && (!b.ctrl || event.ctrlKey || event.metaKey) && (!b.shift || event.shiftKey) && (!b.alt || event.altKey)) : undefined;
      const heldAudition = leftDrag && event.pointerType !== 'touch';
      const velocityBarScale = velocityBar ? COLLAPSED_LANE_HEIGHT / this.bottomLaneHeight() : undefined;
      this.drag = { note: area.note, x: event.clientX, y: event.clientY, pointerId: event.pointerId,
        current: area.note, mode, originals, preview: originals, gestureModifiers, timeScale, velocityAnchor, velocityBarScale, heldAudition,
        duplicate: !timeScale && matches('duplicateNotes'), lockPitch: area.note.color === 'drums' };
      this.auditionRequested.emit({ notes: originals, held: heldAudition });
      this.lastAudition = performance.now();
    }
    this.placementPreview = null;
    if (event.isTrusted) this.app.canvas.setPointerCapture(event.pointerId);
    this.hoveredNote = null;
    this.requestDraw();
  };

  private beginNoteTrackHold(event: PointerEvent, trackId: string): void {
    this.endNoteTrackHold();
    const hold = { pointerId: event.pointerId, trackId, active: false, timer: setTimeout(() => {
      if (this.noteTrackHold !== hold) return;
      hold.active = true;
      this.superSoloRequested.emit(trackId);
    }, 500) };
    this.noteTrackHold = hold;
    globalThis.addEventListener?.('pointerup', this.onGlobalPointerUp);
    globalThis.addEventListener?.('blur', this.onGlobalPointerBlur);
  }

  private endNoteTrackHold(): void {
    const hold = this.noteTrackHold;
    if (!hold) return;
    clearTimeout(hold.timer);
    this.noteTrackHold = undefined;
    globalThis.removeEventListener?.('pointerup', this.onGlobalPointerUp);
    globalThis.removeEventListener?.('blur', this.onGlobalPointerBlur);
    if (hold.active) this.superSoloRequested.emit(null);
  }

  private readonly onGlobalPointerUp = (event: PointerEvent): void => {
    if (this.noteTrackHold?.pointerId === event.pointerId) this.endNoteTrackHold();
  };
  private readonly onGlobalPointerBlur = (): void => this.endNoteTrackHold();

  private readonly onPointerUp = (event: PointerEvent): void => {
    this.syncBoxToViewport();
    const placement = this.placementDrag;
    if (placement?.pointerId === event.pointerId && event.button === 0) {
      this.updatePlacementDrag(placement, event.clientX, event);
      this.placementDrag = null;
      this.placementPointer = null;
      this.auditionRequested.emit('release');
      const canvas = this.app?.canvas;
      if (canvas) {
        canvas.style.cursor = 'default';
        if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
      }
      if (this.editable()) this.noteAdded.emit({ ...placement.position, durationBeats: placement.durationBeats });
      this.requestDraw('overlay');
      return;
    }
    if (this.seekDrag && this.seekDrag.pointerId === event.pointerId && this.app) {
      const canvas = this.app.canvas;
      this.updateSeekDrag(event, canvas.getBoundingClientRect());
      this.seekDrag = null;
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
      return;
    }
    if (this.touches.delete(event.pointerId)) {
      this.pinch = null;
      if (this.app?.canvas.hasPointerCapture(event.pointerId)) this.app.canvas.releasePointerCapture(event.pointerId);
      if (this.touchGesture) {
        if (!this.touches.size) this.touchGesture = false;
        return;
      }
      if (this.touchTap) {
        this.touchTap = null;
        this.seekRequested.emit(this.beatAt(event));
      }
    }
    if (this.middlePress?.pointerId === event.pointerId) {
      this.middlePress.canApply = this.middlePress.startedEmpty && this.emptyCanvasPoint(event) && !this.drag && !this.shape;
    }
    if (this.box?.pointerId === event.pointerId) {
      const box = this.box;
      this.box = null;
      const area = this.hitAreaAt(event);
      if (Math.abs(box.endX - box.x) + Math.abs(box.endY - box.y) < 3 && area) {
        if (box.split) {
          const grid = this.preferences.matchesModifiers('freeGrid', event) ? 0 : this.snapBeats();
          const beat = this.beatAt(event);
          this.splitRequested.emit({ id: area.note.id, beat: grid ? Math.round(beat / grid) * grid : beat });
        } else if (box.delete) this.deleteRequested.emit(area.note.id);
      } else if (box.select) {
        const ids = this.boxSelectionNoteIds(box);
        const previous = new Set(box.previous);
        const selectedByBox = new Set(ids);
        const removesSelection = ids.length > 0 && ids.every(id => previous.has(id));
        this.selectionChanged.emit(removesSelection
          ? box.previous.filter(id => !selectedByBox.has(id))
          : [...new Set([...box.previous, ...ids])]);
      }
    }
    if (this.drag?.pointerId === event.pointerId && (this.drag.timeScale || this.drag.velocityAnchor !== undefined)) this.onPointerMove(event);
    if (this.drag || this.shape) this.timeTooltip.set(null);
    if (this.shape?.pointerId === event.pointerId) {
      this.notesChanged.emit({ notes: [...this.shape.notes.values()], duplicate: false });
      this.shape = null;
    }
    if (this.drag?.pointerId === event.pointerId) {
      const changed = scoreDragChanged(this.drag);
      const { current, preview, duplicate, velocityAnchor, originals, heldAudition } = this.drag;
      this.drag = null;
      if (heldAudition) this.auditionRequested.emit('release');
      if (changed) {
        if (preview.length === 1 && !duplicate) this.noteChanged.emit(current);
        else {
          const notes = velocityAnchor === undefined ? preview : preview.filter((note, index) => note.velocity !== originals[index].velocity);
          this.notesChanged.emit({ notes, duplicate });
        }
      }
    }
    if (this.app?.canvas.hasPointerCapture(event.pointerId)) this.app.canvas.releasePointerCapture(event.pointerId);
    if (this.middlePress?.canApply) {
      this.middlePress = null;
      this.applyRequested.emit();
    }
    this.requestDraw();
  };
  private pinchPosition(): { distance: number; x: number; y: number } | null {
    const [first, second] = [...this.touches.values()];
    return first && second ? { distance: Math.hypot(second.x - first.x, second.y - first.y),
      x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 } : null;
  }
  private readonly onPointerCancel = (event?: PointerEvent): void => {
    if (event) this.touches.delete(event.pointerId);
    else this.touches.clear();
    this.placementPreview = null;
    if (this.placementDrag || this.drag?.heldAudition) this.auditionRequested.emit('cancel');
    if (this.placementDrag && this.app) this.app.canvas.style.cursor = 'default';
    this.placementDrag = null;
    if (!event || this.seekDrag?.pointerId === event.pointerId) this.seekDrag = null;
    this.pinch = null;
    this.touchTap = null;
    this.touchGesture = this.touches.size > 0;
    this.drag = null; this.box = null; this.shape = null; this.middlePress = null;
    this.timeTooltip.set(null);
    this.requestDraw();
  };
  private readonly onLostPointerCapture = (event: PointerEvent): void => {
    if (this.seekDrag?.pointerId === event.pointerId) this.seekDrag = null;
    if (this.placementDrag?.pointerId === event.pointerId || this.drag?.pointerId === event.pointerId) this.onPointerCancel(event);
  };
  private readonly onAuxClick = (event: MouseEvent): void => {
    if (!this.preferences.matchesShortcut('applyPhrase', event)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!this.editable()) return;
    const canApply = this.middlePress?.canApply;
    this.middlePress = null;
    if (canApply && this.emptyCanvasPoint(event)) this.applyRequested.emit();
  };
  private updatePlacement(event: MouseEvent): void {
    const binding = [...this.preferences.shortcuts().addNoteFree, ...this.preferences.shortcuts().addNote].find(binding =>
      this.preferences.matchesShortcut('addNoteFree', { ...event, button: Number(binding.input), ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey, altKey: event.altKey } as MouseEvent)
      || this.preferences.matchesShortcut('addNote', { ...event, button: Number(binding.input), ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey, altKey: event.altKey } as MouseEvent));
    const gesture = { button: Number(binding?.input ?? 0), ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey, altKey: event.altKey } as MouseEvent;
    this.placementPreview = !event.buttons && !this.drag && !this.box && !this.shape
      && (this.preferences.matchesShortcut('addNote', gesture) || this.preferences.matchesShortcut('addNoteFree', gesture)) && !this.preferences.matchesGesture('shapePitch', gesture)
      ? this.placementAt({ ...gesture, clientX: event.clientX, clientY: event.clientY } as MouseEvent) : null;
  }
  private readonly onModifiersChanged = (state: ModifierState): void => {
    if (!state.active) {
      if (this.placementDrag || this.drag) this.onPointerCancel();
      if (this.placementPointer) this.onPointerLeave();
      return;
    }
    const placement = this.placementDrag;
    if (placement) {
      if (placement.currentX !== undefined) {
        this.updatePlacementDrag(placement, placement.currentX, state);
        this.requestDraw('overlay');
      }
      return;
    }
    if (this.drag?.duplicate || (this.drag?.timeScale && this.drag.currentPointer)) {
      const { x, y } = this.drag.currentPointer ?? this.drag;
      this.onPointerMove({ clientX: x, clientY: y, pointerId: this.drag.pointerId,
        ctrlKey: state.ctrlKey, metaKey: state.metaKey, shiftKey: state.shiftKey, altKey: state.altKey } as PointerEvent);
      return;
    }
    if (!this.editable() || !this.placementPointer || this.drag || this.box || this.shape) return;
    const event = { ...this.placementPointer, ctrlKey: state.ctrlKey, metaKey: state.metaKey,
      shiftKey: state.shiftKey, altKey: state.altKey } as MouseEvent;
    const previous = this.placementPreview;
    this.updatePlacement(event);
    const next = this.placementPreview;
    const area = this.hitAreaAt(event);
    const previousZone = this.hoveredNote?.zone;
    if (this.hoveredNote && area) {
      this.hoveredNote = { area, zone: this.hoverDragZone(area, this.hoverX ?? 0, event) };
      if (this.app) this.app.canvas.style.cursor = this.hoveredNote.zone === 'move' ? 'grab' : this.hoveredNote.zone === 'velocity' ? 'ns-resize' : 'ew-resize';
    }
    if (previous?.midi !== next?.midi || previous?.startBeat !== next?.startBeat || previous?.trackId !== next?.trackId
      || !!previous !== !!next || previousZone !== this.hoveredNote?.zone) this.requestDraw();
  };
  private placementRoom(position: ScorePlacement): number {
    const timelineEnd = (this.model?.timelineStartBeat ?? 0) + (this.model?.totalBeats ?? 1);
    return (this.editBounds()?.endBeat ?? timelineEnd) - position.startBeat;
  }
  private updatePlacementDrag(drag: ScorePlacementDrag, clientX: number, modifiers: Pick<MouseEvent, 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>): void {
    const dx = clientX - drag.clientX;
    if (drag.currentX === undefined && Math.abs(dx) < 3) return;
    const bounds = this.app?.canvas.getBoundingClientRect();
    if (!bounds) return;
    drag.currentX = clientX;
    const { totalBeats, horizontalScale } = this.timeGeometry;
    const delta = dx * totalBeats / (Math.max(1, bounds.width) * horizontalScale);
    const grid = this.preferences.matchesModifiers('freeGrid', modifiers) ? 0 : this.snapBeats();
    drag.durationBeats = placementDragDuration(drag.initialDuration + delta, this.placementRoom(drag.position), grid);
  }
  private placementAt(event: MouseEvent): ScorePlacement | null {
    if (!this.editable() || this.hitAreaAt(event) || !this.app || !this.model) return null;
    const bounds = this.app.canvas.getBoundingClientRect();
    const { x, y } = canvasPoint(event.clientX, event.clientY, bounds, { width: this.width, height: this.height });
    if (x < 0 || x >= this.width || y < 0 || y >= this.scoreHeight) return null;
    const midi = pitchAt(y, this.pitchGeometry, this.drumPitches);
    const grid = this.preferences.matchesShortcut('addNoteFree', event) ? 0 : this.snapBeats();
    const rawBeat = scoreBeat(x, this.timeGeometry);
    const startBeat = grid ? Math.round(rawBeat / grid) * grid : rawBeat;
    const range = this.editBounds();
    if (range && (rawBeat < range.startBeat || rawBeat >= range.endBeat
      || startBeat < range.startBeat || startBeat >= range.endBeat)) return null;
    const drum = y >= this.harmonicHeight && this.drumPitches.length > 0;
    const row = drum ? this.drumRows[Math.min(this.drumRows.length - 1,
      Math.floor((y - this.harmonicHeight) / this.drumHeight * this.drumRows.length))] : undefined;
    const track = row ? this.model.tracks.find(track => track.id === row.trackId) : undefined;
    return { ...(track ? { trackId: track.id } : {}), midi: drum ? midi : this.snapPitch(midi), startBeat };
  }

  private resizeRenderer(): void {
    const host = this.rendererHost().nativeElement;
    const width = Math.floor(host.clientWidth);
    const height = Math.floor(host.clientHeight);
    if (width <= 0 || height <= 0) return;
    this.width = width;
    this.height = height;
    if (this.guides) for (const guide of Object.values(this.guides)) guide.height = height;
    this.app?.renderer.resize(width, height);
    this.drawStatic(true);
  }

  private hoverDragZone(area: NoteHitArea, x: number, event: MouseEvent): 'start' | 'move' | 'duration' | 'velocity' {
    const gesture = { button: 0, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey, altKey: event.altKey } as MouseEvent;
    const edge = this.noteDragZone(area, x);
    if (this.preferences.matchesShortcut('scaleNoteSelection', gesture) && this.selectionTimeScale(area.note, edge)) return edge;
    const actions = ['dragVelocity', 'dragDuration', 'dragPitch', 'trimStart', 'duplicateNotes'] as const;
    const action = actions.find(id => this.preferences.matchesShortcut(id, gesture))
      ?? actions.find(id => this.preferences.matchesGesture(id, gesture));
    if (action === 'dragVelocity') return 'velocity';
    if (action === 'dragDuration') return 'duration';
    if (action === 'trimStart') return 'start';
    if (action) return 'move';
    return edge;
  }
  private selectionTimeScale(note: ScoreCanvasNote, zone: 'start' | 'move' | 'duration'): ScoreDrag['timeScale'] {
    const ids = this.selectedNoteIds();
    if (zone === 'move' || ids.length < 2 || !ids.includes(note.id)) return;
    const selectedIds = new Set(ids);
    const notes = (this.model?.notes ?? []).filter(candidate => selectedIds.has(candidate.id));
    if (notes.length < 2) return;
    const start = Math.min(...notes.map(candidate => candidate.startBeat));
    const end = Math.max(...notes.map(candidate => candidate.startBeat + candidate.durationBeats));
    if (zone === 'start' && note.startBeat === start) return { anchor: end, edge: start, selectedIds };
    if (zone === 'duration' && note.startBeat + note.durationBeats === end) return { anchor: start, edge: end, selectedIds };
    return undefined;
  }
  private noteDragZone(area: NoteHitArea, x: number, altKey = false): 'start' | 'move' | 'duration' {
    return noteDragZone(area, x, altKey);
  }

  private syncRecordingLayer(stage: Container, notes: PixiGraphics): void {
    const layer = this.recordingLayer;
    if (this.recordingColumnActive()) {
      if (layer) return;
      const container = new pixi.Container();
      const grid = new pixi.Graphics({ roundPixels: false });
      const column = new pixi.Sprite(pixi.Texture.WHITE);
      column.visible = false;
      stage.addChildAt(container, stage.getChildIndex(notes));
      container.addChild(grid, column, notes);
      notes.visible = true;
      this.recordingLayer = { container, grid, column };
    } else if (layer) {
      stage.addChildAt(notes, stage.getChildIndex(layer.container));
      layer.container.destroy({ children: true });
      this.recordingLayer = undefined;
    }
  }

  private drawStatic(preservePitchPosition = false): void {
    this.noteTooltip.set(null); this.timeTooltip.set(null);
    this.placementPreview = null;
    const model = this.model;
    if (!model || !this.app || this.width <= 0 || this.height <= 0) return;
    const notesGraphics = this.staticGraphics;
    const Color = this.colorClass;
    if (!notesGraphics || !Color) return;
    this.noteLabels?.removeChildren().forEach(child => child.destroy({ children: true }));
    this.syncRecordingLayer(this.app.stage, notesGraphics);
    let graphics = this.recordingLayer?.grid ?? notesGraphics;
    graphics.clear();
    this.hitAreas = [];
    this.seekOnsets = [];
    this.hoveredNote = null;
    this.hitAreaBuckets.clear();
    const { tracks, notes, sections, selectedTrackId, hiddenTrackIds } = model;
    const totalBeats = Math.max(1, model.totalBeats);
    const focus = this.pendingSectionFocus;
    if (focus) {
      this.pendingSectionFocus = null;
      if ('fullScore' in focus) {
        this.horizontalScale = 1;
        this.horizontalOffset = 0;
      } else {
        const origin = model.timelineStartBeat ?? 0;
        Object.assign(this, sectionViewport(focus.startBeat - origin, focus.endBeat - origin, totalBeats));
      }
    }
    const scoreHeight = this.scoreHeight;
    const previousLaneHeight = this.laneHeight;
    this.hitColumnCount = Math.max(1, Math.ceil(this.width / HIT_BUCKET_WIDTH));
    const rootStyle = getComputedStyle(document.documentElement);
    const colorCache = new Map<string, { value: number; alpha: number }>();
    const color = (name: string): { value: number; alpha: number } => {
      const cached = colorCache.get(name);
      if (cached) return cached;
      const parsed = new Color(rootStyle.getPropertyValue(name).trim() || '#000000');
      const value = { value: parsed.toNumber(), alpha: parsed.alpha };
      colorCache.set(name, value);
      return value;
    };
    const fill = (x: number, y: number, width: number, height: number, name: string, alpha = 1): void => {
      const bottom = Math.min(scoreHeight, y + height);
      y = Math.max(0, y);
      height = bottom - y;
      if (width <= 0 || height <= 0) return;
      const parsed = color(name);
      graphics.rect(x, y, width, height).fill({ color: parsed.value, alpha: parsed.alpha * alpha });
    };
    const line = (x1: number, y1: number, x2: number, y2: number, name: string, alpha = 1): void => {
      const parsed = color(name);
      // Match a centered, one-CSS-pixel butt-cap stroke without constructing
      // and triangulating a stroked path for each axis-aligned grid line.
      if (x1 === x2) graphics.rect(x1 - 0.5, Math.min(y1, y2), 1, Math.abs(y2 - y1))
        .fill({ color: parsed.value, alpha: parsed.alpha * alpha });
      else graphics.rect(Math.min(x1, x2), y1 - 0.5, Math.abs(x2 - x1), 1)
        .fill({ color: parsed.value, alpha: parsed.alpha * alpha });
    };

    graphics.rect(0, 0, this.width, this.height).fill({ color: color('--surface-score').value });
    const ghosts = this.editable() ? this.ghostNotes() : [];
    const visibleNotes = notes.filter(note => !hiddenTrackIds.has(note.part));
    const { notePitchMin, notePitchMax } = (this.editable() ? null : this.overviewNotePitchBounds())
      ?? harmonicNotePitchBounds(visibleNotes);
    const phrasePitchMin = Math.max(0, notePitchMin - 2);
    const phrasePitchMax = Math.min(127, notePitchMax + 2);
    const drumTracks = tracks.filter(track => track.color === 'drums');
    this.drumRows = drumTracks.filter(track => !hiddenTrackIds.has(track.id)).map(track => {
      const midi = track.drumPitch ?? visibleNotes.find(note => note.part === track.id)?.midi
        ?? ghosts.find(note => note.part === track.id)?.midi ?? 36;
      const duplicate = drumTracks.filter(other => (other.drumPitch ?? 36) === midi).length > 1;
      return { trackId: track.id, midi, label: drumInstrumentName(midi).toUpperCase()
        + (duplicate ? '[' + (track.trackOrder ?? drumTracks.indexOf(track) + 1) + ']' : '') };
    });
    for (const note of ghosts.filter(note => note.color === 'drums')) {
      if (!this.drumRows.some(row => row.trackId === note.part)) {
        this.drumRows.push({ trackId: note.part, midi: note.midi, label: drumInstrumentName(note.midi).toUpperCase() });
      }
    }
    this.drumRows.reverse();
    this.drumPitches = this.drumRows.map(row => row.midi);
    const hasDrums = this.drumRows.length > 0;
    this.drumHeight = hasDrums ? Math.min(scoreHeight * 0.27, Math.max(36, this.drumPitches.length * 14)) : 0;
    this.harmonicHeight = scoreHeight - this.drumHeight;
    const range = overviewPitchRange(notePitchMin, notePitchMax, this.harmonicHeight);
    this.pitchMin = this.editable() ? 0 : range.pitchMin;
    this.pitchMax = this.editable() ? 127 : range.pitchMax;
    if (this.pendingEditPitchFocus && this.notesReady()) {
      this.pendingEditPitchFocus = false;
      // Fit the phrase initially, but keep every MIDI pitch reachable by zooming and scrolling.
      this.verticalScale = Math.min(this.maxVerticalScale,
        this.harmonicHeight > 0 ? 128 / (phrasePitchMax - phrasePitchMin + 1) : 1);
      const phraseCenter = (notePitchMin + notePitchMax) / 2;
      this.verticalOffset = (this.pitchMax - phraseCenter + 0.5) * this.laneHeight - this.harmonicHeight / 2;
    } else {
      this.verticalScale = Math.min(this.maxVerticalScale, this.verticalScale);
      if (preservePitchPosition) {
        // Layout changes resize pitch rows; retain the same top pitch rather than a pixel offset.
        this.verticalOffset *= this.laneHeight / previousLaneHeight;
      }
    }
    this.updateViewport();
    const recordingPitches = this.editable() ? this.recordingPitches() : [];
    if (this.harmonicHeight > 0 && recordingPitches.some(midi => {
      const top = (this.pitchMax - midi) * this.laneHeight - this.verticalOffset;
      return top < -0.5 || top + this.laneHeight > this.harmonicHeight + 0.5;
    })) {
      // Expand the current visible slice, retaining pitches the user was already viewing.
      const topPitch = this.pitchMax - this.verticalOffset / this.laneHeight;
      const bottomPitch = topPitch - this.harmonicHeight / this.laneHeight + 1;
      const low = Math.max(0, Math.min(bottomPitch, ...recordingPitches) - 2);
      const high = Math.min(127, Math.max(topPitch, ...recordingPitches) + 2);
      this.verticalScale = Math.min(this.verticalScale, 128 / (high - low + 1));
      this.verticalOffset = (this.pitchMax - (high + low) / 2 + 0.5) * this.laneHeight - this.harmonicHeight / 2;
      this.updateViewport();
    }
    const rows: { midi: number; label: string; tooltip?: string; y: number; height: number; drum: boolean; black: boolean; inScale: boolean }[] = [];
    for (let midi = this.pitchMax; midi >= this.pitchMin && this.harmonicHeight > 0; midi--) {
      const y = (this.pitchMax - midi) * this.laneHeight - this.verticalOffset;
      if (y + this.laneHeight <= 0 || y >= this.harmonicHeight) continue;
      const black = [1, 3, 6, 8, 10].includes(midi % 12);
      const h = Math.min(this.harmonicHeight, y + this.laneHeight) - Math.max(0, y);
      fill(0, y, this.width, h, black ? '--score-pitch-band' : '--score-row-even');
      // Shade blocked pitches before drawing pitch and time grid subdivisions.
      if (this.scaleColoringActive() && !this.inScale(midi)) fill(0, Math.max(0, y), this.width, h, '--score-out-of-scale');
      if (midi % 12 !== 11) line(0, Math.max(0, y), this.width, Math.max(0, y), '--grid-subdivision');
      rows.push({ midi, label: midi % 12 === 0 ? `C${Math.floor(midi / 12) - 1}` : '', y: Math.max(0, y), height: h, drum: false, black, inScale: this.inScale(midi) });
    }
    const drumRowHeight = this.drumHeight / Math.max(1, this.drumPitches.length);
    this.drumRows.forEach(({ midi, label }, index) => {
      const y = this.harmonicHeight + index * drumRowHeight;
      fill(0, y, this.width, drumRowHeight, index % 2 ? '--score-row-odd' : '--score-row-even');
      line(0, y, this.width, y, '--border-subtle');
      rows.push({ midi, label, tooltip: this.midi.drumLabel(midi, this.drumSlots()), y, height: drumRowHeight, drum: true, black: false, inScale: false });
    });
    if (this.drumHeight > 0) line(0, this.harmonicHeight + 0.5, this.width, this.harmonicHeight + 0.5, '--border-strong');
    // Horizontal panning changes note geometry but leaves the pitch gutter
    // unchanged. Retain its signal value so Angular can skip those DOM updates.
    const previousRows = untracked(this.gutterRows);
    if (previousRows.length !== rows.length || rows.some((row, index) => {
      const previous = previousRows[index];
      return row.midi !== previous.midi || row.label !== previous.label || row.tooltip !== previous.tooltip
        || row.y !== previous.y || row.height !== previous.height || row.drum !== previous.drum
        || row.black !== previous.black || row.inScale !== previous.inScale;
    })) this.gutterRows.set(rows);
    const beatWidth = this.width * this.horizontalScale / totalBeats;
    // Reveal successively finer divisions only when they have room in CSS
    // pixels. At overview scale, continue thinning beyond individual bars.
    let gridStep = this.editable() ? this.snapBeats() * 4 : 1;
    while (beatWidth * gridStep / 4 < MIN_TIME_GRID_SPACING) gridStep *= 2;
    // Fade smoothly with zoom rather than jumping in brightness at each
    // subdivision threshold. Keep a faint floor for orientation at song scale.
    const timeGridAlpha = Math.max(0.22, Math.min(1, Math.sqrt(beatWidth / (MIN_TIME_GRID_SPACING * 4))));
    const origin = model.timelineStartBeat ?? 0;
    const firstStep = Math.ceil((origin + this.horizontalOffset * totalBeats) * 4 / gridStep) * gridStep;
    const lastStep = Math.min((origin + totalBeats) * 4, Math.ceil((origin + (this.horizontalOffset + 1 / this.horizontalScale) * totalBeats) * 4));
    for (let sixteenth = firstStep; sixteenth <= lastStep; sixteenth += gridStep) {
      const x = Math.floor(this.scoreX(sixteenth / 4)) + 0.5;
      const beat = sixteenth / 4;
      const gridColor = sixteenth % 16 === 0 ? '--grid-measure'
        : sixteenth % 4 === 0 ? '--grid-beat'
          : sixteenth % 2 === 0 ? '--grid-eighth' : '--grid-step';
      line(x, 0, x, this.height, gridColor, timeGridAlpha * (sixteenth % 16 === 0 ? 1 : 0.92));
      if (beat === origin + totalBeats) break;
    }
    for (const section of sections) {
      const x = Math.floor(this.scoreX(section.startBeat)) + 0.5;
      if (x < 0 || x > this.width) continue;
      line(x, 0, x, scoreHeight, '--grid-measure', timeGridAlpha);
    }
    if (this.preferences.scoreChordGrid()) for (const boundary of this.chordBoundaries()) {
      const x = Math.floor(this.scoreX(boundary.beat)) + 0.5;
      if (x < 0 || x > this.width) continue;
      const tint = new Color(`hsl(${boundary.hue} ${rootStyle.getPropertyValue('--chordlet-foreground-tone').trim()})`);
      graphics.rect(x - 0.5, 0, 1, scoreHeight).fill({ color: tint.toNumber(), alpha: tint.alpha * 0.175 });
    }
    // Pitch increases upward: the B/C boundary sits below C, not above it.
    // Use absolute MIDI octaves so brightness stays consistent while zooming or scrolling.
    const resolution = this.app.renderer?.resolution ?? 1;
    const octaveLineHeight = Math.max(1, Math.round(resolution)) / resolution;
    const octaveLines: { midi: number; y: number; height: number; opacity: number }[] = [];
    for (let midi = 12; midi <= 120; midi += 12) {
      const y = (this.pitchMax - midi + 1) * this.laneHeight - this.verticalOffset;
      if (midi <= this.pitchMin || midi > this.pitchMax || y <= 0 || y >= this.harmonicHeight) continue;
      // Filled, pixel-aligned strips avoid antialiasing different octaves to different brightnesses.
      const top = Math.round(y * resolution) / resolution;
      const height = Math.min(octaveLineHeight, this.harmonicHeight - top);
      if (height <= 0) continue;
      const opacity = 0.1 + 0.4 * midi / 120;
      fill(0, top, this.width, height, '--score-octave-line', opacity);
      octaveLines.push({ midi, y: top, height, opacity });
    }
    const previousLines = untracked(this.octaveLines);
    if (previousLines.length !== octaveLines.length || octaveLines.some((line, index) => {
      const previous = previousLines[index];
      return line.midi !== previous.midi || line.y !== previous.y
        || line.height !== previous.height || line.opacity !== previous.opacity;
    })) this.octaveLines.set(octaveLines);
    line(0, scoreHeight + 0.5, this.width, scoreHeight + 0.5, '--border-default');
    line(0, 0.5, this.width, 0.5, '--border-default');
    line(0.5, 0, 0.5, this.height, '--border-default');
    line(this.width - 0.5, 0, this.width - 0.5, this.height, '--border-default');

    if (graphics !== notesGraphics) {
      graphics = notesGraphics;
      graphics.clear();
    }
    const trackIndexes = new Map(tracks.flatMap((track, index) => (track.trackIds ?? [track.id]).map(id => [id, index] as const)));
    const editable = this.editable();
    const velocityVisible = this.velocityVisible();
    const bottomLaneHeight = this.bottomLaneHeight();
    const activeGlide = this.glideLane();
    const glideCurves = this.glideCurves();
    if (editable && velocityVisible && glideCurves && (glideCurves.pitch.length || glideCurves.volume.length)) {
      const geometry = this.timeGeometry;
      const origin = this.glideOrigin();
      const bounds = this.glideBounds();
      const start = Math.max(bounds.startBeat, scoreBeat(0, geometry) - origin);
      const end = Math.min(bounds.endBeat, scoreBeat(this.width, geometry) - origin);
      for (const lane of GLIDE_LANES) {
        if (lane === activeGlide) continue;
        const visible = clipGlideSegments(glideCurves[lane], start, end);
        if (!visible.length) continue;
        for (const segment of visible) {
          graphics.moveTo(scoreX(segment.startBeat + origin, geometry), scoreHeight + glideLaneY(lane, segment.startValue, bottomLaneHeight, this.glidePitchRange()))
            .lineTo(scoreX(segment.endBeat + origin, geometry), scoreHeight + glideLaneY(lane, segment.endValue, bottomLaneHeight, this.glidePitchRange()));
        }
        const ghost = color(lane === 'pitch' ? '--pitch-glide-color' : '--volume-glide-color');
        graphics.stroke({ color: ghost.value, alpha: ghost.alpha * LANE_GHOST_ALPHA, width: 1 });
      }
    }
    const noteShapeMode = editable ? 'classic' : this.preferences.scoreNoteShape();
    const geometry = this.timeGeometry;
    const drumRowIndex = new Map(this.drumRows.map((row, index) => [row.trackId, index]));
    const trackGlides = this.trackGlides();
    const hasGlides = trackGlides.size > 0;
    const pitchRowHeight = this.laneHeight;
    // Percussion rows identify instruments, so show detune within the instrument row.
    const drumBendScale = drumRowHeight * 0.375 / PITCH_GLIDE_SEMITONES;
    const progressive = this.preferences.appearance().progressiveTrackColoring !== false;
    const noteColorCache = new Map<string, { value: number; alpha: number }>();
    const tokens = new Map<string, string>();
    const token = (name: string): string => {
      let value = tokens.get(name);
      if (value === undefined) { value = rootStyle.getPropertyValue(name).trim(); tokens.set(name, value); }
      return value;
    };
    // Ghosts paint first and stay out of the note selection and editing hit areas.
    for (let index = 0; index < ghosts.length + notes.length; index++) {
      const ghost = index < ghosts.length;
      const note = ghost ? ghosts[index] : notes[index - ghosts.length];
      const sourceIndex = trackIndexes.get(note.part);
      const trackIndex = note.color === 'drums' ? 1 : 0;
      if (!ghost && (sourceIndex === undefined || hiddenTrackIds.has(note.part))) continue;
      const drumIndex = note.color === 'drums' ? drumRowIndex.get(note.part) : undefined;
      if (note.color === 'drums' && (!this.drumHeight || drumIndex === undefined)) continue;
      const x = scoreX(note.startBeat, geometry);
      const noteWidth = Math.max(3, note.durationBeats * beatWidth);
      if (x + noteWidth < 0 || x > this.width) continue;
      const curves = hasGlides ? trackGlides.get(note.part) : undefined;
      const glides = curves && this.sampleNoteGlides(note, curves);
      const onsetPitch = glides?.onsetPitch ?? 0;
      const releasePitch = glides?.releasePitch ?? 0;
      const bendScale = (onsetPitch || releasePitch) && noteShapeMode !== 'classic'
        && (noteShapeMode !== 'instrument' || instrumentEnvelope(note.instrumentProgram ?? 0, note.color === 'drums') === 'plucky')
        ? (note.color === 'drums' ? drumBendScale : pitchRowHeight) : 0;
      const pitchShifted = bendScale !== 0;
      const tipOffset = pitchShifted ? (onsetPitch - releasePitch) * bendScale : 0;
      const centerY = (drumIndex !== undefined
        ? this.harmonicHeight + (drumIndex + 0.5) * drumRowHeight
        : (this.pitchMax - note.midi + 0.5) * pitchRowHeight - this.verticalOffset) - onsetPitch * bendScale;
      const top = note.color === 'drums' ? this.harmonicHeight : 0;
      const bottom = note.color === 'drums' ? scoreHeight : this.harmonicHeight;
      const rowHeight = note.color === 'drums' ? drumRowHeight : pitchRowHeight;
      const halfHeight = rowHeight * 0.375;
      if (pitchShifted
        ? centerY + halfHeight + Math.max(0, tipOffset) <= top || centerY - halfHeight + Math.min(0, tipOffset) >= bottom
        : centerY < top || centerY >= bottom) continue;
      if (editable && x >= 0) {
        this.seekOnsets.push({ id: note.id, x, beat: note.startBeat, midi: note.midi, drum: note.color === 'drums' });
      }
      const y = pitchShifted ? centerY - halfHeight : Math.max(top, centerY - halfHeight);
      const noteHeight = pitchShifted ? 2 * halfHeight : Math.min(bottom, centerY + halfHeight) - y;
      const selected = selectedTrackId === note.part;
      const gain = glides?.volume ?? 1;
      const velocityFraction = Math.max(0, Math.min(127, note.velocity)) / 127;
      const fillOpacity = 0.15 + velocityFraction * gain * 0.65;
      const glideBrightness = gain === 1 ? 1 : fillOpacity / (0.15 + velocityFraction * 0.65);
      const opacityFloor = editable ? 0.5 : 0.4;
      const opacity = selected ? note.opacity - (note.opacity - opacityFloor) * (1 - gain)
        : editable ? 0.3 * glideBrightness : 0.3 + velocityFraction * gain * 0.5;
      const noteColors = COLORS[note.color];
      const order = progressive ? (note.trackOrder ?? 1) - 1 : 0;
      const count = note.trackCount ?? 1;
      const paletteKey = `${note.color}:${order}:${count}`;
      let parsedNote = noteColorCache.get(paletteKey);
      if (!parsedNote) {
        const mixed = new Color(trackColor(note.color, order, count, token));
        parsedNote = { value: mixed.toNumber(), alpha: mixed.alpha };
        noteColorCache.set(paletteKey, parsedNote);
      }
      if (ghost) {
        const parsed = parsedNote;
        if (noteHeight > 0) this.noteShape(graphics, x, y, noteWidth, noteHeight, Math.min(3, noteHeight / 2), note, 0, noteShapeMode)
          ?.stroke({ color: parsed.value, alpha: note.opacity * parsed.alpha * 0.5 * glideBrightness, width: 1 });
        continue;
      }
      if (noteHeight > 0 && selected && (!editable || note.color === 'drums')) {
        const glow = color(noteColors.glow);
        for (let radius = 6; radius >= 1; radius--) {
          const alpha = glideBrightness * (7 - radius) / 15;
          if (!editable && noteShapeMode !== 'classic') {
            this.noteShape(graphics, x - radius, y - radius, noteWidth + radius * 2, noteHeight + radius * 2, 0, note, tipOffset, noteShapeMode, pitchShifted)
              ?.fill({ color: glow.value, alpha: glow.alpha * alpha });
          } else {
            fill(x - radius, y - radius, noteWidth + radius * 2, noteHeight + radius * 2, noteColors.glow, alpha);
          }
        }
      }
      const parsed = parsedNote;
      if (noteHeight > 0) {
        const shape = this.noteShape(graphics, x, y, noteWidth, noteHeight, Math.min(3, noteHeight / 2), note, tipOffset, noteShapeMode, pitchShifted);
        if (!shape) continue;
        const logNote = noteShapeMode === 'instrument-log';
        // Miter joins spike at the steep start of short log notes. Fit the bevel stroke into the row's remaining quarter.
        const outline: StrokeStyle = {
          color: parsed.value,
          alpha: opacity * parsed.alpha,
          width: logNote ? Math.min(1, rowHeight / 4) : 1,
          join: logNote || tipOffset ? 'bevel' : 'miter',
        };
        if (!editable && this.preferences.scoreOutlineOtherTracks() && !selected) {
          shape.stroke(outline);
        } else {
          shape.fill({ color: parsed.value, alpha: fillOpacity * parsed.alpha })
            .stroke(outline);
        }
        if (editable && noteWidth > 5 && this.noteLabels) {
          const labelText = `${['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'][note.midi % 12]}${Math.floor(note.midi / 12) - 1}`;
          const fontSize = Math.min(9, Math.max(5, noteHeight - 1));
          const label = new pixi.Text({ text: labelText, style: { fontFamily: 'monospace', fontSize, fill: '#f4fbff' } }) as PixiText;
          label.x = x + 3;
          label.y = y + (noteHeight - label.height) / 2;
          label.alpha = 0.9;
          const clip = new pixi.Graphics();
          clip.rect(x, y, noteWidth, noteHeight).fill(0xffffff);
          label.mask = clip;
          this.noteLabels.addChild(clip, label);
        }
      }
      if (velocityVisible && (!activeGlide || editable)) {
        const velocityHeight = Math.max(2, note.velocity / 127 * bottomLaneHeight);
        const velocityAlpha = activeGlide ? LANE_GHOST_ALPHA * (selected ? 1 : 0.6) : selected ? 0.9 : 0.32 * 0.8;
        graphics.rect(x, this.height - velocityHeight, activeGlide ? 1 : 2, velocityHeight)
          .fill({ color: parsedNote.value, alpha: velocityAlpha * parsedNote.alpha });
      }
      if (noteHeight <= 0) continue;
      const hitHalfHeight = Math.max(3, halfHeight);
      const hitY = Math.max(top, centerY - hitHalfHeight + Math.min(0, tipOffset));
      const hitArea: NoteHitArea = {
        note,
        trackIndex,
        visualBounds: { x, y, width: noteWidth, height: noteHeight },
        tipOffset,
        pitchShifted,
        glideBrightness,
        x: Math.max(0, x - 1),
        y: hitY,
        width: Math.min(this.width, x + Math.max(5, noteWidth + 2)) - Math.max(0, x - 1),
        height: Math.min(bottom, centerY + hitHalfHeight + Math.max(0, tipOffset)) - hitY,
      };
      this.hitAreas.push(hitArea);
      addHitArea(hitArea, this.hitColumnCount, this.hitAreaBuckets);
    }

    this.requestDraw('static');
  }

  private sampleNoteGlides(note: ScoreCanvasNote, curves: PhraseGlides): NoteGlideSamples {
    const cached = this.glideSamples.get(note);
    if (cached?.curves === curves) return cached;
    const samples = {
      curves,
      onsetPitch: glideValueAt(curves.pitch, note.startBeat, 'pitch'),
      releasePitch: glideValueAt(curves.pitch, note.startBeat + note.durationBeats, 'pitch', 'before'),
      volume: glideValueAt(curves.volume, note.startBeat, 'volume'),
    };
    this.glideSamples.set(note, samples);
    return samples;
  }

  private noteShape(graphics: PixiGraphics, x: number, y: number, width: number, height: number, radius: number, note?: ScoreCanvasNote,
    tipOffset = 0, mode = this.editable() ? 'classic' : this.preferences.scoreNoteShape(),
    pitchShifted = false): PixiGraphics | undefined {
    if (mode === 'classic') return graphics.roundRect(x, y, width, height, radius);
    const plucky = mode !== 'triangle' && instrumentEnvelope(note?.instrumentProgram ?? 0, note?.color === 'drums') === 'plucky';
    if (mode === 'instrument' && !plucky) return graphics.roundRect(x, y, width, height, radius);
    const top = note?.color === 'drums' ? this.harmonicHeight : 0;
    const bottom = note?.color === 'drums' ? this.scoreHeight : this.harmonicHeight;
    const clipTop = pitchShifted && y + Math.min(0, tipOffset) < top;
    const clipBottom = pitchShifted && y + height + Math.max(0, tipOffset) > bottom;
    const tipY = y + height / 2 + tipOffset;
    if (mode !== 'instrument-log' && !clipTop && !clipBottom) {
      return graphics.moveTo(x, y).lineTo(x + width, tipY).lineTo(x, y + height).closePath();
    }
    let polygon = mode === 'instrument-log' ? logNotePolygon(x, y, width, height, plucky, tipOffset)
      : [x, y, x + width, tipY, x, y + height];
    if (clipTop) polygon = clipNotePolygon(polygon, top, true);
    if (clipBottom) polygon = clipNotePolygon(polygon, bottom, false);
    return polygon.length >= 6 ? graphics.poly(polygon) : undefined;
  }

  private requestDraw(change: ScoreDraw = 'overlay'): void {
    if (!this.app || this.destroyed) return;
    // Merge updates from this turn before paint, including input delivered within an animation frame.
    if (!this.pendingDraw) queueMicrotask(this.flushDraw);
    if (!this.pendingDraw || this.pendingDraw === 'guides' || change === 'static') this.pendingDraw = change;
  }

  private readonly flushDraw = (): void => {
    const change = this.pendingDraw;
    this.pendingDraw = null;
    if (!this.destroyed && change) this.drawDynamic(change);
  };

  private updateGuides(accent: number, alpha: number, flash: number): void {
    if (!this.guides) return;
    const { hover, left, right } = this.guides;
    hover.visible = this.hoverX !== null;
    if (this.hoverX !== null) {
      hover.x = Math.floor(this.hoverX);
      hover.tint = accent;
      hover.alpha = alpha * 0.25;
    }

    const column = this.recordingLayer?.column;
    if (column) {
      const beat = this.recordingColumnBeat();
      column.visible = false;
      if (beat !== null) {
        const geometry = this.timeGeometry;
        const start = Math.max(0, scoreX(beat, geometry));
        const end = Math.min(this.width, scoreX(beat + 1, geometry));
        if (end > start) {
          const playheadBeat = (geometry.startBeat ?? 0) + this.playhead / 100 * Math.max(1, geometry.totalBeats);
          const progress = Math.max(0, Math.min(1, playheadBeat - beat));
          column.visible = true;
          column.x = start;
          column.width = end - start;
          column.height = this.scoreHeight;
          column.tint = this.recordingColumnTint();
          column.alpha = 0.05 - 0.04 * progress;
        }
      }
    }

    const x = (this.playhead / 100 - this.horizontalOffset) * this.width * this.horizontalScale;
    left.visible = x >= 0 && x <= this.width;
    if (!left.visible) {
      right.visible = false;
      return;
    }
    const position = Math.min(this.width - 1, x);
    left.x = Math.floor(position);
    const fraction = position - left.x;
    const flashing = this.playheadFlashing();
    const opacity = flashing ? 1 : alpha;
    left.tint = flashing ? flash : accent;
    // Split intensity across adjacent columns, preserving the original gamma correction.
    left.alpha = opacity * Math.pow(1 - fraction, 1 / 2.2);
    right.visible = fraction > 0;
    if (right.visible) {
      right.x = left.x + 1;
      right.tint = left.tint;
      right.alpha = opacity * Math.pow(fraction, 1 / 2.2);
    }
  }

  private drawDynamic(change: ScoreDraw = 'overlay'): void {
    if (!this.app || this.width <= 0 || this.height <= 0) return;
    const graphics = this.dynamicGraphics;
    if (!graphics || !this.colorClass) return;
    const { accent, alpha, flash } = this.overlayColors();
    this.updateGuides(accent, alpha, flash);
    if (change !== 'guides') this.drawNoteOverlays(graphics);
    this.updateStaticCache(change === 'static');
    this.app.render();
  }

  private drawNoteOverlays(graphics: PixiGraphics): void {
    graphics.clear();
    const { accent, glowColors } = this.overlayColors();
    const noteShapeMode = this.editable() ? 'classic' : this.preferences.scoreNoteShape();
    const beat = this.playhead / 100 * (this.model?.totalBeats ?? 1) + (this.model?.timelineStartBeat ?? 0);
    for (const area of this.hitAreas) {
      if (beat < area.note.startBeat || beat >= area.note.startBeat + area.note.durationBeats) continue;
      const bounds = noteShapeMode !== 'classic' ? (area.visualBounds ?? area) : area;
      const tipOffset = area.tipOffset ?? 0;
      const glowStrength = (1 - (beat - area.note.startBeat) / area.note.durationBeats) * (area.glideBrightness ?? 1);
      const glow = glowColors.get(area.note.color)!;
      this.noteShape(graphics, bounds.x - 3, bounds.y - 2, bounds.width + 6, bounds.height + 4, 3, area.note, tipOffset, noteShapeMode, area.pitchShifted)
        ?.stroke({ color: glow, alpha: 0.325 * glowStrength, width: 3, join: noteShapeMode === 'instrument-log' || tipOffset ? 'bevel' : 'miter' });
      this.noteShape(graphics, bounds.x, bounds.y + bounds.height / 4, bounds.width, bounds.height / 2, 2, area.note, tipOffset, noteShapeMode, area.pitchShifted)
        ?.fill({ color: glow, alpha: 0.4 * glowStrength });
    }
    const placement = this.placementDrag?.position ?? this.placementPreview;
    if (placement && this.editable()) {
      const drumIndex = placement.trackId ? this.drumRows.findIndex(row => row.trackId === placement.trackId) : -1;
      const rowHeight = drumIndex >= 0 ? this.drumHeight / this.drumRows.length : this.laneHeight;
      const centerY = drumIndex >= 0 ? this.harmonicHeight + (drumIndex + 0.5) * rowHeight
        : (this.pitchMax - placement.midi + 0.5) * rowHeight - this.verticalOffset;
      const duration = this.placementDrag?.durationBeats ?? Math.min(this.placementDuration(), this.placementRoom(placement));
      graphics.roundRect(this.scoreX(placement.startBeat), centerY - rowHeight * 0.375,
        Math.max(3, this.scoreX(placement.startBeat + duration) - this.scoreX(placement.startBeat)), rowHeight * 0.75, Math.min(3, rowHeight / 2))
        .fill({ color: accent, alpha: this.placementDrag ? 0.9 : 0.3 }).stroke({ color: accent, alpha: 0.7, width: 1 });
    }
    const interaction = this.interactionPreview;
    for (const note of interaction.notes) {
      const area = this.hitAreas.find(area => area.note.id === note.id);
      if (area) {
        const rowHeight = area.note.color === 'drums' ? this.drumHeight / Math.max(1, this.drumRows.length) : this.laneHeight;
        const centerY = area.note.color === 'drums'
          ? this.harmonicHeight + (this.drumRows.findIndex(row => row.trackId === area.note.part) + 0.5) * rowHeight
          : (this.pitchMax - note.midi + 0.5) * rowHeight - this.verticalOffset;
        const noteHeight = rowHeight * 0.75;
        const velocityPreview = this.drag?.mode === 'velocity' || this.shape?.mode === 'velocity';
        const accentHeight = velocityPreview ? noteHeight * Math.max(0, Math.min(127, note.velocity)) / 127 : noteHeight;
        graphics.roundRect(this.scoreX(note.startBeat), centerY + noteHeight / 2 - accentHeight, Math.max(3, note.durationBeats / (this.model?.totalBeats ?? 1) * this.width * this.horizontalScale), accentHeight, Math.min(3, accentHeight / 2))
          .fill({ color: accent, alpha: 0.9 });
        if (this.velocityVisible() && !this.glideLane()) {
          const velocityHeight = note.velocity / 127 * (this.bottomLaneHeight() - 6);
          graphics.rect(this.scoreX(note.startBeat), this.height - velocityHeight, 3, velocityHeight)
            .fill({ color: accent, alpha: 0.9 });
        }
      }
    }
    for (const area of this.hitAreas) {
      if (this.selectedNoteIds().includes(area.note.id)) graphics.roundRect(area.x - 1, area.y - 1, area.width + 2, area.height + 2, 3)
        .stroke({ color: accent, alpha: 1, width: 2 });
    }
    if (interaction.selectionBox) {
      const b = interaction.selectionBox;
      graphics.rect(Math.min(b.x, b.endX), Math.min(b.y, b.endY), Math.abs(b.endX - b.x), Math.abs(b.endY - b.y))
        .fill({ color: accent, alpha: 0.12 }).stroke({ color: accent, alpha: 0.8, width: 1 });
    }
    const hover = this.hoveredNote;
    if (hover && this.editable() && !interaction.active) {
      const bounds = hover.area.visualBounds ?? hover.area;
      const leftWidth = Math.min(5, hover.area.width / 3);
      const rightWidth = Math.min(7, hover.area.width / 3);
      // Use the same edge zones as pointer editing, clipped to the painted note.
      const left = Math.max(bounds.x, hover.area.x + leftWidth);
      const right = Math.min(bounds.x + bounds.width, hover.area.x + hover.area.width - rightWidth);
      const x = hover.zone === 'velocity' ? bounds.x : hover.zone === 'start' ? bounds.x : hover.zone === 'move' ? left : right;
      const end = hover.zone === 'velocity' ? bounds.x + bounds.width : hover.zone === 'start' ? left : hover.zone === 'move' ? right : bounds.x + bounds.width;
      const width = Math.max(0, end - x);
      if (width > 0) {
        // White at 20% mixes with the rendered note, including its current brightness.
        const height = hover.zone === 'velocity' ? Math.min(5, bounds.height / 2) : bounds.height;
        graphics.rect(x, bounds.y, width, height).fill({ color: 0xffffff, alpha: 0.2 });
        // Fading strips form a white glow only on the active part's outer edges.
        for (let distance = 1; distance <= 6; distance++) {
          const alpha = 0.3 * Math.pow(1 - distance / 7, 2);
          const left = x - (hover.zone === 'start' ? distance : 0);
          const right = end + (hover.zone === 'duration' ? distance : 0);
          graphics.moveTo(left, bounds.y - distance + 0.5).lineTo(right, bounds.y - distance + 0.5)
            .stroke({ color: 0xffffff, alpha, width: 1 });
          if (hover.zone === 'velocity') continue;
          graphics.moveTo(left, bounds.y + bounds.height + distance - 0.5).lineTo(right, bounds.y + bounds.height + distance - 0.5)
            .stroke({ color: 0xffffff, alpha, width: 1 });
          if (hover.zone !== 'move') {
            const edge = hover.zone === 'start' ? left + 0.5 : right - 0.5;
            graphics.moveTo(edge, bounds.y - distance).lineTo(edge, bounds.y + bounds.height + distance)
              .stroke({ color: 0xffffff, alpha, width: 1 });
          }
        }
      }
    }
  }

  private updateStaticCache(staticChanged: boolean): void {
    const sprite = this.staticSprite;
    const score = this.recordingLayer?.container ?? this.staticGraphics;
    if (!sprite || !score || !this.app) return;
    if (staticChanged || this.recordingLayer) {
      // Draw changed geometry directly and keep the live recording column out of snapshots.
      score.visible = true;
      sprite.visible = false;
      return;
    }
    if (sprite.visible) return;
    const renderer = this.app.renderer;
    const resolution = renderer.resolution;
    if (Math.round(Math.max(this.width, this.height) * resolution) > this.staticTextureLimit) return;
    // Take one snapshot on the first overlay-only frame. Long notes can extend past both edges.
    sprite.texture.source.resize(this.width, this.height, resolution);
    renderer.render({ container: score, target: sprite.texture, clear: true, flipY: true });
    score.visible = false;
    sprite.visible = true;
  }
}
