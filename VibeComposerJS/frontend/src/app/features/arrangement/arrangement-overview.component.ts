import { CdkConnectedOverlay } from '@angular/cdk/overlay';
import { TOOLTIP_POSITIONS, TooltipDirective } from '../../shared/tooltip.directive';
import { trackColor } from '../../core/ui/track-color';
import { ModifierKeysService } from '../../core/ui/modifier-keys.service';
import type { ArrangementPhraseSource, ArrangementPhraseTarget, ArrangementPhraseCopy } from '../../core/project/arrangement-phrase-copy';
import { UiPreferencesService } from '../../core/ui/ui-preferences.service';
import { VARIATION_DEFINITIONS } from '../../core/music/arrangement-variation-catalogue';
import { sectionDurationBeats, sectionChordDurations } from '../../core/music/section-context';
import type { SectionHarmonyDisplay } from '../../core/music/harmony-display';
import { AfterViewInit, ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, OnDestroy, computed, effect, inject, input, output, signal, viewChild } from '@angular/core';
import { type ArrangedPart, ARRANGED_PARTS } from '../../core/music/part-role';
import { type ArrangementSection, type SectionType, SECTION_TYPES } from '../../core/project/arrangement.model';
import type { CompositionProject } from '../../core/project/project.model';
import type { CompositionTrack } from '../../core/project/track.model';
import { shouldGenerateTrackInSection } from '../../core/music/arrangement-generator';
import { resolveProjectTimeline, type TimelineNote } from '../../core/music/project-timeline';
import { hasManualPhrase } from '../../core/music/phrase-range-edit';
import type { SettingsTarget } from '../../core/ui/workspace-ui.service';
import type { PlaybackRange } from '../../core/audio/audio-playback.service';
import { ContextMenuComponent, type ContextMenuItem } from '../../shared/context-menu.component';

/** CSS brightness scales sRGB channels without changing source alpha. */
export function arrangementBrightnessColor(color: string, factor: number): string {
  return `rgb(from ${color} clamp(0, r * ${factor}, 255) clamp(0, g * ${factor}, 255) clamp(0, b * ${factor}, 255))`;
}

interface OverviewSection {
  readonly section: ArrangementSection;
  readonly startBeat: number;
  readonly startMeasure: number;
}

interface InstrumentGroup {
  readonly role: ArrangedPart;
  readonly name: string;
  readonly tracks: readonly CompositionTrack[];
}

interface PreviewNote {
  readonly trackIndex: number;
  readonly leftPercent: number;
  readonly widthPercent: number;
  readonly pitchPosition: number;
  readonly opacity: number;
  readonly overflow: boolean;
}

interface OverviewRoleCell {
  readonly sectionId: string;
  readonly role: ArrangedPart;
}

interface OverviewHitArea {
  readonly roleCell?: OverviewRoleCell;
  readonly copySource?: ArrangementPhraseSource;
  readonly copyTarget?: ArrangementPhraseTarget;
  readonly key: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly label: string;
  readonly summary?: string;
  readonly activate: (event?: MouseEvent | KeyboardEvent) => void;
  readonly togglePresence?: () => void;
  readonly reroll?: () => void;
  readonly reset?: () => void;
  readonly duplicate?: () => void;
  readonly remove?: () => void;
}

const RULER_HEIGHT = 34;
const RULER_METADATA_BASELINE = 28;
const MIN_ROW_HEIGHT = 46;
const PREVIEW_TOP_INSET = 2;
const PREVIEW_BUTTON_GAP = 2;
const PREVIEW_NOTE_HEIGHT = 2;
const MAX_TRACK_BUTTON_ROWS = 2;
const ROLE_COLORS: Readonly<Record<ArrangedPart, string>> = {
  melody: 'melody', bass: 'bass', chords: 'chords', arpeggio: 'arpeggio', drums: 'drum',
};

const ROLE_NAMES: Readonly<Record<ArrangedPart, string>> = {
  melody: 'Melody', bass: 'Bass', chords: 'Chords', arpeggio: 'Arps', drums: 'Drums',
};

@Component({
  selector: 'vc-arrangement-overview',
  imports: [ContextMenuComponent, CdkConnectedOverlay, TooltipDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './arrangement-overview.component.html',
  styleUrl: './arrangement-overview.component.css',
  host: { '(document:click)': 'closePickerOutside($event)', '(document:keydown.escape)': 'closeSectionPicker(); closeHoverTooltip()' },
})
export class ArrangementOverviewComponent implements AfterViewInit, OnDestroy {
  readonly project = input.required<CompositionProject>();
  readonly sectionHarmony = input<Readonly<Record<string, SectionHarmonyDisplay>>>({});
  readonly selectedSectionIds = input<readonly string[]>([]);
  readonly selectedTrackId = input('');
  readonly settingsTarget = input<SettingsTarget | null>(null);
  readonly arrangementOnComposeChanged = output<boolean>();
  readonly arrangementPreviewChanged = output<boolean>();
  readonly arrangementManualChanged = output<boolean>();
  readonly playheadPercent = input(0);
  readonly loopRange = input<PlaybackRange | null>(null);
  readonly sectionAddRequested = output<SectionType>();
  readonly sectionTypes = SECTION_TYPES;
  readonly sectionPicker = signal<{ x: number; y: number } | null>(null);
  readonly canAddSection = computed(() => this.project().arrangement.length < 32
    && this.project().arrangement.reduce((sum, section) => sum + section.measures, 0) + 4 <= 128);

  toggleSectionPicker(event: MouseEvent): void {
    event.stopPropagation();
    const keyboard = event.detail === 0;
    if (this.sectionPicker()) { this.closeSectionPicker(); return; }
    const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect();
    this.sectionPicker.set({ x: Math.max(8, Math.min(innerWidth - 278, bounds.right - 270)),
      y: Math.max(8, Math.min(innerHeight - 220, bounds.bottom + 6)) });
    if (keyboard) setTimeout(() => document.querySelector<HTMLElement>('.section-picker button')?.focus(), 0);
  }
  closeSectionPicker(): void { this.sectionPicker.set(null); }
  closePickerOutside(event: Event): void {
    if (!(event.target as HTMLElement).closest('.section-picker, .add-section-button')) this.closeSectionPicker();
  }
  chooseSection(type: SectionType, event: MouseEvent): void {
    if (!this.canAddSection()) return;
    this.closeSectionPicker(); this.sectionAddRequested.emit(type);
    if (event.detail === 0) document.querySelector<HTMLElement>('.add-section-button')?.focus();
  }
  sectionPickerKey(event: KeyboardEvent): void {
    const buttons = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('button')];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); this.closeSectionPicker(); document.querySelector<HTMLElement>('.add-section-button')?.focus(); return; }
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowDown' ? 3 : event.key === 'ArrowUp' ? -3 : 0;
    if (!step && !['Home','End'].includes(event.key)) return;
    event.preventDefault();
    buttons[event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + step + buttons.length) % buttons.length]?.focus();
  }
  readonly randomizeRequested = output<void>();
  readonly variationsRequested = output<void>();
  readonly arrangementSelected = output<void>();
  readonly arrangementIndicators = computed(() => {
    const project = this.project(), sections = project.arrangement;
    if (!sections.length) return '';
    const swing = sections[0].context?.swingPercent;
    const sharedSwing = swing !== undefined && swing !== 50
      && sections.every(section => section.context?.swingPercent === swing);
    const durations = (section: ArrangementSection) => sectionChordDurations(project, section)
      .map(value => value / (section.context?.beatDurationMultiplier ?? 1));
    const first = durations(sections[0]);
    const sharedDurations = first.some(value => value !== 4) && sections.every(section => {
      const values = durations(section);
      return values.length === first.length && values.every((value, index) => value === first[index]);
    });
    return (sharedSwing ? '∿' : '') + (sharedDurations ? '*' : '');
  });
  readonly sectionSelected = output<{ readonly sectionId: string; readonly trackId: string;
    readonly ctrlKey?: boolean; readonly metaKey?: boolean; readonly shiftKey?: boolean; readonly altKey?: boolean }>();
  readonly selectionCleared = output<void>();
  readonly groupSelected = output<ArrangedPart>();
  readonly cellSelected = output<OverviewRoleCell>();
  readonly rolePresetItems = input<Partial<Record<ArrangedPart, readonly ContextMenuItem[]>>>({});
  private readonly changeDetector = inject(ChangeDetectorRef);
  private readonly presetTarget = signal<OverviewRoleCell | null>(null);
  readonly presetItems = computed(() => {
    const target = this.presetTarget();
    return target ? this.rolePresetItems()[target.role] ?? [] : [];
  });
  readonly rolePresetRequested = output<OverviewRoleCell & { readonly presetId: string }>();

  chooseRolePreset(presetId: string): void {
    const target = this.presetTarget();
    if (target) this.rolePresetRequested.emit({ ...target, presetId });
  }

  readonly trackSelected = output<{ readonly sectionId: string; readonly trackId: string }>();
  readonly partToggled = output<{ readonly sectionId: string; readonly trackId: string; readonly present: boolean }>();
  readonly groupPresenceToggled = output<{ readonly sectionId: string; readonly role: ArrangedPart }>();
  readonly tracksChangeRequested = output<{ readonly sectionId: string; readonly role?: ArrangedPart;
  readonly trackId?: string; readonly action: 'reroll' | 'reset' }>();
  readonly sectionDuplicateRequested = output<string>();
  readonly sectionRemoveRequested = output<string>();
  readonly phraseCopyRequested = output<ArrangementPhraseCopy>();

  private readonly timeline = computed(() => resolveProjectTimeline(this.project()));
  readonly sections = computed<OverviewSection[]>(() => this.timeline().sections.map((item, index) => ({
    section: this.project().arrangement[index], startBeat: item.startBeat, startMeasure: item.startMeasure,
  })));

  readonly groups = computed<InstrumentGroup[]>(() => ARRANGED_PARTS.map((role) => ({
    role,
    name: ROLE_NAMES[role],
    tracks: this.project().tracks.filter((track) => track.role === role),
  })));

  private readonly trackNotes = computed(() => this.timeline().notesByTrack);
  readonly timelineBounds = computed(() => this.timeline().soundingBounds);

  private readonly cellNotes = computed(() => {
    const byTrack = new Map<string, Map<string, TimelineNote[]>>();
    for (const [id, notes] of Object.entries(this.trackNotes())) {
      const bySection = new Map<string, TimelineNote[]>();
      for (const note of notes) {
        if (note.sectionId === undefined) continue;
        const bucket = bySection.get(note.sectionId);
        if (bucket) bucket.push(note);
        else bySection.set(note.sectionId, [note]);
      }
      byTrack.set(id, bySection);
    }
    const previews = new Map<string, readonly PreviewNote[]>();
    for (const section of this.sections()) {
      const sectionBeats = sectionDurationBeats(this.project(), section.section);
      const sectionEndBeat = section.startBeat + sectionBeats;
      for (const group of this.groups()) {
        const notes = this.overviewTracks(section.section, group).flatMap(track => {
          const trackIndex = group.tracks.indexOf(track);
          return (byTrack.get(track.id)?.get(section.section.id) ?? []).map(note => ({ note, trackIndex }));
        });
        if (notes.length === 0) {
          previews.set(this.cellKey(section.section.id, group.role), []);
          continue;
        }
        let minPitch = Infinity, maxPitch = -Infinity;
        for (const { note } of notes) {
          minPitch = Math.min(minPitch, note.midi);
          maxPitch = Math.max(maxPitch, note.midi);
        }
        const pitchSpan = Math.max(12, maxPitch - minPitch);
        const previewMaxPitch = (minPitch + maxPitch + pitchSpan) / 2;
        previews.set(this.cellKey(section.section.id, group.role), notes.map(({ note, trackIndex }) => ({
          trackIndex,
          leftPercent: (note.startBeat - section.startBeat) / sectionBeats * 100,
          widthPercent: Math.max(0.45, note.durationBeats / sectionBeats * 100),
          pitchPosition: (previewMaxPitch - note.midi) / pitchSpan,
          opacity: 0.48 + note.velocity / 127 * 0.48,
          overflow: note.startBeat < section.startBeat || note.startBeat + note.durationBeats > sectionEndBeat,
        })));
      }
    }
    return previews;
  });

  sectionLabel(type: string): string { return type.replaceAll('_', ' '); }
  measureLabel(section: OverviewSection): string {
    return `${section.startMeasure.toString().padStart(2, '0')}–${(section.startMeasure + section.section.measures - 1).toString().padStart(2, '0')}`;
  }
  previewNotes(sectionId: string, role: ArrangedPart): readonly PreviewNote[] {
    return this.cellNotes().get(this.cellKey(sectionId, role)) ?? [];
  }
  trackPresent(section: ArrangementSection, track: CompositionTrack): boolean {
    return shouldGenerateTrackInSection(section, track);
  }
  private overviewTracks(section: ArrangementSection, group: InstrumentGroup): readonly CompositionTrack[] {
    if (sectionDurationBeats(this.project(), section) >= 4) return group.tracks;
    const first = group.tracks.find(track => this.trackPresent(section, track));
    return first ? [first] : [];
  }
  isGroupSelected(group: InstrumentGroup): boolean {
    const target = this.settingsTarget();
    return target?.kind === 'global-role' && target.role === group.role;
  }
  toggleTrack(section: ArrangementSection, track: CompositionTrack): void {
    this.partToggled.emit({
      sectionId: section.id,
      trackId: track.id,
      present: !this.trackPresent(section, track),
    });
  }
  selectSection(sectionId: string, event?: MouseEvent | KeyboardEvent): void {
    this.sectionSelected.emit({ sectionId, trackId: this.selectedTrackId(),
      ...(event ? { ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey, altKey: event.altKey } : {}) });
  }

  private cellKey(sectionId: string, role: ArrangedPart): string { return `${sectionId}:${role}`; }

  private readonly scrollHost = viewChild.required<ElementRef<HTMLDivElement>>('scrollHost');
  private readonly scrollContent = viewChild.required<ElementRef<HTMLDivElement>>('scrollContent');
  private readonly viewport = viewChild.required<ElementRef<HTMLDivElement>>('viewport');
  private readonly scoreCanvas = viewChild.required<ElementRef<HTMLCanvasElement>>('scoreCanvas');
  private readonly playheadCanvas = viewChild.required<ElementRef<HTMLCanvasElement>>('playheadCanvas');
  private resizeObserver?: ResizeObserver;
  private viewportSize: { readonly width: number; readonly height: number } | null = null;
  private frame = 0;
  private ready = false;
  private width = 0;
  private height = 0;
  private readonly labelWidth = 24;
  private rowHeights: number[] = [];
  private rowTops: number[] = [];
  private pixelsPerBeat = 12;
  private horizontalScale = 1;
  private effectiveHorizontalScale = 1;
  private pendingZoomAnchor: { beat: number; cursorFraction: number } | null = null;
  private offsetX = 0;
  private offsetY = 0;
  private hits: OverviewHitArea[] = [];
  private focusedKey: string | null = null;
  private pointerFocused = false;
  private accent = '#3ee3fa';

  private copyDrag: { source: ArrangementPhraseSource; project: CompositionProject; pointerId: number;
    x: number; y: number; moved: boolean; key?: string } | null = null;
  private suppressCopyClick = false;
  private controlHeld = false;
  private readonly modifiers = inject(ModifierKeysService);
  private readonly unsubscribeModifiers = this.modifiers.subscribe(state => {
    this.controlHeld = state.ctrlKey;
    if (!state.active) this.cancelCopyDrag();
  });
  private readonly preferences = inject(UiPreferencesService);
  private readonly modelEffect = effect(() => {
    this.preferences.appearance();
    this.preferences.arrangementRowSizing();
    this.sections();
    this.groups();
    this.cellNotes();
    this.selectedSectionIds();
    this.selectedTrackId();
    this.settingsTarget();
    this.sectionHarmony();
    this.loopRange();
    this.scheduleDraw();
  });

  private readonly playheadEffect = effect(() => {
    const percent = this.playheadPercent();
    this.drawPlayhead(percent);
  });

  ngAfterViewInit(): void {
    this.ready = true;
    this.scoreCanvas().nativeElement.addEventListener('wheel', this.onCanvasWheel, { passive: false });
    const host = this.scrollHost().nativeElement;
    this.resizeObserver = new ResizeObserver((entries) => {
      const bounds = entries.find((entry) => entry.target === host)?.contentRect;
      if (!bounds) return;
      // Unlike clientWidth/clientHeight, contentRect preserves fractional CSS
      // pixels and excludes scrollbars. Rounding up can create both scrollbars,
      // then removing them on the next draw creates an endless resize loop.
      this.viewportSize = { width: bounds.width, height: bounds.height };
      this.scheduleDraw();
    });
    this.resizeObserver.observe(host);
  }

  ngOnDestroy(): void {
    this.unsubscribeModifiers();
    this.cancelCopyDrag();
    this.ready = false;
    this.scoreCanvas().nativeElement.removeEventListener('wheel', this.onCanvasWheel);
    this.resizeObserver?.disconnect();
    cancelAnimationFrame(this.frame);
  }

  onScroll(): void { this.scheduleDraw(); }

  private readonly onCanvasWheel = (event: WheelEvent): void => {
    if (!this.preferences.matchesShortcut('overviewZoom', event)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!this.ready || this.width <= this.labelWidth) return;
    const bounds = this.scoreCanvas().nativeElement.getBoundingClientRect();
    const timelineWidth = this.width - this.labelWidth;
    const cursorX = Math.min(timelineWidth, Math.max(0,
      (event.clientX - bounds.left) * this.width / Math.max(1, bounds.width) - this.labelWidth));
    this.pendingZoomAnchor = {
      beat: (this.scrollHost().nativeElement.scrollLeft + cursorX) / this.pixelsPerBeat + this.timelineBounds().startBeat,
      cursorFraction: cursorX / timelineWidth,
    };
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? timelineWidth : 1;
    const delta = (event.deltaY || event.deltaX) * unit;
    this.horizontalScale = Math.min(Math.max(128, this.effectiveHorizontalScale),
      Math.max(1, this.effectiveHorizontalScale * Math.exp(-delta * 0.002)));
    this.scheduleDraw();
  };

  private scheduleDraw(): void {
    if (!this.ready || this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (this.ready) this.drawOverview();
    });
  }

  private beatX(beat: number): number { return this.labelWidth + (beat - this.timelineBounds().startBeat) * this.pixelsPerBeat - this.offsetX; }

  private drawOverview(): void {
    const host = this.scrollHost().nativeElement;
    const size = this.viewportSize;
    if (!size) return;
    const sections = this.sections();
    const groups = this.groups();
    const totalBeats = this.timelineBounds().endBeat - this.timelineBounds().startBeat;
    const trackCount = Math.max(0, ...groups.map((group) => group.tracks.length));
    const buttonSize = trackCount < 10 ? 14 : 16;
    const buttonHalf = buttonSize / 2;
    const buttonGap = 3;
    const buttonPitch = buttonSize + buttonGap;
    const sizing = this.preferences.arrangementRowSizing();
    const buttonInset = 1;
    const buttonRightSpace = buttonSize === 16 ? buttonGap : 0;
    const buttonHorizontalSpace = buttonInset * 2 + buttonRightSpace;
    const togglesPerRow = (width: number): number =>
      Math.max(1, Math.floor((width - buttonHorizontalSpace + buttonGap + 1e-7) / buttonPitch));
    const minimumCellWidth = trackCount > 0
      ? buttonPitch * Math.ceil(trackCount / MAX_TRACK_BUTTON_ROWS) - buttonGap + buttonHorizontalSpace : 0;
    const fullSectionBeats = sections.map(item => sectionDurationBeats(this.project(), item.section)).filter(beats => beats >= 4);
    const minimumPixelsPerBeat = fullSectionBeats.length ? minimumCellWidth / Math.min(...fullSectionBeats) : 0;
    const projectedTimelineWidth = Math.max(1, Math.floor(Math.min(host.clientWidth, size.width)) - this.labelWidth);
    const projectedPixelsPerBeat = projectedTimelineWidth / Math.max(1, totalBeats)
      * Math.max(this.horizontalScale, minimumPixelsPerBeat * totalBeats / projectedTimelineWidth);
    this.rowHeights = groups.map(group => {
      if (sizing === 'expanded') return MIN_ROW_HEIGHT;
      const rows = sections.reduce((maximum, item) => {
        const visibleTracks = this.overviewTracks(item.section, group);
        const width = sectionDurationBeats(this.project(), item.section) * projectedPixelsPerBeat;
        return Math.max(maximum, Math.ceil(visibleTracks.length / togglesPerRow(width)));
      }, 0);
      return (sizing === 'compressed' ? 7 : 12) + rows * buttonPitch;
    });
    this.rowTops = this.rowHeights.map((_, index) => RULER_HEIGHT + this.rowHeights.slice(0, index).reduce((sum, height) => sum + height, 0));
    const minimumHeight = RULER_HEIGHT + this.rowHeights.reduce((sum, height) => sum + height, 0);
    const previewHeightForRows = (rows: number, rowHeight = MIN_ROW_HEIGHT): number => {
      if (sizing === 'adaptive') return 10;
      if (sizing === 'compressed') return 5;
      const buttonStack = Math.max(1, rows) * buttonPitch - buttonGap + buttonInset;
      return rowHeight - PREVIEW_TOP_INSET - PREVIEW_BUTTON_GAP - buttonStack;
    };
    const previewNoteY = (note: PreviewNote, rowY: number, height: number): number =>
      rowY + PREVIEW_TOP_INSET + note.pitchPosition * (height - PREVIEW_NOTE_HEIGHT);
    const needsHorizontalScroll = (): boolean => totalBeats > 0 && (this.horizontalScale > 1
      || minimumPixelsPerBeat * totalBeats > Math.max(1,
        Math.floor(Math.min(host.clientWidth, size.width)) - this.labelWidth) + 1e-7);
    // Page zoom can round native scrollbar sizes differently from CSS content.
    // Decide each axis explicitly, rather than allowing our own size writes to
    // toggle automatic scrollbars and invalidate the next observer measurement.
    host.style.overflowX = needsHorizontalScroll() ? 'scroll' : 'hidden';
    const fitGridHeight = (): void => {
      const scrollbarHeight = Math.max(0, (host.offsetHeight ?? host.clientHeight) - host.clientHeight);
      host.style.height = `${minimumHeight + scrollbarHeight}px`;
    };
    // The arrangement owns its intrinsic height; only the score grows with the
    // workspace. Measure native scrollbars so zoom never clips the last row.
    fitGridHeight();
    // Resolve horizontal scrolling first: its scrollbar reduces available height.
    host.style.overflowY = minimumHeight > host.clientHeight ? 'scroll' : 'hidden';
    // A newly needed vertical scrollbar can reduce the timeline below its
    // button-fit minimum. Resolve that extra dependency in the same draw.
    if (host.style.overflowX === 'hidden' && needsHorizontalScroll()) {
      host.style.overflowX = 'scroll';
      fitGridHeight();
      host.style.overflowY = minimumHeight > host.clientHeight ? 'scroll' : 'hidden';
    }
    // A model/scroll redraw can precede the next observer callback when the host
    // shrinks. Cap against the current client size until that measurement arrives.
    this.width = Math.floor(Math.min(host.clientWidth, size.width));
    this.height = Math.floor(Math.min(host.clientHeight, size.height));
    if (this.width <= 0 || this.height <= 0) return;
    // Full sections retain the two-row button-fit floor. Sub-four-beat sections
    // show a single included track per role and never raise the arrangement zoom.
    const timelineWidth = Math.max(1, this.width - this.labelWidth);
    this.effectiveHorizontalScale = Math.max(this.horizontalScale,
      minimumPixelsPerBeat * totalBeats / timelineWidth);
    this.pixelsPerBeat = timelineWidth / Math.max(1, totalBeats) * this.effectiveHorizontalScale;
    const content = this.scrollContent().nativeElement;
    // Use viewport dimensions directly when fitting. Reconstructing them from
    // fractional beat/row sizes can overflow by a rounding error and add scrollbars.
    const contentWidth = totalBeats > 0 && this.effectiveHorizontalScale > 1
      ? Math.max(this.width, Math.ceil(this.labelWidth + timelineWidth * this.effectiveHorizontalScale))
      : this.width;
    content.style.width = `${contentWidth}px`;
    content.style.height = `${Math.max(this.height, minimumHeight)}px`;
    const viewport = this.viewport().nativeElement;
    viewport.style.width = `${this.width}px`;
    viewport.style.height = `${this.height}px`;
    const anchor = this.pendingZoomAnchor;
    this.pendingZoomAnchor = null;
    const offset = anchor ? (anchor.beat - this.timelineBounds().startBeat) * this.pixelsPerBeat - anchor.cursorFraction * timelineWidth : host.scrollLeft;
    host.scrollLeft = Math.min(Math.max(0, totalBeats * this.pixelsPerBeat - timelineWidth), Math.max(0, offset));
    this.offsetX = host.scrollLeft;
    this.offsetY = host.scrollTop;
    const dpr = Math.min(globalThis.devicePixelRatio || 1, 2);
    for (const canvas of [this.scoreCanvas().nativeElement, this.playheadCanvas().nativeElement]) {
      const width = Math.round(this.width * dpr);
      const height = Math.round(this.height * dpr);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
    }
    const canvas = this.scoreCanvas().nativeElement;
    const context = canvas.getContext('2d');
    if (!context) return;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, this.width, this.height);
    const style = getComputedStyle(document.documentElement);
    const monoFont = style.getPropertyValue('--font-mono').trim();
    const headingFont = style.getPropertyValue('--font-heading').trim();
    const colors = new Map<string, string>();
    const color = (name: string): string => {
      let value = colors.get(name);
      if (!value) { value = style.getPropertyValue(name).trim() || '#000000'; colors.set(name, value); }
      return value;
    };
    const appearance = this.preferences.appearance();
    const cellBrightness = 0.75 * (1 + (appearance.arrangementCellBrightness ?? 0) / 100);
    const noteBrightness = 0.675 * (1 + (appearance.arrangementNoteBrightness ?? 0) / 100);
    // Resolve brightness in the paint color, avoiding an intermediate filtered
    // surface for every primitive. Relative RGB preserves alpha and accepts
    // theme colors and nested color-mix expressions as well as hex colors.
    const brightColors = new Map<string, string>();
    const brighten = (value: string, factor: number): string => {
      const key = `${factor}:${value}`;
      let result = brightColors.get(key);
      if (!result) {
        result = arrangementBrightnessColor(value, factor);
        brightColors.set(key, result);
      }
      return result;
    };
    this.accent = color('--accent-primary');
    const fill = (x: number, y: number, width: number, height: number, name: string): void => {
      context.fillStyle = color(name);
      context.fillRect(x, y, width, height);
    };
    const text = (value: string, x: number, y: number, name: string, font = `10px ${monoFont}`): void => {
      context.font = font;
      context.fillStyle = color(name);
      context.fillText(value, x, y);
    };
    const hit = (area: OverviewHitArea, left: number, top: number): void => {
      const x = Math.max(left, area.x);
      const y = Math.max(top, area.y);
      const right = Math.min(this.width, area.x + area.width);
      const bottom = Math.min(this.height, area.y + area.height);
      if (right > x && bottom > y) this.hits.push({ ...area, x, y, width: right - x, height: bottom - y });
    };
    this.hits = [];
    fill(0, 0, this.width, this.height, '--surface-base');

    // Clip the timeline behind the fixed group labels and ruler.
    context.save();
    context.beginPath(); context.rect(this.labelWidth, RULER_HEIGHT, Math.max(0, this.width - this.labelWidth), Math.max(0, this.height - RULER_HEIGHT)); context.clip();
    for (let row = 0; row < groups.length; row++) {
      const group = groups[row];
      const rowHeight = this.rowHeights[row];
      const y = this.rowTops[row] - this.offsetY;
      if (y + rowHeight <= RULER_HEIGHT || y >= this.height) continue;
      const role = ROLE_COLORS[group.role];
      const noteColor = color(group.role === 'drums' ? '--role-drums' : `--role-${role}-strong`);
      const noteColors = group.tracks.map((_, index) => brighten(
        appearance.progressiveTrackColoring === false ? noteColor
          : trackColor(group.role, index, group.tracks.length, color), noteBrightness));
      for (const item of sections) {
        const x = this.beatX(item.startBeat);
        const width = sectionDurationBeats(this.project(), item.section) * this.pixelsPerBeat;
        if (x + width <= this.labelWidth || x >= this.width) continue;
        const activeTracks = group.tracks.filter(track => this.trackPresent(item.section, track)).length;
        const emptySurface = color(`--role-${role}-cell-empty`);
        const fullSurface = color(`--role-${role}-cell-surface`);
        // The first active track gives a clear midpoint jump; remaining tracks
        // brighten evenly toward the original fully active surface.
        const activeWeight = group.tracks.length <= 1 ? 100
          : 40 + 60 * (activeTracks - 1) / (group.tracks.length - 1);
        const cellSurface = activeTracks === 0 ? emptySurface
          : activeTracks === group.tracks.length ? fullSurface
          : `color-mix(in srgb, ${fullSurface} ${activeWeight}%, ${emptySurface})`;
        context.save();
        context.fillStyle = brighten(this.hoveredKey === `cell:${item.section.id}:${group.role}`
          ? `color-mix(in srgb, ${cellSurface} 85%, ${color('--text-primary')})` : cellSurface, cellBrightness);
        context.fillRect(x, y, width, rowHeight);
        context.restore();
        fill(x, y, 1, rowHeight, '--surface-base');
        fill(x, y + rowHeight - 1, width, 1, '--border-subtle');
        const target = this.settingsTarget();
        const customized = Object.keys(item.section.rolePartOverrides?.[group.role] ?? {}).length > 0
          || group.tracks.some((track) => Object.keys(item.section.trackPartOverrides?.[track.id] ?? {}).length > 0);
        const cellSelected = target?.kind === 'section-role' && target.sectionId === item.section.id && target.role === group.role;
        if (cellSelected) {
          context.strokeStyle = this.accent;
          context.strokeRect(x + 0.5, y + 0.5, width - 1, rowHeight - 1);
        }
        const roleCell = { sectionId: item.section.id, role: group.role };
        hit({ roleCell, copySource: roleCell, key: `cell:${item.section.id}:${group.role}`, x, y, width, height: rowHeight,
          label: `Select ${group.name} settings in ${this.sectionLabel(item.section.type)}, bars ${this.measureLabel(item)}. ${customized ? 'Customized' : 'Inherited'}. Right-click for presets. Presence controls: Settings > Shortcuts.`,
          activate: () => this.cellSelected.emit(roleCell),
          togglePresence: () => this.groupPresenceToggled.emit({ sectionId: item.section.id, role: group.role }),
          reroll: () => this.tracksChangeRequested.emit({ sectionId: item.section.id, role: group.role, action: 'reroll' }),
          reset: () => this.tracksChangeRequested.emit({ sectionId: item.section.id, role: group.role, action: 'reset' }) }, this.labelWidth, RULER_HEIGHT);
        const visibleTracks = this.overviewTracks(item.section, group);
        const perRow = togglesPerRow(width);
        const toggleRows = Math.ceil(visibleTracks.length / perRow);
        const previewHeight = previewHeightForRows(toggleRows, rowHeight);
        context.save();
        context.beginPath(); context.rect(x, y + PREVIEW_TOP_INSET, width, previewHeight); context.clip();
        const durations = sectionChordDurations(this.project(), item.section);
        let slotBeat = 0;
        for (let bar = 1; bar < item.section.measures; bar++) {
          slotBeat += durations[(bar - 1) % durations.length];
          fill(x + slotBeat * this.pixelsPerBeat, y + PREVIEW_TOP_INSET, 1, previewHeight, '--border-subtle');
        }
        for (const note of this.previewNotes(item.section.id, group.role)) {
          const noteX = x + note.leftPercent / 100 * width;
          const noteWidth = Math.max(1, note.widthPercent / 100 * width);
          if (noteX + noteWidth <= this.labelWidth || noteX >= this.width) continue;
          context.fillStyle = noteColors[note.trackIndex];
          context.globalAlpha = note.opacity;
          context.fillRect(noteX, previewNoteY(note, y, previewHeight), noteWidth, PREVIEW_NOTE_HEIGHT);
        }
        context.globalAlpha = 1;
        context.restore();
        context.save(); context.beginPath(); context.rect(x, y, width, rowHeight); context.clip();
        for (let index = 0; index < visibleTracks.length; index++) {
          const track = visibleTracks[index];
          const trackNumber = group.tracks.indexOf(track) + 1;
          const noteColor = this.preferences.appearance().progressiveTrackColoring === false
            ? color(group.role === 'drums' ? '--role-drums' : `--role-${role}-strong`)
            : trackColor(group.role, trackNumber - 1, group.tracks.length, color);
          const toggleRow = Math.floor(index / perRow);
          const centerX = x + buttonInset + index % perRow * buttonPitch + buttonHalf;
          const centerY = y + rowHeight - (toggleRows - toggleRow - 1) * buttonPitch - buttonHalf - buttonInset;
          const present = this.trackPresent(item.section, track);
          const hovered = this.hoveredKey === `toggle:${item.section.id}:${track.id}`;
          context.globalAlpha = hovered ? 1 : present ? 0.6 : 0.48;
          context.beginPath(); context.rect(centerX - buttonHalf, centerY - buttonHalf, buttonSize, buttonSize);
          const buttonSurface = present ? trackColor(group.role, this.preferences.appearance().progressiveTrackColoring === false ? 0 : trackNumber - 1, group.tracks.length, color, '-surface') : color('--surface-button');
          context.fillStyle = hovered ? `color-mix(in srgb, ${buttonSurface} 85%, ${color('--text-primary')})` : buttonSurface;
          context.fill();
          context.textAlign = 'center';
          context.globalAlpha = 1;
          text(String(trackNumber), centerX, centerY + 3, present ? (group.role === 'drums' ? '--role-drums' : `--role-${role}-text`) : '--text-muted', `9px ${monoFont}`);
          context.textAlign = 'start'; context.globalAlpha = 1;
          if (target?.kind === 'section-track' && target.sectionId === item.section.id && target.trackId === track.id) {
            context.strokeStyle = this.accent;
            context.strokeRect(centerX - buttonHalf + 0.5, centerY - buttonHalf + 0.5, buttonSize - 1, buttonSize - 1);
          }
          const trackCustomized = Object.keys(item.section.trackPartOverrides?.[track.id] ?? {}).length > 0
            || Object.keys(item.section.rolePartOverrides?.[group.role] ?? {}).length > 0;
          const trackVariations = item.section.variations?.choices.filter(choice => choice.trackId === track.id) ?? [];
          const [variation] = trackVariations;
          if (variation) text(variation.enabled ? '◆' : '◇', centerX - buttonHalf, centerY + buttonHalf, '--text-secondary', `8px ${monoFont}`);
          const manualNotes = item.section.trackPhrases?.[track.id] !== undefined
            || hasManualPhrase(track) && !item.section.generatedTrackIds?.includes(track.id);
          if (manualNotes) {
            context.fillStyle = item.section.trackPhrases?.[track.id] !== undefined ? this.accent : noteColor;
            context.beginPath(); context.arc(centerX + buttonHalf - 2, centerY - buttonHalf + 2, 2.5, 0, Math.PI * 2); context.fill();
          } else if (trackCustomized) {
            context.textAlign = 'center';
            text('*', centerX + buttonHalf - 2, centerY - 2, '--text-primary', `bold 10px ${monoFont}`);
            context.textAlign = 'start';
          }
          const hitRadius = buttonPitch / 2;
          const buttonLeft = Math.max(x, centerX - hitRadius), buttonRight = Math.min(x + width, centerX + hitRadius);
          const trackName = track.name ?? group.name + ' track ' + trackNumber;
          const enabledVariationNames = trackVariations.filter(choice => choice.enabled)
            .map(choice => VARIATION_DEFINITIONS[choice.kind].label);
          hit({ copySource: present ? { sectionId: item.section.id, trackId: track.id } : undefined,
            copyTarget: { sectionId: item.section.id, trackId: track.id }, key: `toggle:${item.section.id}:${track.id}`, x: buttonLeft, y: Math.max(y, centerY - hitRadius),
            width: buttonRight - buttonLeft, height: Math.min(y + rowHeight, centerY + hitRadius) - Math.max(y, centerY - hitRadius),
            label: `Select ${trackName} in ${this.sectionLabel(item.section.type)}. ${present ? 'Present' : 'Absent'}. ${manualNotes ? 'Manual notes override part settings.' : trackCustomized ? 'Customized track part.' : ''} ${variation ? `Saved variation ${variation.enabled ? 'enabled' : 'disabled'}; inspect Variations in the selection inspector.` : ''} Presence controls: Settings > Shortcuts.`,
            summary: [trackName, manualNotes ? 'Manual notes' : trackCustomized ? 'Customized settings' : '',
              ...enabledVariationNames].filter(Boolean).join('\n'),
            activate: () => this.trackSelected.emit({ sectionId: item.section.id, trackId: track.id }),
            reroll: () => this.tracksChangeRequested.emit({ sectionId: item.section.id, trackId: track.id, action: 'reroll' }),
            reset: () => this.tracksChangeRequested.emit({ sectionId: item.section.id, trackId: track.id, action: 'reset' }),
            togglePresence: () => this.toggleTrack(item.section, track) }, this.labelWidth, RULER_HEIGHT);
        }
        context.restore();
      }
    }
    // Paint spillovers after cell backgrounds so neighbouring cells cannot erase them.
    for (let row = 0; row < groups.length; row++) {
      const group = groups[row];
      const rowHeight = this.rowHeights[row];
      const y = this.rowTops[row] - this.offsetY;
      context.save();
      context.beginPath(); context.rect(this.labelWidth, y + PREVIEW_TOP_INSET, this.width - this.labelWidth, previewHeightForRows(1, rowHeight)); context.clip();
      context.fillStyle = brighten(color(group.role === 'drums' ? '--role-drums' : `--role-${ROLE_COLORS[group.role]}-strong`), noteBrightness);
      context.shadowColor = context.fillStyle;
      context.shadowBlur = 6;
      for (const item of sections) {
        const width = sectionDurationBeats(this.project(), item.section) * this.pixelsPerBeat;
        const tracks = this.overviewTracks(item.section, group);
        const previewHeight = previewHeightForRows(Math.ceil(tracks.length / togglesPerRow(width)));
        for (const note of this.previewNotes(item.section.id, group.role)) {
          if (!note.overflow) continue;
          context.globalAlpha = note.opacity;
          context.fillRect(this.beatX(item.startBeat) + note.leftPercent / 100 * width,
            previewNoteY(note, y, previewHeight), Math.max(1, note.widthPercent / 100 * width), PREVIEW_NOTE_HEIGHT);
        }
      }
      context.restore();
    }
    context.restore();

    context.save();
    context.beginPath(); context.rect(this.labelWidth, 0, Math.max(0, this.width - this.labelWidth), RULER_HEIGHT); context.clip();
    for (const item of sections) {
      const x = this.beatX(item.startBeat);
      const width = sectionDurationBeats(this.project(), item.section) * this.pixelsPerBeat;
      if (x + width <= this.labelWidth || x >= this.width) continue;
      const selected = this.selectedSectionIds().includes(item.section.id);
      const hovered = this.hoveredKey === `heading:${item.section.id}`;
      fill(x, 0, width, RULER_HEIGHT, selected
        ? hovered ? '--surface-accent-hover' : '--surface-accent'
        : hovered ? '--surface-hover' : '--surface-base');
      fill(x, 0, 1, RULER_HEIGHT, '--border-subtle');
      context.save(); context.beginPath(); context.rect(x + 6, 0, Math.max(0, width - 12), RULER_HEIGHT); context.clip();
      const range = (item.startMeasure + item.section.measures - 1).toString().padStart(2, '0');
      context.font = `10px ${monoFont}`;
      const rangeWidth = context.measureText(range).width;
      const harmony = this.sectionHarmony()[item.section.id];
      const compact = harmony?.chordsDiffer ? harmony : undefined;
      const variationCount = item.section.variations?.choices.length ?? 0;
      const heading = this.sectionLabel(item.section.type) + (variationCount ? ` ◇${variationCount}` : '');
      const headingFontStyle = `600 10px ${headingFont}`;
      context.font = headingFontStyle;
      const swing = item.section.context?.swingPercent;
      context.font = `10px ${monoFont}`;
      const swingLabel = swing === undefined ? '' : width - rangeWidth - 22 >= context.measureText(`S${swing}`).width + 8 + (compact ? 24 : 0) ? `S${swing}` : '∿';
      const swingWidth = swingLabel ? context.measureText(swingLabel).width + 8 : 0;
      context.save(); context.beginPath();
      context.rect(x + 7, 0, Math.max(0, width - 14), RULER_HEIGHT / 2); context.clip();
      text(heading, x + 7, 14, '--text-strong', headingFontStyle);
      context.restore();
      if (compact) {
        const end = x + width - rangeWidth - 18 - swingWidth;
        let left = x + 7;
        context.font = `10px ${monoFont}`;
        const suffix = compact.durationsDiffer ? '*' : '';
        const suffixWidth = context.measureText(suffix).width;
        for (const chord of compact.chords) {
          const chordWidth = context.measureText(chord.label).width;
          if (left + chordWidth + suffixWidth > end) {
            if (left + context.measureText('…' + suffix).width <= end) {
              text('…' + suffix, left, RULER_METADATA_BASELINE, '--text-secondary');
            }
            left = end;
            break;
          }
          context.fillStyle = `hsl(${chord.hue} ${color('--chordlet-foreground-tone')})`;
          context.fillText(chord.label, left, RULER_METADATA_BASELINE);
          left += chordWidth + 5;
        }
        if (suffix && left + suffixWidth <= end) text(suffix, left - 3, RULER_METADATA_BASELINE, '--text-secondary');
      }
      if (swingLabel) text(swingLabel, x + width - rangeWidth - 7 - swingWidth, RULER_METADATA_BASELINE, '--accent-primary');
      context.textAlign = 'right';
      text(range, x + width - 7, RULER_METADATA_BASELINE, '--text-muted');
      context.textAlign = 'start';
      context.restore();
      const chords = compact?.chords.map(chord => chord.label) ?? [];
      hit({ key: `heading:${item.section.id}`, x, y: 0, width, height: RULER_HEIGHT,
        label: `${heading}, bars ${this.measureLabel(item)}${variationCount ? `, ${variationCount} saved variations; inspect Variations in the selection inspector` : ''}${compact ? ', chords ' + chords.join(' ') + (compact.durationsDiffer ? ' *, section beat durations' : '') : ''}${swing === undefined ? '' : `, section swing ${swing}% overrides part swing (except bass)`}`,
        summary: [
          `${this.sectionLabel(item.section.type)} · Bars ${this.measureLabel(item)}`,
          chords.length ? `Chords: ${chords.slice(0, 6).join(' ')}${chords.length > 6 ? ' …' : ''}` : '',
          compact?.durationsDiffer ? 'Section beat durations' : '',
          swing === undefined ? '' : `Section swing ${swing}% · Except bass`,
          variationCount ? `${variationCount} saved variation${variationCount === 1 ? '' : 's'}` : '',
        ].filter(Boolean).join('\n'),
        activate: (event) => this.selectSection(item.section.id, event),
        reroll: () => this.tracksChangeRequested.emit({ sectionId: item.section.id, action: 'reroll' }),
        reset: () => this.tracksChangeRequested.emit({ sectionId: item.section.id, action: 'reset' }),
        duplicate: () => this.sectionDuplicateRequested.emit(item.section.id),
        remove: () => this.sectionRemoveRequested.emit(item.section.id) }, this.labelWidth, 0);
    }
    context.restore();

    context.save(); context.beginPath(); context.rect(0, RULER_HEIGHT, this.labelWidth, Math.max(0, this.height - RULER_HEIGHT)); context.clip();
    for (let row = 0; row < groups.length; row++) {
      const group = groups[row];
      const rowHeight = this.rowHeights[row];
      const y = this.rowTops[row] - this.offsetY;
      if (y + rowHeight <= RULER_HEIGHT || y >= this.height) continue;
      const hovered = this.hoveredKey === `group:${group.role}`;
      fill(0, y, this.labelWidth, rowHeight, this.isGroupSelected(group)
        ? hovered ? '--surface-accent-hover' : '--surface-accent'
        : hovered ? '--surface-hover' : '--surface-low');
      fill(0, y + rowHeight - 1, this.labelWidth, 1, '--border-subtle');
      context.fillStyle = color(group.role === 'drums' ? '--role-drums' : `--role-${ROLE_COLORS[group.role]}`);
      context.beginPath(); context.arc(this.labelWidth / 2, y + rowHeight / 2, group.tracks.length ? 5 : 2.5, 0, Math.PI * 2); context.fill();
      hit({ key: `group:${group.role}`, x: 0, y, width: this.labelWidth, height: rowHeight,
        label: `Select ${group.name} group`, activate: () => this.groupSelected.emit(group.role) }, 0, RULER_HEIGHT);
    }
    context.restore();
    fill(0, 0, this.labelWidth, RULER_HEIGHT, this.settingsTarget()?.kind === 'arrangement' ? '--surface-toggle-active' : '--surface-base');
    text('A', this.labelWidth / 2 - 5, this.arrangementIndicators() ? 17 : RULER_HEIGHT / 2 + 5, '--accent-primary', `bold 16px ${headingFont}`);
    if (this.arrangementIndicators()) {
      context.textAlign = 'right';
      text(this.arrangementIndicators(), this.labelWidth - 4, RULER_HEIGHT - 4, '--accent-primary');
      context.textAlign = 'start';
    }
    hit({ key: 'arrangement', x: 0, y: 0, width: this.labelWidth, height: RULER_HEIGHT,
      label: 'All sections - arrangement settings', activate: () => this.arrangementSelected.emit() }, 0, 0);
    fill(0, RULER_HEIGHT - 1, this.width, 1, '--border-subtle');
    const loop = this.loopRange();
    if (loop) {
      const left = Math.max(this.labelWidth, this.beatX(loop.startBeat));
      const right = Math.min(this.width, this.beatX(loop.endBeat));
      if (right > left) fill(left, RULER_HEIGHT - 2, right - left, 2, '--loop-line');
    }
    fill(this.labelWidth - 1, RULER_HEIGHT, 1, this.height - RULER_HEIGHT, '--border-subtle');
    const drop = this.copyDrag?.moved && this.hits.find(area => area.key === this.copyDrag?.key);
    if (drop) {
      context.fillStyle = color('--surface-accent');
      context.fillRect(drop.x, drop.y, drop.width, drop.height);
      context.strokeStyle = this.accent;
      context.lineWidth = 2;
      context.strokeRect(drop.x + 1, drop.y + 1, drop.width - 2, drop.height - 2);
      context.lineWidth = 1;
    }
    canvas.setAttribute('data-copy-target', drop ? drop.key : '');
    const focused = this.hits.find((area) => area.key === this.focusedKey);
    if (focused) {
      context.strokeStyle = this.accent;
      context.strokeRect(focused.x + 1, focused.y + 1, focused.width - 2, focused.height - 2);
      canvas.setAttribute('aria-label', `${focused.label} Use arrow keys to navigate and Enter to activate.`);
    }
    // Hit areas can move under a stationary pointer after scrolling, zooming or edits.
    if (this.hoverPointer) this.onPointerMove(this.hoverPointer);
    this.drawPlayhead(this.playheadPercent());
  }

  private drawPlayhead(percent: number): void {
    if (!this.ready || this.width <= 0 || this.height <= 0) return;
    const context = this.playheadCanvas().nativeElement.getContext('2d');
    if (!context) return;
    const dpr = Math.min(globalThis.devicePixelRatio || 1, 2);
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, this.width, this.height);
    const totalBeats = this.timeline().arrangementBounds.endBeat;
    const x = this.beatX(percent / 100 * totalBeats);
    if (x < this.labelWidth || x > this.width) return;
    context.fillStyle = this.accent;
    const position = Math.min(this.width - 1, x);
    const left = Math.floor(position);
    const fraction = position - left;
    // Approximate gamma correction keeps the split line from dimming between columns.
    for (const [column, weight] of [[left, 1 - fraction], [left + 1, fraction]]) {
      if (weight === 0) continue;
      context.globalAlpha = Math.pow(weight, 1 / 2.2);
      context.fillRect(column, RULER_HEIGHT, 1, this.height - RULER_HEIGHT);
    }
    context.globalAlpha = 1;
  }

  private hoveredKey: string | null = null;
  private hoverPointer: PointerEvent | null = null;
  readonly tooltipPositions = TOOLTIP_POSITIONS;
  readonly hoverTooltip = signal<{ text: string; origin: { x: number; y: number; width?: number; height: number } } | null>(null, {
    equal: (a, b) => a?.text === b?.text && a?.origin.x === b?.origin.x && a?.origin.y === b?.origin.y
      && a?.origin.width === b?.origin.width && a?.origin.height === b?.origin.height,
  });

  private showHoverTooltip(text: string, event: PointerEvent, area?: OverviewHitArea): void {
    if (!area) {
      this.hoverTooltip.set({ text, origin: { x: event.clientX, y: event.clientY - 6, height: 22 } });
      return;
    }
    const bounds = this.scoreCanvas().nativeElement.getBoundingClientRect();
    const scaleX = bounds.width / this.width, scaleY = bounds.height / this.height;
    this.hoverTooltip.set({ text, origin: { x: bounds.left + area.x * scaleX, y: bounds.top + area.y * scaleY,
      width: area.width * scaleX, height: area.height * scaleY } });
  }

  closeHoverTooltip(): void {
    this.hoverPointer = null;
    this.hoverTooltip.set(null);
  }

  private hitAt(event: MouseEvent): OverviewHitArea | undefined {
    const bounds = this.scoreCanvas().nativeElement.getBoundingClientRect();
    const x = (event.clientX - bounds.left) * this.width / Math.max(1, bounds.width);
    const y = (event.clientY - bounds.top) * this.height / Math.max(1, bounds.height);
    for (let index = this.hits.length - 1; index >= 0; index--) {
      const area = this.hits[index];
      if (x >= area.x && x < area.x + area.width && y >= area.y && y < area.y + area.height) return area;
    }
    return undefined;
  }

  onCanvasClick(event: MouseEvent): void {
    if (event.detail > 0) this.pointerFocused = true;
    if (this.suppressCopyClick) { this.suppressCopyClick = false; return; }
    if (event.button && event.button !== 0) return;
    const area = this.hitAt(event);
    if (!area) {
      this.selectionCleared.emit();
      return;
    }
    this.focusedKey = area.key;
    if (!this.runShortcut(area, event)) area.activate(event);
    this.scheduleDraw();
  }

  onCanvasPointerdown(event: PointerEvent): void {
    this.closeHoverTooltip();
    this.suppressCopyClick = false;
    if (event.button === 1) event.preventDefault();
    const source = this.hitAt(event)?.copySource;
    if (event.button !== 0 || !(event.ctrlKey || this.controlHeld) || !source) return;
    const section = this.project().arrangement.find(section => section.id === source.sectionId);
    if (!section || !this.project().tracks.some(track => (source.trackId ? track.id === source.trackId : track.role === source.role)
      && this.trackPresent(section, track))) return;
    event.preventDefault();
    // A redraw replays this pointer for hit testing. Discard the pre-drag hover,
    // whose released buttons would otherwise cancel the captured drag.
    this.copyDrag = { source, project: this.project(), pointerId: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    this.scoreCanvas().nativeElement.setPointerCapture(event.pointerId);
  }

  private shortcutAction(area: OverviewHitArea, event: KeyboardEvent | MouseEvent): (() => void) | undefined {
    const actions = [
      ['reroll', area.reroll], ['reset', area.reset], ['duplicateSection', area.duplicate],
      ['removeSection', area.remove], ['presence', area.togglePresence],
    ] as const;
    return actions.find(([id, action]) => action && this.preferences.matchesShortcut(id, event))?.[1];
  }

  private runShortcut(area: OverviewHitArea, event: KeyboardEvent | MouseEvent): boolean {
    const action = this.shortcutAction(area, event);
    if (!action) return false;
    event.preventDefault();
    event.stopPropagation?.();
    action();
    this.scheduleDraw();
    return true;
  }

  onCanvasAuxclick(event: MouseEvent): void {
    const area = this.hitAt(event);
    if (area) this.runShortcut(area, event);
  }

  onCanvasContextmenu(event: MouseEvent): void {
    this.closeHoverTooltip();
    const area = this.hitAt(event);
    if (area?.roleCell && this.rolePresetItems()[area.roleCell.role]?.length
      && event.button === 2 && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey
      && !this.shortcutAction(area, event)) {
      this.presetTarget.set(area.roleCell);
      // Give the trigger the new role's items before the event bubbles up and opens the menu.
      this.changeDetector.detectChanges();
      return;
    }
    // Shortcut actions run on auxclick, once per gesture.
    if (area) event.preventDefault();
    event.stopPropagation();
  }

  onPointerMove(event: PointerEvent): void {
    if (event.pointerType === 'touch') return;
    this.hoverPointer = event;
    const drag = this.copyDrag;
    if (drag && drag.pointerId === event.pointerId) {
      if (drag.project !== this.project() || !(event.buttons & 1)) { this.cancelCopyDrag(); return; }
      drag.moved ||= Math.hypot(event.clientX - drag.x, event.clientY - drag.y) >= 4;
      const area = this.hitAt(event), target = area?.copyTarget;
      const valid = drag.moved && target && !(target.sectionId === drag.source.sectionId && target.trackId === drag.source.trackId);
      const key = valid ? area.key : undefined;
      if (drag.key !== key) { drag.key = key; this.scheduleDraw(); }
      const canvas = this.scoreCanvas().nativeElement;
      canvas.style.cursor = valid ? 'copy' : 'no-drop';
      this.showHoverTooltip(valid ? 'Copy notes here' : 'Drop onto a section track button', event, valid ? area : undefined);
      return;
    }
    const area = this.hitAt(event);
    const key = area?.key ?? null;
    if (this.hoveredKey !== key) {
      this.hoveredKey = key;
      this.scoreCanvas().nativeElement.setAttribute('data-hover-target', key ?? '');
      this.scheduleDraw();
    }
    const canvas = this.scoreCanvas().nativeElement;
    canvas.style.cursor = area ? 'pointer' : 'default';
    if (area && !area.roleCell) this.showHoverTooltip(area.summary ?? area.label, event, area);
    else this.hoverTooltip.set(null);
  }

  onCanvasPointerup(event: PointerEvent): void {
    const drag = this.copyDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const target = this.hitAt(event)?.copyTarget;
    this.cancelCopyDrag();
    if (drag.moved && target && drag.project === this.project()) this.phraseCopyRequested.emit({ source: drag.source, target });
  }

  cancelCopyDrag(): void {
    const drag = this.copyDrag;
    if (!drag) return;
    this.copyDrag = null;
    this.closeHoverTooltip();
    this.suppressCopyClick = true;
    const canvas = this.scoreCanvas().nativeElement;
    if (canvas.hasPointerCapture(drag.pointerId)) canvas.releasePointerCapture(drag.pointerId);
    canvas.style.cursor = 'default';
    canvas.setAttribute('data-copy-target', '');
    this.scheduleDraw();
  }

  onPointerLeave(): void {
    this.closeHoverTooltip();
    this.hoveredKey = null;
    const canvas = this.scoreCanvas().nativeElement;
    canvas.style.cursor = 'default';
    canvas.setAttribute('data-hover-target', '');
    this.scheduleDraw();
  }

  onCanvasBlur(): void { this.pointerFocused = false; }

  onCanvasKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && this.copyDrag) { event.preventDefault(); event.stopPropagation(); this.cancelCopyDrag(); return; }
    if (this.preferences.matchesShortcut('clearSections', event)) {
      event.preventDefault();
      this.selectionCleared.emit();
      return;
    }
    if (!this.hits.length) return;
    const index = this.hits.findIndex((area) => area.key === this.focusedKey);
    if (this.runShortcut(this.hits[Math.max(0, index)], event)) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      this.hits[Math.max(0, index)].activate(event);
    } else if (!this.pointerFocused && event.key.startsWith('Arrow')) {
      event.preventDefault();
      const offset = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
      this.focusedKey = this.hits[(index + offset + this.hits.length) % this.hits.length].key;
    } else return;
    this.scheduleDraw();
  }
}
