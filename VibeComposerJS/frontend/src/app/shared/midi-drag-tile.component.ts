import { ChangeDetectionStrategy, Component, InjectionToken, type Signal, input, output, signal } from '@angular/core';
import { getAppInfo } from '../core/wails/wails-api';
import { TooltipDirective } from './tooltip.directive';

export const MIDI_DRAG_AVAILABLE = new InjectionToken<Signal<boolean>>('Desktop MIDI drag availability', {
  factory: () => {
    const available = signal(false);
    void getAppInfo().then(info => available.set(info?.midiFileDrag === true), () => {});
    return available.asReadonly();
  },
});

@Component({
  selector: 'vc-midi-drag-tile',
  imports: [TooltipDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './midi-drag-tile.component.html',
  styleUrl: './midi-drag-tile.component.css',
})
export class MidiDragTileComponent {
  readonly label = input.required<string>();
  readonly disabled = input(false);
  readonly startDrag = output<void>();
  readonly download = output<void>();
  private gesture?: { pointerId: number; x: number; y: number };

  protected pointerDown(event: PointerEvent): void {
    if (event.pointerType !== 'mouse' || event.button !== 0 || !event.isPrimary) return;
    this.gesture = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  protected pointerMove(event: PointerEvent): void {
    const gesture = this.gesture;
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    const down = (event.buttons & 1) !== 0;
    if (!this.disabled() && down && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < 5) return;
    this.gesture = undefined;
    (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
    if (down && !this.disabled()) this.startDrag.emit();
  }

  protected endGesture(event: PointerEvent): void {
    if (this.gesture?.pointerId === event.pointerId) this.gesture = undefined;
  }
}
