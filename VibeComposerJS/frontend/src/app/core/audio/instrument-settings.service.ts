import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { ProjectService } from '../project/project.service';
import type { InstrumentEngineKind } from './instrument-engine';
import type { Sf2Bank } from './sf2-resolver';
import { BUILT_IN_SOUNDBANKS } from './built-in-soundbanks';
import { calibrateInstruments } from './instrument-loudness';

export const MAX_SOUNDFONT_BYTES = 250 * 1024 * 1024;
export const MAX_LOADED_SOUNDFONTS = 3;
export interface LoadedSoundfont {
  readonly id: InstrumentEngineKind;
  readonly name: string;
  readonly size: number;
  readonly bank: Sf2Bank;
}
/** Session audio resources and the active project's resolved soundbank. */
@Injectable({ providedIn: 'root' })
export class InstrumentSettingsService {
  private readonly projects = inject(ProjectService);
  readonly normalization = computed(() => this.projects.behaviorSettings().normalizeInstrumentLoudness);
  readonly calibrationStatus = signal('');
  private calibrationRequest = 0;
  private readonly banks = signal<readonly LoadedSoundfont[]>([]);
  readonly loaded = this.banks.asReadonly();
  private readonly selection = computed(() => this.resolve(this.projects.project().soundbankName));
  readonly kind = computed(() => this.selection().kind);
  readonly selectedBank = computed(() => this.selection().bank);
  readonly busy = signal(false);
  readonly message = signal('');
  readonly options = computed(() => [...BUILT_IN_SOUNDBANKS,
    ...this.loaded().map(bank => ({ value: bank.id, label: bank.name }))]);
  private nextId = 0;

  constructor() {
    effect(() => {
      this.kind();
      this.normalization();
      untracked(() => void this.prepareNormalization());
    });
  }

  resolve(name: string | undefined): { kind: InstrumentEngineKind; bank?: Sf2Bank } {
    if (name === undefined) return { kind: 'synth' };
    const builtIn = BUILT_IN_SOUNDBANKS.find(option => option.value === name);
    if (builtIn) return { kind: builtIn.value };
    const loaded = this.loaded().find(bank => bank.name === name);
    return loaded ? { kind: loaded.id, bank: loaded.bank } : { kind: 'synth' };
  }

  /** Prepare while Settings is still open; selection changes invalidate old status updates. */
  private async prepareNormalization(): Promise<void> {
    const request = ++this.calibrationRequest;
    const kind = this.kind(), bank = this.selectedBank();
    if (!this.normalization() || !bank) { this.calibrationStatus.set(''); return; }
    const name = this.options().find(entry => entry.value === kind)?.label ?? 'Soundfont';
    this.calibrationStatus.set(`Preparing loudness normalization for ${name}…`);
    try {
      // Let a superseding settings update invalidate this request before calibration starts.
      await Promise.resolve();
      if (request !== this.calibrationRequest) return;
      await calibrateInstruments(bank, message => {
        if (request === this.calibrationRequest) this.calibrationStatus.set(`${name}: ${message}`);
      }, kind);
      if (request === this.calibrationRequest) this.calibrationStatus.set(`Loudness normalization ready for ${name}.`);
    } catch (error) {
      if (request === this.calibrationRequest) this.calibrationStatus.set(`Could not prepare loudness normalization for ${name}: `
        + (error instanceof Error ? error.message : 'Calibration failed.') + ' Turn normalization off and on to retry.');
    }
  }
  select(id: string): void {
    const name = BUILT_IN_SOUNDBANKS.find(option => option.value === id)?.value
      ?? this.loaded().find(bank => bank.id === id)?.name;
    if (name !== undefined) this.projects.setSoundbankName(name);
  }
  async load(file: File): Promise<void> {
    if (this.busy()) return;
    this.message.set('');
    if (file.size > MAX_SOUNDFONT_BYTES) { this.message.set('Soundfonts must be 250 MiB or smaller.'); return; }
    if (!file.name.toLowerCase().endsWith('.sf2')) { this.message.set('Choose an SF2 soundfont file.'); return; }
    this.busy.set(true);
    this.message.set('Loading ' + file.name + '…');
    const activation = this.projects.projectActivation();
    try {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      const data = await file.arrayBuffer();
      if (data.byteLength > MAX_SOUNDFONT_BYTES) throw new Error('Soundfonts must be 250 MiB or smaller.');
      const { Sf2Bank } = await import('./sf2-resolver');
      const bank = new Sf2Bank(data);
      if (!bank.presets.some(preset => preset.regions.length)) throw new Error('The soundfont contains no playable presets.');
      const entry: LoadedSoundfont = { id: `sf2:${++this.nextId}`, name: file.name, size: file.size, bank };
      const previous = this.loaded().filter(item => item.name !== entry.name);
      const evicted = previous.length === MAX_LOADED_SOUNDFONTS ? previous[0] : undefined;
      this.banks.set([...previous, entry].slice(-MAX_LOADED_SOUNDFONTS));
      if (this.projects.projectActivation() === activation) this.select(entry.id);
      this.message.set('Loaded ' + file.name + '.' + (evicted ? ' Unloaded ' + evicted.name + ' (oldest).' : ''));
    } catch (error) {
      this.message.set('Could not load ' + file.name + ': ' + (error instanceof Error ? error.message : 'Invalid soundfont.'));
    } finally { this.busy.set(false); }
  }
  unload(id: InstrumentEngineKind): void {
    this.banks.update(banks => banks.filter(bank => bank.id !== id));
  }
}
