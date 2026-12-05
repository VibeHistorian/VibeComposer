import { TooltipDirective } from '../../shared/tooltip.directive';
import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, inject, input, linkedSignal, model, signal, type TemplateRef } from '@angular/core';
import { Dialog, type DialogRef } from '@angular/cdk/dialog';
import { DEFAULT_TRACKS } from '../../core/project/project-defaults';
import { ProjectService } from '../../core/project/project.service';
import {
  BASE_KEY, CHORD_SPICES, CHORD_SPICE_GROUPS, KEYS, MAX_CHORD_INTERVAL, MAX_CHORD_TONES, MAX_PROGRESSION_CHORDS, SCALE_INTERVALS,
  chordIntervals, chordKeyOverlap, chordLabel, chordRomanNumeral, chordRootHue, effectiveKey, parseChordLabels, progressionChords,
  scaleIntervalChord, stepChordInversion, type ProgressionChord,
} from '../../core/music/harmony';
import type { ArrangementSection } from '../../core/project/arrangement.model';
import { baseGenerationHarmony, sectionGenerationHarmony, type ResolvedHarmony } from '../../core/music/project-harmony';
import { MAX_SECTION_CHORD_BEATS, MIN_SECTION_CHORD_BEATS, sectionDegrees, sectionProject } from '../../core/music/section-context';
import type { HarmonySlot } from '../../core/music/section-harmony-slots';
import { SCALE_DEFINITIONS } from '../../core/music/scales';
import { NumericSequenceDialogComponent, type NumericSequenceDialogData } from '../../shared/numeric-sequence-dialog.component';
import { ContextMenuComponent, type ContextMenuItem } from '../../shared/context-menu.component';
import { HarmonyInferenceDialogComponent, type HarmonyInferenceDialogData } from './harmony-inference-dialog.component';

type ChordListEdit = (harmony: ResolvedHarmony, section?: ArrangementSection) => {
  chordDegrees: number[];
  customChords?: (ProgressionChord | null)[];
  customDurations?: number[];
} | undefined;

@Component({
  selector: 'vc-chordlet-editor', changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ContextMenuComponent, HarmonyInferenceDialogComponent, TooltipDirective],
  templateUrl: './chordlet-editor.component.html', styleUrl: './chordlet-editor.component.css',
  host: { '[attr.data-section-id]': "activeSection()?.id ?? 'primary'", '(document:click)': 'outside($event)', '(document:keydown.escape)': 'escape()' },
})
export class ChordletEditorComponent {
  readonly projects = inject(ProjectService);
  private readonly dialogs = inject(Dialog);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  readonly project = this.projects.project;
  readonly section = input<ArrangementSection>();
  readonly allSections = input(false);
  readonly sectionIds = input<readonly string[]>();
  private readonly bulkScope = computed(() => this.sectionIds() ?? this.allSections());
  private readonly bulkSections = computed(() => {
    const ids = this.sectionIds();
    return ids ? this.project().arrangement.filter(section => ids.includes(section.id))
      : this.allSections() ? this.project().arrangement : undefined;
  });
  readonly activeSection = computed(() => this.bulkSections()?.find(section => !section.useMelodyHarmony) ?? this.section());
  readonly draft = model<readonly HarmonySlot[]>();
  readonly draftLimit = input(MAX_PROGRESSION_CHORDS);
  private readonly beatMultiplier = computed(() => this.section()?.context?.beatDurationMultiplier ?? 1);
  readonly minDuration = computed(() => MIN_SECTION_CHORD_BEATS * this.beatMultiplier());
  readonly maxDuration = computed(() => MAX_SECTION_CHORD_BEATS * this.beatMultiplier());
  readonly disabled = computed(() => !this.draft() && !!this.activeSection()?.useMelodyHarmony);
  private readonly selectionScope = computed(() => JSON.stringify([
    this.projects.projectActivation(), this.activeSection()?.id, this.bulkScope(), this.disabled(),
  ]));
  readonly selectedIndex = linkedSignal({ source: this.selectionScope, computation: (): number | null => null });
  readonly inlineEdit = linkedSignal({
    source: () => [this.selectionScope(), this.project()],
    computation: (): string | null => null,
  });
  readonly inlineError = signal('');
  readonly mixed = computed(() => this.bulkSections()?.some(section => {
    const harmony = section.useMelodyHarmony ? sectionGenerationHarmony(this.project(), section, 'chords')
      : baseGenerationHarmony(this.project(), section);
    const context = sectionProject(this.project(), section);
    return JSON.stringify(progressionChords(BASE_KEY, context.scale, harmony.degrees, harmony.customChords)) !== JSON.stringify(this.chords());
  }) ?? false);
  private editBulkChords(change: (section: ArrangementSection) => ArrangementSection) {
    return this.projects.editSectionMusic(section => section.useMelodyHarmony ? section : change(section), this.sectionIds());
  }
  private applyAll(chords: (ProgressionChord | null)[]): void {
    this.editBulkChords(section => ({ ...section, customChords: chords,
      chordDegrees: chords.map(() => 1), customDurations: section.customDurations
        ? chords.map((_, index) => section.customDurations?.[index] ?? 4) : undefined }));
  }
  readonly chords = computed(() => {
    const draft = this.draft();
    if (draft) return draft.map(slot => slot.chord);
    const section = this.activeSection();
    const project = sectionProject(this.project(), section), harmony = section?.useMelodyHarmony
      ? sectionGenerationHarmony(this.project(), section, 'chords') : baseGenerationHarmony(this.project(), section);
    return progressionChords(BASE_KEY, project.scale, harmony.degrees, harmony.customChords);
  });
  readonly chordRows = computed(() => {
    const key = this.colorContext().key;
    return this.chords().map(chord => {
      const root = this.displayedPitch(chord.root);
      return { symbol: chordLabel(chord, root), numeral: chordRomanNumeral({ ...chord, root }, key),
        hue: chordRootHue(root, key) };
    });
  });
  readonly addAtLimit = computed(() => this.chords().length >= (this.draft() ? this.draftLimit() : MAX_PROGRESSION_CHORDS));
  readonly rerollMenu: readonly ContextMenuItem[] = [{ id: 'select', label: '🔉 Select' }];
  private progressionPicker?: DialogRef;
  readonly progressionMenu = computed((): ContextMenuItem[] => {
    const project = this.project();
    const lengths = this.bulkSections()?.filter(section => !section.useMelodyHarmony)
      .map(section => section.customDurations?.length ?? sectionDegrees(project, section).length) ?? [];
    const longest = Math.max(this.chords().length, ...lengths);
    const doublingDisabled = longest * 2 > MAX_PROGRESSION_CHORDS;
    return [
      { id: 'duplicate', label: 'Duplicate', disabled: doublingDisabled },
      { id: 'stretch', label: 'Stretch', disabled: doublingDisabled },
      { id: 'half', label: 'Half', disabled: longest <= 1 },
      { id: 'inline', label: 'Edit Inline' },
    ];
  });
  readonly roots = KEYS;
  readonly spices = CHORD_SPICES;
  readonly menu = signal<{ index: number; kind: 'root' | 'spice'; x: number; y: number; project: unknown; scope: string } | null>(null);
  readonly colorContext = computed(() => {
    const project = sectionProject(this.project(), this.activeSection());
    return { key: effectiveKey(BASE_KEY, this.displayTranspose()), scale: project.scale };
  });
  readonly spiceChoices = computed(() => {
    const menu = this.menu(), chord = menu && this.chords()[menu.index];
    if (!chord) return [];
    const context = this.colorContext();
    return this.spices.map(spice => {
      const candidate = { ...chord, root: this.displayedPitch(chord.root), spice, intervals: undefined };
      const overlap = chordKeyOverlap(candidate, context.key, context.scale);
      return { spice, hue: chordRootHue(candidate.root, context.key), overlap,
        highlight: `${Math.round(6 + 56 * overlap.ratio ** 3)}%`,
        border: `${Math.round(20 + 60 * overlap.ratio ** 2)}%`,
        tooltip: `${KEYS[candidate.root]}${spice}: ${overlap.matching} of ${overlap.total} notes in ${context.key} ${SCALE_DEFINITIONS[context.scale].label}` };
    });
  });
  readonly spiceGroups = computed(() => CHORD_SPICE_GROUPS.map(group => ({
    label: group.label,
    choices: group.spices.map(spice => this.spiceChoices().find(choice => choice.spice === spice)!),
  })));
  readonly intervalChoices = computed(() => {
    const menu = this.menu(), chord = menu && this.chords()[menu.index];
    if (!chord) return [];
    const context = this.colorContext();
    return SCALE_INTERVALS.map(degree => {
      const candidate = scaleIntervalChord({ ...chord, root: this.displayedPitch(chord.root) }, degree, context.key, context.scale);
      const overlap = chordKeyOverlap(candidate, context.key, context.scale);
      return { degree, intervals: candidate.intervals!, overlap, hue: chordRootHue(candidate.root, context.key),
        highlight: `${Math.round(6 + 56 * overlap.ratio ** 3)}%`, border: `${Math.round(20 + 60 * overlap.ratio ** 2)}%`,
        label: degree === 2 ? '2nd' : degree === 3 ? '3rd' : `${degree}th`,
        tooltip: `Root + scale-relative ${degree}: ${candidate.intervals![1]} semitones (${context.key} ${SCALE_DEFINITIONS[context.scale].label}). Saved as two fixed pitches; chromatic roots borrow the nearest scale degree.` };
    });
  });
  intervalSelected(intervals: readonly number[]): boolean {
    const chord = this.chords()[this.menu()?.index ?? 0];
    return !!chord.intervals && chord.intervals.length === 2 && chord.intervals.every((pitch, i) => pitch === intervals[i]);
  }
  chooseInterval(degree: typeof SCALE_INTERVALS[number]): void {
    const menu = this.menu();
    if (!menu || menu.project !== this.project() || menu.scope !== this.selectionScope()) { this.closeMenu(); return; }
    const chord = this.chords()[menu.index], context = this.colorContext();
    const resolved = scaleIntervalChord({ ...chord, root: this.displayedPitch(chord.root) }, degree, context.key, context.scale);
    this.setChord(menu.index, { ...resolved, root: chord.root });
    this.closeMenu(); this.focusChord(menu.index);
  }
  private readonly rootsWithoutScaleSpice = computed(() => {
    const { key, scale } = this.colorContext();
    return this.roots.map((_, root) => !this.spices.some(spice => {
      const overlap = chordKeyOverlap({ root, spice, inversion: 0 }, key, scale);
      return overlap.matching === overlap.total;
    }));
  });
  readonly rootRows = computed(() => {
    const index = this.menu()?.index ?? 0;
    const chord = this.chords()[index];
    const key = this.colorContext().key;
    const warnings = this.rootsWithoutScaleSpice();
    return this.roots.map((label, pitch) => ({
      label, pitch, numeral: chordRomanNumeral({ ...chord, root: pitch }, key),
      hue: chordRootHue(pitch, key), warning: warnings[pitch],
    }));
  });
  readonly dragging = signal<number | null>(null);
  readonly dropIndex = signal<number | null>(null);
  private drag: { pointerId: number; x: number; y: number; index: number; project: unknown; scope: string } | null = null;
  private suppressPointerClick = false;
  readonly help = 'Click to select · Click again to edit notes · Drag to move · Right-click: root · Middle-click: spice'
    + ' · Scroll: inversion · Shift+scroll: root · Ctrl+scroll: spice · Shift+click: base chord.'
    + ' Keyboard: Space selects or edits, Enter root, Shift+Enter spice, arrows adjust, Alt+arrows move, Delete remove.';

  private displayTranspose(): number { return (this.project().transposeSemitones ?? 0) + (this.activeSection()?.context?.keyChange ?? 0); }
  private displayedPitch(root: number): number { return ((root + this.displayTranspose()) % 12 + 12) % 12; }
  displayedRoot(root: number): string { return KEYS[this.displayedPitch(root)]; }
  private symbol(chord: ProgressionChord): string { return chordLabel(chord, this.displayedPitch(chord.root)); }
  activate(index: number, event: MouseEvent): void {
    if (this.disabled() || (event.detail > 0 && this.suppressPointerClick)) return;
    const chord = this.chords()[index];
    if (!chord) return;
    this.closeMenu();
    if (event.shiftKey) this.reset(index);
    else if (this.selectedIndex() === index) this.openNotes(index, chord);
    else this.selectedIndex.set(index);
  }
  private openNotes(index: number, chord: ProgressionChord): void {
    if (this.dialogs.openDialogs.length) return;
    const project = this.project(), scope = this.selectionScope(), draft = this.draft();
    const intervals = chordIntervals(chord);
    const title = `Chord ${index + 1} notes`;
    const data: NumericSequenceDialogData = {
      editor: {
        title, description: `Enter semitones above ${this.displayedRoot(chord.root)}. Include 0 for the root.`,
        rows: [{ id: String(index), name: this.symbol(chord), values: intervals }],
        minimum: 0, maximum: MAX_CHORD_INTERVAL, minimumSteps: 1, maximumSteps: MAX_CHORD_TONES,
        reorderable: true, saveLabel: 'Save chord',
        saveHint: this.bulkScope() ? 'Saving updates this chord slot in editable sections that have it.' : undefined,
        validate: values => values.includes(0) ? undefined : 'Include 0 for the root.',
      },
      stale: () => this.project() !== project || this.selectionScope() !== scope || this.draft() !== draft,
      save: values => {
        if (values.length === intervals.length && values.every((value, i) => value === intervals[i]) && !this.mixed()) return undefined;
        this.projects.dismissGenerationError();
        const result = this.setChord(index, { ...chord, spice: '', intervals: [...values] });
        return this.projects.generationError() ?? (result === 'invalid' ? 'This chord could not be saved.' : undefined);
      },
    };
    this.dialogs.open(NumericSequenceDialogComponent, { ariaLabel: title, autoFocus: '.steps input', data });
  }
  add(): void {
    if (this.disabled() || this.addAtLimit()) return;
    this.closeMenu();
    const section = this.section(), draft = this.draft();
    if (draft) {
      const chord = progressionChords(BASE_KEY, this.colorContext().scale, [1])[0];
      this.draft.set([...draft, { chord, durationBeats: 4 * this.beatMultiplier() }]);
    } else if (this.bulkScope()) this.applyAll([...this.chords(), null]);
    else if (section) this.projects.editSectionChordList(section.id, 'add');
    else this.projects.addChord();
  }

  progressionAction(action: string): void {
    if (this.disabled() || this.inlineEdit() !== null || !this.progressionMenu().some(item => item.id === action && !item.disabled)) return;
    this.selectedIndex.set(null);
    if (action === 'inline') {
      this.inlineError.set('');
      this.inlineEdit.set(this.chords().map(chord => this.symbol(chord)).join(' ').replaceAll('♭', 'b').replaceAll('♯', '#'));
      afterNextRender(() => {
        const field = this.element.nativeElement.querySelector<HTMLInputElement>('.chordlet-inline');
        field?.focus();
        field?.select();
      }, { injector: this.injector });
      return;
    }

    this.editChordList((harmony, section) => {
      const slots = harmony.degrees.map((_, index) => index);
      if (action === 'half' && slots.length <= 1) return undefined;
      const order = action === 'duplicate' ? [...slots, ...slots]
        : action === 'stretch' ? slots.flatMap(index => [index, index])
        : slots.slice(0, Math.floor(slots.length / 2));
      return {
        chordDegrees: order.map(index => harmony.degrees[index]),
        customChords: harmony.customChords && order.map(index => harmony.customChords![index]),
        customDurations: section?.customDurations && order.map(index => section.customDurations![index]),
      };
    });
    this.focusAdd();
  }

  finishInline(value: string, restoreFocus = false): void {
    if (this.inlineEdit() === null) return;
    const chords = parseChordLabels(value, this.displayTranspose());
    if (!chords) {
      this.inlineError.set('Enter 1–32 chord labels, for example Bbmaj7.1 G7 C[0,4,7].');
      return;
    }
    const project = this.project();
    this.projects.dismissGenerationError();
    const result = this.editChordList((harmony, section) => {
      const current = progressionChords(BASE_KEY, sectionProject(project, section).scale, harmony.degrees, harmony.customChords);
      const matches = chords.map((chord, index) => !!current[index] && chordLabel(chord) === chordLabel(current[index]));
      if (matches.every(Boolean) && chords.length === current.length) return undefined;
      return {
        chordDegrees: chords.map((_, index) => harmony.degrees[index] ?? 1),
        customChords: chords.map((chord, index) => matches[index] ? harmony.customChords?.[index] ?? null : chord),
        customDurations: section?.customDurations && chords.map((_, index) => section.customDurations![index] ?? 4),
      };
    });
    if (result === 'invalid') {
      this.inlineError.set('The progression could not be saved.');
      return;
    }
    this.inlineEdit.set(null);
    if (restoreFocus) this.focusAdd();
  }

  inlineKey(event: KeyboardEvent): void {
    if (event.isComposing || (event.key !== 'Escape' && event.key !== 'Enter')) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') {
      this.inlineEdit.set(null);
      this.focusAdd();
    } else {
      this.finishInline((event.target as HTMLInputElement).value, true);
    }
  }

  private editChordList(edit: ChordListEdit) {
    const project = this.project();
    const patchFor = (section?: ArrangementSection) => edit(baseGenerationHarmony(project, section), section);
    if (this.bulkScope()) {
      return this.editBulkChords(section => {
        const patch = patchFor(section);
        return patch ? { ...section, ...patch } : section;
      });
    }
    const section = this.section(), patch = patchFor(section);
    if (!patch) return 'unchanged';
    return section ? this.projects.setSectionMusicalState(section.id, patch)
      : this.projects.setProgression(patch.chordDegrees, patch.customChords);
  }

  private focusAdd(): void {
    afterNextRender(() => this.element.nativeElement.querySelector<HTMLButtonElement>('.chordlet-add')?.focus(),
      { injector: this.injector });
  }
  changeDuration(index: number, durationBeats: number): void {
    const draft = this.draft();
    if (!draft || Object.is(draft[index].durationBeats, durationBeats)) return;
    this.draft.set(draft.map((slot, at) => at === index ? { ...slot, durationBeats } : slot));
  }
  invalidDuration(durationBeats: number): boolean {
    return !Number.isFinite(durationBeats) || durationBeats < this.minDuration() || durationBeats > this.maxDuration();
  }
  remove(index: number): void {
    if (this.disabled()) return;
    this.closeMenu();
    this.selectedIndex.set(null);
    const draft = this.draft();
    if (draft) {
      if (draft.length > 1) this.draft.set(draft.filter((_, at) => at !== index));
      return;
    }
    if (this.bulkScope()) {
      if (this.chords().length > 1) this.applyAll(this.chords().filter((_, i) => i !== index));
      return;
    }
    const section = this.section();
    if (section) this.projects.editSectionChordList(section.id, 'remove', index);
    else this.projects.removeChord(index);
  }
  generate(event?: MouseEvent): void {
    if (this.disabled()) return;
    this.closeMenu();
    this.selectedIndex.set(null);
    this.projects.generateProgression(this.activeSection()?.id, this.bulkScope(), event?.shiftKey === true);
  }

  openProgressionPicker(template: TemplateRef<unknown>, trigger: HTMLButtonElement): void {
    if (this.disabled() || this.draft() || this.inlineEdit() !== null || this.dialogs.openDialogs.length) return;
    this.closeMenu();
    const project = this.project(), section = this.activeSection(), scope = this.selectionScope(), sectionScope = this.bulkScope();
    const track = project.tracks.find(track => track.role === 'chords')
      ?? project.tracks.find(track => track.role !== 'drums')
      ?? DEFAULT_TRACKS.find(track => track.role === 'chords')!;
    const reroll: NonNullable<HarmonyInferenceDialogData['reroll']> = (roots, previous) =>
      this.projects.previewProgressionRerolls(section?.id, sectionScope, roots, previous).map(choice => ({
        slots: choice.slots,
        apply: () => {
          if (this.project() !== project || this.selectionScope() !== scope) return 'The harmony changed. Reopen Select to try again.';
          this.projects.dismissGenerationError();
          if (choice.apply() === 'invalid') return this.projects.generationError() ?? 'The progression could not be saved.';
          this.selectedIndex.set(null);
          return undefined;
        },
      }));
    const data: HarmonyInferenceDialogData = {
      project, track, notes: [], tempoBpm: sectionProject(project, section).tempoBpm, transpose: this.displayTranspose(),
      multipleSections: !!sectionScope, reroll, suggestions: reroll({}, []),
    };
    const picker = this.dialogs.open(template, { ariaLabel: 'Select chord progression', data, restoreFocus: trigger });
    this.progressionPicker = picker;
    picker.closed.subscribe(() => { this.progressionPicker = undefined; });
  }

  ngOnDestroy(): void { this.progressionPicker?.close(); }

  private setChord(index: number, chord: ProgressionChord) {
    if (this.disabled()) return 'invalid';
    const draft = this.draft();
    if (draft) {
      this.draft.set(draft.map((slot, at) => at === index ? { ...slot, chord } : slot));
      return 'changed';
    }
    if (this.bulkScope()) {
      return this.editBulkChords(section => {
        const context = sectionProject(this.project(), section), harmony = baseGenerationHarmony(this.project(), section);
        const chords = progressionChords(BASE_KEY, context.scale, harmony.degrees, harmony.customChords);
        if (index >= chords.length) return section;
        chords[index] = chord;
        return { ...section, customChords: chords, chordDegrees: harmony.degrees };
      });
    }
    const section = this.section();
    return section ? this.projects.setSectionChord(section.id, index, chord) : this.projects.setProgressionChord(index, chord);
  }
  private moveChord(from: number, to: number): void {
    if (from === to) return;
    const draft = this.draft();
    if (draft) {
      const slots = [...draft];
      slots.splice(to, 0, slots.splice(from, 1)[0]);
      this.draft.set(slots);
    } else if (this.bulkScope()) {
      const chords = [...this.chords()];
      chords.splice(to, 0, chords.splice(from, 1)[0]);
      this.applyAll(chords);
    } else {
      const section = this.section();
      if (section) this.projects.editSectionChordList(section.id, 'move', from, to);
      else this.projects.moveProgressionChord(from, to);
    }
    this.selectedIndex.set(to);
  }

  openMenu(index: number, kind: 'root' | 'spice', event: Event): void {
    event.preventDefault(); event.stopPropagation();
    if (this.disabled()) return;
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    this.menu.set({ index, kind, x: Math.max(8, Math.min(innerWidth - 228, box.left)), y: Math.max(8, Math.min(innerHeight - 80, innerHeight - box.top + 6)), project: this.project(), scope: this.selectionScope() });
    setTimeout(() => this.element.nativeElement.querySelector<HTMLElement>('.chordlet-menu button[aria-checked="true"]')?.focus(), 0);
  }
  choose(value: number | string): void {
    const menu = this.menu();
    if (!menu || menu.project !== this.project() || menu.scope !== this.selectionScope()) { this.closeMenu(); return; }
    const chord = this.chords()[menu.index];
    const next = menu.kind === 'root' ? { ...chord, root: (((value as number) - this.displayTranspose()) % 12 + 12) % 12 }
      : { ...chord, spice: value as ProgressionChord['spice'], intervals: undefined };
    this.setChord(menu.index, next); this.closeMenu(); this.focusChord(menu.index);
  }
  menuSelected(value: number | string): boolean {
    const menu = this.menu(); if (!menu) return false;
    const chord = this.chords()[menu.index];
    return menu.kind === 'root' ? this.displayedRoot(chord.root) === KEYS[value as number] : !chord.intervals && chord.spice === value;
  }
  closeMenu(): void { this.menu.set(null); }
  escape(): void { const index = this.menu()?.index; this.closeMenu(); this.cancel(); if (index !== undefined) this.focusChord(index); }
  menuKey(event: KeyboardEvent): void {
    const buttons = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('button')];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1
      : event.key === 'ArrowDown' ? 4 : event.key === 'ArrowUp' ? -4 : 0;
    if (!step && !['Home','End'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    buttons[event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + step + buttons.length) % buttons.length]?.focus();
  }
  outside(event: Event): void { if (!this.element.nativeElement.contains(event.target as Node)) this.closeMenu(); }
  reset(index: number): void {
    const chord = this.chords()[index];
    this.setChord(index, { root: chord.root, inversion: 0,
      spice: [2,4,9].includes(chord.root) ? 'm' : chord.root === 11 ? 'dim' : '' });
  }
  private adjust(index: number, movement: number, root: boolean, spice: boolean): void {
    const chord = this.chords()[index];
    const next = spice ? { ...chord, intervals: undefined, spice: CHORD_SPICES[(CHORD_SPICES.indexOf(chord.spice) + movement + CHORD_SPICES.length) % CHORD_SPICES.length] }
      : root ? { ...chord, root: (chord.root + movement + 12) % 12 }
        : stepChordInversion(chord, movement);
    this.closeMenu(); this.setChord(index, next);
  }
  wheel(index: number, event: WheelEvent): void {
    if (this.disabled() || !event.deltaY || this.drag) return;
    event.preventDefault(); event.stopPropagation();
    this.adjust(index, event.deltaY < 0 ? 1 : -1, event.shiftKey, event.ctrlKey || event.metaKey);
  }
  key(index: number, event: KeyboardEvent): void {
    if (this.disabled()) return;
    if (event.key === 'Enter') { this.openMenu(index, event.shiftKey ? 'spice' : 'root', event); return; }
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); this.remove(index); this.focusChord(Math.min(index, this.chords().length - 1)); return; }
    if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    const direction = ['ArrowUp','ArrowRight'].includes(event.key) ? 1 : -1;
    if (event.altKey) {
      const to = Math.max(0, Math.min(this.chords().length - 1, index + direction));
      this.moveChord(index, to); this.focusChord(to);
    } else this.adjust(index, direction, event.shiftKey, event.ctrlKey || event.metaKey);
  }
  start(index: number, event: PointerEvent): void {
    if (this.disabled()) return;
    if (event.button === 1) { this.openMenu(index, 'spice', event); return; }
    if (event.button !== 0 || this.drag) return;
    this.suppressPointerClick = false;
    event.preventDefault(); (event.currentTarget as HTMLElement).focus(); this.closeMenu();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    this.drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, index, project: this.project(), scope: this.selectionScope() };
  }
  move(event: PointerEvent): void {
    if (event.pointerId !== this.drag?.pointerId) return;
    if (this.drag.project !== this.project() || this.drag.scope !== this.selectionScope()) { this.cancel(); return; }
    if (this.dragging() === null && Math.hypot(event.clientX - this.drag.x, event.clientY - this.drag.y) < 4) return;
    this.dragging.set(this.drag.index);
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-chord-index]');
    if (target?.closest('vc-chordlet-editor') === (event.currentTarget as HTMLElement).closest('vc-chordlet-editor')) this.dropIndex.set(Number(target!.dataset['chordIndex']));
  }
  finish(event: PointerEvent): void {
    if (event.pointerId !== this.drag?.pointerId) return;
    const drag = this.drag, to = this.dropIndex();
    const moved = this.dragging() !== null;
    const stale = drag.project !== this.project() || drag.scope !== this.selectionScope();
    this.cancel();
    // Pointer capture can still dispatch a click on the source button after a drag.
    this.suppressPointerClick = moved || stale;
    if (!stale && moved && to !== null) {
      this.moveChord(drag.index, to);
      this.focusChord(to);
    }
  }
  cancel(): void {
    if (this.drag) this.suppressPointerClick = true;
    this.drag = null; this.dragging.set(null); this.dropIndex.set(null);
  }
  private focusChord(index: number): void { setTimeout(() => this.element.nativeElement.querySelector<HTMLElement>(`[data-chord-index="${index}"] .chordlet-label`)?.focus(), 0); }
}
