import { computed, inject, Injectable, signal } from '@angular/core';
import { midiPanValue, midiScaledVelocity, midiVolumeValue } from './mix-values';
import type { CompositionTrack } from '../project/track.model';
import { ProjectService } from '../project/project.service';
import type { DrumSlots } from '../music/drum-instruments';
import { drumInstrumentLabel, mapDrumPitch, resolveDrumMapping } from '../music/drum-instruments';
import type { GlideLane } from '../music/phrase-glides';
import { MIDI_EXPRESSION_CC, pitchBendSensitivity } from '../music/midi-glides';
import { midiVoicingControls, type VoiceMode } from '../music/track-voicing';

interface ChannelConfiguration {
  readonly trackId: string;
  readonly program: number | null;
  readonly volume: number;
  readonly volumePercent: number;
  readonly pan: number;
  readonly explicitVoiceMode: boolean;
  readonly voiceMode: VoiceMode;
  readonly glideMs: number;
}

interface TimedMessage {
  timestamp: number;
  readonly release?: TimedMessage;
  readonly noteOff?: { readonly channel: number; readonly pitch: number };
  data: number[][];
}

// Chromium exposes send() without the optional native queue cancellation.
type OutputPort = MIDIOutput & { clear?: () => void };
const REOPEN_TIMEOUT_MS = 750;
const REOPEN_COOLDOWN_MS = 2000;
const DISPATCH_AHEAD_MS = 180;
const MAX_LATE_NOTE_GATE_MS = 35;
const CANCELLED_NOTE_GATE_MS = 5;
const NOTE_OFF_RECOVERY_MS = 1000;

interface QueuedNote {
  readonly channel: number;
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
    volume: midiVolumeValue(volume), volumePercent: volume, pan: midiPanValue(track.mix.panPercent),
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
  private readonly output = signal<OutputPort | null>(null);
  private readonly ports = signal<readonly MIDIOutput[]>([]);
  private readonly pending = signal(false);
  private readonly message = signal('');
  private readonly recovered = signal(0);
  private readonly channels = new Set<number>();
  private readonly glideValues = new Map<number, Partial<Record<GlideLane, number>>>();
  private readonly pitchBendRanges = new Map<number, number>();
  private readonly configurations = new Map<number, ChannelConfiguration>();
  private readonly queuedNotes = new Map<number, QueuedNote[]>();
  private readonly scheduledNotes = new Set<QueuedNote>();
  private readonly pendingMessages = new Set<TimedMessage>();
  private readonly lastNoteOn = new Map<string, number>();
  private pruneAfter = 0;
  private dispatchTimer?: ReturnType<typeof setTimeout>;
  private dispatchAt = Infinity;
  private submittedThrough = 0;
  private restartAfter = 0;
  private reopening?: { output: OutputPort };
  private retryAfter = 0;
  readonly selectedOutput = this.output.asReadonly();
  readonly recoveryVersion = this.recovered.asReadonly();
  resetDelaySeconds(): number { return Math.max(0, this.restartAfter - performance.now()) / 1000; }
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
      const previousDeadline = this.submittedThrough;
      this.submittedThrough = 0;
      this.restartAfter = 0;
      this.reopening = undefined;
      this.retryAfter = 0;
      this.output.set(next);
      if (previous) this.closePort(previous, previousDeadline);
    } catch {
      this.message.set('Could not open that MIDI port. Check its connection or try another port.');
    } finally {
      this.pending.set(false);
    }
  }

  /** Web MIDI timestamps use performance.now(), rather than AudioContext time. */
  schedule(track: CompositionTrack, pitch: number, velocity: number, start: number, duration: number, slots?: DrumSlots): void {
    const output = this.output();
    if (!output || this.reopening || velocity <= 0) return;
    if (!output.clear) start = Math.max(start, this.restartAfter);
    const end = start + duration * 1000;
    if (!Number.isFinite(end)) return;
    if (track.role === 'drums') pitch = mapDrumPitch(pitch, this.drumMapping(), slots, track.drumSlotPitch);
    const channel = track.midiChannel - 1;
    const now = performance.now();
    for (const scheduled of this.scheduledNotes) {
      if (scheduled.release.timestamp <= now) this.scheduledNotes.delete(scheduled);
    }
    this.pruneMessages(now);
    const current = this.currentConfiguration(channel, now);
    const notes = this.queuedNotes.get(channel) ?? [];
    const release: TimedMessage = { timestamp: end, data: [], noteOff: { channel, pitch } };
    const note: QueuedNote = {
      channel, attack: { timestamp: start, data: [], release },
      release,
      pitch, velocity, audible: true, configuration: channelConfiguration(track),
    };
    let index = notes.length;
    while (index > 0 && notes[index - 1].attack.timestamp > start) index--;
    const needsRefresh = index < notes.length;
    let previousIndex = index - 1;
    while (previousIndex >= 0 && !notes[previousIndex].attack.data.length) previousIndex--;
    const previous = notes[previousIndex];
    const configuration = this.prepareNote(channel, note, previous ? soundingConfiguration(previous.configuration) : current);
    if (note.attack.data.length) this.scheduledNotes.add(note);
    if (!output.clear || start > now) {
      notes.splice(index, 0, note);
      this.queuedNotes.set(channel, notes);
    } else if (note.attack.data.length) {
      this.configurations.set(channel, configuration);
    }
    if (note.attack.data.length) this.channels.add(channel);
    if (note.attack.data.length) this.lastNoteOn.set(`${channel}:${pitch}`, start);
    this.sendTimed(note.attack, now);
    this.sendTimed(note.release, now);
    if (needsRefresh && this.refreshNotes(channel, now)) this.resendPending(now);
  }

  scheduleGlide(channelNumber: number, lane: GlideLane, value: number, timestamp: number): void {
    if (!this.output() || this.reopening || !Number.isFinite(timestamp)) return;
    const channel = channelNumber - 1;
    const values = this.glideValues.get(channel) ?? {};
    const pitchRange = this.projects.project().pitchGlideRanges[channel];
    const bendRangeChanged = lane === 'pitch' && this.pitchBendRanges.get(channel) !== pitchRange;
    if (bendRangeChanged) {
      for (const [controller, setting] of pitchBendSensitivity(pitchRange)) this.send([0xb0 | channel, controller, setting], timestamp);
      this.pitchBendRanges.set(channel, pitchRange);
    }
    if (values[lane] === value && !bendRangeChanged) return;
    values[lane] = value;
    this.glideValues.set(channel, values);
    if (lane === 'pitch') {
      const unsigned = value + 8192;
      this.send([0xe0 | channel, unsigned & 127, unsigned >> 7], timestamp);
    } else this.send([0xb0 | channel, MIDI_EXPRESSION_CC, value], timestamp);
  }

  hold(track: CompositionTrack, pitch: number, velocity: number, slots?: DrumSlots): () => void {
    velocity = midiScaledVelocity(velocity, track.mix.volumePercent);
    if (velocity <= 0) return () => {};
    if (track.role === 'drums') pitch = mapDrumPitch(pitch, this.drumMapping(), slots, track.drumSlotPitch);
    const output = this.output(), channel = track.midiChannel - 1;
    const earliestRelease = output?.clear ? 0 : this.restartAfter;
    this.configure(track);
    this.send([0x90 | channel, pitch, velocity]);
    return () => {
      try { output?.send([0x80 | channel, pitch, 0], earliestRelease > performance.now() ? earliestRelease : undefined); }
      catch { /* Disconnected input preview output. */ }
    };
  }

  configure(track: CompositionTrack): void {
    if (!this.output() || this.reopening) return;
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
    const output = this.output();
    if (!output || this.reopening || !changes.length) return;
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
        if (!output.clear && !this.pendingMessages.has(note.attack)) continue;
        const change = tracks.get(note.configuration.trackId);
        if (!change) continue;
        if (change.volumePercent === undefined) note.configuration = channelConfiguration(change.track);
        else note.configuration = { ...note.configuration, volume: midiVolumeValue(change.volumePercent), volumePercent: change.volumePercent };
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
    const usesNativeQueue = !!this.output()?.clear;
    if (notes) {
      let due = 0;
      while (due < notes.length) {
        const attack = notes[due].attack;
        if (attack.timestamp > now || !usesNativeQueue && this.pendingMessages.has(attack)) break;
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
    const velocity = midiScaledVelocity(note.velocity, note.configuration.volumePercent);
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
    const usesNativeQueue = !!this.output()?.clear;
    let changed = false;
    for (const note of this.queuedNotes.get(channel) ?? []) {
      if (!usesNativeQueue && !this.pendingMessages.has(note.attack)) {
        if (note.attack.data.length) previous = soundingConfiguration(note.configuration);
        continue;
      }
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
    if (!this.output()?.clear || now < this.pruneAfter) return;
    this.pruneAfter = now + 50;
    for (const message of this.pendingMessages) {
      if (message.timestamp <= now && (!message.noteOff || now - message.timestamp > NOTE_OFF_RECOVERY_MS)) {
        this.pendingMessages.delete(message);
      }
    }
    for (const [key, timestamp] of this.lastNoteOn) {
      if (now - timestamp > NOTE_OFF_RECOVERY_MS * 2) this.lastNoteOn.delete(key);
    }
  }

  private sendTimed(message: TimedMessage, now: number): void {
    const output = this.output();
    if (!output || this.reopening) return;
    if (!output.clear) {
      if (message.timestamp <= now + DISPATCH_AHEAD_MS) this.submit(message);
      else {
        this.pendingMessages.add(message);
        this.armDispatch(message.timestamp - DISPATCH_AHEAD_MS, now);
      }
      return;
    }
    if (message.timestamp > now) this.pendingMessages.add(message);
    for (const data of message.data) this.transmit(data, message.timestamp);
  }

  private armDispatch(timestamp: number, now: number): void {
    if (timestamp >= this.dispatchAt) return;
    clearTimeout(this.dispatchTimer);
    this.dispatchAt = timestamp;
    this.dispatchTimer = setTimeout(() => {
      this.dispatchTimer = undefined;
      this.flushPending();
    }, Math.max(0, Math.ceil(timestamp - now)));
  }

  /** Hand off a short window to Web MIDI for precise delivery and ordering. */
  flushPending(): void {
    const output = this.output();
    if (!output || output.clear || this.reopening || !this.pendingMessages.size) return;
    const now = performance.now();
    if (now < this.dispatchAt) {
      const next = this.dispatchAt;
      this.dispatchAt = Infinity;
      this.armDispatch(next, now);
      return;
    }
    clearTimeout(this.dispatchTimer);
    this.dispatchTimer = undefined;
    this.dispatchAt = Infinity;
    const horizon = now + DISPATCH_AHEAD_MS;
    const due: TimedMessage[] = [];
    for (const message of this.pendingMessages) {
      if (message.timestamp <= horizon) due.push(message);
    }
    due.sort((left, right) => left.timestamp - right.timestamp);
    for (const message of due) {
      if (message.timestamp > horizon || !this.pendingMessages.delete(message)) continue;
      const release = message.release;
      if (release && message.data.length && release.timestamp <= now && release.timestamp > message.timestamp) {
        // A late dispatch must still give the receiver time to sound a short hit.
        release.timestamp = now + Math.min(release.timestamp - message.timestamp, MAX_LATE_NOTE_GATE_MS);
      }
      this.submit(message);
      if (this.reopening || this.output() !== output) return;
    }
    let next = Infinity;
    for (const message of this.pendingMessages) next = Math.min(next, message.timestamp);
    this.armDispatch(next - DISPATCH_AHEAD_MS, performance.now());
  }

  private submit(message: TimedMessage): void {
    if (!message.data.length) return;
    this.submittedThrough = Math.max(this.submittedThrough, message.timestamp);
    for (const packet of message.data) this.transmit(packet, message.timestamp);
  }

  private resendPending(now: number): void {
    const output = this.output();
    if (!output?.clear || this.reopening) return;
    // Web MIDI can only clear the port queue. Recompute the changed channels
    // and replay all still-pending packets, including unrelated note releases.
    try { output.clear(); }
    catch (error) { this.handleFailure(output, 'clear', error); return; }
    // A note-off whose timestamp just passed may still be waiting in the native
    // queue when clear() runs. Retain recent releases across pruning so they
    // can be replayed after clear(), which otherwise can leave a note held.
    const pending = [...this.pendingMessages].sort((left, right) => left.timestamp - right.timestamp);
    for (const message of pending) {
      if (!this.pendingMessages.delete(message)) continue;
      if (message.timestamp <= now && !message.noteOff) continue;
      if (message.noteOff && message.timestamp <= now) {
        const key = `${message.noteOff.channel}:${message.noteOff.pitch}`;
        const lastAttack = this.lastNoteOn.get(key) ?? -Infinity;
        if (lastAttack > message.timestamp && lastAttack <= now) continue;
      }
      const timestamp = message.timestamp <= now ? undefined : message.timestamp;
      for (const data of message.data) this.transmit(data, timestamp);
    }
  }

  readonly silence = (): void => {
    const output = this.output();
    const now = performance.now();
    const releases = output?.state === 'connected' && !this.reopening
      ? [...this.scheduledNotes].filter(note => note.attack.data.length && note.release.timestamp > now
        && (output.clear || !this.pendingMessages.has(note.attack)))
      : [];
    const reset = this.resetMessages();
    this.discardSchedule();
    if (output?.state === 'connected' && !this.reopening) {
      try { output.clear?.(); } catch { /* Still try to silence any sounding notes. */ }
      for (const note of releases) {
        const timestamp = output.clear || note.attack.timestamp <= now ? undefined
          : note.attack.timestamp + CANCELLED_NOTE_GATE_MS;
        if (timestamp !== undefined) this.submittedThrough = Math.max(this.submittedThrough, timestamp);
        this.transmit([0x80 | note.channel, note.pitch, 0], timestamp);
      }
      if (!output.clear) this.restartAfter = this.submittedThrough;
      this.sendReset(output, reset);
    } else if (output && !output.clear) {
      this.restartAfter = this.submittedThrough;
    }
  };

  private sendReset(output: OutputPort, reset: number[][]): void {
    const tail = !output.clear && this.submittedThrough > performance.now() ? this.submittedThrough : 0;
    for (const data of reset) {
      try { output.send(data); } catch { /* The output may no longer accept messages. */ }
    }
    // A port without clear() may still play packets already handed off.
    // Put the final reset behind them, before any replacement notes.
    if (tail) {
      for (const data of reset) {
        try { output.send(data, tail); } catch { /* Best effort on the old queue. */ }
      }
    }
  }

  private closePort(output: OutputPort, deadline: number): void {
    const delay = deadline - performance.now();
    if (delay > 0) {
      setTimeout(() => {
        if (this.output() !== output) void output.close().catch(() => {});
      }, Math.ceil(delay) + 1);
    } else void output.close().catch(() => {});
  }

  private resetMessages(): number[][] {
    const reset: number[][] = [];
    const now = performance.now();
    for (const channel of new Set([...this.channels, ...this.glideValues.keys()])) {
      if (this.channels.has(channel)) {
        reset.push([0xb0 | channel, 64, 0], [0xb0 | channel, 123, 0], [0xb0 | channel, 120, 0]);
      }
      const glides = this.glideValues.get(channel);
      const voicing = this.currentConfiguration(channel, now)?.voiceMode;
      const submittedMono = !this.output()?.clear && this.queuedNotes.get(channel)?.some(note =>
        note.attack.data.length && !this.pendingMessages.has(note.attack) && note.configuration.voiceMode !== 'poly');
      if (submittedMono || voicing && voicing !== 'poly') for (const [controller, value] of midiVoicingControls({})) {
        reset.push([0xb0 | channel, controller, value]);
      }
      if (glides?.pitch !== undefined) reset.push([0xe0 | channel, 0, 64]);
      if (glides?.volume !== undefined) reset.push([0xb0 | channel, MIDI_EXPRESSION_CC, 127]);
    }
    return reset;
  }

  private discardSchedule(): void {
    clearTimeout(this.dispatchTimer);
    this.dispatchTimer = undefined;
    this.dispatchAt = Infinity;
    this.pruneAfter = 0;
    this.channels.clear();
    this.configurations.clear();
    this.queuedNotes.clear();
    this.scheduledNotes.clear();
    this.pendingMessages.clear();
    this.lastNoteOn.clear();
    this.glideValues.clear();
    this.pitchBendRanges.clear();
  }

  ngOnDestroy(): void {
    globalThis.removeEventListener?.('pagehide', this.silence);
    this.access?.removeEventListener('statechange', this.refreshPorts);
    this.silence();
    this.reopening = undefined;
    void this.output()?.close().catch(() => {});
  }

  private readonly refreshPorts = (): void => {
    this.ports.set(Array.from(this.access?.outputs.values() ?? []).filter(port => port.state === 'connected'));
    const output = this.output();
    if (output && !this.outputs().includes(output)) this.dropOutput(output, 'MIDI port disconnected.');
  };

  private send(data: number[], timestamp?: number): void {
    const output = this.output();
    if (!output || this.reopening) return;
    const now = performance.now();
    if (timestamp !== undefined) {
      this.pruneMessages(now);
      if (!output.clear) timestamp = Math.max(timestamp, this.restartAfter);
      this.sendTimed({ data: [data], timestamp }, now);
    } else this.transmit(data, !output.clear && this.restartAfter > now ? this.restartAfter : undefined);
  }

  private transmit(data: number[], timestamp?: number): void {
    const output = this.output();
    if (!output || this.reopening) return;
    try {
      output.send(data, timestamp);
    } catch (error) {
      this.handleFailure(output, 'send', error);
    }
  }

  private handleFailure(output: OutputPort, operation: 'clear' | 'send', error: unknown): void {
    console.warn('MIDI output operation failed.', { operation, portId: output.id, state: output.state, connection: output.connection }, error);
    if (output.state !== 'connected') {
      this.refreshPorts();
      return;
    }
    if (operation === 'send' && error instanceof TypeError) {
      this.message.set('A MIDI message was rejected. The port is still selected.');
      return;
    }
    if (performance.now() < this.retryAfter || error instanceof DOMException && error.name === 'NotAllowedError') {
      this.dropOutput(output, 'MIDI output failed.');
      return;
    }
    const reset = this.resetMessages();
    this.discardSchedule();
    const attempt = { output };
    this.reopening = attempt;
    this.message.set('Recovering MIDI output…');
    void this.reopen(attempt, reset);
  }

  private async reopen(attempt: { output: OutputPort }, reset: number[][]): Promise<void> {
    const { output } = attempt;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const deadline = new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('MIDI port reopen timed out.')), REOPEN_TIMEOUT_MS);
      });
      const reconnect = async () => {
        await output.close();
        if (attempt === this.reopening) await output.open();
      };
      await Promise.race([reconnect(), deadline]);
      if (attempt !== this.reopening) return;
      if (output.state !== 'connected' || output.connection && output.connection !== 'open') {
        throw new Error('MIDI port did not reopen.');
      }
      output.clear?.();
      const tail = !output.clear && this.submittedThrough > performance.now() ? this.submittedThrough : 0;
      for (const data of reset) output.send(data);
      if (tail) for (const data of reset) output.send(data, tail);
      this.restartAfter = tail;
      this.retryAfter = performance.now() + REOPEN_COOLDOWN_MS;
      this.reopening = undefined;
      this.message.set('');
      this.recovered.update(version => version + 1);
    } catch (error) {
      if (attempt !== this.reopening) return;
      console.warn('MIDI output recovery failed.', { portId: output.id, state: output.state, connection: output.connection }, error);
      this.dropOutput(output, output.state === 'connected' ? 'MIDI output failed.' : 'MIDI port disconnected.');
    } finally {
      clearTimeout(timeout);
    }
  }

  private dropOutput(output: OutputPort, reason: string): void {
    this.silence();
    const deadline = this.submittedThrough;
    this.submittedThrough = 0;
    this.restartAfter = 0;
    this.reopening = undefined;
    this.message.set(`${reason} Using the internal synth.`);
    this.output.set(null);
    this.closePort(output, deadline);
  }
}
