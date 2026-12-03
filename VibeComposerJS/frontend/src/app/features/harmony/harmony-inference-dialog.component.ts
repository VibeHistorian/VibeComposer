import { DecimalPipe } from '@angular/common';
import { afterNextRender, ChangeDetectionStrategy, Component, ElementRef, inject, input, output, signal } from '@angular/core';
import { AudioPlaybackService } from '../../core/audio/audio-playback.service';
import { chordLabel, chordPitches, type ProgressionChord } from '../../core/music/harmony';
import type { PhraseNote } from '../../core/music/phrase-note';
import type { HarmonySlot } from '../../core/music/section-harmony-slots';
import type { CompositionProject } from '../../core/project/project.model';
import type { CompositionTrack } from '../../core/project/track.model';

export interface HarmonyInferenceDialogData {
  readonly project: CompositionProject;
  readonly track: CompositionTrack;
  readonly notes: readonly PhraseNote[];
  readonly tempoBpm: number;
  readonly transpose: number;
  readonly suggestions: readonly (readonly HarmonySlot[])[];
}

@Component({
  selector: 'vc-harmony-inference-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe],
  templateUrl: './harmony-inference-dialog.component.html',
  styleUrl: './harmony-inference-dialog.component.css',
  host: { id: 'harmony-inference-popup', role: 'dialog', 'aria-labelledby': 'harmony-inference-title', '(keydown)': 'keydown($event)' },
})
export class HarmonyInferenceDialogComponent {
  readonly data = input.required<HarmonyInferenceDialogData>();
  readonly closed = output<readonly HarmonySlot[] | undefined>();
  private readonly playback = inject(AudioPlaybackService);
  readonly selected = signal(0);
  readonly playing = signal<number | null>(null);
  readonly error = signal('');
  private stopPreview?: () => void;

  constructor() {
    const { nativeElement } = inject<ElementRef<HTMLElement>>(ElementRef);
    afterNextRender(() => {
      const target = nativeElement.querySelector<HTMLElement>('input:checked')
        ?? nativeElement.querySelector('button');
      target?.focus({ preventScroll: true });
    });
  }

  symbol(chord: ProgressionChord): string {
    return chordLabel(chord, ((chord.root + this.data().transpose) % 12 + 12) % 12);
  }

  play(index: number): void {
    const wasPlaying = this.playing() === index;
    this.stopPreview?.();
    if (wasPlaying) return;
    const { notes, track, tempoBpm, project, transpose, suggestions } = this.data();
    let beat = 0;
    const accompaniment = suggestions[index].flatMap(({ chord, durationBeats }, slot) => {
      const startBeat = beat;
      beat += durationBeats;
      // Keep the sounding pitch classes in the octave beginning at middle C.
      return [...new Set(chordPitches(chord, 0).map(midi => 60 + (((midi + transpose) % 12 + 12) % 12)))]
        .map(midi => ({ id: `harmony-${slot}-${midi}`, startBeat, durationBeats, midi, velocity: 56 }));
    });
    this.error.set('');
    this.selected.set(index);
    this.playing.set(index);
    this.stopPreview = this.playback.auditionPassage(track, [...notes, ...accompaniment], tempoBpm, project, message => {
      this.playing.set(null);
      this.error.set(message ?? '');
      this.stopPreview = undefined;
    });
  }

  apply(): void { this.closed.emit(this.data().suggestions[this.selected()]); }
  keydown(event: KeyboardEvent): void {
    // Keep phrase and transport shortcuts behind the dialog while allowing CDK Escape.
    if (event.key !== 'Escape') event.stopPropagation();
  }
  ngOnDestroy(): void { this.stopPreview?.(); }
}
