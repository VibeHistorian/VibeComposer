import { computed, Injectable, signal } from '@angular/core';
export interface LiveMidiNote { id: string; midi: number; velocity: number; down: boolean; }
@Injectable({ providedIn: 'root' })
export class MidiInputService {
  private access?: MIDIAccess;
  private activePort?: MIDIInput;
  private readonly heldNotes = new Map<string, number>();
  readonly inputs = signal<readonly MIDIInput[]>([]);
  readonly selected = signal('');
  readonly error = signal('');
  readonly busy = signal(false);
  readonly options = computed(() => [{ value: '', label: 'No MIDI input' }, ...this.inputs().map(port => ({ value: port.id, label: port.name || 'MIDI input' }))]);
  listener?: (note: LiveMidiNote) => void;
  private readonly listeners: ((note: LiveMidiNote) => void)[] = [];
  /** The newest mounted/recording editor owns input; closing it restores the previous editor. */
  listen(listener: (note: LiveMidiNote) => void): () => void {
    this.dispatch({ id: '*', midi: 0, velocity: 0, down: false });
    this.heldNotes.clear();
    this.listeners.push(listener);
    return () => {
      const index = this.listeners.indexOf(listener);
      if (index < 0) return;
      if (index === this.listeners.length - 1) {
        listener({ id: '*', midi: 0, velocity: 0, down: false });
        this.heldNotes.clear();
      }
      this.listeners.splice(index, 1);
    };
  }
  ownsInput(listener: (note: LiveMidiNote) => void): boolean { return (this.listeners.at(-1) ?? this.listener) === listener; }
  private dispatch(note: LiveMidiNote): void { (this.listeners.at(-1) ?? this.listener)?.(note); }
  async refresh(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true); this.error.set('');
    try {
      if (typeof navigator.requestMIDIAccess !== 'function') throw new Error('Web MIDI is unavailable. Use keyboard recording or HTTPS / localhost in a supported browser.');
      if (!this.access) { this.access = await navigator.requestMIDIAccess({ sysex: false }); this.access.addEventListener('statechange', this.refreshPorts); }
      this.refreshPorts();
    } catch (error) { this.error.set(error instanceof Error ? error.message : 'Cannot access MIDI input.'); }
    finally { this.busy.set(false); }
  }
  private readonly refreshPorts = (): void => {
    const inputs = [...this.access!.inputs.values()].filter(port => port.state === 'connected');
    this.inputs.set(inputs);
    this.select(this.selected());
  };
  select(id: string): void {
    const port = this.inputs().find(port => port.id === id);
    if (port === this.activePort) return;
    if (this.activePort) this.activePort.onmidimessage = null;
    this.activePort = port;
    this.selected.set(port?.id ?? '');
    for (const [id, midi] of this.heldNotes) this.dispatch({ id, midi, velocity: 0, down: false });
    this.heldNotes.clear();
    if (port) port.onmidimessage = event => {
      if (this.activePort !== port) return;
      const [status, midi, velocity] = event.data ?? [];
      const command = status & 0xf0;
      if (event.data?.length !== 3 || command !== 0x90 && command !== 0x80) return;
      const id = 'midi:' + (status & 15) + ':' + midi;
      const down = command === 0x90 && velocity > 0;
      if (down) this.heldNotes.set(id, midi);
      else this.heldNotes.delete(id);
      this.dispatch({ id, midi, velocity, down });
    };
  }

  ngOnDestroy(): void {
    this.access?.removeEventListener('statechange', this.refreshPorts);
    this.select('');
  }
}
