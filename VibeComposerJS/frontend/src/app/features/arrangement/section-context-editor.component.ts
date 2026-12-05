import { MenuSelectComponent } from '../../shared/menu-select.component';
import { SCALE_MENU_GROUPS } from '../harmony/scale-menu-groups';
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { SECTION_TYPES, type ArrangementSection, type SectionMusicalContext } from '../../core/project/arrangement.model';
import { ProjectService } from '../../core/project/project.service';
import { ARRANGED_PARTS, type ArrangedPart } from '../../core/music/part-role';
import { MAX_VOLUME_PERCENT } from '../../core/audio/mix-values';
import { SCALE_MODES, SCALE_DEFINITIONS } from '../../core/music/scales';
import { sectionChordDurations, sectionHasChordOverride, sectionValuesEqual } from '../../core/music/section-context';
import { MAX_ARRANGEMENT_MEASURES, MAX_SECTION_MEASURES } from '../../core/project/project-limits';
import { ChordletEditorComponent } from '../harmony/chordlet-editor.component';
import { CompactKnobComponent } from '../../shared/compact-knob.component';
import { CompactToggleComponent } from '../../shared/compact-toggle.component';
import { projectMelodyHarmony } from '../../core/music/project-harmony';
import { SelectComponent } from '../../shared/select.component';

@Component({
  selector: 'vc-section-context-editor', imports: [MenuSelectComponent, ChordletEditorComponent, SelectComponent, CompactKnobComponent, CompactToggleComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './section-context-editor.component.html', styleUrl: './section-context-editor.component.css',
})
export class SectionContextEditorComponent {
  readonly scaleMenuGroups = SCALE_MENU_GROUPS;
  readonly scaleOptions = computed(() => [{ value: '', label: 'Project scale' }, ...this.scales.map(scale => ({ value: scale, label: this.scaleDefinitions[scale].label }))]);

  readonly scales = SCALE_MODES;
  readonly scaleDefinitions = SCALE_DEFINITIONS;
  readonly projects = inject(ProjectService);
  readonly section = input<ArrangementSection>();
  readonly allSections = input(false);
  readonly sectionIds = input<readonly string[]>();
  readonly bulk = computed(() => this.allSections() || !!this.sectionIds());
  private readonly sections = computed(() => {
    const arrangement = this.projects.project().arrangement;
    const ids = this.sectionIds();
    return this.allSections() ? arrangement : ids ? arrangement.filter(section => ids.includes(section.id)) : [this.section()!];
  });
  readonly referenceSection = computed(() => this.sections()[0]);
  readonly sectionTypes = SECTION_TYPES;
  readonly mixedType = computed(() => this.mixed(section => section.type));
  readonly mixedMeasures = computed(() => this.mixed(section => section.measures));
  readonly maxMeasures = computed(() => {
    const selected = this.sections();
    const otherMeasures = this.projects.project().arrangement
      .filter(section => !selected.includes(section)).reduce((count, section) => count + section.measures, 0);
    return Math.min(MAX_SECTION_MEASURES, Math.floor((MAX_ARRANGEMENT_MEASURES - otherMeasures) / selected.length));
  });
  readonly inference = computed(() => projectMelodyHarmony(this.projects.project()));
  readonly mixedMelodyHarmony = computed(() => this.mixed(section => section.useMelodyHarmony ?? false));
  readonly anyMelodyHarmony = computed(() => this.sections().some(section => section.useMelodyHarmony));
  readonly hasChordOverride = computed(() => this.sections().some(section => sectionHasChordOverride(this.projects.project(), section)));
  readonly canEnableMelodyHarmony = computed(() => this.inference().available && !this.hasChordOverride()
    && this.sections().every(section => section.context?.keyChangeType !== 'two-five-one'));
  toggleMelodyHarmony(): void {
    const enabled = this.canEnableMelodyHarmony() && (this.mixedMelodyHarmony() || !this.anyMelodyHarmony());
    if (this.bulk()) this.apply(section => (section.useMelodyHarmony ?? false) === enabled ? section : { ...section, useMelodyHarmony: enabled });
    else this.projects.updateSectionHarmony(this.referenceSection().id, { useMelodyHarmony: enabled });
  }
  setAllType(value: string): void {
    this.apply(section => ({ ...section, type: value as ArrangementSection['type'] }));
  }
  setAllMeasures(event: Event): void {
    const field = event.target as HTMLInputElement;
    const measures = Number(field.value);
    if (!Number.isInteger(measures) || measures < 1 || measures > this.maxMeasures()
      || this.apply(section => ({ ...section, measures })) === 'invalid') {
      field.value = this.mixedMeasures() ? '' : String(this.referenceSection().measures);
    }
  }
  private readonly tracks = computed(() => this.projects.project().tracks);
  readonly presenceRows = computed(() => this.tracks().map(track => ({
    id: track.id,
    name: track.name,
    present: this.referenceSection().trackPresence[track.id],
    mixed: this.mixed(section => section.trackPresence?.[track.id] ?? false),
  })));
  setPresence(trackId: string, event: Event): void {
    const present = (event.target as HTMLInputElement).checked;
    this.apply(section => ({ ...section, trackPresence: { ...section.trackPresence, [trackId]: present } }));
  }
  private mixed(read: (section: ArrangementSection) => unknown): boolean {
    if (!this.bulk()) return false;
    const value = read(this.referenceSection());
    return this.sections().some(section => !sectionValuesEqual(read(section), value));
  }
  private contextMixed(key: keyof SectionMusicalContext): boolean { return this.mixed(section => section.context?.[key]); }
  readonly mixedVelocity = computed(() => Object.fromEntries(ARRANGED_PARTS.map(role =>
    [role, this.mixed(section => section.context?.velocityPercent?.[role] ?? 100)])));
  private durationValues(section: ArrangementSection): readonly number[] {
    return section.customDurations ?? sectionChordDurations(this.projects.project(), section).map(value => value / (section.context?.beatDurationMultiplier ?? 1));
  }
  apply(change: (section: ArrangementSection) => ArrangementSection) {
    if (this.bulk()) return this.projects.editSectionMusic(change, this.allSections() ? undefined : this.sectionIds());
    // Consecutive events can arrive before Angular refreshes the section input.
    const current = this.projects.project().arrangement.find(section => section.id === this.referenceSection().id);
    if (!current) return;
    const next = change(current);
    return this.projects.setSectionMusicalState(current.id, {
      context: next.context, customChords: next.customChords, chordDegrees: next.chordDegrees, customDurations: next.customDurations });
  }
  resetTiming(): void { this.apply(section => ({ ...section, context: section.context?.velocityPercent ? { velocityPercent: section.context.velocityPercent } : undefined })); }
  readonly canClearHarmony = computed(() => this.sections().some(section => !section.useMelodyHarmony
    && (this.bulk() || sectionHasChordOverride(this.projects.project(), section))));
  readonly hasExplicitChords = computed(() => this.sections().some(section => section.customChords || section.chordDegrees));
  private readonly selectedDurations = computed(() => this.sections().map(section => this.durationValues(section)));
  readonly transitionDisabled = computed(() => this.hasExplicitChords()
    || this.selectedDurations().some(durations => durations.length < 3));
  readonly maximumVelocity = MAX_VOLUME_PERCENT;
  readonly roles = ARRANGED_PARTS;
  readonly roleLabels: Record<ArrangedPart, string> = { melody: 'Melody', bass: 'Bass', chords: 'Chords', arpeggio: 'Arps', drums: 'Drums' };
  setVelocity(role: ArrangedPart, value: number): void {
    this.apply(section => {
      const velocityPercent = { ...section.context?.velocityPercent };
      if (value === 100) delete velocityPercent[role]; else velocityPercent[role] = value;
      const context = { ...section.context };
      if (Object.keys(velocityPercent).length) context.velocityPercent = velocityPercent;
      else delete context.velocityPercent;
      return { ...section, context: Object.keys(context).length ? context : undefined };
    });
  }
  readonly durationRows = computed(() => {
    const durations = this.selectedDurations();
    const reference = durations[0];
    const longest = Math.max(...durations.map(values => values.length));
    const bulk = this.bulk();
    return Array.from({ length: longest }, (_, index) => ({
      value: reference[index] ?? 4,
      mixed: bulk && durations.some(values => !sectionValuesEqual(values[index], reference[index])),
    }));
  });
  private readonly numericFields = [
    { key: 'tempoBpm', label: 'BPM', min: 30, max: 300, step: 1 },
    { key: 'swingPercent', label: 'Swing %', min: 0, max: 100, step: 1 },
    { key: 'keyChange', label: 'Transpose (semitones)', min: -24, max: 24, step: 1 },
  ] as const;
  readonly timingFields = computed(() => this.numericFields.map(field => ({
    ...field,
    value: this.referenceSection().context?.[field.key],
    mixed: this.contextMixed(field.key),
    inherited: field.key === 'tempoBpm' ? String(this.projects.project().tempoBpm) : field.key === 'swingPercent' ? '~' : '0',
  })));
  readonly mixedScale = computed(() => this.contextMixed('scale'));
  readonly mixedTransition = computed(() => this.contextMixed('keyChangeType'));
  readonly mixedBarDuration = computed(() => this.contextMixed('beatDurationMultiplier'));
  update(key: keyof SectionMusicalContext, event: Event, numeric = false): void {
    this.choose(key, (event.target as HTMLInputElement).value, numeric);
  }
  choose(key: keyof SectionMusicalContext, value: string, numeric = false): void {
    this.apply(section => {
      const context = { ...section.context };
      if (value === '') delete context[key]; else Object.assign(context, { [key]: numeric ? Number(value) : value });
      return { ...section, context: Object.keys(context).length ? context : undefined };
    });
  }
  reset(key: keyof SectionMusicalContext): void { this.choose(key, ''); }
  setDuration(index: number, event: Event): void {
    const value = Number((event.target as HTMLInputElement).value);
    this.apply(section => {
      const durations = [...this.durationValues(section)];
      if (index >= durations.length) return section;
      durations[index] = value;
      return { ...section, customDurations: durations };
    });
  }
  clearDurations(): void { this.apply(section => ({ ...section, customDurations: undefined })); }
  clearHarmony(): void { this.apply(section => section.useMelodyHarmony ? section : { ...section, customChords: undefined, chordDegrees: undefined }); }
}
