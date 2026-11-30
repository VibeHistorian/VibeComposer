import { computed, inject, Injectable, signal } from '@angular/core';
import { midiPanValue } from './mix-values';
import type { CompositionTrack } from '../project/track.model';
import { ProjectService } from '../project/project.service';
import type { DrumSlots } from '../music/drum-instruments';
import { drumInstrumentLabel, mapDrumPitch, resolveDrumMapping } from '../music/drum-instruments';
import type { GlideLane } from '../music/phrase-glides';
import { MIDI_EXPRESSION_CC, PITCH_BEND_SENSITIVITY } from '../music/midi-glides';
import { midiVoicingControls, type VoiceMode } from '../music/track-voicing';

interface ChannelConfiguration {
  readonly trackId: string;
  readonly program: number | null;
  readonly volume: number;
  readonly pan: number;
  readonly voiceMode: VoiceMode;
  readonly glideMs: number;
}

interface QueuedConfiguration {
  readonly timestamp: number;
  configuration: ChannelConfiguration;
}

function lastConfigurationAt(entries: readonly QueuedConfiguration[], timestamp: number): number {
  let index = entries.length - 1;
  while (index >= 0 && entries[index].timestamp > timestamp) index--;
  return index;
}

@Injectable({ providedIn: 'root' })
export class MidiOutputService {
  private readonly projects = inject(ProjectService);
  private access?: MIDIAccess;
  private readonly output = signal<MIDIOutput | null>(null);
  private readonly ports = signal<readonly MIDIOutput[]>([]);
  private readonly pending = signal(false);
  private readonly message = signal('');
  private readonly channels = new Set<number>();
  private readonly glideValues = new Map<number, Partial<Record<GlideLane, number>>>();
  private readonly configurations = new Map<number, ChannelConfiguration>();
  private readonly queuedConfigurations = new Map<number, QueuedConfiguration[]>();
  readonly selectedOutput = this.output.asReadonly();
  readonly drumMapping = computed(() => resolveDrumMapping(this.projects.behaviorSettings().drumMapping, this.selectedOutput() !== null));
  drumLabel(pitch: number, slots?: DrumSlots): string { return drumInstrumentLabel(pitch, this.drumMapping(), slots); }
  readonly outputs = this.ports.asReadonly();
  readonly busy = this.pending.asReadonly();
  readonly error = this.message.asReadonly();
  readonly label = computed(() => this.output()?.name || (this.output() ? 'MIDI output' : 'MIDI Port...'));
  readonly supported = typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function';
  readonly ready = signal(false);

  constructor() {
    globalThis.addEventListener?.('pagehide', this.silence);
  }

  async refresh(): Promise<void> {
    if (this.busy()) return;
    this.message.set('');
    if (!this.supported) {
      this.message.set(globalThis.isSecureContext === false
        ? 'MIDI requires HTTPS or localhost.' : 'Web MIDI is unavailable in this browser.');
      return;
    }
    this.pending.set(true);
    try {
      if (!this.access) {
        this.access = await navigator.requestMIDIAccess({ sysex: false });
        this.access.addEventListener('statechange', this.refreshPorts);
      }
      this.refreshPorts();
      this.ready.set(true);
    } catch (error) {
      this.message.set(error instanceof DOMException && error.name === 'NotAllowedError'
        ? 'MIDI access was denied. Allow MIDI in your browser’s site settings, then retry.'
        : 'Could not access MIDI devices. Try again.');
    } finally {
      this.pending.set(false);
    }
  }

  async select(id: string | null): Promise<void> {
    if (this.busy()) return;
    const next = this.outputs().find(port => port.id === id) ?? null;
    if (id !== null && !next) return;
    if (next === this.output()) return;
    this.pending.set(true);
    this.message.set('');
    try {
      if (next) {
        await next.open();
        if (next.state !== 'connected') throw new Error('Disconnected');
      }
      const previous = this.output();
      this.silence();
      this.output.set(next);
      if (previous) void previous.close().catch(() => {});
    } catch {
      this.message.set('Could not open that MIDI port. Check its connection or try another port.');
    } finally {
      this.pending.set(false);
    }
  }

  /** Web MIDI timestamps use performance.now(), rather than AudioContext time. */
  schedule(track: CompositionTrack, pitch: number, velocity: number, start: number, duration: number, slots?: DrumSlots): void {
    if (track.role === 'drums') pitch = mapDrumPitch(pitch, this.drumMapping(), slots, track.drumSlotPitch);
    const channel = track.midiChannel - 1;
    this.configureAt(track, true, start);
    this.send([0x90 | channel, pitch, velocity], start);
    this.send([0x80 | channel, pitch, 0], start + duration * 1000);
  }

  scheduleGlide(channelNumber: number, lane: GlideLane, value: number, timestamp: number): void {
    const channel = channelNumber - 1;
    const values = this.glideValues.get(channel) ?? {};
    if (values[lane] === value) return;
    const firstPitch = lane === 'pitch' && values.pitch === undefined;
    values[lane] = value;
    this.glideValues.set(channel, values);
    if (firstPitch) for (const [controller, setting] of PITCH_BEND_SENSITIVITY) {
      this.send([0xb0 | channel, controller, setting], timestamp);
    }
    if (lane === 'pitch') {
      const unsigned = value + 8192;
      this.send([0xe0 | channel, unsigned & 127, unsigned >> 7], timestamp);
    } else this.send([0xb0 | channel, MIDI_EXPRESSION_CC, value], timestamp);
  }

  hold(track: CompositionTrack, pitch: number, velocity: number, slots?: DrumSlots): () => void {
    if (track.role === 'drums') pitch = mapDrumPitch(pitch, this.drumMapping(), slots, track.drumSlotPitch);
    const output = this.output(), channel = track.midiChannel - 1;
    this.configureAt(track, true);
    this.send([0x90 | channel, pitch, velocity]);
    return () => { try { output?.send([0x80 | channel, pitch, 0]); } catch { /* Disconnected input preview output. */ } };
  }

  configure(track: CompositionTrack, audible = true): void {
    this.configureAt(track, audible);
    if (this.queuedConfigurations.has(track.midiChannel - 1)) {
      this.updateVolume(track, audible ? track.mix.volumePercent : 0);
    }
  }

  private configureAt(track: CompositionTrack, audible: boolean, timestamp?: number): void {
    if (!this.output()) return;
    const channel = track.midiChannel - 1;
    const voiceMode = track.voiceMode ?? 'poly';
    const configuration: ChannelConfiguration = {
      trackId: track.id, program: track.role === 'drums' ? null : track.mix.program,
      volume: audible ? this.channelVolume(track.mix.volumePercent) : 0,
      pan: midiPanValue(track.mix.panPercent), voiceMode, glideMs: voiceMode === 'poly' ? 0 : track.glideMs ?? 0,
    };
    const now = performance.now();
    const current = this.currentConfiguration(channel, now);
    const pending = this.queuedConfigurations.get(channel);
    const queued = timestamp !== undefined && timestamp > now;
    const index = queued && pending ? lastConfigurationAt(pending, timestamp) : -1;
    const previous = pending?.[index]?.configuration ?? current;
    if (previous?.trackId === configuration.trackId && previous?.program === configuration.program
      && previous?.volume === configuration.volume && previous?.pan === configuration.pan
      && previous?.voiceMode === configuration.voiceMode && previous?.glideMs === configuration.glideMs) return;

    if (queued) {
      const entry = { timestamp, configuration };
      if (pending) pending.splice(index + 1, 0, entry);
      else this.queuedConfigurations.set(channel, [entry]);
    } else {
      this.configurations.set(channel, configuration);
    }
    this.channels.add(channel);
    this.sendConfiguration(channel, configuration, previous, track.voiceMode !== undefined, timestamp);
  }

  private sendConfiguration(channel: number, configuration: ChannelConfiguration, previous: ChannelConfiguration | undefined,
    explicitVoiceMode: boolean, timestamp?: number): void {
    const { program, volume, pan, voiceMode, glideMs } = configuration;
    const sameMix = previous?.program === program && previous.volume === volume && previous.pan === pan;
    const programChanged = previous?.program !== program;
    if (program !== null && (programChanged || !sameMix && voiceMode === 'poly')) this.send([0xc0 | channel, program], timestamp);
    if ((explicitVoiceMode || previous?.voiceMode && previous.voiceMode !== 'poly')
      && (previous?.voiceMode !== voiceMode || previous.glideMs !== glideMs || programChanged)) {
      const controls = midiVoicingControls({ voiceMode, glideMs });
      if (!previous || programChanged || (previous.voiceMode === 'poly') !== (voiceMode === 'poly')) {
        const [controller, value] = controls[0];
        this.send([0xb0 | channel, controller, value], timestamp);
      }
      for (const [controller, value] of controls.slice(1)) this.send([0xb0 | channel, controller, value], timestamp);
    }
    if (sameMix) {
      // The previous owner may receive a live volume change before this note.
      if (timestamp !== undefined && previous.trackId !== configuration.trackId) {
        this.send([0xb0 | channel, 7, volume], timestamp);
      }
      return;
    }
    this.send([0xb0 | channel, 7, volume], timestamp);
    if (program !== null || previous?.pan !== pan) this.send([0xb0 | channel, 10, pan], timestamp);
  }

  updateVolume(track: CompositionTrack, volumePercent: number): void {
    const channel = track.midiChannel - 1;
    const configuration = this.currentConfiguration(channel, performance.now());
    const volume = this.channelVolume(volumePercent);
    // Apply the live knob to the track sounding now, even when another track
    // has already queued its setup on the same channel.
    if (configuration?.trackId === track.id && configuration.volume !== volume) {
      this.configurations.set(channel, { ...configuration, volume });
      this.send([0xb0 | channel, 7, volume]);
    }
    for (const entry of this.queuedConfigurations.get(channel) ?? []) {
      if (entry.configuration.trackId !== track.id || entry.configuration.volume === volume) continue;
      entry.configuration = { ...entry.configuration, volume };
      this.send([0xb0 | channel, 7, volume], entry.timestamp);
    }
  }

  private currentConfiguration(channel: number, now: number): ChannelConfiguration | undefined {
    const pending = this.queuedConfigurations.get(channel);
    if (pending && pending[0].timestamp <= now) {
      const lastDue = lastConfigurationAt(pending, now);
      this.configurations.set(channel, pending[lastDue].configuration);
      pending.splice(0, lastDue + 1);
      if (!pending.length) this.queuedConfigurations.delete(channel);
    }
    return this.configurations.get(channel);
  }

  private channelVolume(volumePercent: number): number {
    return Math.max(0, Math.min(127, Math.round(volumePercent * 127 / 100)));
  }

  readonly silence = (): void => {
    const output = this.output();
    if (output) {
      try {
        // TypeScript's DOM declarations omit this standard Web MIDI method.
        (output as MIDIOutput & { clear(): void }).clear();
        const now = performance.now();
        for (const channel of new Set([...this.channels, ...this.glideValues.keys()])) {
          if (this.channels.has(channel)) {
            output.send([0xb0 | channel, 64, 0]);
            output.send([0xb0 | channel, 123, 0]);
            output.send([0xb0 | channel, 120, 0]);
          }
          const glides = this.glideValues.get(channel);
          const voicing = this.currentConfiguration(channel, now)?.voiceMode;
          if (voicing && voicing !== 'poly') for (const [controller, value] of midiVoicingControls({})) {
            output.send([0xb0 | channel, controller, value]);
          }
          if (glides?.pitch !== undefined) output.send([0xe0 | channel, 0, 64]);
          if (glides?.volume !== undefined) output.send([0xb0 | channel, MIDI_EXPRESSION_CC, 127]);
        }
      } catch { /* A removed port may no longer accept messages. */ }
    }
    this.channels.clear();
    this.configurations.clear();
    this.queuedConfigurations.clear();
    this.glideValues.clear();
  };

  ngOnDestroy(): void {
    globalThis.removeEventListener?.('pagehide', this.silence);
    this.access?.removeEventListener('statechange', this.refreshPorts);
    this.silence();
    void this.output()?.close().catch(() => {});
  }

  private readonly refreshPorts = (): void => {
    this.ports.set(Array.from(this.access?.outputs.values() ?? []).filter(port => port.state === 'connected'));
    const output = this.output();
    if (output && !this.outputs().includes(output)) {
      this.silence();
      this.output.set(null);
      this.message.set('MIDI port disconnected. Using the internal synth.');
    }
  };

  private send(data: number[], timestamp?: number): void {
    try {
      this.output()?.send(data, timestamp);
    } catch {
      this.silence();
      this.output.set(null);
      this.message.set('MIDI output failed. Using the internal synth.');
    }
  }
}
