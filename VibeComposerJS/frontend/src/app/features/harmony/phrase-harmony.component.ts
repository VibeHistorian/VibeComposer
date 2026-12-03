import { DecimalPipe } from '@angular/common';
import { Dialog, type DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { AudioPlaybackService } from '../../core/audio/audio-playback.service';
import { inferPhraseHarmony } from '../../core/music/phrase-harmony-inference';
import type { PhraseNote } from '../../core/music/phrase-note';
import { MAX_SECTION_CHORD_BEATS, MIN_SECTION_CHORD_BEATS, sameBeatDuration, sectionDurationBeats,
  sectionProject, sectionValuesEqual } from '../../core/music/section-context';
import { harmonyStateFromSlots, sectionHarmonySlots, sectionHarmonyState,
  type HarmonySlot, type SectionHarmonyState } from '../../core/music/section-harmony-slots';
import type { ArrangementSection } from '../../core/project/arrangement.model';
import { MAX_ARRANGEMENT_MEASURES, MAX_SECTION_MEASURES } from '../../core/project/project-limits';
import { ProjectService } from '../../core/project/project.service';
import type { CompositionTrack } from '../../core/project/track.model';
import { ChordletEditorComponent } from './chordlet-editor.component';
import { HarmonyInferenceDialogComponent, type HarmonyInferenceDialogData } from './harmony-inference-dialog.component';

@Component({
  selector: 'vc-phrase-harmony',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ChordletEditorComponent, DecimalPipe],
  templateUrl: './phrase-harmony.component.html',
  styleUrl: './phrase-harmony.component.css',
})
export class PhraseHarmonyComponent {
  private readonly projects = inject(ProjectService);
  private readonly playback = inject(AudioPlaybackService);
  private readonly dialogs = inject(Dialog);
  readonly section = input.required<ArrangementSection>();
  readonly track = input.required<CompositionTrack>();
  readonly notes = input.required<readonly PhraseNote[]>();
  readonly phraseStartBeat = input(0);
  readonly recording = input(false);
  readonly inferenceOpening = output<void>();

  private readonly project = this.projects.project;
  private readonly committedSlots = computed<readonly HarmonySlot[]>(() => sectionHarmonySlots(this.project(), this.section()),
    { equal: sectionValuesEqual });
  readonly draft = linkedSignal(this.committedSlots);
  private openingSlots!: readonly HarmonySlot[];
  private openingHarmony!: SectionHarmonyState;
  private inferenceDialog?: DialogRef<readonly HarmonySlot[]>;
  openingBeats = 0;

  private readonly multiplier = computed(() => this.section().context?.beatDurationMultiplier ?? 1);
  readonly maxSlots = computed(() => Math.min(MAX_SECTION_MEASURES, MAX_ARRANGEMENT_MEASURES - this.project().arrangement
    .filter(section => section.id !== this.section().id).reduce((sum, section) => sum + section.measures, 0)));
  readonly totalBeats = computed(() => this.draft().reduce((sum, slot) => sum + slot.durationBeats, 0));
  readonly validDurations = computed(() => this.draft().every(slot => {
    const beats = slot.durationBeats / this.multiplier();
    return Number.isFinite(beats) && beats >= MIN_SECTION_CHORD_BEATS && beats <= MAX_SECTION_CHORD_BEATS;
  }));
  readonly matchesLength = computed(() => sameBeatDuration(this.totalBeats(), this.openingBeats));
  readonly hasChanges = computed(() => !sectionValuesEqual(this.draft(), this.committedSlots()));
  readonly canReset = computed(() => !sectionValuesEqual(this.draft(), this.openingSlots));
  readonly canApply = computed(() => this.hasChanges() && this.validDurations() && this.matchesLength()
    && this.draft().length <= this.maxSlots() && !this.recording());
  readonly hasPitchedNotes = computed(() => this.track().role !== 'drums' && this.notes().some(note => note.velocity > 0));
  readonly error = signal('');

  ngOnInit(): void {
    const section = this.section();
    this.openingBeats = sectionDurationBeats(this.project(), section);
    this.openingSlots = this.committedSlots();
    this.openingHarmony = sectionHarmonyState(section);
  }

  setDraft(slots: readonly HarmonySlot[]): void {
    this.error.set('');
    this.draft.set(slots);
  }

  reset(): void { this.setDraft(this.openingSlots); }

  apply(): void {
    if (!this.canApply()) return;
    const project = this.project(), section = this.section(), slots = this.draft();
    const restoresOpening = sectionValuesEqual(slots, this.openingSlots)
      && sectionValuesEqual(slots, sectionHarmonySlots(project, { ...section, ...this.openingHarmony }));
    const harmony = restoresOpening ? this.openingHarmony : harmonyStateFromSlots(project, section, slots);
    this.projects.dismissGenerationError();
    const result = this.projects.applyPhraseSectionHarmony(section.id, harmony);
    this.error.set(result === 'invalid' ? this.projects.generationError() ?? 'The section harmony could not be saved.' : '');
  }

  infer(): void {
    if (!this.hasPitchedNotes() || this.recording() || this.dialogs.openDialogs.length) return;
    this.inferenceOpening.emit();
    this.playback.stop();
    const project = this.project(), section = this.section(), track = this.track();
    const context = sectionProject(project, section);
    const transpose = (project.transposeSemitones ?? 0) + (section.context?.keyChange ?? 0);
    const notes = this.notes().map(note => ({ ...note, startBeat: note.startBeat + this.phraseStartBeat() }));
    const committed = this.committedSlots();
    const basis = this.validDurations() && this.matchesLength() ? this.draft() : committed;
    const suggestions = inferPhraseHarmony(notes, basis, {
      scale: context.scale, transpose, multiplier: this.multiplier(), maxSlots: this.maxSlots(), bass: track.role === 'bass',
    });
    const data: HarmonyInferenceDialogData = { project, notes, track, tempoBpm: context.tempoBpm, transpose, suggestions };
    const dialog = this.dialogs.open<readonly HarmonySlot[]>(HarmonyInferenceDialogComponent, {
      data, ariaLabelledBy: 'harmony-inference-title',
    });
    this.inferenceDialog = dialog;
    dialog.closed.subscribe(slots => {
      this.inferenceDialog = undefined;
      if (slots && this.committedSlots() === committed) this.setDraft(slots);
    });
  }

  ngOnDestroy(): void { this.inferenceDialog?.close(); }
}
