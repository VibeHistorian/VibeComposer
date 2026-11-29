import { TooltipDirective } from '../../shared/tooltip.directive';
import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { type ArrangedPart, ARRANGED_PARTS } from '../../core/music/part-role';
import { type SectionType, SECTION_TYPES } from '../../core/project/arrangement.model';
import type { SectionTypeChanceSettings } from '../../core/project/section-type-chances';
import { SettingsRowComponent } from '../settings/settings-row.component';

const PART_NAMES: Readonly<Record<ArrangedPart, string>> = {
  melody: 'Melody', bass: 'Bass', chords: 'Chords', arpeggio: 'Arps', drums: 'Drums',
};

interface SectionTypeChanceEdit {
  readonly type: SectionType;
  readonly part: ArrangedPart;
  readonly chance: number;
}

@Component({
  selector: 'vc-section-type-settings',
  imports: [TooltipDirective, SettingsRowComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './section-type-settings.component.html',
  styleUrl: './section-type-settings.component.css',
})
export class SectionTypeSettingsComponent {
  readonly chances = input.required<SectionTypeChanceSettings>();
  readonly chanceChanged = output<SectionTypeChanceEdit>();
  readonly reset = output<void>();
  private readonly preview = signal<SectionTypeChanceEdit | null>(null);
  readonly sectionTypes = SECTION_TYPES;
  readonly parts = ARRANGED_PARTS;

  sectionLabel(type: SectionType): string { return type.replaceAll('_', ' '); }
  partName(part: ArrangedPart): string { return PART_NAMES[part]; }
  readonly rows = computed(() => {
    const saved = this.chances(), preview = this.preview();
    const chances = preview ? { ...saved, [preview.type]: { ...saved[preview.type], [preview.part]: preview.chance } } : saved;
    return this.sectionTypes.map(type => {
      const total = this.parts.reduce((sum, part) => sum + chances[type][part], 0);
      // Balance both dimensions, retaining a 10% width floor for every label.
      const shares: Partial<Record<ArrangedPart, number>> = {};
      let flexible = [...this.parts], available = 100;
      while (flexible.length) {
        const weight = flexible.reduce((sum, part) => sum + Math.sqrt(chances[type][part]), 0);
        const belowMinimum = weight === 0 ? [] : flexible.filter(part => Math.sqrt(chances[type][part]) / weight * available < 10);
        if (!belowMinimum.length) {
          for (const part of flexible) shares[part] = weight === 0 ? available / flexible.length : Math.sqrt(chances[type][part]) / weight * available;
          break;
        }
        for (const part of belowMinimum) shares[part] = 10;
        available -= belowMinimum.length * 10;
        flexible = flexible.filter(part => !belowMinimum.includes(part));
      }
      // One common area scale keeps ratios exact even where widths hit the floor.
      const maximumDensity = Math.max(...this.parts.map(part => chances[type][part] / shares[part]!));
      const roles = this.parts.map(part => {
        const chance = chances[type][part];
        return { part, chance, share: shares[part]!,
          height: maximumDensity === 0 ? 0 : chance / shares[part]! / maximumDensity * 100,
          brightness: chance === 0 ? 0.25 : 0.5 + (chance - 1) / 99 * 0.5 };
      });
      return { type, roles, empty: total === 0,
        description: this.sectionLabel(type) + ': ' + roles.map(role => this.partName(role.part) + ' ' + role.chance + '% preference').join(', ') };
    });
  });

  previewChance(type: SectionType, part: ArrangedPart, chance: number): void {
    this.preview.set({ type, part, chance });
  }

  commitChance(type: SectionType, part: ArrangedPart, chance: number): void {
    this.preview.set(null);
    this.chanceChanged.emit({ type, part, chance });
  }
}
