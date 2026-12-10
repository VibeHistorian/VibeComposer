import { DecimalPipe } from '@angular/common';
import { afterNextRender, ChangeDetectionStrategy, Component, computed, ElementRef, inject, input, linkedSignal, output, signal } from '@angular/core';
import { AudioPlaybackService, type HeldAudition } from '../../core/audio/audio-playback.service';
import { volumeDecibels } from '../../core/audio/mix-values';
import type { ProgressionRoots } from '../../core/music/contextual-harmony';
import { chordLabel, chordPitches, KEYS, type ProgressionChord } from '../../core/music/harmony';
import type { PhraseNote } from '../../core/music/phrase-note';
import type { HarmonySlot } from '../../core/music/section-harmony-slots';
import type { CompositionProject } from '../../core/project/project.model';
import type { CompositionTrack } from '../../core/project/track.model';
import { SelectComponent } from '../../shared/select.component';

export interface HarmonySuggestion {
  readonly slots: readonly HarmonySlot[];
  readonly apply?: () => string | undefined;
}

export interface HarmonyInferenceDialogData {
  readonly project: CompositionProject;
  readonly track: CompositionTrack;
  readonly notes: readonly PhraseNote[];
  readonly tempoBpm: number;
  readonly transpose: number;
  readonly suggestions: readonly HarmonySuggestion[];
  readonly reroll?: (roots: ProgressionRoots, previous: readonly (readonly HarmonySlot[])[]) => readonly HarmonySuggestion[];
  readonly multipleSections?: boolean;
}

@Component({
  selector: 'vc-harmony-inference-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, SelectComponent],
  templateUrl: './harmony-inference-dialog.component.html',
  styleUrl: './harmony-inference-dialog.component.css',
  host: {
    '[attr.id]': "data().reroll ? null : 'harmony-inference-popup'",
    '[attr.role]': "data().reroll ? null : 'dialog'",
    '[attr.aria-labelledby]': "data().reroll ? null : 'harmony-inference-title'",
  },
})
export class HarmonyInferenceDialogComponent {
  readonly data = input.required<HarmonyInferenceDialogData>();
  readonly closed = output<readonly HarmonySlot[] | undefined>();
  private readonly playback = inject(AudioPlaybackService);
  readonly suggestions = linkedSignal(() => this.data().suggestions);
  readonly rootOptions = [{ value: '', label: 'Any' }, ...KEYS.map((label, value) => ({ value, label }))];
  private readonly auditionTracks = computed(() => {
    const { project, track } = this.data();
    const pitched = project.tracks.filter(item => item.role !== 'drums');
    return pitched.length ? pitched : [track];
  });
  readonly auditionOptions = computed(() => this.auditionTracks().map(track => ({
    value: track.id, label: `${track.name} [${volumeDecibels(track.mix.volumePercent)} dB]`,
  })));
  readonly auditionTrackId = linkedSignal(() => this.data().track.id);
  readonly startRoot = signal('');
  readonly endRoot = signal('');
  readonly selected = signal(0);
  readonly playing = signal<number | null>(null);
  readonly error = signal('');
  private stopPreview?: () => void;
  private heldKey?: string;
  private heldChord?: HeldAudition;

  constructor() {
    const { nativeElement } = inject<ElementRef<HTMLElement>>(ElementRef);
    afterNextRender(() => {
      const target = nativeElement.querySelector<HTMLElement>('input:checked')
        ?? nativeElement.querySelector('button');
      target?.focus({ preventScroll: true });
    });
    globalThis.window?.addEventListener('keydown', this.keydown, true);
    globalThis.window?.addEventListener('keyup', this.keyup, true);
  }

  symbol(chord: ProgressionChord): string {
    return chordLabel(chord, ((chord.root + this.data().transpose) % 12 + 12) % 12);
  }

  play(index: number): void {
    this.cancelHeldChord();
    const wasPlaying = this.playing() === index;
    this.stopPreview?.();
    if (wasPlaying) return;
    this.startPreview(index);
  }

  private startPreview(index: number): void {
    const { notes, track, tempoBpm, project, transpose, reroll } = this.data();
    const auditionTrack = reroll ? this.auditionTracks().find(item => item.id === this.auditionTrackId()) ?? track : track;
    let beat = 0;
    const accompaniment = this.suggestions()[index].slots.flatMap(({ chord, durationBeats }, slot) => {
      const startBeat = beat;
      beat += durationBeats;
      // Keep the sounding pitch classes in the octave beginning at middle C.
      return [...new Set(chordPitches(chord, 0).map(midi => 60 + (((midi + transpose) % 12 + 12) % 12)))]
        .map(midi => ({ id: `harmony-${slot}-${midi}`, startBeat, durationBeats, midi, velocity: 56 }));
    });
    this.error.set('');
    this.selected.set(index);
    this.playing.set(index);
    this.stopPreview = this.playback.auditionPassage(auditionTrack, [...notes, ...accompaniment], tempoBpm, project, message => {
      this.playing.set(null);
      this.error.set(message ?? '');
      this.stopPreview = undefined;
    });
  }

  private startChordPreview(chordIndex: number): void {
    const suggestion = this.suggestions()[this.selected()];
    const slot = suggestion?.slots[chordIndex];
    if (!slot) return;
    const { track, project, transpose, reroll } = this.data();
    const auditionTrack = reroll ? this.auditionTracks().find(item => item.id === this.auditionTrackId()) ?? track : track;
    const notes = [...new Set(chordPitches(slot.chord, 0).map(midi => 60 + (((midi + transpose) % 12 + 12) % 12)))]
      .map(midi => ({ midi, velocity: 56 }));
    this.error.set('');
    this.playing.set(null);
    this.playback.stop();
    this.heldChord = this.playback.holdAudition(auditionTrack, notes, project, { polyphonic: true });
  }

  changeAuditionTrack(id: string): void {
    this.cancelHeldChord();
    this.stopPreview?.();
    this.error.set('');
    this.auditionTrackId.set(id);
  }

  changeRoot(which: 'start' | 'end', value: string): void {
    (which === 'start' ? this.startRoot : this.endRoot).set(value);
    this.reroll();
  }

  reroll(): void {
    this.cancelHeldChord();
    this.stopPreview?.();
    this.error.set('');
    const root = (value: string) => value === '' ? undefined : Number(value);
    const suggestions = this.data().reroll?.({ start: root(this.startRoot()), end: root(this.endRoot()) },
      this.suggestions().map(suggestion => suggestion.slots));
    if (suggestions) {
      this.suggestions.set(suggestions);
      this.selected.set(0);
    }
  }

  apply(): void {
    const suggestion = this.suggestions()[this.selected()];
    if (!suggestion) return;
    const error = suggestion.apply?.();
    if (error) this.error.set(error);
    else this.closed.emit(suggestion.slots);
  }
  private readonly keydown = (event: KeyboardEvent): void => {
    // Keep phrase and transport shortcuts behind the dialog while allowing CDK Escape.
    if (event.key === 'Escape') return;
    event.stopPropagation();
    const digit = /^Digit([0-9])$/.exec(event.code)?.[1]
      ?? (/^Numpad[0-9]$/.test(event.code) ? event.code.slice(-1) : undefined)
      ?? (/^[0-9]$/.test(event.key) ? event.key : undefined);
    if (digit === undefined) return;
    event.preventDefault();
    if (event.repeat) return;
    const key = event.code || digit;
    const chordIndex = digit === '0' ? 9 : Number(digit) - 1;
    if (!this.suggestions()[this.selected()]?.slots[chordIndex]) return;
    this.stopPreview?.();
    this.cancelHeldChord();
    this.heldKey = key;
    this.startChordPreview(chordIndex);
  }

  private readonly keyup = (event: KeyboardEvent): void => {
    if (!this.heldKey) return;
    const digit = /^Digit([0-9])$/.exec(event.code)?.[1]
      ?? (/^Numpad[0-9]$/.test(event.code) ? event.code.slice(-1) : undefined)
      ?? (/^[0-9]$/.test(event.key) ? event.key : undefined);
    const key = event.code || digit;
    if (!digit || key !== this.heldKey) return;
    this.heldKey = undefined;
    this.heldChord?.release();
    this.heldChord = undefined;
    this.playing.set(null);
  }

  private cancelHeldChord(): void {
    this.heldKey = undefined;
    this.heldChord?.cancel();
    this.heldChord = undefined;
  }

  ngOnDestroy(): void {
    globalThis.window?.removeEventListener('keydown', this.keydown, true);
    globalThis.window?.removeEventListener('keyup', this.keyup, true);
    this.cancelHeldChord();
    this.stopPreview?.();
  }
}
