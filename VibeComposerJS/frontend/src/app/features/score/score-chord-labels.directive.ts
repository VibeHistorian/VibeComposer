import { AfterViewInit, Directive, ElementRef, OnDestroy, afterRenderEffect, inject, signal } from '@angular/core';
import { UiPreferencesService } from '../../core/ui/ui-preferences.service';

/** Fit chord names independently, reserving space for measure numbers. */
@Directive({ selector: '[vcScoreChordLabels]', host: {
  '[class.measures-compact]': 'compactMeasures()'
} })
export class ScoreChordLabelsDirective implements AfterViewInit, OnDestroy {
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly preferences = inject(UiPreferencesService);
  readonly compactMeasures = signal(false);
  private resize?: ResizeObserver;
  private mutations?: MutationObserver;
  private readonly appearanceEffect = afterRenderEffect(() => {
    this.preferences.appearance();
    this.measure();
  });

  ngAfterViewInit(): void {
    const host = this.element.nativeElement;
    this.resize = new ResizeObserver(() => this.measure());
    this.resize.observe(host);
    this.mutations = new MutationObserver(() => this.measure());
    this.mutations.observe(host, { childList: true, subtree: true, characterData: true });
    this.measure();
  }

  private measure(): void {
    const slots = this.element.nativeElement.querySelectorAll<HTMLElement>('.score-chord-slot');
    // Read every intrinsic width before changing styles. Interleaving these forces
    // another layout for the next chord on a Compose with many visible slots.
    const sizes = Array.from(slots, slot => {
      const label = slot.querySelector<HTMLElement>('.score-chord-label');
      return { label, width: slot.clientWidth, name: label?.querySelector<HTMLElement>('.score-chord-name')?.offsetWidth,
        range: slot.querySelector<HTMLElement>('.measure-range')?.offsetWidth, end: slot.querySelector<HTMLElement>('.measure-end')?.offsetWidth };
    });
    const compact = sizes.some(({ name, range, width }) => range !== undefined && (name ?? 0) + 6 + range + 16 > width);
    this.compactMeasures.set(compact);
    for (const { label, name, width, end, range } of sizes) {
      if (!label || name === undefined) continue;
      const measure = compact ? end : range;
      const available = Math.max(0, width - 8 - (measure === undefined ? 0 : measure + 8));
      label.style.maxWidth = `${available}px`;
      label.classList.toggle('chord-clipped', name + 6 > available);
    }
  }

  ngOnDestroy(): void {
    this.resize?.disconnect();
    this.mutations?.disconnect();
  }
}
