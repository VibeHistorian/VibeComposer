import { TooltipDirective } from '../../shared/tooltip.directive';
import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import type { ArrangedPart } from '../../core/music/part-role';
import type { InstrumentGenerationPolicy, TrackGenerationPolicy, TrackGenerationPolicyPatch } from '../../core/music/generation-policy.model';
import { DEFAULT_INSTRUMENT_POLICIES, instrumentPoolOptions } from '../../core/music/instrument-generation';
import { DRUM_KIT_CONTROLS, TRACK_POLICY_CONTROLS, DEFAULT_TRACK_POLICIES, automaticPolicyDefault, type PolicyControl } from '../../core/music/track-generation';
import { DRUM_REROLL_STYLE_OPTIONS } from '../../core/music/drum-reroll-styles';
import type { DrumRerollMode } from '../../core/project/project-settings';
import { CompactToggleComponent } from '../../shared/compact-toggle.component';
import { SelectComponent } from '../../shared/select.component';
import { CompactKnobComponent } from '../../shared/compact-knob.component';

@Component({
  selector: 'vc-track-generation-policy',
  imports: [TooltipDirective, CompactToggleComponent, CompactKnobComponent, SelectComponent],
  host: { '[attr.data-control-role]': 'role()' },
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './track-generation-policy.component.html',
  styleUrl: './track-generation-policy.component.css',
})
export class TrackGenerationPolicyComponent {
  readonly poolSelectOptions = computed(() => this.instrumentPools().map(pool => ({ value: pool, label: this.poolLabels[pool] })));

  readonly role = input<ArrangedPart>('arpeggio');
  readonly policy = input.required<TrackGenerationPolicy>();
  readonly values = computed(() => ({ onCompose: true, rerollSeeds: this.role() === 'melody', sameSeed: false,
    targetsOnCompose: automaticPolicyDefault('targetsOnCompose'), patternsOnCompose: automaticPolicyDefault('patternsOnCompose'),
    ...DEFAULT_TRACK_POLICIES[this.role()], ...this.policy() }) as unknown as Record<string, string | number | boolean>);
  readonly expanded = input(false);
  readonly disabled = input(false);
  readonly policyChanged = output<TrackGenerationPolicyPatch>();
  readonly reseedRequested = output<void>();
  toggleSeedPolicy(key: 'rerollSeeds' | 'sameSeed'): void {
    if (this.disabled() || key === 'sameSeed' && !this.values()['rerollSeeds']) return;
    this.policyChanged.emit({ [key]: !this.values()[key] });
  }
  readonly instrumentPolicy = input<InstrumentGenerationPolicy>(DEFAULT_INSTRUMENT_POLICIES.arpeggio);
  readonly instrumentPolicyChanged = output<Partial<InstrumentGenerationPolicy>>();
  readonly instrumentPools = computed(() => instrumentPoolOptions(this.role()));
  readonly poolLabels = { AUTO: 'Chord / Pluck', ALL: 'All', MELODY: 'Melody', BASS: 'Bass', CHORD: 'Chord',
    PLUCK: 'Pluck', LONG_PAD: 'Long pad', DRUM: 'Classic drums', DRUM_FULL: 'Full percussion', DRUM_ACOUSTIC: 'Acoustic kit', DRUM_HAND: 'Hand percussion' };
  readonly drumRerollMode = input<DrumRerollMode>('kit');
  readonly drumStyleOptions = DRUM_REROLL_STYLE_OPTIONS;
  readonly kitControls = computed(() => this.role() === 'drums' && this.drumRerollMode() === 'kit' ? DRUM_KIT_CONTROLS : []);
  readonly controls = computed(() => TRACK_POLICY_CONTROLS[this.role()].filter(control =>
    !['onCompose', 'rerollSeeds', 'sameSeed', 'rerollStyle'].includes(control.key) && !DRUM_KIT_CONTROLS.includes(control)
    && (control.key !== 'overrandomizeChance' || this.drumRerollMode() === 'legacy')));

  readonly defaultInstrumentPolicies = DEFAULT_INSTRUMENT_POLICIES;
  defaultValue(control: PolicyControl): string | number { return (DEFAULT_TRACK_POLICIES[this.role()] as unknown as Record<string, string | number>)[control.key]; }

  numericValue(control: PolicyControl): number { return Number(this.values()[control.key]); }

  code(control: PolicyControl): string {
    const codes: Readonly<Record<string, string>> = {
      fixedHits: 'HITS', maxSplit: 'TRAN%', lengthMin: 'LEN↓', lengthMax: 'LEN↑',
      maxRepeat: 'REPEAT', shiftChance: 'SHIFT', voices: 'VOICE', voicesChance: 'V.CH',
      velocityMin: 'VEL↓', velocityMax: 'VEL↑', struminess: 'STRUM',
      maxStrumPause: 'STRUM⏸︎', expandChance: 'EXP', maxSwing: 'SWING',
      dynamicChance: 'GHOST', overrandomizeChance: 'OVER', melodyChance: 'MEL%',
      density: 'DENS', stereoWidth: 'WIDTH', experiment: 'EXPER', layering: 'LAYER', ring: 'RING',
    };
    return codes[control.key] ?? control.label.toUpperCase().slice(0, 5);
  }

  changeNumber(control: PolicyControl, value: number): void {
    if (!this.inactive(control)) this.policyChanged.emit({ [control.key]: value });
  }

  changeSustain(value: number): void {
    if (!this.disabled()) this.instrumentPolicyChanged.emit({ sustainChance: value });
  }

  toggle(control: PolicyControl): void {
    if (!this.inactive(control)) this.policyChanged.emit({ [control.key]: !this.values()[control.key] });
  }

  toggleInstrument(key: 'randomize' | 'sameInstrument'): void {
    if (!this.disabled()) this.instrumentPolicyChanged.emit({ [key]: !this.instrumentPolicy()[key] });
  }

  inactive(control: PolicyControl): boolean {
    return this.disabled() || (control.key === 'fixedHits' && this.values()['randomHits'] === true)
      || (['struminess', 'maxStrumPause'].includes(control.key) && this.values()['strum'] === false)
      || (control.key === 'sameSeed' && this.values()['rerollSeeds'] === false)
      || (control.key === 'powerOfTwo' && this.values()['randomHits'] === false)
      || (['shiftChance', 'dynamicChance', 'overrandomizeChance', 'melodyChance'].includes(control.key) && this.values()['patterns'] === false)
      || (['voices', 'voicesChance'].includes(control.key) && this.values()['voicesMode'] === 'NONE');
  }

  changeInstrument(key: 'pool', value: string): void {
    if (this.disabled()) return;
    const pool = this.instrumentPools().find(pool => pool === value);
    if (pool) this.instrumentPolicyChanged.emit({ [key]: pool });
  }

  changeDrumStyle(value: string): void {
    const style = this.drumStyleOptions.find(option => option.value === value);
    if (!this.disabled() && style && style.value !== (this.values()['rerollStyle'] ?? 'any')) {
      this.policyChanged.emit({ rerollStyle: style.value });
    }
  }

  change(control: PolicyControl, value: string): void {
    if (this.inactive(control)) return;
    this.policyChanged.emit({ [control.key]: value });
  }
}
