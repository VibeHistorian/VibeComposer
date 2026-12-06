import { LiveRecordingComponent } from '../recording/live-recording.component';
import { recordedSegments, type RecordedSpan } from '../../core/audio/live-recording';
import { AudioPlaybackService } from '../../core/audio/audio-playback.service';
import { SelectComponent } from '../../shared/select.component';
import { TooltipDirective } from '../../shared/tooltip.directive';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import type { CommonPartSettings, PartSettingsPatch } from '../../core/music/part-settings.model';
import type { PartSettingsScope } from '../../core/project/part-settings-scope';
import { ProjectService } from '../../core/project/project.service';
import { resolvePartTrack } from '../../core/music/part-settings';
import { DEFAULT_DURATION_CHANCES, DEFAULT_DURATIONS, durationError, isDurationRow, joinDurationPauses, paddedDurations } from '../../core/music/durations';
import { validateDurationDraft } from '../../core/music/duration-validation';
import { suggestDurationRows } from '../../core/music/rhythm-suggestions';
import { JavaRandom } from '../../core/music/java-random';

const TICKS_PER_BEAT = 960;

interface DurationStroke {
  row: number;
  start: number;
  end: number;
  original: readonly number[];
}

@Component({
  imports: [LiveRecordingComponent, SelectComponent, TooltipDirective],
  selector: 'vc-durations-dialog',
  templateUrl: './durations-dialog.component.html',
  styleUrl: './durations-dialog.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DurationsDialogComponent {
  readonly data = inject<{ scope: PartSettingsScope; flipped?: boolean }>(DIALOG_DATA);
  readonly dialog = inject(DialogRef);
  readonly projects = inject(ProjectService);
  private readonly playback = inject(AudioPlaybackService);
  private readonly initialProject = this.projects.project();
  private readonly section = 'sectionId' in this.data.scope ? this.initialProject.arrangement.find(section => section.id === (this.data.scope as { sectionId: string }).sectionId) : undefined;
  readonly role = 'role' in this.data.scope ? this.data.scope.role : this.initialProject.tracks.find(track => track.id === (this.data.scope as { trackId: string }).trackId)!.role;
  private readonly tracks = this.initialProject.tracks.filter(track => track.role === this.role && (!('trackId' in this.data.scope) || track.id === this.data.scope.trackId));
  private readonly initial = resolvePartTrack(this.tracks[0], this.section, this.initialProject.melodyGlobal).generatorSettings as CommonPartSettings;
  readonly trackCount = this.tracks.length;
  readonly helpText = [
    'Left-click for notes or right-click for pauses. Click a cell or drag to set the length. Separate notes keep their own boundaries.',
    'Empty lanes are skipped. In order cycles through the filled lanes by chord. Melody can also follow motif identities. Weighted selection uses the lane chances. Durations stretch with the chord.',
    'Enter comma-separated beats to edit a lane by keyboard (for example 1, -0.5, 0.5, 2). Positive values are notes. Negative values are pauses. Touching pauses and unused time merge. Flip swaps notes and pauses.',
    this.trackCount > 1 ? 'The first track supplies the starting draft. Saving applies the rhythms to all selected tracks.' : '',
  ].filter(Boolean).join('\n\n');
  readonly texts = signal((this.initial.customDurations ?? DEFAULT_DURATIONS).map(row => joinDurationPauses(row).join(', ')));
  readonly chances = signal([...(this.initial.customDurationChances ?? DEFAULT_DURATION_CHANCES)]);
  readonly weighted = signal(this.initial.customDurationRandomWeighting ?? false);
  readonly inOrder = signal(this.initial.customDurationInOrder ?? false);
  readonly flipped = signal(this.data.flipped ?? this.initial.patternFlip ?? false);
  readonly density = signal(35);
  readonly space = signal(30);
  readonly syncopation = signal(30);
  readonly suggestionCount = signal(2);
  readonly laneOptions = Array.from({ length: 10 }, (_, index) => ({ value: index + 1, label: String(index + 1) }));
  readonly suggestedSet = signal(false);
  readonly playing = signal<number | 'all' | null>(null);
  readonly soundingNote = signal<string | null>(null);
  readonly auditionError = signal('');
  private stopPreview?: () => void;
  readonly recordingLaneOptions = Array.from({ length: 10 }, (_, value) => ({ value, label: String(value + 1) }));
  readonly recordingLane = signal(0);
  readonly recordingBeat = signal<number | null>(null);
  private recordingBaseline: readonly number[] = [];
  private recordingIntervals: { start: number; end: number; sounded: boolean }[] = [];
  beginRecording(): void {
    this.stopPreview?.();
    this.recordingBaseline = [...this.rows()[this.recordingLane()]];
    this.recordingIntervals = [{ start: 0, end: 0, sounded: false }];
  }
  recordCursor(event: { beat: number; held: boolean }): void {
    if (this.stale()) return;
    this.recordingBeat.set(event.beat % 4);
    const current = this.recordingIntervals.at(-1);
    if (!current) return;
    current.end = event.beat;
    if (current.sounded !== event.held) this.recordingIntervals.push({ start: event.beat, end: event.beat, sounded: event.held });
    this.editRow(this.recordingLane(), this.recordingBaseline.join(', '));
    for (const [index, interval] of this.recordingIntervals.entries()) {
      // Silence only replaces complete cells; note attacks get at least one cell.
      const end = interval.sounded ? interval.end : Math.floor((interval.end + 1e-7) / this.grid()) * this.grid();
      const previous = this.recordingIntervals[index - 1];
      const start = interval.sounded ? interval.start : Math.max(Math.round(interval.start / this.grid()) * this.grid(),
        previous?.sounded ? (Math.floor(previous.start / this.grid()) + 1) * this.grid() : 0);
      if (!interval.sounded && end <= start) continue;
      this.writeRecordingSpan({ ...interval, start, end, midi: 60, velocity: 90 }, interval.sounded);
    }
  }
  private writeRecordingSpan(span: RecordedSpan, sounded: boolean): void {
    const lane = this.recordingLane(), grid = this.grid();
    for (const segment of recordedSegments(span, 4, grid)) {
      this.paint({ row: lane, start: Math.round(segment.start / grid),
        end: Math.round(segment.end / grid) - 1, original: this.rows()[lane] }, sounded);
    }
  }
  recordSpan(span: RecordedSpan): void {
    if (this.stale()) return;
    this.writeRecordingSpan(span, true);
  }
  readonly grid = signal(0.25);
  private readonly enteredRows = computed(() => this.texts().map(text => text.trim() ? text.split(',').map(value => value.trim() ? Number(value) : NaN) : []));
  readonly rows = computed(() => this.enteredRows().map(row => isDurationRow(row) ? joinDurationPauses(row) : row));
  readonly patch = computed<PartSettingsPatch>(() => ({ rhythm: 'durations', customDurations: this.rows(),
    customDurationChances: this.chances(), customDurationRandomWeighting: this.weighted(), patternFlip: this.flipped(),
    ...(this.role === 'melody' ? { customDurationInOrder: this.inOrder() } : {}) }));
  readonly error = computed(() => durationError({ ...this.initial, ...this.patch() }));
  readonly stale = computed(() => this.projects.project() !== this.initialProject);
  readonly checked = signal<{ draft: string; error: string | null } | null>(null);
  readonly checking = signal(false);
  readonly fingerprint = computed(() => JSON.stringify(this.patch()));
  readonly validationMessage = computed(() => this.checked()?.draft === this.fingerprint() ? this.checked()?.error : null);
  readonly canSave = computed(() => !this.stale() && !this.error() && !this.checking()
    && this.checked()?.draft === this.fingerprint() && this.checked()?.error === null);
  readonly steps = computed(() => Array.from({ length: Math.round(4 / this.grid()) }, (_, index) => index));
  readonly displayedNotes = computed(() => this.rows().map(row => {
    if (!row.length || row.some(value => !Number.isFinite(value) || value === 0) || row.reduce((sum, value) => sum + Math.abs(value), 0) > 4.0000001) return [];
    let start = 0;
    return paddedDurations(row, this.flipped()).flatMap(value => {
      const duration = Math.abs(value);
      const note = { start, duration };
      start += duration;
      return value > 0 ? [note] : [];
    });
  }));
  private gesture: (DurationStroke & { pointer: number; sounded: boolean }) | null = null;
  readonly availableLanes = computed(() => this.rows().flatMap((row, index) => row.length && isDurationRow(row) ? [index] : []));

  suggest(lane?: number): void {
    if (this.stale() || this.gesture || this.recordingBeat() !== null) return;
    this.stopPreview?.();
    const random = new JavaRandom(crypto.getRandomValues(new Int32Array(1))[0]);
    const options = { grid: this.grid(), density: this.density(), space: this.space(),
      syncopation: this.syncopation(), flipped: this.flipped() };
    const count = lane === undefined ? this.suggestionCount() : 1;
    const previous = lane === undefined ? this.rows().slice(0, count) : [this.rows()[lane]];
    let rows = suggestDurationRows(random, options, count);
    for (let attempt = 0; attempt < 8 && JSON.stringify(rows) === JSON.stringify(previous); attempt++) {
      rows = suggestDurationRows(random, options, count);
    }
    if (lane !== undefined) {
      this.editRow(lane, rows[0].join(', '));
      return;
    }
    this.texts.set(this.laneOptions.map(({ value }) => rows[value - 1]?.join(', ') ?? ''));
    this.weighted.set(false);
    this.inOrder.set(true);
    this.suggestedSet.set(true);
  }

  play(target: number | 'all'): void {
    const wasPlaying = this.playing() === target;
    this.stopPreview?.();
    if (wasPlaying || this.stale() || this.recordingBeat() !== null) return;
    const lanes = target === 'all' ? this.availableLanes() : this.availableLanes().filter(lane => lane === target);
    if (!lanes.length) return;
    const pitch = this.role === 'bass' ? 43 : 60;
    const notes = lanes.flatMap((lane, index) => this.displayedNotes()[lane].map(({ start, duration }, note) => ({
      id: `duration-${lane}-${note}`, midi: pitch, startBeat: index * 4 + start, durationBeats: duration, velocity: 88,
    })));
    this.auditionError.set('');
    this.playing.set(target);
    this.stopPreview = this.playback.auditionPassage(this.tracks[0], notes, this.section?.context?.tempoBpm ?? this.initialProject.tempoBpm,
      this.initialProject, error => {
        this.playing.set(null);
        this.auditionError.set(error ?? '');
        this.stopPreview = undefined;
      }, { metronomeBeats: lanes.length * 4, onSoundingNote: id => this.soundingNote.set(id) });
  }

  flip(value: boolean): void {
    this.stopPreview?.();
    this.flipped.set(value);
  }

  editRow(row: number, text: string): void {
    this.stopPreview?.();
    this.texts.update(rows => rows.map((value, index) => index === row ? text : value));
  }
  finishTextEdit(row: number): void {
    const joined = this.rows()[row];
    if (joined.length < this.enteredRows()[row].length) this.editRow(row, joined.join(', '));
  }
  editChance(row: number, value: string): void { this.chances.update(chances => chances.map((chance, index) => index === row ? Number(value) : chance)); }
  private cell(event: PointerEvent): number {
    const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect();
    return Math.max(0, Math.min(this.steps().length - 1, Math.floor((event.clientX - bounds.left) / bounds.width * this.steps().length)));
  }
  start(event: PointerEvent, row: number): void {
    if (this.gesture || (event.button !== 0 && event.button !== 2)) return;
    event.preventDefault();
    const values = this.rows()[row];
    if (values.some(value => !Number.isFinite(value) || value === 0) || values.reduce((sum, value) => sum + Math.abs(value), 0) > 4.0000001) return;
    const cell = this.cell(event);
    const gesture = { pointer: event.pointerId, row, start: cell, end: cell, original: values, sounded: event.button === 0 };
    this.gesture = gesture;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    this.paint(gesture, gesture.sounded);
  }
  move(event: PointerEvent): void {
    if (!this.gesture || this.gesture.pointer !== event.pointerId) return;
    const cell = this.cell(event);
    if (cell !== this.gesture.end) {
      this.gesture.end = cell;
      this.paint(this.gesture, this.gesture.sounded);
    }
  }
  finish(event: PointerEvent): void {
    if (this.gesture?.pointer === event.pointerId) this.gesture = null;
  }
  cancel(event: PointerEvent): void {
    if (this.gesture?.pointer !== event.pointerId) return;
    this.editRow(this.gesture.row, this.gesture.original.join(', '));
    this.gesture = null;
  }
  private paint(gesture: DurationStroke, sounded: boolean): void {
    const left = Math.round(Math.min(gesture.start, gesture.end) * this.grid() * TICKS_PER_BEAT);
    const right = Math.round((Math.max(gesture.start, gesture.end) + 1) * this.grid() * TICKS_PER_BEAT);
    const before: number[] = [], after: number[] = [];
    let elapsed = 0, start = 0;
    // Round boundaries before cutting so adjacent slots share an edge and no zero-length fragments survive.
    const original = gesture.original.length ? paddedDurations(gesture.original) : [this.flipped() ? 4 : -4];
    for (const value of original) {
      elapsed += Math.abs(value);
      const end = Math.round(elapsed * TICKS_PER_BEAT);
      const beforeTicks = Math.min(left, end) - start;
      const afterTicks = end - Math.max(start, right);
      if (beforeTicks > 0) before.push(Math.sign(value) * beforeTicks);
      if (afterTicks > 0) after.push(Math.sign(value) * afterTicks);
      start = end;
    }
    const sign = sounded !== this.flipped() ? 1 : -1;
    const joined = joinDurationPauses([...before, sign * (right - left), ...after]);
    this.editRow(gesture.row, joined.map(ticks => ticks / TICKS_PER_BEAT).join(', '));
  }
  validate(): void {
    if (this.error() || this.stale() || this.checking()) return;
    this.checking.set(true);
    const draft = this.fingerprint(), patch = this.patch();
    // Give the popup a render before running the bounded generator checks.
    setTimeout(() => {
      try { this.checked.set({ draft, error: validateDurationDraft(this.initialProject, this.data.scope, patch) }); }
      catch (error) { this.checked.set({ draft, error: error instanceof Error ? error.message : 'Cannot generate these durations.' }); }
      finally { this.checking.set(false); }
    }, 0);
  }
  save(): void {
    if (!this.canSave()) return;
    this.projects.updatePartSettings(this.data.scope, this.patch());
    this.dialog.close();
  }
  ngOnDestroy(): void { this.stopPreview?.(); }
}
