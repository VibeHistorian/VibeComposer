import { computed, inject, Injectable, signal } from '@angular/core';
import { midiDrumVelocity, midiPanValue, midiVolumeValue } from './mix-values';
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
  readonly explicitVoiceMode: boolean;
  readonly voiceMode: VoiceMode;
  readonly glideMs: number;
}

interface TimedMessage {
  readonly timestamp: number;
  data: number[][];
}

interface QueuedNote {
  readonly attack: TimedMessage;
  readonly release: TimedMessage;
  readonly pitch: number;
  readonly velocity: number;
  audible: boolean;
  configuration: ChannelConfiguration;
}

function channelConfiguration(track: CompositionTrack, volume = track.mix.volumePercent): ChannelConfiguration {
  const voiceMode = track.role === 'drums' ? 'poly' : track.voiceMode ?? 'poly';
  return {
    trackId: track.id, program: track.role === 'drums' ? null : track.mix.program,
    volume: midiVolumeValue(volume), pan: midiPanValue(track.mix.panPercent),
    explicitVoiceMode: track.role !== 'drums' && track.voiceMode !== undefined,
    voiceMode, glideMs: voiceMode === 'poly' ? 0 : track.glideMs ?? 0,
  };
}

function configurationMessages(channel: number, next: ChannelConfiguration, previous?: ChannelConfiguration): number[][] {
  const { program, volume, pan, voiceMode, glideMs, explicitVoiceMode } = next;
  const messages: number[][] = [];
  const programChanged = previous?.program !== program;
  const cc = (controller: number, value: number) => messages.push([0xb0 | channel, controller, value]);
  if (program !== null && programChanged) messages.push([0xc0 | channel, program]);
  if (explicitVoiceMode || previous?.voiceMode && previous.voiceMode !== 'poly') {
    if (programChanged || previous?.voiceMode !== voiceMode || previous.glideMs !== glideMs) {
      const controls = midiVoicingControls(next);
      const modeChanged = !previous || programChanged || (previous.voiceMode === 'poly') !== (voiceMode === 'poly');
      for (const [controller, value] of modeChanged ? controls : controls.slice(1)) cc(controller, value);
    }
  }
  if (programChanged || previous?.volume !== volume) cc(7, volume);
  if (programChanged || previous?.pan !== pan) cc(10, pan);
  return messages;
}

function soundingConfiguration(configuration: ChannelConfiguration): ChannelConfiguration {
  // Percussion row levels travel in note velocity, leaving CC7 common to the kit.
  return configuration.program === null ? { ...configuration, volume: 127 } : configuration;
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
  private readonly queuedNotes = new Map<number, QueuedNote[]>();
  private readonly pendingMessages = new Set<TimedMessage>();
  private pruneAfter = 0;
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
    if (!this.output() || velocity <= 0) return;
    if (track.role === 'drums') pitch = mapDrumPitch(pitch, this.drumMapping(), slots, track.drumSlotPitch);
    const channel = track.midiChannel - 1;
    const now = performance.now();
    this.pruneMessages(now);
    const current = this.currentConfiguration(channel, now);
    const notes = this.queuedNotes.get(channel) ?? [];
    const note: QueuedNote = {
      attack: { timestamp: start, data: [] },
      release: { timestamp: start + duration * 1000, data: [] },
      pitch, velocity, audible: true, configuration: channelConfiguration(track),
    };
    let index = notes.length;
    while (index > 0 && notes[index - 1].attack.timestamp > start) index--;
    const needsRefresh = index < notes.length;
    let previousIndex = index - 1;
    while (previousIndex >= 0 && !notes[previousIndex].attack.data.length) previousIndex--;
    const previous = notes[previousIndex];
    const configuration = this.prepareNote(channel, note, previous ? soundingConfiguration(previous.configuration) : current);
    if (start > now) {
      notes.splice(index, 0, note);
      this.queuedNotes.set(channel, notes);
    } else if (note.attack.data.length) {
      this.configurations.set(channel, configuration);
    }
    if (note.attack.data.length) this.channels.add(channel);
    this.sendTimed(note.attack, now);
    this.sendTimed(note.release, now);
    if (needsRefresh && this.refreshNotes(channel, now)) this.resendPending(now);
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
    const configuration = channelConfiguration(track);
    if (track.role === 'drums') velocity = midiDrumVelocity(velocity, configuration.volume, 127);
    if (velocity <= 0) return () => {};
    if (track.role === 'drums') pitch = mapDrumPitch(pitch, this.drumMapping(), slots, track.drumSlotPitch);
    const output = this.output(), channel = track.midiChannel - 1;
    this.configure(track);
    this.send([0x90 | channel, pitch, velocity]);
    return () => { try { output?.send([0x80 | channel, pitch, 0]); } catch { /* Disconnected input preview output. */ } };
  }

  configure(track: CompositionTrack): void {
    if (!this.output()) return;
    const channel = track.midiChannel - 1;
    const now = performance.now();
    const previous = this.currentConfiguration(channel, now);
    const configuration = soundingConfiguration(channelConfiguration(track));
    this.configurations.set(channel, configuration);
    this.channels.add(channel);
    for (const data of configurationMessages(channel, configuration, previous)) this.send(data);
    if (this.refreshNotes(channel, now)) this.resendPending(now);
  }

  updateVolume(track: CompositionTrack, volumePercent: number): void {
    this.updateChannelMix([{ track, volumePercent }]);
  }

  updateChannelMix(changes: readonly { track: CompositionTrack; volumePercent?: number; audible?: boolean }[]): void {
    if (!this.output() || !changes.length) return;
    const channels = new Map<number, Map<string, typeof changes[number]>>();
    for (const change of changes) {
      const channel = change.track.midiChannel - 1;
      const tracks = channels.get(channel) ?? new Map();
      tracks.set(change.track.id, change);
      channels.set(channel, tracks);
    }
    const now = performance.now();
    let resend = false;
    const immediate: number[][] = [];
    for (const [channel, tracks] of channels) {
      let refresh = false;
      const current = this.currentConfiguration(channel, now);
      const owner = current && tracks.get(current.trackId);
      if (current && owner) {
        // A live mix edit can update the sounding owner's gain or pan. Program
        // and voice-mode edits take effect with the next attack.
        const volume = current.program === null ? 127
          : midiVolumeValue(owner.audible === false ? 0 : owner.volumePercent ?? owner.track.mix.volumePercent);
        const pan = owner.volumePercent === undefined ? midiPanValue(owner.track.mix.panPercent) : current.pan;
        if (volume !== current.volume || pan !== current.pan) {
          const next = { ...current, volume, pan };
          this.configurations.set(channel, next);
          immediate.push(...configurationMessages(channel, next, current));
          refresh = true;
        }
      }
      for (const note of this.queuedNotes.get(channel) ?? []) {
        const change = tracks.get(note.configuration.trackId);
        if (!change) continue;
        if (change.volumePercent === undefined) note.configuration = channelConfiguration(change.track);
        else note.configuration = { ...note.configuration, volume: midiVolumeValue(change.volumePercent) };
        note.audible = change.audible ?? note.audible;
        refresh = true;
      }
      if (refresh && this.refreshNotes(channel, now)) resend = true;
    }
    if (resend) this.resendPending(now);
    for (const data of immediate) this.send(data);
  }

  private currentConfiguration(channel: number, now: number): ChannelConfiguration | undefined {
    const notes = this.queuedNotes.get(channel);
    if (notes && notes[0].attack.timestamp <= now) {
      let due = 0;
      while (due < notes.length && notes[due].attack.timestamp <= now) {
        const note = notes[due++];
        if (note.attack.data.length) this.configurations.set(channel, soundingConfiguration(note.configuration));
      }
      notes.splice(0, due);
      if (!notes.length) this.queuedNotes.delete(channel);
    }
    return this.configurations.get(channel);
  }

  private prepareNote(channel: number, note: QueuedNote, previous: ChannelConfiguration | undefined): ChannelConfiguration {
    const configuration = soundingConfiguration(note.configuration);
    const velocity = configuration.program === null ? midiDrumVelocity(note.velocity, note.configuration.volume, 127) : note.velocity;
    if (!note.audible || velocity <= 0) {
      note.attack.data = [];
      note.release.data = [];
    } else {
      note.attack.data = configurationMessages(channel, configuration, previous);
      note.attack.data.push([0x90 | channel, note.pitch, velocity]);
      note.release.data = [[0x80 | channel, note.pitch, 0]];
    }
    return configuration;
  }

  private refreshNotes(channel: number, now: number): boolean {
    let previous = this.currentConfiguration(channel, now);
    let changed = false;
    for (const note of this.queuedNotes.get(channel) ?? []) {
      const before = note.attack.data;
      const configuration = this.prepareNote(channel, note, previous);
      if (note.attack.data.length) {
        previous = configuration;
        this.channels.add(channel);
      }
      if (before.length !== note.attack.data.length ||
        before.some((data, index) => data.some((byte, byteIndex) => byte !== note.attack.data[index][byteIndex]))) changed = true;
    }
    return changed;
  }

  private pruneMessages(now: number): void {
    if (now < this.pruneAfter) return;
    this.pruneAfter = now + 50;
    for (const message of this.pendingMessages) if (message.timestamp <= now) this.pendingMessages.delete(message);
  }

  private sendTimed(message: TimedMessage, now: number): void {
    if (!this.output()) return;
    if (message.timestamp > now) this.pendingMessages.add(message);
    for (const data of message.data) this.transmit(data, message.timestamp);
  }

  private resendPending(now: number): void {
    const output = this.output();
    if (!output) return;
    // Web MIDI can only clear the port queue. Recompute the changed channels
    // and replay all still-pending packets, including unrelated note releases.
    try { (output as MIDIOutput & { clear(): void }).clear(); }
    catch { this.outputFailed(); return; }
    for (const message of this.pendingMessages) {
      if (message.timestamp <= now) this.pendingMessages.delete(message);
      else for (const data of message.data) this.transmit(data, message.timestamp);
    }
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
    this.queuedNotes.clear();
    this.pendingMessages.clear();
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
    if (timestamp !== undefined) {
      const now = performance.now();
      this.pruneMessages(now);
      this.sendTimed({ data: [data], timestamp }, now);
    } else this.transmit(data);
  }

  private transmit(data: number[], timestamp?: number): void {
    try {
      this.output()?.send(data, timestamp);
    } catch {
      this.outputFailed();
    }
  }

  private outputFailed(): void {
    this.silence();
    this.output.set(null);
    this.message.set('MIDI output failed. Using the internal synth.');
  }
}
