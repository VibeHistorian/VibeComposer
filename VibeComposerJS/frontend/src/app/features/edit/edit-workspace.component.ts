import { TooltipDirective } from '../../shared/tooltip.directive';
import { withoutManualAdjustments } from '../../core/music/manual-phrase-processing';
import { convertManualPhrase } from '../../core/music/manual-phrase-mode';
import { MAX_DRUM_SOUNDS } from '../../core/music/drum-instruments';
import { resolveProjectTimeline } from '../../core/music/project-timeline';
import { resolvedDrumSlots } from '../../core/project/project-drum-kit';
import { AudioPlaybackService } from '../../core/audio/audio-playback.service';
import type { LiveMidiNote } from '../../core/audio/midi-input.service';
import { LiveRecordingComponent } from '../recording/live-recording.component';
import { recordedSegments, keyboardLabels, type RecordedSpan, type RecordingPitch } from '../../core/audio/live-recording';
import { SelectComponent } from '../../shared/select.component';
import { CompactKnobComponent } from '../../shared/compact-knob.component';
import { isScaleMode } from '../../core/music/scales';
import { PhraseHarmonyComponent } from '../harmony/phrase-harmony.component';
import { afterNextRender, Injector, ChangeDetectionStrategy, Component, HostListener, input, output, computed, inject, signal, TemplateRef, viewChild } from '@angular/core';
import { DOCUMENT, TitleCasePipe } from '@angular/common';
import { Dialog } from '@angular/cdk/dialog';
import { type ArrangedPart, PART_GENERATION_AVAILABLE, tracksInRoleOrder } from '../../core/music/part-role';
import type { CompositionTrack } from '../../core/project/track.model';
import type { CompositionProject } from '../../core/project/project.model';
import type { PhraseNote } from '../../core/music/phrase-note';
import { generateTrackPhrase, phraseForTrack, layOutTrackPhrase } from '../../core/music/phrase';
import { hasManualPhrase, type PhraseRangeEdit } from '../../core/music/phrase-range-edit';
import { DEFAULT_MIDI_PPQ } from '../../core/music/midi-resolution';
import { applyPhraseGlideEdits, clipGlideSegments, EMPTY_PHRASE_GLIDES, GLIDE_LANES, glideNeutral, glidesEqual,
  replaceGlideSegments, shiftGlideSegments, type GlideLane, type GlideSegment,
  type TrackGlides } from '../../core/music/phrase-glides';
import { FREEHAND_GLIDE_PEN, shapedPitchGlide, type GlidePen } from '../score/score-glide-pen';
import { DEFAULT_PITCH_GLIDE_RANGE } from '../../core/music/pitch-glide-range';
import { MidiOutputService } from '../../core/audio/midi-output.service';
import { PhraseEditHistory, phraseNotesEqual, snapMidiToScale, snapPhraseNoteStart, type PhraseEditSnapshot } from '../../core/music/phrase-edit';
import { BASE_KEY, getDiatonicChords, getPitchClass } from '../../core/music/harmony';
import { ProjectService } from '../../core/project/project.service';
import { WorkspaceUiService } from '../../core/ui/workspace-ui.service';
import { ContextClipboardService } from '../../core/ui/context-clipboard.service';
import { fitImportedMidi, scaleTranslation, type NoteHarmony } from '../../core/music/midi-import-options';
import { isEditingText } from '../../shared/keyboard-shortcuts';
import { UiPreferencesService } from '../../core/ui/ui-preferences.service';
import { MAX_MIDI_IMPORT_BYTES } from '../../core/music/midi-import-limits';
import { exportPhraseMidi, type MidiExportResult } from '../../core/music/midi-export';
import type { MidiExportRouting } from '../../core/music/midi-export-routing';
import { downloadProjectFile } from '../../core/project/download-file';
import { dragMidiFile } from '../../core/wails/wails-api';
import { exportFilename, safeExportName } from '../../core/project/export-filename';
import { includeNoteBounds, sectionPhraseBounds } from '../../core/music/phrase-bounds';
import { sectionChordDurations, sectionDurationBeats, sectionProject, sectionTranspose } from '../../core/music/section-context';


export interface PhraseDraftNote extends PhraseNote { readonly trackId: string; }
type NotePlacement = Pick<PhraseDraftNote, 'midi' | 'startBeat'> & Partial<Pick<PhraseDraftNote, 'trackId' | 'durationBeats' | 'velocity'>>;

@Component({
  selector: 'vc-edit-workspace',
  imports: [TooltipDirective, LiveRecordingComponent, SelectComponent, CompactKnobComponent, TitleCasePipe, PhraseHarmonyComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './edit-workspace.component.html',
  styleUrl: './edit-workspace.component.css',
})
export class EditWorkspaceComponent {
  private readonly audio = inject(AudioPlaybackService);
  private readonly liveVoices = new Map<string, () => void>();
  readonly heldRecordingNotes = signal<PhraseDraftNote[]>([]);
  readonly recordingPitches = signal<readonly number[]>([]);
  readonly soundingPitches = signal<readonly number[]>([]);
  private readonly heldInputPitches = new Map<string, number>();
  private readonly liveRecordingSelection = signal<readonly string[]>([]);
  readonly canvasSelectedNoteIds = computed(() => this.recorder()?.running() ? this.liveRecordingSelection() : this.selectedNoteIds());
  readonly canvasNotes = computed(() => [...this.notes(), ...this.heldRecordingNotes()]);
  previewInput(note: LiveMidiNote & RecordingPitch): void {
    const release = this.liveVoices.get(note.id);
    this.liveVoices.delete(note.id); this.heldInputPitches.delete(note.id);
    try { release?.(); } catch { /* A disposed voice must not retain input/highlight state. */ }
    if (note.down) {
      const track = note.trackId === undefined ? this.selectedTrack() : this.editedTracks().find(track => track.id === note.trackId);
      if (track) {
        this.heldInputPitches.set(note.id, note.midi);
        this.liveVoices.set(note.id, this.audio.liveAudition(track, {
          id: note.id, midi: note.midi, velocity: note.velocity, startBeat: 0, durationBeats: 1,
        }, this.project()));
      }
    }
    const pitches = [...new Set(this.heldInputPitches.values())];
    this.soundingPitches.set(pitches); this.recordingPitches.set(pitches);
  }
  updateHeldNotes(spans: readonly (RecordedSpan & { id: string })[]): void {
    const selected: string[] = [];
    this.heldRecordingNotes.set(spans.flatMap(span => {
      const trackId = span.trackId ?? this.selectedTrack().id;
      const retained = this.retainedRecordingSpan(span);
      if (!retained) return [];
      const segments = recordedSegments(retained, this.phraseBeats(), null, true)
        .map((segment, index) => ({ id: 'recording-' + span.id + '-' + index, trackId,
          midi: segment.midi, startBeat: segment.start, durationBeats: segment.end - segment.start, velocity: segment.velocity }));
      // A held note crossing a loop highlights its current segment, not earlier passes.
      if (segments.length) selected.push(segments.at(-1)!.id);
      return segments;
    }));
    this.liveRecordingSelection.set(selected);
  }
  private recordingSnapshot?: PhraseEditSnapshot<PhraseDraftNote>;
  private recordingActive = false;
  private lastRecordingIds: string[] = [];
  private recordingCycle = 0;
  private readonly recordingNoteCycles = new Map<string, number>();
  beginRecording(): void {
    this.recordingSnapshot = { notes: [...this.draftNotes()], selection: [...this.selectedNoteIds()], restore: false, restoredTrackIds: this.restoredTrackIds(), phraseTranspose: this.freeTranspose() };
    this.recordingActive = true; this.lastRecordingIds = []; this.recordingCycle = 0; this.recordingNoteCycles.clear();
  }
  private discardRecordedNotes(beforeCycle = Infinity): void {
    if (!this.lastRecordingIds.length) return;
    const removed = new Set(this.lastRecordingIds.filter(id => (this.recordingNoteCycles.get(id) ?? -Infinity) < beforeCycle));
    if (!removed.size) return;
    this.draftNotes.update(notes => notes.filter(note => !removed.has(note.id)));
    this.selectedNoteIds.update(ids => ids.filter(id => !removed.has(id)));
    if (this.recordingSnapshot && phraseNotesEqual(this.draftNotes(), this.recordingSnapshot.notes)) {
      this.restoredTrackIds.set(this.recordingSnapshot.restoredTrackIds ?? []);
      this.selectNotes(this.recordingSnapshot.selection);
    }
    this.lastRecordingIds = this.lastRecordingIds.filter(id => !removed.has(id));
    for (const id of removed) this.recordingNoteCycles.delete(id);
  }
  cancelRecording(): void {
    if (!this.lastRecordingIds.length) return;
    this.discardRecordedNotes(); this.record();
  }
  recordCursor(cursor: { beat: number }): void {
    if (!this.recordingActive) return;
    // Retain the previous pass for one measure after the next pass begins.
    const cycle = Math.max(0, Math.floor((cursor.beat - this.recordingMeasureBeats()) / this.phraseBeats()));
    if (cycle <= this.recordingCycle) return;
    if (this.preferences.preferences().recordingDiscardOnLoop) this.discardRecordedNotes(cycle);
    this.recordingCycle = cycle;
  }
  private retainedRecordingSpan(span: RecordedSpan): RecordedSpan | null {
    this.recordCursor({ beat: span.end });
    if (!this.recordingActive || !this.preferences.preferences().recordingDiscardOnLoop) return span;
    const origin = this.recordingCycle * this.phraseBeats();
    const start = Math.max(span.start, origin);
    // Quantize within the retained pass so fractional loops cannot snap into the old pass.
    return start < span.end ? { ...span, start: start - origin, end: span.end - origin } : null;
  }
  finishRecording(): void {
    if (this.recordingActive) {
      this.recordingActive = false;
      if (this.lastRecordingIds.length) {
        const draftIds = new Set(this.draftNotes().map(note => note.id));
        this.selectNotes(this.lastRecordingIds.filter(id => draftIds.has(id)).reverse());
      }
      this.record();
    }
    for (const release of this.liveVoices.values()) { try { release(); } catch { /* Continue releasing the other voices. */ } }
    this.liveVoices.clear(); this.heldInputPitches.clear(); this.soundingPitches.set([]); this.liveRecordingSelection.set([]); this.heldRecordingNotes.set([]); this.recordingPitches.set([]);
  }
  recordSpan(span: RecordedSpan): void {
    const trackId = span.trackId ?? this.selectedTrack().id;
    const retained = this.retainedRecordingSpan(span);
    if (!retained) return;
    let cycle = this.recordingCycle + Math.floor(retained.start / this.phraseBeats());
    for (const segment of recordedSegments(retained, this.phraseBeats(), null)) {
      if (this.draftNotes().filter(note => note.trackId === trackId).length >= 2048) break;
      const note = { id: this.makeNoteId(), trackId, midi: Math.max(0, Math.min(127, segment.midi - this.displayTranspose())),
        startBeat: segment.start, durationBeats: segment.end - segment.start, velocity: segment.velocity };
      this.lastRecordingIds.push(note.id); this.recordingNoteCycles.set(note.id, cycle++);
      this.draftNotes.update(notes => [...notes, note]); this.selectNote(note.id); this.markManual([trackId]);
    }
    if (!this.recordingActive) this.record();
  }
  private drawnDrumTrackForPitch(midi: number): CompositionTrack | undefined {
    const selected = this.selectedTrack();
    if (selected.role !== 'drums') return undefined;
    const pitchMatches = (track: CompositionTrack) => track.role === 'drums'
      && (track.drumSlotPitch ?? track.generatorSettings.pitch) === midi;
    if (pitchMatches(selected)) return selected;
    const dedicated = this.editedTracks().find(pitchMatches);
    if (dedicated) return dedicated;
    const existing = this.notes().find(note => note.midi === midi);
    return this.editedTracks().find(track => track.role === 'drums' && track.drumSlotPitch !== undefined && track.id === existing?.trackId);
  }
  readonly preferActionShortcut = (event: KeyboardEvent): boolean => this.canPasteNotes() && this.preferences.matchesShortcut('pasteNotes', event)
    || this.selectedNoteIds().length > 0
    && (['selectAllNotes', 'copyNotes', 'transposeNotes', 'deleteNotes', 'undo', 'redo', 'playback'] as const)
      .some(action => this.preferences.matchesShortcut(action, event));
  private readonly recorder = viewChild(LiveRecordingComponent);
  readonly recordingRunning = computed(() => this.recorder()?.running() ?? false);
  readonly recordingBeatColumn = computed(() => this.recorder()?.beatColumn() ?? false);
  stopLiveInput(): void { this.recorder()?.stop(); }
  readonly recordingMeasureBeats = computed(() => {
    const section = this.project().arrangement.find(section => section.id === this.sectionId());
    return section ? sectionChordDurations(this.project(), section)[0] : 4;
  });
  readonly phrasePlayheadBeat = computed(() => this.audio.beat() - this.recordingBackingContext().startBeat);
  readonly recordingBackingContext = computed(() => ({ project: this.project(),
    tempoBpm: this.section()?.context?.tempoBpm ?? this.project().tempoBpm,
    startBeat: (resolveProjectTimeline(this.project()).sections.find(section => section.sectionId === this.sectionId())?.startBeat ?? 0) + this.phraseStartBeat(),
    trackIds: this.editedTracks().map(track => track.id) }));
  readonly keyboardScale = computed(() => this.selectedPart() === 'drums' ? [] : this.scalePitchClasses());
  readonly keyboardTonic = computed(() => 36 + this.snappingHarmony().tonic);
  readonly keyboardLabels = computed(() => this.selectedPart() !== 'drums' && this.preferences.preferences().keyboardNoteInput
    ? keyboardLabels(this.preferences.preferences().keyboardMatchScale ? this.keyboardScale() : [], this.keyboardTonic()) : []);
  readonly gridSelectOptions = computed(() => this.timingGridOptions.map(({ value }) => ({ value, label: String(value === 1 / 6 ? '1/6' : value === 1 / 3 ? '1/3' : value === 2 / 3 ? '2/3' : value === 4 / 3 ? '4/3' : value) })));

  readonly projects = inject(ProjectService);
  private readonly preferences = inject(UiPreferencesService);
  private readonly midi = inject(MidiOutputService);
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  private readonly dialogs = inject(Dialog);
  private readonly clipboard = inject(ContextClipboardService);
  readonly workspaceUi = inject(WorkspaceUiService);
  readonly project = this.projects.project;
  readonly inspectorTemplate = viewChild.required<TemplateRef<unknown>>('inspector');
  readonly sectionId = input<string | null>(null);
  readonly section = computed(() => this.project().arrangement.find(section => section.id === this.sectionId()));
  readonly sectionTempo = computed(() => this.section()?.context?.tempoBpm ?? this.project().tempoBpm);

  setSectionTempo(value: number): void {
    const section = this.section();
    if (section && Number.isInteger(value) && value >= 30 && value <= 300)
      this.projects.updateSectionContext(section.id, { tempoBpm: value });
  }

  setSectionScale(value: string): void {
    const section = this.section();
    if (!section || value !== '' && !isScaleMode(value)) return;
    const previousScale = section.context?.scale ?? this.project().scale;
    const nextScale = value === '' ? this.project().scale : value;
    if (nextScale !== previousScale && this.project().behaviorSettings?.manualPhrasesFollowMode !== false
      && this.selectedPart() !== 'drums') {
      const sourceScale = section.manualPhraseMode?.to ?? previousScale;
      const converted = convertManualPhrase(this.draftNotes(), sourceScale, nextScale);
      if (converted.some((note, index) => note !== this.draftNotes()[index])) {
        this.draftNotes.set([...converted]);
        this.markManual(this.editedTracks().map(track => track.id));
        this.record();
      }
    }
    this.projects.updateSectionContext(section.id, { scale: value === '' ? null : nextScale });
  }
  readonly phraseStartBeat = input<number>(0);
  readonly phraseLength = input<number | null>(null);
  readonly initialNoteId = input<string | null>(null);
  readonly initialNoteBeat = input<number | null>(null);
  readonly applied = output<void>();
  readonly cancelled = output<void>();
  readonly drumVoices = computed(() => {
    if (this.selectedPart() !== 'drums') return [];
    return [...new Set([...this.editedTracks().flatMap(track => track.role === 'drums'
      ? [track.drumSlotPitch ?? track.generatorSettings.pitch] : []), ...this.notes().map(note => note.midi)])]
      .sort((left, right) => left - right).map(midi => ({ midi, label: this.noteName(midi) }));
  });
  readonly selectedTrack = computed<CompositionTrack>(() => this.project().tracks.find((track) => track.id === this.workspaceUi.selectedTrackId())
    ?? this.project().tracks[0]);
  readonly editedTracks = computed(() => this.selectedTrack().role === 'drums'
    ? this.project().tracks.filter(track => track.role === 'drums') : [this.selectedTrack()]);
  readonly editedTrackIds = computed(() => this.editedTracks().map(track => track.id), {
    equal: (left, right) => left.length === right.length && left.every((id, index) => id === right[index]),
  });
  readonly drumInputTracks = computed(() => this.selectedPart() === 'drums'
    ? this.editedTracks().flatMap(track => track.role === 'drums'
      ? [{ trackId: track.id, midi: track.drumSlotPitch ?? track.generatorSettings.pitch }] : [])
    : null);
  readonly selectedPart = computed<ArrangedPart>(() => this.selectedTrack().role);
  readonly tracks = computed(() => tracksInRoleOrder(this.project().tracks));
  readonly generationAvailable = computed(() => PART_GENERATION_AVAILABLE[this.selectedPart()]);
  readonly applyError = signal<string | null>(null);
  readonly phraseMidiWarning = signal<{ text: string; retry: boolean } | null>(null);
  readonly midiDragOver = signal(false);
  readonly freeTranspose = signal(0);
  private noteInsert: AbortController | null = null;

  private phraseExport(routing: MidiExportRouting): MidiExportResult & { name: string } {
    const project = this.project();
    const section = project.arrangement.find(section => section.id === this.sectionId());
    const context = sectionProject(project, section);
    const label = this.selectedPart() === 'drums' ? 'Drums' : this.selectedTrack().name;
    const name = `${exportFilename(context, this.preferences.exportNameFields())}_${safeExportName(label) || 'Phrase'}_phrase`;
    const notes = this.notes();
    const tracks = this.editedTracks().map(track => ({ track,
      notes: notes.filter(note => note.trackId === track.id), glides: this.draftGlides()[track.id],
    }));
    const pitches = tracks.filter(({ track }) => track.role === 'drums' && track.drumSlotPitch === undefined)
      .flatMap(({ notes }) => notes.map(note => note.midi));
    const slots = resolvedDrumSlots(project, pitches);
    return { name, ...exportPhraseMidi(name, context.tempoBpm, tracks,
      this.midi.drumMapping(), this.preferences.midiPpq(), slots, routing, project.pitchGlideRanges) };
  }

  async exportPhrase(routing: MidiExportRouting = 'project', drag = false): Promise<void> {
    this.phraseMidiWarning.set(null);
    try {
      const { bytes, name, warning } = this.phraseExport(routing);
      if (drag) {
        if (!await dragMidiFile(name, bytes)) return;
      } else {
        downloadProjectFile(new Blob([bytes], { type: 'audio/midi' }), name, 'mid');
      }
      this.applyError.set(null);
      if (warning) this.phraseMidiWarning.set({ text: warning, retry: routing === 'project' });
    } catch (error) {
      const action = drag ? 'drag' : 'export';
      this.applyError.set(`Could not ${action} phrase${error ? `: ${error instanceof Error ? error.message : String(error)}` : '.'}`);
    }
  }

  midiDragEnter(event: DragEvent): void {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault(); event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
    this.midiDragOver.set(true);
  }

  midiDragLeave(event: DragEvent): void {
    const target = event.currentTarget as HTMLElement;
    if (event.relatedTarget instanceof Node && target.contains(event.relatedTarget)) return;
    this.midiDragOver.set(false);
  }

  async dropMidi(event: DragEvent): Promise<void> {
    event.preventDefault(); event.stopPropagation();
    this.midiDragOver.set(false);
    this.noteInsert?.abort();
    const file = event.dataTransfer?.files[0];
    if (!file) return;
    if (!/\.(mid|midi)$/i.test(file.name) || file.size > MAX_MIDI_IMPORT_BYTES) {
      this.applyError.set('Drop a MIDI (.mid or .midi) file up to 8 MB.');
      return;
    }
    const controller = new AbortController();
    this.noteInsert = controller;
    const track = this.selectedTrack();
    const discard = this.preferences.discardPhraseNotesOnMidiDrop();
    this.applyError.set(null);
    try {
      const buffer = await file.arrayBuffer();
      const { readMidiFile } = await import('../../core/ui/midi-file-import');
      const imported = await readMidiFile(buffer, this.editBounds().endBeat, 2048, controller.signal, {
        injector: this.injector, transpose: this.displayTranspose(), root: this.snappingHarmony().tonic - this.displayTranspose(),
        mode: this.snappingHarmony().scale, snap: this.snapToScale(),
        ...(track.role === 'drums' ? { drumSlots: resolvedDrumSlots(this.project()) } : {}),
      });
      if (controller.signal.aborted || !imported) return;
      const current = this.draftNotes();
      const remaining = discard ? [] : current;
      const capacity = 2048 - remaining.filter(note => note.trackId === track.id).length;
      const added = imported.slice(0, Math.max(0, capacity)).map(note => ({ ...note, id: this.makeNoteId(), trackId: track.id }));
      if (!added.length) {
        this.applyError.set(capacity <= 0 ? 'This track already has 2048 notes. Enable discarding old notes in Settings > MIDI or remove some notes first.'
          : 'The first MIDI note track has no notes within this phrase’s duration.');
        return;
      }
      this.insertNotes(added, discard);
    } catch (error) {
      if (!controller.signal.aborted) this.applyError.set(error instanceof Error ? error.message : 'Cannot read this MIDI file.');
    } finally {
      if (this.noteInsert === controller) this.noteInsert = null;
    }
  }

  private readonly phraseHarmony = computed<NoteHarmony | null>(() => this.selectedPart() === 'drums' ? null : ({
    tonic: getPitchClass(BASE_KEY)! + this.displayTranspose(),
    scale: this.section()?.context?.scale ?? this.project().scale,
  }));
  readonly canPasteNotes = computed(() => this.clipboard.has('phraseNotes') && !this.recorder()?.running());

  copyNotes(): void {
    const selected = new Set(this.selectedNoteIds());
    const notes = this.displayNotes().filter(note => selected.has(note.id));
    if (!notes.length) return;
    const startBeat = notes[0].startBeat;
    this.clipboard.copy('phraseNotes', {
      notes: notes.map(note => ({ ...note, startBeat: note.startBeat - startBeat })),
      harmony: this.phraseHarmony(),
    });
  }

  async pasteNotes(): Promise<void> {
    if (!this.canPasteNotes() || this.dialogs.openDialogs.length) return;
    const copied = this.clipboard.read('phraseNotes');
    if (!copied) return;
    const startBeat = this.phrasePlayheadBeat();
    const bounds = this.editBounds();
    if (startBeat < bounds.startBeat || startBeat >= bounds.endBeat) {
      this.applyError.set('Move the playhead inside the editable phrase to paste notes.');
      return;
    }

    this.noteInsert?.abort();
    const controller = new AbortController();
    this.noteInsert = controller;
    this.applyError.set(null);
    const track = this.selectedTrack();
    const harmony = this.phraseHarmony();
    const source = copied.harmony;
    const choices = source && harmony && (source.scale !== harmony.scale || (source.tonic - harmony.tonic) % 12 !== 0)
      ? [scaleTranslation(copied.notes, source, harmony)] : [];
    const clip = { notes: [...copied.notes], durationBeats: copied.notes.reduce((end, note) => Math.max(end, note.startBeat + note.durationBeats), 0) };
    const phraseBeats = bounds.endBeat - startBeat;
    try {
      let notes: PhraseNote[] | null;
      if (choices.length || clip.durationBeats > phraseBeats) {
        const { showNoteInsertOptions } = await import('../../core/ui/midi-file-import');
        if (this.dialogs.openDialogs.length) return;
        notes = await showNoteInsertOptions(this.injector, controller.signal, { track: clip, phraseBeats, choices, paste: true });
      } else {
        notes = fitImportedMidi(clip, phraseBeats);
      }
      if (controller.signal.aborted || !notes || this.recorder()?.running()) return;
      const trackIds = new Set(this.editedTracks().map(candidate => candidate.id));
      const sourceTracks = new Map(copied.notes.map(note => [note.id, note.trackId]));
      const counts = new Map<string, number>();
      for (const note of this.draftNotes()) counts.set(note.trackId, (counts.get(note.trackId) ?? 0) + 1);
      const added: PhraseDraftNote[] = [];
      const transpose = this.displayTranspose();
      for (const note of notes) {
        const sourceTrackId = sourceTracks.get(note.id);
        const destination = track.role === 'drums' && source === null
          ? (sourceTrackId && trackIds.has(sourceTrackId) ? sourceTrackId : this.drawnDrumTrackForPitch(note.midi)?.id ?? track.id)
          : track.id;
        const count = counts.get(destination) ?? 0;
        if (count >= 2048) continue;
        counts.set(destination, count + 1);
        added.push({ ...note, id: this.makeNoteId(), trackId: destination,
          startBeat: startBeat + note.startBeat, midi: Math.max(0, Math.min(127, note.midi - transpose)) });
      }
      if (!added.length) {
        this.applyError.set('The destination tracks already have 2048 notes. Remove some notes before pasting.');
        return;
      }
      this.insertNotes(added);
    } catch (error) {
      if (!controller.signal.aborted) this.applyError.set(error instanceof Error ? error.message : 'Could not paste notes.');
    } finally {
      if (this.noteInsert === controller) this.noteInsert = null;
    }
  }

  private insertNotes(added: PhraseDraftNote[], discard = false): void {
    const current = this.draftNotes();
    this.draftNotes.set(discard ? added : [...current, ...added]);
    const affected = discard ? [...current, ...added] : added;
    this.markManual([...new Set(affected.map(note => note.trackId))]);
    this.selectNotes(added.map(note => note.id));
    this.record();
  }

  transposePhrase(value: number): void {
    if (!Number.isInteger(value) || value < -36 || value > 36 || value === this.freeTranspose()) return;
    const delta = value - this.freeTranspose();
    this.draftNotes.update(notes => notes.map(note => ({ ...note, midi: Math.max(0, Math.min(127, note.midi + delta)) })));
    this.freeTranspose.set(value);
    this.markManual(this.editedTracks().map(track => track.id));
    this.record();
  }

  ngOnDestroy(): void { this.recorder()?.stop(); this.finishRecording(); this.noteInsert?.abort(); }
  readonly selectedNoteIds = signal<readonly string[]>([]);
  readonly selectedNoteId = computed(() => this.selectedNoteIds()[0] ?? null);
  readonly snapBeats = signal(0.25);
  readonly harmonySnappingOptions = [
    { value: 'off', label: 'Harmony snapping off' },
    { value: 'global', label: 'Snap to global harmony' },
    { value: 'section', label: 'Snap to section harmony' },
  ] as const;
  readonly harmonySnapping = computed(() => this.preferences.preferences().harmonySnapping);
  setHarmonySnapping(value: string): void {
    if (this.harmonySnappingOptions.some(option => option.value === value)) this.preferences.setHarmonySnapping(value as 'off' | 'global' | 'section');
  }
  readonly snapToScale = computed(() => this.harmonySnapping() !== 'off' && this.selectedPart() !== 'drums');
  private readonly snappingHarmony = computed(() => {
    const project = this.project();
    const section = this.harmonySnapping() === 'section' ? this.section() : undefined;
    return { scale: section?.context?.scale ?? project.scale,
      tonic: getPitchClass(BASE_KEY)! + (project.transposeSemitones ?? 0) + sectionTranspose(section, this.selectedPart()) };
  });
  readonly scalePitchClasses = computed(() => {
    const { scale, tonic } = this.snappingHarmony();
    const transpose = tonic - getPitchClass(BASE_KEY)!;
    return getDiatonicChords(BASE_KEY, scale).map(chord => ((getPitchClass(chord.root)! + transpose) % 12 + 12) % 12);
  });
  readonly hasChanges = computed(() => {
    this.historyRevision();
    return this.changedTracks().length > 0 || this.changedGlides().length > 0;
  });
  readonly changedTracks = computed(() => {
    this.historyRevision();
    return this.editedTracks().filter(track => this.restoredTrackIds().includes(track.id)
      || !phraseNotesEqual(this.draftNotes().filter(note => note.trackId === track.id), this.baselineNotes().filter(note => note.trackId === track.id)));
  });
  private markManual(trackIds: readonly string[]): void {
    this.restoredTrackIds.update(ids => ids.filter(id => !trackIds.includes(id)));
  }
  openTranspose(): void {
    this.transposeOpen.set(true);
    afterNextRender(() => {
      const field = this.document.getElementById('phrase-transpose') as HTMLInputElement | null;
      field?.focus();
      field?.select();
    }, { injector: this.injector });
  }
  private snapPitch(midi: number): number {
    return this.snapToScale() && this.selectedPart() !== 'drums' ? snapMidiToScale(midi, this.scalePitchClasses()) : midi;
  }
  readonly timingGridOptions = [
    { value: 0.125, label: '1/32 note' },
    { value: 1 / 6, label: '1/16 triplet' },
    { value: 0.25, label: '1/16 note' },
    { value: 1 / 3, label: '1/8 triplet' },
    { value: 0.5, label: '1/8 note' },
    { value: 2 / 3, label: '1/4 triplet' },
    { value: 1, label: '1/4 note' },
    { value: 4 / 3, label: '1/2 triplet' },
    { value: 2, label: '1/2 note' },
    { value: 4, label: 'Whole note' },
  ];
  readonly timingGrid = signal(0.5);
  readonly swingPercent = signal(50);
  readonly quantizeStrength = signal(100);
  readonly canApplyTiming = computed(() => this.selectedNote() !== null && !this.recorder()?.running());
  readonly transposeOpen = signal(false);
  readonly transposeAmount = signal(0);
  readonly historyRevision = signal(0);
  private readonly history = new PhraseEditHistory<PhraseDraftNote>();
  readonly canUndo = computed(() => { this.historyRevision(); return this.history.canUndo; });
  readonly canRedo = computed(() => { this.historyRevision(); return this.history.canRedo; });
  readonly placementDuration = signal(0.5);
  readonly phraseBeats = computed(() => {
    const project = this.projects.projectWithoutVolumeChanges();
    const section = project.arrangement.find(section => section.id === this.sectionId());
    return this.phraseLength() ?? (section ? sectionDurationBeats(project, section) : project.progression.length * 4);
  });
  readonly editBounds = computed(() => {
    const project = this.projects.projectWithoutVolumeChanges();
    const section = project.arrangement.find(section => section.id === this.sectionId());
    if (!section) return { startBeat: -4, endBeat: this.phraseBeats() + 4 };
    const bounds = sectionPhraseBounds(project, section);
    const sectionEnd = sectionDurationBeats(project, section);
    return { startBeat: this.phraseStartBeat() === 0 ? bounds.startBeat : 0,
      endBeat: this.phraseBeats() + (this.phraseStartBeat() + this.phraseBeats() >= sectionEnd ? bounds.endBeat - sectionEnd : 0) };
  });
  readonly draftBounds = computed(() => this.boundsForNotes(this.baselineNotes()), {
    equal: (left, right) => left.startBeat === right.startBeat && left.endBeat === right.endBeat,
  });

  private boundsForNotes(notes: readonly PhraseNote[]): { startBeat: number; endBeat: number } {
    const bounds = this.editBounds();
    const extent = includeNoteBounds(bounds, notes);
    return { startBeat: bounds.startBeat < 0 ? extent.startBeat : bounds.startBeat,
      endBeat: bounds.endBeat > this.phraseBeats() ? extent.endBeat : bounds.endBeat };
  }

  private ownsDraftOnset(startBeat: number): boolean {
    const beat = startBeat - this.phraseStartBeat();
    const bounds = this.editBounds();
    // At a section edge include every pickup or tail the section already owns.
    return (bounds.startBeat < 0 || beat >= bounds.startBeat)
      && (bounds.endBeat > this.phraseBeats() || beat < bounds.endBeat);
  }

  readonly draftNotes = signal<PhraseDraftNote[]>([]);
  readonly draftReady = signal(false);
  readonly laneOptions = [
    { value: 'velocity', label: 'Note velocity' },
    { value: 'pitch', label: 'Pitch glide' },
    { value: 'volume', label: 'Volume glide' },
  ] as const;
  readonly lane = signal('velocity');
  readonly laneExpanded = signal(false);
  readonly glideLane = computed<GlideLane | null>(() => {
    const lane = this.lane();
    return lane === 'pitch' || lane === 'volume' ? lane : null;
  });
  readonly glidePenOptions = {
    pitch: [
      { shape: 's-curve', label: 'S-shape' },
      { shape: 'linear', label: 'Linear' },
      { shape: 'convex', label: 'Convex' },
      { shape: 'concave', label: 'Concave' },
    ],
    volume: [
      { shape: 'sine', label: 'Sine tremolo' },
      { shape: 'triangle', label: 'Triangle tremolo' },
    ],
  } as const;
  readonly glideTicksPerBeat = DEFAULT_MIDI_PPQ;
  private readonly glidePenShapes = signal<Partial<Record<GlideLane, string>>>({});
  readonly glidePenTicks = signal<Readonly<Record<GlideLane, number>>>({ pitch: DEFAULT_MIDI_PPQ / 8, volume: DEFAULT_MIDI_PPQ / 2 });
  readonly glidePen = computed<GlidePen>(() => {
    const lane = this.glideLane();
    if (!lane) return FREEHAND_GLIDE_PEN;
    const shape = this.glidePenOptions[lane].find(option => option.shape === this.glidePenShapes()[lane])?.shape;
    if (shape === 'sine' || shape === 'triangle') return { kind: 'tremolo', shape, ticks: this.glidePenTicks()[lane] };
    if (shape) return { kind: 'semitone', shape, ticks: this.glidePenTicks()[lane] };
    return FREEHAND_GLIDE_PEN;
  });
  readonly glideTrack = signal<CompositionTrack | null>(null);
  readonly glidePitchRange = computed(() => {
    const track = this.glideTrack();
    return track ? this.projects.project().pitchGlideRanges[track.midiChannel - 1] ?? DEFAULT_PITCH_GLIDE_RANGE
      : DEFAULT_PITCH_GLIDE_RANGE;
  });
  readonly canDrawGlides = computed(() => this.draftReady() && !this.recorder()?.running());
  readonly draftGlides = signal<TrackGlides>({});
  private baselineGlides: TrackGlides = {};
  readonly glideCurves = computed(() => {
    const track = this.glideTrack();
    return track ? this.draftGlides()[track.id] ?? EMPTY_PHRASE_GLIDES : EMPTY_PHRASE_GLIDES;
  });
  readonly laneSegments = computed(() => {
    const lane = this.glideLane();
    return lane ? this.glideCurves()[lane] : [];
  });
  readonly changedGlides = computed(() => {
    const track = this.glideTrack();
    if (!track) return [];
    const draft = this.draftGlides()[track.id];
    if (!draft) return [];
    const baseline = this.baselineGlides[track.id] ?? EMPTY_PHRASE_GLIDES;
    return GLIDE_LANES.flatMap(lane => glidesEqual(baseline[lane], draft[lane]) ? []
      : [{ trackId: track.id, lane, segments: draft[lane] }]);
  });

  setLane(value: string): void {
    if (this.laneOptions.some(option => option.value === value)) this.lane.set(value);
  }

  selectGlidePen(lane: GlideLane, shape: string): void {
    this.glidePenShapes.update(pens => ({ ...pens, [lane]: shape }));
  }

  setGlidePenTicks(lane: GlideLane, event: Event): void {
    const ticks = (event.target as HTMLInputElement).valueAsNumber;
    if (Number.isSafeInteger(ticks) && ticks >= 1) this.glidePenTicks.update(values => ({ ...values, [lane]: ticks }));
  }

  drawGlide(segments: readonly GlideSegment[]): void {
    const lane = this.glideLane();
    if (!lane || !segments.length) return;
    const neutral = glideNeutral(lane);
    const replacement = segments.filter(segment => segment.startValue !== neutral || segment.endValue !== neutral);
    this.setGlideSegments(lane, replaceGlideSegments(this.laneSegments(), segments[0].startBeat, segments.at(-1)!.endBeat, replacement));
  }

  addGlideRamp(up: boolean): void {
    const lane = this.glideLane();
    if (!lane) return;
    const selected = this.notes().filter(note => this.selectedNoteIds().includes(note.id));
    const bounds = this.editBounds();
    const startBeat = selected.length ? Math.max(bounds.startBeat, Math.min(...selected.map(note => note.startBeat))) : 0;
    const endBeat = selected.length ? Math.min(bounds.endBeat, Math.max(...selected.map(note => note.startBeat + note.durationBeats))) : this.phraseBeats();
    if (endBeat <= startBeat) return;
    if (lane === 'volume') {
      this.drawGlide([{ startBeat, endBeat,
        startValue: up ? 0 : 1,
        endValue: up ? 1 : 0,
      }]);
      return;
    }
    const pen = this.glidePen();
    const shape = pen.kind === 'semitone' ? pen.shape : 'linear';
    this.drawGlide(shapedPitchGlide({ beat: startBeat, value: 0 },
      { beat: endBeat, value: up ? this.glidePitchRange() : -this.glidePitchRange() }, shape));
  }

  clearGlideLane(): void {
    const lane = this.glideLane();
    if (lane) this.setGlideSegments(lane, []);
  }

  private setGlideSegments(lane: GlideLane, segments: readonly GlideSegment[]): void {
    const track = this.glideTrack();
    if (!track || !this.canDrawGlides()) return;
    const current = this.draftGlides()[track.id];
    if (glidesEqual(current[lane], segments)) return;
    this.draftGlides.update(draft => ({ ...draft, [track.id]: { ...current, [lane]: segments } }));
    this.record();
  }

  // Draft history stores pitches before section and project transpose.
  private readonly localTranspose = computed(() => sectionTranspose(this.section(), this.selectedPart()));
  private readonly globalTranspose = computed(() => this.selectedPart() === 'drums' ? 0 : this.project().transposeSemitones ?? 0);
  readonly displayTranspose = computed(() => this.localTranspose() + this.globalTranspose());
  private displayMidi(midi: number): number {
    const sectionMidi = Math.max(0, Math.min(127, midi + this.localTranspose()));
    return Math.max(0, Math.min(127, sectionMidi + this.globalTranspose()));
  }
  readonly notes = computed(() => this.draftNotes().map(note => ({ ...note,
    midi: this.displayMidi(note.midi),
  })).sort((left, right) => left.startBeat - right.startBeat || left.midi - right.midi));
  readonly displayNotes = this.notes;
  readonly selectedNote = computed(() => this.displayNotes().find((note) => note.id === this.selectedNoteId()) ?? null);
  readonly isEdited = computed(() => hasManualPhrase(this.selectedTrack())
    || this.project().arrangement.find(section => section.id === this.sectionId())?.trackPhrases?.[this.selectedTrack().id] !== undefined);
  readonly noteCount = computed(() => this.notes().length);
  private newNoteId = 0;
  private readonly baselineNotes = signal<readonly PhraseDraftNote[]>([]);
  private readonly restoredTrackIds = signal<readonly string[]>([]);

  ngOnInit(): void {
    this.loadTrackDraft(this.selectedTrack(), this.initialNoteId());
    this.draftReady.set(true);
  }

  selectTrack(trackId: string): void {
    this.noteInsert?.abort();
    this.recorder()?.stop();
    const editingDrums = this.selectedPart() === 'drums';
    this.workspaceUi.selectTrack(trackId);
    const track = this.project().tracks.find((candidate) => candidate.id === trackId);
    if (track && !(editingDrums && track.role === 'drums')) this.loadTrackDraft(track);
    this.selectedNoteIds.set([]);
  }

  selectNote(id: string): void {
    this.selectNotes([id]);
  }

  selectNotes(ids: readonly string[]): void {
    this.selectedNoteIds.set(ids);
    const note = this.notes().find(note => note.id === ids[0]);
    if (note) this.workspaceUi.selectedTrackId.set(note.trackId);
  }
  selectAll(): void { this.selectNotes(this.notes().map(note => note.id)); }
  undo(): void { this.recorder()?.stop(); this.loadHistory(this.history.undo()); }
  redo(): void { this.recorder()?.stop(); this.loadHistory(this.history.redo()); }
  private loadHistory(snapshot?: PhraseEditSnapshot<PhraseDraftNote>): void {
    if (!snapshot) return;
    this.draftNotes.set([...snapshot.notes]);
    this.draftGlides.set(snapshot.glides ?? this.baselineGlides);
    this.selectNotes(snapshot.selection);
    this.restoredTrackIds.set(snapshot.restoredTrackIds ?? []);
    this.freeTranspose.set(snapshot.phraseTranspose ?? 0);
    this.historyRevision.update(value => value + 1);
    this.applyError.set(null);
  }
  private record(): void {
    if (this.recordingActive) return;
    this.history.record({ notes: this.draftNotes(), glides: this.draftGlides(), selection: this.selectedNoteIds(), restore: this.restoredTrackIds().length > 0, restoredTrackIds: this.restoredTrackIds(), phraseTranspose: this.freeTranspose() });
    this.historyRevision.update(value => value + 1);
    this.applyError.set(null);
  }
  @HostListener('document:keydown', ['$event'])
  keydown(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.isComposing || isEditingText(event)) return;
    if (this.preferences.matchesShortcut('copyNotes', event) && this.selectedNoteIds().length && !this.dialogs.openDialogs.length) this.copyNotes();
    else if (this.preferences.matchesShortcut('pasteNotes', event) && this.canPasteNotes() && !this.dialogs.openDialogs.length) {
      if (!event.repeat) void this.pasteNotes();
    }
    else if (this.preferences.matchesShortcut('selectAllNotes', event)) this.selectAll();
    else if (this.preferences.matchesShortcut('transposeNotes', event)) this.openTranspose();
    else if (this.preferences.matchesShortcut('deleteNotes', event)) this.deleteSelected();
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
  transposeSelected(): void {
    const amount = this.transposeAmount();
    if (!Number.isInteger(amount)) return;
    this.replaceNotes(this.notes().filter(n => this.selectedNoteIds().includes(n.id))
      .map(n => ({ ...n, midi: Math.max(0, Math.min(127, n.midi + amount)) })));
    this.transposeOpen.set(false);
  }
  setTranspose(event: Event): void { this.transposeAmount.set(Number((event.target as HTMLInputElement).value)); }
  setGrid(selection: string): void { this.snapBeats.set(Number(selection)); }
  setTimingGrid(selection: string): void {
    const grid = Number(selection);
    if (this.timingGridOptions.some(option => option.value === grid)) this.timingGrid.set(grid);
  }
  applyTiming(mode: 'swing' | 'quantize'): void {
    if (!this.canApplyTiming()) return;
    const selected = new Set(this.selectedNoteIds());
    const grid = this.timingGrid();
    const bounds = this.editBounds();
    const strength = mode === 'quantize' ? this.quantizeStrength() : 100;
    const swing = mode === 'swing' ? this.swingPercent() : 50;
    const changedTracks = new Set<string>();
    const notes = this.draftNotes().map(note => {
      if (!selected.has(note.id)) return note;
      const startBeat = snapPhraseNoteStart(note, grid, strength, swing, includeNoteBounds(bounds, [note]));
      if (startBeat === note.startBeat) return note;
      changedTracks.add(note.trackId);
      return { ...note, startBeat };
    });
    if (!changedTracks.size) return;
    this.draftNotes.set(notes);
    this.markManual([...changedTracks]);
    this.record();
  }
  splitNotes(position: { id: string; beat: number }): void {
    const ids = this.selectedNoteIds().includes(position.id) ? this.selectedNoteIds() : [position.id];
    const bounds = this.editBounds();
    if (position.beat < bounds.startBeat || position.beat >= bounds.endBeat) return;
    const changedTracks = new Set<string>();
    const next = this.notes().flatMap(note => {
      const end = note.startBeat + note.durationBeats;
      if (!ids.includes(note.id) || position.beat <= note.startBeat || position.beat >= end || end > bounds.endBeat) return [note];
      changedTracks.add(note.trackId);
      return [{ ...note, durationBeats: position.beat - note.startBeat },
        { ...note, id: this.makeNoteId(), startBeat: position.beat, durationBeats: end - position.beat }];
    });
    if (!changedTracks.size || this.editedTracks().some(track => next.filter(note => note.trackId === track.id).length > 2048)) return;
    this.markManual([...changedTracks]);
    this.setDisplayNotes(next);
    this.record();
  }
  replaceNotes(notes: readonly PhraseNote[], duplicate = false): void {
    if (!notes.length) return;
    const bounds = this.editBounds();
    if (duplicate && notes.some(note => note.startBeat < bounds.startBeat || note.startBeat >= bounds.endBeat
      || note.durationBeats > bounds.endBeat - note.startBeat)) return;
    if (duplicate && this.editedTracks().some(track => this.notes().filter(note => note.trackId === track.id).length
      + notes.filter(note => this.notes().find(existing => existing.id === note.id)?.trackId === track.id).length > 2048)) return;
    if (duplicate) {
      const copies = notes.map(note => ({ ...note, id: this.makeNoteId(), trackId: this.notes().find(existing => existing.id === note.id)?.trackId ?? this.selectedTrack().id }));
      this.setDisplayNotes([...this.notes(), ...copies]);
      this.selectNotes(copies.map(note => note.id));
    } else {
      const updates = new Map(notes.map(note => [note.id, note]));
      this.setDisplayNotes(this.notes().map(note => {
        const updated = updates.get(note.id);
        return updated ? { trackId: note.trackId, id: updated.id, midi: updated.midi, startBeat: updated.startBeat,
          durationBeats: updated.durationBeats, velocity: updated.velocity } : note;
      }));
    }
    if (notes.length === 1) this.placementDuration.set(notes[0].durationBeats);
    this.markManual(notes.map(note => this.notes().find(existing => existing.id === note.id)?.trackId ?? this.selectedTrack().id));
    this.record();
  }

  noteName(midi: number): string {
    if (this.selectedPart() === 'drums') {
      const track = this.drawnDrumTrackForPitch(midi);
      const slots = this.project().drumSlots;
      const slot = track?.role === 'drums' && track.drumSlotPitch !== undefined ? slots?.[track.drumSlotPitch] : undefined;
      return this.midi.drumLabel(midi, slot === undefined ? slots : { [midi]: slot });
    }
    const names = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
    return `${names[midi % 12]}${Math.floor(midi / 12) - 1}`;
  }

  deleteSelected(): void {
    const ids = this.selectedNoteIds();
    if (!ids.length) return;
    this.markManual(this.notes().filter(note => ids.includes(note.id)).map(note => note.trackId));
    this.setDisplayNotes(this.notes().filter(note => !ids.includes(note.id)));
    this.selectedNoteIds.set([]);
    this.record();
  }

  restoreGenerated(): void {
    if (!this.generationAvailable()) return;
    const track = this.selectedTrack();
    const section = this.section();
    const usedIds = new Set(this.notes().filter(note => note.trackId !== track.id).map(note => note.id));
    const source = section ? this.sectionDraftNotes(withoutManualAdjustments(this.project()), section.id, track.id, true)
      .map(note => ({ ...note, startBeat: note.startBeat - this.phraseStartBeat() })) : generateTrackPhrase(this.project(), track);
    const notes = source.filter(note => note.startBeat >= this.editBounds().startBeat && note.startBeat < this.editBounds().endBeat)
      .map(note => {
        const id = usedIds.has(note.id) ? this.makeNoteId() : note.id; usedIds.add(id);
        return { ...note, id, trackId: track.id };
      });
    this.draftNotes.update(current => [...current.filter(note => note.trackId !== track.id), ...notes]);
    this.restoredTrackIds.update(ids => [...new Set([...ids, track.id])]);
    this.selectedNoteIds.set([]);
    this.record();
  }

  replaceNote(note: PhraseNote): void {
    this.replaceNotes([note]);
  }

  noteForPlacement(position: NotePlacement): Omit<PhraseDraftNote, 'id'> | undefined {
    const track = this.editedTracks().find(track => track.id === position.trackId)
      ?? this.drawnDrumTrackForPitch(position.midi) ?? this.selectedTrack();
    const bounds = this.editBounds();
    if (this.notes().filter(note => note.trackId === track.id).length >= 2048 || position.startBeat < bounds.startBeat || position.startBeat >= bounds.endBeat) return;
    return { trackId: track.id, midi: this.snapPitch(position.midi), startBeat: position.startBeat,
      durationBeats: Math.min(position.durationBeats ?? this.placementDuration(), bounds.endBeat - position.startBeat), velocity: position.velocity ?? 90 };
  }

  addNoteAt(position: NotePlacement): void {
    const placement = this.noteForPlacement(position);
    if (!placement) return;
    const note = { id: this.makeNoteId(), ...placement };
    this.setDisplayNotes([...this.notes(), note]);
    this.selectNote(note.id);
    this.markManual([note.trackId]);
    this.record();
  }

  smartExit(): void {
    this.recorder()?.stop();
    if (!this.hasChanges()) { this.cancelChanges(); return; }
    this.commitChanges('smart');
  }
  applyLocalChanges(): void { if (this.sectionId()) this.commitChanges('local'); }
  applyChanges(): void { this.commitChanges('global'); }
  private phraseRange(bounds = this.editBounds()): Omit<PhraseRangeEdit, 'notes'> {
    const startBeat = this.section() ? this.phraseStartBeat() : 0;
    return { startBeat, endBeat: startBeat + this.phraseBeats(),
      ...(bounds.startBeat < 0 ? { pickupBeats: -bounds.startBeat } : {}),
      ...(bounds.endBeat > this.phraseBeats() ? { tailBeats: bounds.endBeat - this.phraseBeats() } : {}),
    };
  }
  private commitChanges(destination: 'local' | 'global' | 'smart'): void {
    this.recorder()?.stop();
    if (!this.hasChanges()) return;
    const section = this.project().arrangement.find(section => section.id === this.sectionId());
    const sourceProject = withoutManualAdjustments(this.project());
    const range = this.phraseRange();
    const edits = this.changedTracks().map(track => {
      const local = destination === 'local' || destination === 'smart' && section?.trackPhrases?.[track.id] !== undefined;
      const mode = !local && track.role !== 'drums' ? section?.manualPhraseMode : undefined;
      const draft = this.draftNotes().filter(note => note.trackId === track.id);
      if (!local && this.restoredTrackIds().includes(track.id)) return { trackId: track.id, notes: null };
      const source = local && section ? this.sectionDraftNotes(sourceProject, section.id, track.id) : [];
      const preserved = source.filter(note => !this.ownsDraftOnset(note.startBeat));
      const savedDraft = mode ? convertManualPhrase(draft, mode.to, mode.from) : draft;
      const changed = savedDraft.map(note => ({ ...note, startBeat: note.startBeat + (section ? this.phraseStartBeat() : 0) }));
      const ids = new Set<string>();
      const notes = [...preserved, ...changed].map(note => {
        const id = ids.has(note.id) ? this.makeNoteId() : note.id; ids.add(id);
        return { id, midi: note.midi, startBeat: note.startBeat,
          durationBeats: note.durationBeats, velocity: note.velocity };
      });
      if (local && section) return { trackId: track.id, sectionId: section.id, notes };
      const bounds = this.editBounds();
      const overflow = this.baselineNotes().filter(note => note.trackId === track.id
        && (note.startBeat < bounds.startBeat || note.startBeat >= bounds.endBeat));
      return { trackId: track.id, notes, range: this.phraseRange(this.boundsForNotes(overflow)) };
    });
    const glides = this.changedGlides().map(({ trackId, lane, segments }) => {
      const scoped = Object.hasOwn(section?.trackGlides ?? {}, trackId) ? section!.trackGlides![trackId] : undefined;
      const local = destination === 'local' || destination === 'smart' && (section?.trackPhrases?.[trackId] !== undefined
        || scoped?.some(edit => edit.lane === lane));
      return { trackId, sectionId: local ? section?.id : undefined, edit: { ...range, lane,
        segments: clipGlideSegments(shiftGlideSegments(segments, range.startBeat),
          range.startBeat - (range.pickupBeats ?? 0), range.endBeat + (range.tailBeats ?? 0)),
      } };
    });
    if (!this.projects.applyPhraseEdits(edits, glides)) {
      this.applyError.set(glides.length ? 'Cannot save these phrase edits. Check note timings and simplify the glide curves.'
        : `Cannot save these phrases. Check the ${MAX_DRUM_SOUNDS} distinct drum sounds per project, note timings, and the 2048-note limit per track.`);
      return;
    }
    this.applied.emit();
  }

  cancelChanges(): void { this.cancelled.emit(); }

  private setDisplayNotes(notes: readonly PhraseDraftNote[]): void {
    const transpose = this.displayTranspose();
    const originals = new Map(this.draftNotes().map(note => [note.id, note]));
    this.draftNotes.set(notes.map(note => {
      const original = originals.get(note.id);
      // Keep underlying pitches when only timing/velocity changes, including clipped notes.
      const unchangedPitch = original && note.midi === this.displayMidi(original.midi);
      return { ...note, midi: unchangedPitch ? original.midi : Math.max(0, Math.min(127, note.midi - transpose)) };
    }));
  }

  private makeNoteId(): string {
    this.newNoteId++;
    return `edit-${Date.now()}-${this.newNoteId}`;
  }

  private sectionDraftNotes(project: CompositionProject, sectionId: string, trackId: string, generatedOnly = false): PhraseNote[] {
    const section = project.arrangement.find(candidate => candidate.id === sectionId)!;
    const context = section.context?.keyChange === undefined ? section.context : { ...section.context, keyChange: 0 };
    const track = project.tracks.find(candidate => candidate.id === trackId)!;
    const trackPhrases = { ...section.trackPhrases };
    if (generatedOnly) delete trackPhrases[trackId];
    return layOutTrackPhrase({ ...project, transposeSemitones: 0,
      arrangement: [{ ...section, context, trackPhrases, trackPresence: { ...section.trackPresence, [trackId]: true },
        generatedTrackIds: generatedOnly ? [...(section.generatedTrackIds ?? []), trackId] : section.generatedTrackIds }] }, track);
  }

  private loadTrackDraft(track: CompositionTrack, initialNoteId: string | null = null): void {
    this.freeTranspose.set(0);
    this.midiDragOver.set(false);
    const section = this.project().arrangement.find(section => section.id === this.sectionId());
    const tracks = track.role === 'drums' ? [track, ...this.project().tracks.filter(candidate => candidate.role === 'drums' && candidate.id !== track.id)] : [track];
    const ids = new Set<string>();
    const sourceProject = withoutManualAdjustments(this.project());
    const initialBeat = this.initialNoteBeat();
    let selectedId: string | undefined;
    let closestDistance = Infinity;
    this.baselineNotes.set(tracks.flatMap(candidate => {
      const source = section ? this.sectionDraftNotes(sourceProject, section.id, candidate.id)
        .filter(note => this.ownsDraftOnset(note.startBeat))
        .map(note => ({ ...note, startBeat: note.startBeat - this.phraseStartBeat() }))
        : phraseForTrack(sourceProject, sourceProject.tracks.find(sourceTrack => sourceTrack.id === candidate.id)!);
      return source.map(note => {
        const id = ids.has(note.id) ? this.makeNoteId() : note.id; ids.add(id);
        // Repeated patterns can share a source ID. Match the clicked occurrence before assigning draft IDs.
        if (candidate.id === track.id && note.id === initialNoteId) {
          const distance = initialBeat === null ? 0 : Math.abs(note.startBeat - initialBeat);
          if (distance < closestDistance) {
            closestDistance = distance;
            selectedId = id;
          }
        }
        return { ...note, id, trackId: candidate.id };
      });
    }));
    this.draftNotes.set([...this.baselineNotes()]);
    this.loadGlideDraft(tracks, section);
    this.restoredTrackIds.set([]);
    this.selectedNoteIds.set(selectedId === undefined ? [] : [selectedId]);
    this.history.reset({ notes: this.draftNotes(), glides: this.draftGlides(), selection: this.selectedNoteIds(), restore: false });
    this.historyRevision.update(value => value + 1);
  }

  private loadGlideDraft(tracks: readonly CompositionTrack[], section: ReturnType<typeof this.section>): void {
    const start = this.phraseStartBeat(), bounds = this.editBounds();
    const end = section ? sectionDurationBeats(this.project(), section) : this.phraseBeats();
    const phraseBounds = section ? sectionPhraseBounds(this.project(), section) : bounds;
    const local = section?.trackGlides ?? {};
    this.baselineGlides = Object.fromEntries(tracks.map(track => {
      const glides = applyPhraseGlideEdits(track.phraseGlides, Object.hasOwn(local, track.id) ? local[track.id] : undefined, end, phraseBounds);
      const inDraft = (lane: GlideLane) => shiftGlideSegments(clipGlideSegments(glides[lane], start + bounds.startBeat, start + bounds.endBeat), -start);
      return [track.id, { pitch: inDraft('pitch'), volume: inDraft('volume') }];
    }));
    // The grouped drum editor keeps one channel lane when a different drum note is selected.
    const owner = tracks[0].role === 'drums' ? this.project().tracks.find(track => track.role === 'drums'
      && (track.phraseGlides?.length || Object.hasOwn(local, track.id))) ?? this.project().tracks.find(track => track.role === 'drums') : tracks[0];
    this.glideTrack.set(owner ?? null);
    this.draftGlides.set(this.baselineGlides);
  }
}
