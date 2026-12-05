import { TooltipDirective } from '../../shared/tooltip.directive';
import { variationStrength, validVariationParameters } from '../../core/music/arrangement-variation-catalogue';
import { CdkMenuModule } from '@angular/cdk/menu';
import { ContextMenuComponent, type ContextMenuItem } from '../../shared/context-menu.component';
import { SelectComponent } from '../../shared/select.component';
import { variationAdditions } from '../../core/project/arrangement-variation-additions';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ProjectService } from '../../core/project/project.service';
import { initialVariationDraft, rerollVariationDraft, resetVariationDraft, variationScopeSections, variationScopeTracks,
  projectWithVariationPresence, rerollVariationPresence, type VariationPresenceDraft, type VariationScope } from '../../core/project/arrangement-variation-draft';
import { inspectArrangementVariation, type VariationInspection } from '../../core/music/arrangement-variation-inspection';
import { DEFAULT_VARIATION_POLICY, maximumSectionVariations, validVariationPolicy } from '../../core/music/arrangement-variations';
import { resolveVariationContext, variationAmountForContext, VARIATION_GESTURE_LABELS } from '../../core/music/arrangement-variation-context';
import type { VariationPolicy } from '../../core/music/arrangement-variation.model';

@Component({
  selector: 'vc-arrangement-variations-dialog', imports: [TooltipDirective, SelectComponent, ContextMenuComponent, CdkMenuModule], changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './arrangement-variations-dialog.component.html', styleUrl: './arrangement-variations-dialog.component.css',
})
export class ArrangementVariationsDialogComponent {
  readonly scope = inject<VariationScope>(DIALOG_DATA);
  readonly dialog = inject(DialogRef);
  readonly projects = inject(ProjectService);
  readonly initialProject = this.projects.project();
  readonly behavior = this.projects.behaviorSettings();
  readonly wholeArrangement = !this.scope.sectionId && !this.scope.sectionIds && !this.scope.role && !this.scope.trackId;
  readonly helpText = [
    'Review changes before applying. Section order stays the same. Track presence changes only when you include it in a reroll.',
    'Reroll uses these options for the next draft and keeps locked choices. Reset removes them. Choices outside this scope count toward the section budget.',
    this.wholeArrangement
      ? `Apply also saves the reroll policy. Reset variations keeps staged presence changes. Presence reroll is ${this.behavior.rerollPresenceWithVariations ? 'on' : 'off'} in Project Settings → Arrangement.`
      : '',
  ].filter(Boolean).join('\n\n');
  readonly initialPolicy = this.initialProject.arrangementVariationPolicy ?? DEFAULT_VARIATION_POLICY;
  readonly presenceDraft = signal<VariationPresenceDraft | undefined>(undefined);
  readonly candidateProject = computed(() => projectWithVariationPresence(this.initialProject, this.presenceDraft()));
  readonly tracks = variationScopeTracks(this.initialProject, this.scope);
  readonly sections = variationScopeSections(this.initialProject, this.scope);
  readonly draft = signal(initialVariationDraft(this.initialProject, this.scope));
  readonly policy = signal<VariationPolicy>({ ...(this.wholeArrangement ? this.initialPolicy
    : this.sections[0]?.variations?.policy ?? this.initialPolicy) });
  readonly maximumChanges = maximumSectionVariations(this.initialProject.tracks.length);
  readonly policyValid = computed(() => validVariationPolicy(this.policy(), this.initialProject.tracks.length));
  readonly stale = computed(() => this.projects.project() !== this.initialProject);
  readonly error = signal('');
  readonly title = this.scope.sectionIds ? 'Selected sections'
    : this.scope.sectionId ? this.sections[0]?.type.replaceAll('_', ' ') ?? 'Section removed' : 'Whole arrangement';
  readonly targetLabel = this.scope.trackId ? this.tracks[0]?.name : this.scope.role ? this.scope.role : 'All tracks';
  readonly rows = computed(() => this.sections.map(section => {
    const current = { ...section, trackPresence: this.presenceDraft()?.[section.id] ?? section.trackPresence, variations: this.draft()[section.id] };
    const context = resolveVariationContext(this.initialProject.tracks, this.candidateProject().arrangement, this.initialProject.arrangement.indexOf(section));
    const tracks = new Set(this.tracks.map(track => track.id));
    const choices = (current.variations?.choices ?? []).filter(choice => tracks.has(choice.trackId)).map(choice => {
      const track = this.initialProject.tracks.find(track => track.id === choice.trackId)!;
      const inspection = inspectArrangementVariation(track, current, choice, this.initialProject.melodyGlobal);
      const explanation = choice.enabled ? inspection
        : inspectArrangementVariation(track, current, { ...choice, enabled: true }, this.initialProject.melodyGlobal);
      const effects = this.effectSummaries(explanation);
      let detail = explanation.detail;
      if (explanation.status === 'active') {
        if (!effects.length) { effects.push(detail); detail = ''; }
        else detail = detail === 'Active' ? '' : 'Manual edits are preserved';
      }
      const expectedAmount = variationAmountForContext(context, choice.kind);
      const withoutChoice = { ...current, variations: current.variations && { ...current.variations,
        choices: current.variations.choices.filter(saved => saved.trackId !== choice.trackId) } };
      const replacementValue = JSON.stringify([track.id, choice.kind, choice.amount]);
      const compatible = variationAdditions(this.candidateProject(), withoutChoice, [track], this.behavior.variationRerolls);
      const replacements = compatible.some(option => option.value === replacementValue) ? compatible
        : [...compatible, { value: replacementValue, label: `${track.name} · ${inspection.label} · ${choice.amount > 0 ? 'Increase' : 'Decrease'}`, choice, disabled: true }];
      const displayLabel = `${inspection.label}${choice.amount > 0 ? '↑' : '↓'}`;
      const strength = variationStrength(choice.kind, choice.amount);
      return { track, inspection, effects, detail, replacements, replacementValue, displayLabel, strength, strengthValue: strength ? choice.parameters?.[strength.key] ?? strength.defaultValue : undefined, mismatch: choice.amount !== expectedAmount };
    });
    const presenceChanges = this.tracks.filter(track => current.trackPresence[track.id] !== section.trackPresence[track.id])
      .map(track => ({ track, present: current.trackPresence[track.id] }));
    const additions = variationAdditions(this.candidateProject(), current, this.tracks, this.behavior.variationRerolls);
    const additionMenu: ContextMenuItem[] = this.tracks.flatMap(track => {
      const options = additions.filter(option => option.choice.trackId === track.id);
      if (!options.length) return [];
      if (options.length === 1) return [{ id: options[0].value, label: options[0].label }];
      return [{ id: track.id, label: track.name, children: options.map(option => ({
        id: option.value, label: option.label.slice(track.name.length + 3),
      })) }];
    });
    return { section, additions, additionMenu, intent: context.intent, context, gestureLabel: VARIATION_GESTURE_LABELS[context.gesture], choices, presenceChanges,
      savedGestureLabel: current.variations?.gesture ? VARIATION_GESTURE_LABELS[current.variations.gesture] : undefined,
      gestureMismatch: current.variations?.gesture !== undefined && current.variations.gesture !== context.gesture };
  }));

  add(sectionId: string, value: string): void {
    if (this.stale() || !this.policyValid()) return;
    const row = this.rows().find(row => row.section.id === sectionId);
    const selected = row?.additions.find(option => option.value === value);
    if (!row || !selected) return;
    this.draft.update(draft => {
      const previous = draft[sectionId];
      const seed = previous?.seed ?? String(Math.floor(Math.random() * 0x1000000000000));
      return { ...draft, [sectionId]: { ...(previous ?? { seed, policy: { ...this.policy() } }),
        choices: [...(previous?.choices ?? []), { ...selected.choice, origin: 'authored', seed }] } };
    });
  }
  replace(sectionId: string, trackId: string, value: string): void {
    if (this.stale()) return;
    const item = this.rows().find(row => row.section.id === sectionId)?.choices.find(item => item.track.id === trackId);
    const selected = item?.replacements.find(option => option.value === value);
    if (!selected) return;
    this.draft.update(draft => {
      const section = draft[sectionId];
      if (!section) return draft;
      return { ...draft, [sectionId]: { ...section, choices: section.choices.map(choice => choice.trackId === trackId
        ? { ...selected.choice, origin: 'authored' as const, seed: choice.seed ?? section.seed } : choice) } };
    });
  }
  setStrength(sectionId: string, trackId: string, event: Event): void {
    const input = event.target as HTMLInputElement, value = Number(input.value);
    const item = this.rows().find(row => row.section.id === sectionId)?.choices.find(item => item.track.id === trackId);
    if (!item?.strength) return;
    const parameters = { [item.strength.key]: value };
    if (this.stale() || !validVariationParameters(item.inspection.choice.kind, parameters)) {
      input.value = String(item.strengthValue);
      return;
    }
    this.draft.update(draft => {
      const section = draft[sectionId];
      if (!section) return draft;
      return { ...draft, [sectionId]: { ...section, choices: section.choices.map(choice => choice.trackId === trackId
        ? { ...choice, parameters, origin: 'authored' as const, seed: choice.seed ?? section.seed } : choice) } };
    });
  }
  setPolicy(key: keyof VariationPolicy, event: Event): void {
    this.policy.update(policy => ({ ...policy, [key]: Number((event.target as HTMLInputElement).value) }));
  }
  reroll(): void {
    if (this.stale() || !this.policyValid()) return;
    const seed = BigInt(Math.floor(Math.random() * 0x1000000000000));
    this.presenceDraft.set(this.wholeArrangement && this.behavior.rerollPresenceWithVariations
      ? rerollVariationPresence(this.initialProject, this.behavior.sectionTypeChances, seed) : undefined);
    this.draft.set(rerollVariationDraft(this.candidateProject(), this.scope, this.draft(), seed, this.policy(), this.behavior.variationRerolls));
  }
  reset(): void {
    if (!this.stale()) this.draft.set(resetVariationDraft(this.candidateProject(), this.scope, this.draft()));
  }
  remove(sectionId: string, trackId: string): void {
    if (this.stale()) return;
    this.draft.update(draft => {
      const value = draft[sectionId];
      return !value ? draft : { ...draft, [sectionId]: { ...value, choices: value.choices.filter(choice => choice.trackId !== trackId) } };
    });
  }
  keep(sectionId: string, trackId: string, keep: boolean): void {
    if (this.stale()) return;
    this.draft.update(draft => {
      const section = draft[sectionId];
      if (!section) return draft;
      return { ...draft, [sectionId]: { ...section, choices: section.choices.map(choice => {
        if (choice.trackId !== trackId) return choice;
        const { origin, seed, ...base } = choice;
        return keep ? { ...base, origin: 'authored' as const, seed: seed ?? section.seed } : { ...base, ...(seed !== undefined ? { seed } : {}) };
      }) } };
    });
  }
  apply(): void {
    if (this.stale() || !this.policyValid()) return;
    const policy = this.policy();
    const policyChanged = this.wholeArrangement && (policy.chance !== this.initialPolicy.chance || policy.maxChanges !== this.initialPolicy.maxChanges);
    const result = this.projects.applyArrangementVariationDraft(this.initialProject, this.draft(), {
      ...(this.presenceDraft() ? { presence: this.presenceDraft() } : {}),
      ...(policyChanged ? { policy } : {}),
    });
    if (result === 'invalid') this.error.set('These variations could not be applied. Close and reopen to refresh.');
    else this.dialog.close();
  }
  value(value: unknown): string {
    if (Array.isArray(value)) return value.length ? value.join(', ') : 'None';
    return typeof value === 'boolean' ? value ? 'On' : 'Off' : typeof value === 'number'
      ? String(Math.round(value * 100) / 100) : String(value ?? 'Inherited');
  }
  private effectSummaries(inspection: VariationInspection): string[] {
    const low = inspection.changes.find(change => change.parameter === 'rangeMin');
    const high = inspection.changes.find(change => change.parameter === 'rangeMax');
    const range = low && high ? `Melody MIDI range: ${this.value(low.before)}–${this.value(high.before)} → ${this.value(low.effective)}–${this.value(high.effective)} · ${[...new Set([low.source, high.source])].join(' / ')}` : undefined;
    return [
      ...(range ? [range] : []),
      ...inspection.changes.filter(change => !range || change.parameter !== 'rangeMin' && change.parameter !== 'rangeMax')
        .map(change => `${change.label}: ${this.value(change.before)} → ${this.value(change.effective)} · ${change.source}`),
    ];
  }
}
