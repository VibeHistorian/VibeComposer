import { protectedAudioOutput } from './output-limiter';
import { scheduleMetronomeClick } from './metronome-click';
import { resolvedDrumSlots } from '../project/project-drum-kit';
import { effect, inject, Injectable, signal, untracked } from '@angular/core';
import { withMasterVolume, mixEnabled, drumChannelPan, withDrumChannelPan } from './mix-values';
import { MidiOutputService } from './midi-output.service';
import type { ArrangedPart } from '../music/part-role';
import type { CompositionProject } from '../project/project.model';
import type { CompositionTrack } from '../project/track.model';
import type { PhraseNote } from '../music/phrase-note';
import { resolveProjectTimeline, withTimelineNotes, type ResolvedProjectTimeline } from '../music/project-timeline';
import { samePhraseInputs } from '../music/phrase-inputs';
import { mostIntenseSection } from '../music/arrangement-generator';
import type { InstrumentEngine, InstrumentVoice, InstrumentEngineKind } from './instrument-engine';
import { createInstrumentEngine } from './create-instrument-engine';
import { InstrumentSettingsService } from './instrument-settings.service';
import { beatToSeconds, secondsToBeat, type TempoPoint } from '../music/section-context';
import { GLIDE_LANES, glidesByChannel, withGlidePreview, type GlideReplacement, type PhraseGlides } from '../music/phrase-glides';
import { midiGlideEvents } from '../music/midi-glides';
import { createChannelGlideAudio, disposeChannelGlideAudio, scheduleGlideParam, type ChannelGlideAudio } from './channel-glide-audio';
import { planVoices, type VoiceNote } from '../music/track-voicing';
import { scheduleInstrumentNote, scheduleVoice } from './schedule-voice';
import { instrumentToneForBank } from './instrument-tone';
import { LiveTrackVoicing } from './live-track-voicing';

type PlaybackState = 'stopped' | 'playing' | 'paused';
interface MidiClock { readonly audioTime: number; readonly offsetMs: number; }
interface ScheduledNote extends VoiceNote { readonly trackId: string; readonly role: ArrangedPart; }
interface PartBus {
  readonly gain: GainNode;
  readonly pan: StereoPannerNode;
  track: CompositionTrack;
  audible: boolean;
}
export interface RecordingBackingContext { readonly project: CompositionProject; readonly startBeat: number; readonly tempoBpm?: number; readonly captureBeat?: () => number; readonly trackIds: readonly string[]; }
export interface RecordingBackingSession { readonly ready: Promise<void>; beat(): number; active(): boolean; stop(): void; }
export interface PlaybackRange { readonly startBeat: number; readonly endBeat: number; }
export interface HeldAudition { release(): void; cancel(): void; }
export interface PlaybackPhrasePreview extends PlaybackRange, GlideReplacement {
  readonly trackIds: readonly string[];
  readonly noteRange?: PlaybackRange & { readonly sectionId?: string };
  /** Absolute song beats and sounding pitches, matching the editor canvas. */
  readonly notes: readonly (PhraseNote & { readonly trackId: string })[];
}

const SCHEDULER_INTERVAL_MS = 25;
const SCHEDULE_AHEAD_SECONDS = 0.18;
const MAX_SCHEDULE_AHEAD_SECONDS = 1;
const LOOKAHEAD_RECOVERY_SECONDS = 5;
const SCHEDULER_DELAY_MESSAGE = 'Audio scheduling was delayed. Playback is recovering.';
const MIX_FADE_SECONDS = 0.012;
const AUDITION_SECONDS = 0.3;
const AUDITION_START_DELAY = 0.003;
const HELD_NOTE_SECONDS = 3600;

@Injectable({ providedIn: 'root' })
export class AudioPlaybackService {
  private readonly midi = inject(MidiOutputService);
  private readonly playbackState = signal<PlaybackState>('stopped');
  private readonly position = signal(0);
  private readonly duration = signal(0);
  private readonly timelineStart = signal(0);
  private readonly loopState = signal(true);
  private readonly liveState = signal(true);
  private readonly playbackError = signal('');

  readonly state = this.playbackState.asReadonly();
  readonly beat = this.position.asReadonly();
  readonly durationBeats = this.duration.asReadonly();
  private readonly scheduledTimeline = signal<ResolvedProjectTimeline | null>(null);
  readonly timeline = this.scheduledTimeline.asReadonly();
  readonly loopEnabled = this.loopState.asReadonly();
  readonly liveEnabled = this.liveState.asReadonly();
  readonly error = this.playbackError.asReadonly();

  private context?: AudioContext;
  private master?: GainNode;
  private masterVolumePercent = 100;
  private committedTrackVolumes = new Map<string, number>();
  private trackVolumeOverrides = new Map<string, number>();
  private pendingTrackVolumes?: Map<string, number>;
  private mixBus?: GainNode;
  private mixFadeInStart?: number;
  private synth?: InstrumentEngine;
  private startRequest = 0;
  private engineLoading?: Promise<void>;
  private engineKind?: InstrumentEngineKind;
  private engineNormalized = false;
  private readonly instruments = inject(InstrumentSettingsService);
  private scheduler?: ReturnType<typeof setInterval>;
  private schedulerWorker?: Worker;
  private clockMode: 'idle' | 'worker' | 'timer' = 'idle';
  private originTime = 0;
  private midiStartTime = 0;
  private lastScheduleTime = 0;
  private scheduleAheadSeconds = SCHEDULE_AHEAD_SECONDS;
  private lastDelayedTickTime = 0;
  private tempoMap: readonly TempoPoint[] = [{ beat: 0, seconds: 0, bpm: 120 }];
  private selectedLoopRange: PlaybackRange | null = null;
  private mixProject?: CompositionProject;
  private superSoloTrackId: string | null = null;
  private appliedSuperSoloTrackId: string | null = null;
  private midiDrumPan?: number;
  private scheduledProject?: CompositionProject;
  private recordingBacking: { range: PlaybackRange; tempoBpm: number; excluded: ReadonlySet<string>; offset: number; previousRange: PlaybackRange | null; previousLoop: boolean; stop(): void } | null = null;
  private phrasePreview: PlaybackPhrasePreview | null = null;
  private stopPassageAudition?: () => void;
  private previewDrumSlots?: { project: CompositionProject; preview: PlaybackPhrasePreview | null; slots: ReturnType<typeof resolvedDrumSlots> };
  private notes: ScheduledNote[] = [];
  private queuedNotes: ScheduledNote[] = [];
  private nextNote = 0;
  private cycle = 0;
  private scheduleSignature = '';
  private readonly buses = new Map<string, PartBus>();
  private readonly audibleMidiTracks = new Map<string, CompositionTrack>();
  private readonly programs = new Map<string, number>();
  private channelGlides: ReadonlyMap<number, PhraseGlides> = new Map();
  private glideAudio: ReadonlyMap<number, ChannelGlideAudio> = new Map();
  private glidesScheduledTo?: number;
  private readonly activeSources = new Map<InstrumentVoice, number>();
  private readonly liveVoicing = new Map<string, LiveTrackVoicing>();
  private scheduledNotes: { trackId: string; noteId: string; startTime: number; endTime: number }[] = [];
  private readonly foreground = () => {
    if (globalThis.document?.visibilityState !== 'hidden') this.tick();
  };
  private readonly contextChanged = () => this.tick();

  constructor() {
    globalThis.document?.addEventListener('visibilitychange', this.foreground);
    globalThis.addEventListener?.('focus', this.foreground);
    effect(() => {
      this.instruments.kind();
      untracked(() => {
        if (this.synth && this.engineKind !== this.instruments.kind()) {
          this.stop();
          this.disposeLiveVoicing();
          this.synth.dispose();
          this.synth = undefined;
          this.engineKind = undefined;
        }
      });
      this.midi.selectedOutput();
      this.midi.drumMapping();
      untracked(() => {
        this.stopPassageAudition?.();
        if (this.midi.selectedOutput()) this.disposeLiveVoicing();
        if (this.state() === 'playing' && !this.midi.selectedOutput() && !this.synth && this.mixProject) {
          const beat = this.currentSongBeat();
          this.clearScheduler();
          this.stopSources();
          void this.startPlayback(this.mixProject, beat, false);
        } else if (this.state() === 'playing' && this.mixProject) {
          const beat = this.currentSongBeat();
          this.notes = this.createSchedule(this.mixProject);
          this.scheduleSignature = this.signature(this.mixProject, this.notes, this.channelGlides);
          this.restartAt(beat);
        }
        else this.stopSources();
      });
    });
    effect(() => {
      if (!this.midi.recoveryVersion()) return;
      untracked(() => {
        if (this.state() === 'playing') this.restartAt(this.currentSongBeat());
      });
    });
    effect(() => {
      const normalize = this.instruments.normalization();
      untracked(() => {
        if (!this.synth || this.engineNormalized === normalize) return;
        if (!this.midi.selectedOutput()) this.stop();
      this.disposeLiveVoicing();
        this.synth.dispose();
        this.synth = undefined;
        this.engineKind = undefined;
      });
    });
  }

  ngOnDestroy(): void {
    globalThis.document?.removeEventListener('visibilitychange', this.foreground);
    globalThis.removeEventListener?.('focus', this.foreground);
    this.stop();
    this.disposeLiveVoicing();
    this.synth?.dispose();
    this.context?.removeEventListener('statechange', this.contextChanged);
    void this.context?.close().catch(() => {});
  }

  /** Return cancellation immediately, including when instrument preparation is still pending. */
  liveAudition(track: CompositionTrack, note: PhraseNote, project: CompositionProject): () => void {
    let cancelled = false, release: (() => void) | undefined;
    void (async () => {
      try {
        const context = this.getContext();
        if (context.state !== 'running') await context.resume();
        if (cancelled) return;
        if (this.midi.selectedOutput()) {
          if (note.velocity <= 0) return;
          const midiTrack = withDrumChannelPan(withMasterVolume(track, project.masterVolumePercent), drumChannelPan(project.tracks));
          release = this.midi.hold(midiTrack, note.midi, note.velocity,
            track.role === 'drums' ? this.drumSlotsFor(project, track.drumSlotPitch === undefined ? [note.midi] : []) : undefined);
          return;
        }
        await this.prepareInstrument(context);
        if (cancelled) return;
        const tone = instrumentToneForBank(track.instrumentTone, this.engineKind, project.soundbankName);
        if (track.voiceMode && track.voiceMode !== 'poly') {
          let voice = this.liveVoicing.get(track.id);
          if (!voice || voice.engine !== this.synth || voice.mode !== track.voiceMode || voice.program !== track.mix.program) {
            voice?.dispose();
            voice = new LiveTrackVoicing(this.synth!, track.voiceMode, track.mix.program);
            this.liveVoicing.set(track.id, voice);
          }
          release = voice.press(track, note, project.masterVolumePercent ?? 100, tone);
          return;
        }
        this.liveVoicing.get(track.id)?.dispose();
        this.liveVoicing.delete(track.id);
        const gain = context.createGain(), pan = context.createStereoPanner();
        gain.gain.value = 0.8 * track.mix.volumePercent / 100 * (project.masterVolumePercent ?? 100) / 100;
        pan.pan.value = track.mix.panPercent / 100;
        gain.connect(pan); pan.connect(protectedAudioOutput(context));
        const voices = scheduleInstrumentNote(this.synth!, gain, track.mix.program, track.role === 'drums', note.midi, note.velocity,
          context.currentTime + AUDITION_START_DELAY, HELD_NOTE_SECONDS, undefined, tone);
        let remaining = voices.length;
        const disconnect = () => { gain.disconnect(); pan.disconnect(); };
        for (const voice of voices) voice.onEnded(() => { voice.dispose(); if (--remaining === 0) disconnect(); });
        if (!remaining) disconnect();
        release = () => this.releaseAuditionVoices(voices, gain, context.currentTime, false);
      } catch (error) { this.playbackError.set(error instanceof Error ? error.message : 'Live note preview could not start.'); }
    })();
    return () => { if (cancelled) return; cancelled = true; release?.(); };
  }

  audition(track: CompositionTrack, notes: readonly PhraseNote[], project?: CompositionProject): Promise<void> {
    return this.playAudition(track, notes, project);
  }

  holdAudition(track: CompositionTrack, notes: readonly Pick<PhraseNote, 'midi' | 'velocity'>[], project: CompositionProject,
    { polyphonic = false }: { polyphonic?: boolean } = {}): HeldAudition {
    let released = false;
    let cancelled = false;
    let earliestRelease = 0;
    let stop: ((immediate: boolean) => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (immediate: boolean) => {
      clearTimeout(timer);
      const release = stop;
      stop = undefined;
      release?.(immediate);
    };
    const releaseAfterMinimum = () => {
      if (!stop) return;
      const remaining = earliestRelease - performance.now();
      if (remaining > 0) timer = setTimeout(() => finish(false), Math.ceil(remaining));
      else finish(false);
    };
    void this.playAudition(track, notes, project, {
      polyphonic,
      cancelled: () => cancelled,
      started: (release, startDelay) => {
        stop = release;
        earliestRelease = performance.now() + (AUDITION_SECONDS + startDelay) * 1000;
        if (released) releaseAfterMinimum();
      },
    });
    return {
      release: () => {
        if (released || cancelled) return;
        released = true;
        releaseAfterMinimum();
      },
      cancel: () => {
        cancelled = true;
        finish(true);
      },
    };
  }

  private releaseAuditionVoices(voices: readonly InstrumentVoice[], gain: GainNode, now: number, immediate: boolean): void {
    if (immediate || !voices.some(voice => voice.release)) gain.gain.setTargetAtTime(0, now, 0.005);
    for (const voice of voices) {
      try {
        if (voice.release) voice.release(now);
        else voice.stop(now + 0.025);
      } catch { /* The voice may have already ended. */ }
    }
  }

  private async playAudition(track: CompositionTrack, notes: readonly Pick<PhraseNote, 'midi' | 'velocity'>[], project?: CompositionProject, held?: {
    cancelled(): boolean;
    started(release: (immediate: boolean) => void, startDelay: number): void;
    polyphonic?: boolean;
  }): Promise<void> {
    if (!notes.length) return;
    try {
      const context = this.getContext();
      if (context.state !== 'running') await context.resume();
      if (held?.cancelled()) return;
      if (!this.midi.selectedOutput()) await this.prepareInstrument(context);
      if (held?.cancelled()) return;
      if (this.midi.selectedOutput()) {
        const audible = notes.filter(note => note.velocity > 0);
        if (!audible.length) return;
        const pitches = new Set<number>();
        const midiTrack = withDrumChannelPan(withMasterVolume(track, project?.masterVolumePercent), drumChannelPan(project?.tracks ?? [track]));
        const drumSlots = project && track.role === 'drums'
          ? this.drumSlotsFor(project, track.drumSlotPitch === undefined ? audible.map(note => note.midi) : []) : undefined;
        const releases: (() => void)[] = [];
        for (const note of audible) {
          if (pitches.has(note.midi)) continue;
          pitches.add(note.midi);
          if (held) releases.push(this.midi.hold(midiTrack, note.midi, note.velocity, drumSlots));
          else this.midi.schedule(midiTrack, note.midi, note.velocity, performance.now() + AUDITION_START_DELAY * 1000, AUDITION_SECONDS, drumSlots);
        }
        held?.started(() => { for (const release of releases) release(); }, 0);
        return;
      }
      const gain = context.createGain();
      const pan = context.createStereoPanner();
      gain.gain.value = 0.8 * track.mix.volumePercent / 100 * (project?.masterVolumePercent ?? 100) / 100;
      pan.pan.value = track.mix.panPercent / 100;
      gain.connect(pan);
      pan.connect(protectedAudioOutput(context));
      const pitches = new Set<number>();
      const tone = instrumentToneForBank(track.instrumentTone, this.engineKind, project?.soundbankName);
      const audible = track.voiceMode && track.voiceMode !== 'poly'
        && !held?.polyphonic
        ? [notes.reduce((highest, note) => note.midi >= highest.midi ? note : highest)] : notes;
      const voices = audible.filter(note => {
        if (pitches.has(note.midi)) return false;
        pitches.add(note.midi);
        return true;
      }).flatMap(note => scheduleInstrumentNote(this.synth!, gain, track.mix.program, track.role === 'drums',
        note.midi, note.velocity, context.currentTime + AUDITION_START_DELAY, held ? HELD_NOTE_SECONDS : AUDITION_SECONDS, undefined, tone));
      let remaining = voices.length;
      const disconnect = () => { gain.disconnect(); pan.disconnect(); };
      if (!remaining) disconnect();
      for (const voice of voices) {
        voice.onEnded(() => {
          voice.dispose();
          if (--remaining === 0) disconnect();
        });
      }
      if (voices.length) held?.started(immediate => this.releaseAuditionVoices(voices, gain, context.currentTime, immediate), AUDITION_START_DELAY);
    } catch (error: unknown) {
      this.playbackError.set(error instanceof Error ? error.message : 'Note preview could not start.');
    }
  }

  /** Play a pitched draft and its accompaniment on the same instrument, off the song timeline. */
  auditionPassage(track: CompositionTrack, notes: readonly PhraseNote[], tempoBpm: number,
    project: CompositionProject, ended: (error?: string) => void,
    { metronomeBeats = 0, onSoundingNote }: { metronomeBeats?: number; onSoundingNote?: (id: string | null) => void } = {}): () => void {
    this.stop();
    const queue = [...notes].sort((a, b) => a.startBeat - b.startBeat);
    const voices = new Set<InstrumentVoice>();
    let timer: ReturnType<typeof setInterval> | undefined;
    let destination: GainNode | undefined, pan: StereoPannerNode | undefined, metronome: GainNode | undefined;
    let usedMidi = false;
    let audible: { id: string; start: number; end: number }[] = [];
    let sounding: string | null = null;
    const finish = (error?: string) => {
      if (this.stopPassageAudition !== finish) return;
      this.stopPassageAudition = undefined;
      clearInterval(timer);
      if (usedMidi) this.midi.silence();
      destination?.disconnect();
      pan?.disconnect();
      metronome?.disconnect();
      for (const voice of voices) {
        try { voice.stop(); } catch { /* The voice has already ended. */ }
      }
      if (sounding !== null) onSoundingNote?.(null);
      ended(error);
    };
    const failed = (error: unknown) => finish(error instanceof Error ? error.message : 'Preview could not play.');
    this.stopPassageAudition = finish;
    void (async () => {
      const context = this.getContext();
      if (context.state !== 'running') await context.resume();
      if (context.state !== 'running') throw new Error('Audio is interrupted. Try playing the suggestion again.');
      const output = this.midi.selectedOutput();
      if (!output) await this.prepareInstrument(context);
      if (this.stopPassageAudition !== finish) return;
      usedMidi = !!output;
      // Always allow the simultaneous chord tones, including for a mono lead patch.
      const drums = track.role === 'drums';
      const previewTrack = withMasterVolume({ ...track, voiceMode: 'poly' }, project.masterVolumePercent);
      const drumSlots = output && drums
        ? this.drumSlotsFor(project, track.drumSlotPitch === undefined ? queue.map(note => note.midi) : []) : undefined;
      const tone = instrumentToneForBank(track.instrumentTone, this.engineKind, project.soundbankName);
      if (!output) {
        destination = context.createGain();
        pan = context.createStereoPanner();
        destination.gain.value = 0.8 * previewTrack.mix.volumePercent / 100;
        pan.pan.value = previewTrack.mix.panPercent / 100;
        destination.connect(pan);
        pan.connect(protectedAudioOutput(context));
      }
      if (metronomeBeats > 0) {
        metronome = context.createGain();
        metronome.gain.value = (project.masterVolumePercent ?? 100) / 100;
        metronome.connect(protectedAudioOutput(context));
      }
      const secondsPerBeat = 60 / tempoBpm;
      const origin = context.currentTime + Math.max(0.015, output ? this.midi.resetDelaySeconds() : 0)
        - Math.min(0, queue[0]?.startBeat ?? 0) * secondsPerBeat;
      const end = queue.reduce((latest, note) => Math.max(latest, note.startBeat + note.durationBeats), metronomeBeats);
      let next = 0, nextClick = 0;
      const tick = () => {
        try {
          if (context.state !== 'running') {
            finish('Audio is interrupted. Try playing the suggestion again.');
            return;
          }
          const now = context.currentTime;
          const midiOffset = performance.now() - now * 1000;
          while (metronome && nextClick < metronomeBeats && origin + nextClick * secondsPerBeat <= now + SCHEDULE_AHEAD_SECONDS) {
            const at = origin + nextClick * secondsPerBeat;
            if (at >= now) scheduleMetronomeClick(context, metronome, at, nextClick % 4 === 0);
            nextClick++;
          }
          while (next < queue.length && origin + queue[next].startBeat * secondsPerBeat <= now + SCHEDULE_AHEAD_SECONDS) {
            const note = queue[next++];
            const start = Math.max(now + 0.003, origin + note.startBeat * secondsPerBeat);
            const duration = origin + (note.startBeat + note.durationBeats) * secondsPerBeat - start;
            if (duration <= 0 || note.velocity <= 0) continue;
            if (onSoundingNote) audible.push({ id: note.id, start, end: start + duration });
            if (output) this.midi.schedule(previewTrack, note.midi, note.velocity, start * 1000 + midiOffset, duration, drumSlots);
            else for (const voice of scheduleInstrumentNote(this.synth!, destination!, track.mix.program,
              drums, note.midi, note.velocity, start, duration, undefined, tone)) {
              voices.add(voice);
              voice.onEnded(() => { voices.delete(voice); voice.dispose(); });
            }
          }
          if (onSoundingNote) {
            audible = audible.filter(note => now < note.end);
            const current = audible.find(note => now >= note.start)?.id ?? null;
            if (current !== sounding) {
              sounding = current;
              onSoundingNote(current);
            }
          }
          if (now >= origin + end * secondsPerBeat && !voices.size) finish();
        } catch (error) { failed(error); }
      };
      timer = setInterval(tick, SCHEDULER_INTERVAL_MS);
      tick();
    })().catch(failed);
    return () => finish();
  }

  /** Temporary transport loop excluding the edited tracks; never mutates the project. */
  beginRecordingBacking(context: RecordingBackingContext, beats: number): RecordingBackingSession {
    this.recordingBacking?.stop();
    this.pause();
    const session = { range: { startBeat: context.startBeat, endBeat: context.startBeat + beats }, tempoBpm: context.tempoBpm ?? context.project.tempoBpm,
      excluded: new Set(context.trackIds), offset: 0, previousRange: this.selectedLoopRange,
      previousLoop: this.loopEnabled(), stop: () => {
        if (this.recordingBacking !== session) return;
        const position = this.state() === 'playing' ? this.currentSongBeat() : this.beat();
        this.stop(); this.recordingBacking = null;
        this.selectedLoopRange = session.previousRange; this.loopState.set(session.previousLoop);
        const project = this.scheduledProject ?? context.project;
        this.notes = this.createSchedule(project); this.setTimelineBounds(project, this.notes);
        this.tempoMap = resolveProjectTimeline(project).tempoMap;
        this.position.set(Math.max(this.timelineStart(), Math.min(this.duration(), position)));
        this.playbackState.set('paused');
      } };
    this.recordingBacking = session; this.selectedLoopRange = session.range; this.loopState.set(true);
    const ready = this.start(context.project, () => context.startBeat + (context.captureBeat?.() ?? 0)).then(() => {
      if (this.recordingBacking === session && this.state() !== 'playing') throw new Error(this.error() || 'Backing playback could not start.');
    });
    return { ready, beat: () => session.offset + this.currentAbsoluteBeat() - session.range.startBeat,
      active: () => this.recordingBacking === session && this.state() === 'playing', stop: session.stop };
  }

  async toggle(project: CompositionProject): Promise<void> {
    if (this.state() === 'playing') {
      this.pause();
      return;
    }
    const resumeAt = this.state() === 'paused' || this.beat() < this.duration() ? this.beat() : 0;
    await this.start(project, this.state() === 'stopped' && resumeAt === 0 ? undefined : resumeAt);
  }

  start(project: CompositionProject, startBeat?: number | (() => number)): Promise<void> {
    return this.startPlayback(project, startBeat, true);
  }

  private async startPlayback(project: CompositionProject, startBeat: number | (() => number) | undefined, resetVolumes: boolean): Promise<void> {
    this.stopPassageAudition?.();
    const request = ++this.startRequest;
    // Keep the current mix active while preparing the new graph.
    this.pendingTrackVolumes = resetVolumes ? new Map() : undefined;
    this.playbackError.set('');
    try {
      if (resetVolumes) this.updateMasterVolume(project.masterVolumePercent ?? 100);
      const context = this.getContext();
      if (context.state !== 'running') await context.resume();
      if (context.state !== 'running') throw new Error('Audio is interrupted. Press Play to resume when audio is available.');
      if (!this.midi.selectedOutput()) await this.prepareInstrument(context);
      if (request !== this.startRequest) return;
      if (this.pendingTrackVolumes) this.trackVolumeOverrides = this.pendingTrackVolumes;
      this.pendingTrackVolumes = undefined;
      this.clearScheduler();
      this.stopSources();
      this.channelGlides = this.resolveChannelGlides(project);
      this.prepareMix(project, context);
      this.scheduleAheadSeconds = SCHEDULE_AHEAD_SECONDS;
      this.lastDelayedTickTime = context.currentTime;

      this.tempoMap = this.recordingBacking ? [{ beat: 0, bpm: this.recordingBacking.tempoBpm, seconds: 0 }] : resolveProjectTimeline(project).tempoMap;
      this.notes = this.createSchedule(project);
      this.setTimelineBounds(project, this.notes);
      this.scheduledProject = project;
      this.scheduleSignature = this.signature(project, this.notes, this.channelGlides);
      const safeStart = this.safeStartBeat((typeof startBeat === 'function' ? startBeat() : startBeat) ?? this.timelineStart());
      this.position.set(safeStart);
      this.setPlaybackOrigin(context.currentTime, safeStart);
      this.resetQueue(safeStart);
      this.playbackState.set('playing');
      this.scheduleAhead(clock => this.resumeSustainedNotes(safeStart, clock));
      this.startScheduler();
    } catch (error: unknown) {
      if (request !== this.startRequest) return;
      this.pendingTrackVolumes = undefined;
      this.clearScheduler();
      this.stopSources();
      this.playbackState.set('stopped');
      this.playbackError.set(error instanceof Error ? error.message : 'Audio playback could not start.');
      console.error('Audio playback could not start.', error);
    }
  }

  pause(): void {
    if (this.state() !== 'playing' || !this.context) return;
    this.position.set(this.currentSongBeat());
    this.clearScheduler();
    this.stopSources();
    this.playbackState.set('paused');
  }

  stop(): void {
    this.stopPassageAudition?.();
    this.startRequest++;
    this.pendingTrackVolumes = undefined;
    this.clearScheduler();
    this.stopSources();
    this.position.set(this.timelineStart());
    this.playbackState.set('stopped');
  }

  toggleLoop(): void {
    if (this.recordingBacking) return;
    const beat = this.state() === 'playing' ? this.currentSongBeat() : this.beat();
    const enabled = !this.loopEnabled();
    this.loopState.set(enabled);
    if (this.state() === 'playing') this.restartAt(this.safeStartBeat(beat));
  }

  /** Seek without starting audio; leaving the loop range disables looping. */
  seek(project: CompositionProject, targetBeat: number): void {
    if (!Number.isFinite(targetBeat)) return;
    const playing = this.state() === 'playing';
    if (!playing) this.setTimelineBounds(project, this.createSchedule(project));
    const beat = Math.min(this.duration(), Math.max(this.timelineStart(), targetBeat));
    const { startBeat, endBeat } = this.loopBounds();
    if (this.loopEnabled() && (beat < startBeat || beat >= endBeat)) this.loopState.set(false);
    if (playing) this.restartAt(beat);
    else this.position.set(beat);
  }

  setLoopRange(range: PlaybackRange | null): void {
    if (this.recordingBacking) { this.recordingBacking.previousRange = range; return; }
    if (range?.startBeat === this.selectedLoopRange?.startBeat && range?.endBeat === this.selectedLoopRange?.endBeat) return;
    const beat = this.state() === 'playing' ? this.currentSongBeat() : this.beat();
    this.selectedLoopRange = range;
    if (this.loopEnabled() && this.state() === 'playing') {
      this.restartAt(this.safeStartBeat(beat));
    }
  }

  toggleLive(): void {
    this.liveState.set(!this.liveEnabled());
  }

  /** Keep the transport state and load the new project at the target or loop origin. */
  restartAfterCompose(project: CompositionProject, targetBeat?: number): void {
    const startBeat = targetBeat ?? (this.loopEnabled() ? this.loopBounds().startBeat : 0);
    const range = this.loopBounds();
    if (targetBeat !== undefined && this.loopEnabled() && (startBeat < range.startBeat || startBeat >= range.endBeat)) this.loopState.set(false);
    if (this.state() === 'playing') void this.start(project, startBeat);
    else this.seek(project, startBeat);
  }

  /** Return the preview section so callers can synchronize the visible loop selection. */
  previewArrangement(project: CompositionProject): string | undefined {
    const target = mostIntenseSection(project);
    if (target && this.loopEnabled()) {
      this.selectedLoopRange = { startBeat: target.startBeat, endBeat: target.endBeat };
    }
    const startBeat = target?.startBeat ?? 0;
    if (this.state() === 'playing') void this.start(project, startBeat);
    else this.seek(project, startBeat);
    return target?.section.id;
  }

  /** Drafts affect playback only; cancelling or applying clears this temporary window. */
  setPhrasePreview(project: CompositionProject, preview: PlaybackPhrasePreview | null): void {
    if (this.phrasePreview === preview) return;
    try {
      const pitches = this.draftDrumPitches(project, preview);
      if (pitches.length) resolvedDrumSlots(project, pitches);
    } catch (error) {
      this.playbackError.set(error instanceof Error ? error.message : 'Cannot preview these drum sounds.');
      return;
    }
    this.phrasePreview = preview;
    this.reload(project, true);
  }

  /** Replace queued audio at the current musical position without pausing the transport. */
  reload(project: CompositionProject, phrasePreviewChanged = false): void {
    if ((!this.liveEnabled() && !phrasePreviewChanged) || this.state() !== 'playing' || !this.context) return;
    const previous = this.scheduledProject;
    if (!phrasePreviewChanged && previous && samePhraseInputs(previous, project)
      && JSON.stringify(previous.drumSlots) === JSON.stringify(project.drumSlots)
      && previous.tracks.every((track, index) => track.mix.program === project.tracks[index].mix.program)) {
      this.updateMix(project);
      return;
    }
    // Build first so generation time does not leave a gap in the old audio.
    const notes = this.createSchedule(project);
    const glides = this.resolveChannelGlides(project);
    const signature = this.signature(project, notes, glides);
    this.scheduledProject = project;
    this.updateMix(project);
    if (signature === this.scheduleSignature) return;

    const beat = this.currentSongBeat();
    this.setTimelineBounds(project, notes);
    const duration = this.duration();
    if (duration <= 0 || (!this.loopEnabled() && beat >= duration)) {
      this.stop();
      this.duration.set(duration);
      this.position.set(duration);
      return;
    }
    this.tempoMap = this.recordingBacking ? [{ beat: 0, bpm: this.recordingBacking.tempoBpm, seconds: 0 }] : resolveProjectTimeline(project).tempoMap;
    this.duration.set(duration);
    this.notes = notes;
    this.channelGlides = glides;
    this.scheduleSignature = signature;
    const start = this.timelineStart();
    this.restartAt(this.safeStartBeat(this.loopEnabled() ? start + (beat - start) % (duration - start) : beat));
  }

  updateMasterVolume(volume: number): void {
    if (volume === this.masterVolumePercent) return;
    this.masterVolumePercent = volume;
    if (this.context) this.master?.gain.setTargetAtTime(0.8 * volume / 100, this.context.currentTime, 0.02);
    if (this.midi.selectedOutput() && this.state() === 'playing' && this.mixProject) {
      const tracks = this.mixProject.tracks;
      const anySolo = tracks.some(track => track.mix.solo);
      this.midi.updateChannelMix(tracks.map(track => ({
        track, volumePercent: this.trackVolume(track) * volume / 100,
        audible: this.superSoloTrackId !== null ? track.id === this.superSoloTrackId : mixEnabled(track.mix, anySolo),
      })));
    }
  }

  /** Temporarily override the saved mix for live playback only. */
  setSuperSoloTrack(trackId: string | null): void {
    if (this.superSoloTrackId === trackId) return;
    this.superSoloTrackId = trackId;
    if (this.mixProject) this.updateMix(this.mixProject);
  }

  updateTrackVolume(trackId: string, volume: number): void {
    this.pendingTrackVolumes?.set(trackId, volume);
    if (volume === this.trackVolumeOverrides.get(trackId)) return;
    this.trackVolumeOverrides.set(trackId, volume);
    const bus = this.buses.get(trackId);
    if (!bus || !this.context || this.state() === 'stopped') return;
    if (this.midi.selectedOutput()) {
      this.midi.updateVolume(bus.track, bus.audible ? volume * this.masterVolumePercent / 100 : 0);
    } else {
      bus.gain.gain.setTargetAtTime(bus.audible ? volume / 100 : 0, this.context.currentTime, 0.02);
    }
  }

  /** Follow committed changes, including history, without resetting an unrelated knob preview. */
  syncTrackVolumes(tracks: readonly CompositionTrack[]): void {
    const volumes = new Map(tracks.map(track => [track.id, track.mix.volumePercent]));
    for (const [id, volume] of volumes) {
      if (volume !== this.committedTrackVolumes.get(id)) this.updateTrackVolume(id, volume);
    }
    for (const id of this.committedTrackVolumes.keys()) {
      if (!volumes.has(id)) {
        // A track can still be playing from the previous arrangement with LIVE off.
        if (!this.buses.has(id)) this.trackVolumeOverrides.delete(id);
        this.pendingTrackVolumes?.delete(id);
      }
    }
    this.committedTrackVolumes = volumes;
  }

  private trackVolume(track: CompositionTrack): number {
    return this.trackVolumeOverrides.get(track.id) ?? track.mix.volumePercent;
  }

  private midiTrack(track: CompositionTrack): CompositionTrack {
    const volumePercent = this.trackVolume(track) * this.masterVolumePercent / 100;
    return withDrumChannelPan(volumePercent === track.mix.volumePercent ? track : { ...track, mix: { ...track.mix, volumePercent } }, this.midiDrumPan);
  }

  private disposeLiveVoicing(): void {
    for (const voice of this.liveVoicing.values()) voice.dispose();
    this.liveVoicing.clear();
  }

  updateMix(project: CompositionProject): void {
    const previous = this.mixProject;
    const previousDrumPan = this.midiDrumPan;
    const previousSuperSoloTrackId = this.appliedSuperSoloTrackId;
    this.mixProject = project;
    this.midiDrumPan = drumChannelPan(project.tracks);
    if (!this.context || this.state() === 'stopped') return;
    const anySolo = project.tracks.some((track) => track.mix.solo);
    const now = this.context.currentTime;
    const external = this.midi.selectedOutput();
    const previousTracks = external ? new Map(previous?.tracks.map(track => [track.id, track])) : undefined;
    const previousSolo = previousTracks !== undefined && previous?.tracks.some(track => track.mix.solo) === true;
    const midiChanges: { track: CompositionTrack; audible: boolean }[] = [];
    this.audibleMidiTracks.clear();
    for (const track of project.tracks) {
      const settings = track.mix;
      this.programs.set(track.id, settings.program);
      const audible = this.superSoloTrackId !== null ? track.id === this.superSoloTrackId : mixEnabled(settings, anySolo);
      if (audible) this.audibleMidiTracks.set(track.id, track);
      if (previousTracks) {
        const before = previousTracks.get(track.id);
        const pan = track.role === 'drums' ? this.midiDrumPan : settings.panPercent;
        const beforePan = before?.role === 'drums' ? previousDrumPan : before?.mix.panPercent;
        if (!before || before.midiChannel !== track.midiChannel || before.mix.program !== settings.program
          || before.mix.volumePercent !== settings.volumePercent || beforePan !== pan
          || (previousSuperSoloTrackId !== null ? before.id === previousSuperSoloTrackId : mixEnabled(before.mix, previousSolo)) !== audible
          || before.voiceMode !== track.voiceMode || before.glideMs !== track.glideMs) {
          midiChanges.push({ track: this.midiTrack(track), audible });
        }
      }
      const bus = this.buses.get(track.id);
      if (!bus) continue;
      bus.track = track;
      bus.audible = audible;
      bus.gain.gain.setTargetAtTime(audible ? this.trackVolume(track) / 100 : 0, now, 0.02);
      bus.pan.pan.setTargetAtTime(settings.panPercent / 100, now, 0.02);
    }
    this.appliedSuperSoloTrackId = this.superSoloTrackId;
    if (midiChanges.length) this.midi.updateChannelMix(midiChanges);
  }

  private async prepareInstrument(context: AudioContext): Promise<void> {
    const kind = this.instruments.kind();
    const normalize = this.instruments.normalization();
    if (this.synth && this.engineKind === kind && this.engineNormalized === normalize) return;
    if (this.engineLoading) await this.engineLoading;
    if (this.synth && this.engineKind === kind && this.engineNormalized === normalize) return;
    this.engineLoading = (async () => {
      const engine = await createInstrumentEngine(context, kind, this.instruments.selectedBank(), normalize);
      if (kind !== this.instruments.kind() || normalize !== this.instruments.normalization()) {
        engine.dispose(); throw new Error('Instrument settings changed while loading.');
      }
      this.stopSources();
      this.synth?.dispose();
      this.synth = engine;
      this.engineKind = kind;
      this.engineNormalized = normalize;
    })();
    try { await this.engineLoading; } finally { this.engineLoading = undefined; }
  }

  private getContext(): AudioContext {
    if (this.context) return this.context;
    if (!globalThis.AudioContext) {
      throw new Error('This browser does not support Web Audio playback.');
    }
    this.context = new AudioContext();
    this.context.addEventListener('statechange', this.contextChanged);
    return this.context;
  }

  private startScheduler(): void {
    // Cover the time between starting audio and receiving the worker's first tick.
    this.clockMode = 'timer';
    this.scheduler = setInterval(() => this.tick(), SCHEDULER_INTERVAL_MS);
    if (!globalThis.Worker) return;
    const worker = new Worker(new URL('audio-playback-clock.js', document.baseURI));
    this.schedulerWorker = worker;
    worker.onmessage = () => {
      if (this.schedulerWorker !== worker) return;
      if (this.scheduler !== undefined) {
        clearInterval(this.scheduler);
        this.scheduler = undefined;
        this.clockMode = 'worker';
      }
      this.tick();
      if (this.schedulerWorker === worker) worker.postMessage('ack');
    };
    worker.onerror = () => {
      if (this.schedulerWorker !== worker) return;
      this.pause();
      this.playbackError.set('The audio clock failed. Press Play to retry.');
      console.error('Audio clock failed.', this.playbackDiagnostics());
    };
    worker.postMessage({ type: 'start', intervalMs: SCHEDULER_INTERVAL_MS });
  }

  private prepareMix(project: CompositionProject, context: AudioContext, crossfade = false): void {
    this.mixProject = project;
    this.midiDrumPan = drumChannelPan(project.tracks);
    this.audibleMidiTracks.clear();
    this.programs.clear();
    if (!this.master) {
      this.master = context.createGain();
      this.master.gain.value = 0.8 * this.masterVolumePercent / 100;
      this.master.connect(protectedAudioOutput(context));
    }
    // Reload fades and user level changes have independent automation.
    this.mixBus = context.createGain();
    this.mixBus.gain.value = crossfade ? 0 : 1;
    if (crossfade) {
      const now = context.currentTime;
      this.mixFadeInStart = now;
      this.mixBus.gain.setValueAtTime(0, now);
      this.mixBus.gain.linearRampToValueAtTime(1, now + MIX_FADE_SECONDS);
    }
    this.mixBus.connect(this.master);
    const midiOutput = this.midi.selectedOutput();
    this.glideAudio = midiOutput ? new Map() : createChannelGlideAudio(context, this.mixBus, this.channelGlides);
    const anySolo = project.tracks.some((track) => track.mix.solo);

    for (const track of project.tracks) {
      const settings = track.mix;
      this.programs.set(track.id, settings.program);
      const audible = mixEnabled(settings, anySolo);
      if (audible) this.audibleMidiTracks.set(track.id, track);
      const gain = context.createGain();
      gain.gain.value = audible ? this.trackVolume(track) / 100 : 0;
      const pan = context.createStereoPanner();
      pan.pan.value = settings.panPercent / 100;
      gain.connect(pan);
      pan.connect(this.glideAudio.get(track.midiChannel)?.volume ?? this.mixBus);
      this.buses.set(track.id, { gain, pan, track, audible });
    }
  }

  private setTimelineBounds(project: CompositionProject, notes: readonly ScheduledNote[]): void {
    const base = resolveProjectTimeline(project);
    let timeline = base;
    if (this.phrasePreview) {
      const notesByTrack: Record<string, ScheduledNote[]> = Object.fromEntries(project.tracks.map(track => [track.id, []]));
      for (const note of notes) notesByTrack[note.trackId].push(note);
      timeline = withTimelineNotes(base, notesByTrack, withGlidePreview(base.glidesByTrack, this.phrasePreview));
    }
    this.scheduledTimeline.set(timeline);
    const bounds = timeline.soundingBounds;
    this.timelineStart.set(bounds.startBeat);
    this.duration.set(bounds.endBeat);
  }

  private createSchedule(project: CompositionProject): ScheduledNote[] {
    const preview = this.phrasePreview;
    const range = preview?.noteRange ?? preview;
    const timeline = resolveProjectTimeline(project);
    const backingTempo = this.recordingBacking?.tempoBpm;
    return project.tracks.flatMap((track) => {
      if (this.recordingBacking?.excluded.has(track.id)) return [];
      const notes = timeline.notesByTrack[track.id];
      const audible = range && preview?.trackIds.includes(track.id)
        ? [...notes.filter(note => note.startBeat < range.startBeat || note.startBeat >= range.endBeat
          || preview.noteRange?.sectionId !== undefined && note.sectionId !== preview.noteRange.sectionId),
          ...preview.notes.filter(note => note.trackId === track.id)] : notes;
      const constrained = track.voiceMode && track.voiceMode !== 'poly' && !this.midi.selectedOutput();
      const planned = constrained ? planVoices(audible, track, backingTempo !== undefined
        ? beat => beat * 60 / backingTempo : timeline.beatToSeconds) : audible;
      return planned.map(note => ({ ...note, trackId: track.id, role: track.role }));
    })
      .sort((left, right) => left.startBeat - right.startBeat || left.midi - right.midi);
  }

  private resolveChannelGlides(project: CompositionProject): ReadonlyMap<number, PhraseGlides> {
    const tracks = project.tracks.filter(track => !this.recordingBacking?.excluded.has(track.id));
    return glidesByChannel(tracks, withGlidePreview(resolveProjectTimeline(project).glidesByTrack, this.phrasePreview));
  }

  private signature(project: CompositionProject, notes: readonly ScheduledNote[], glides: ReadonlyMap<number, PhraseGlides>): string {
    // Compare audible events, ignoring labels and note IDs; mix controls already update their buses.
    return JSON.stringify([
      project.tempoBpm,
      project.drumSlots,
      project.pitchGlideRanges,
      resolveProjectTimeline(project).tempoMap,
      resolveProjectTimeline(project).arrangementBounds.endBeat,
      project.tracks.map((track) => [track.id, track.role, track.mix.program, track.midiChannel, track.voiceMode, track.glideMs,
        track.role === 'drums' ? track.drumSlotPitch : undefined]),
      notes.map((note) => [note.trackId, note.role, note.startBeat, note.durationBeats, note.midi, note.velocity, note.pitchChanges, note.cutBeat]),
      [...glides],
    ]);
  }

  private resumeSustainedNotes(beat: number, clock?: MidiClock, absoluteBeat = beat, missingOnly = false): void {
    const { endBeat } = this.loopBounds();
    for (const note of this.queuedNotes) {
      if (note.role === 'drums' && !note.pitchChanges) continue;
      const noteEnd = this.loopEnabled() ? Math.min(endBeat, note.startBeat + note.durationBeats)
        : note.startBeat + note.durationBeats;
      const remaining = noteEnd - beat;
      if (note.startBeat < beat && remaining > 0) {
        if (missingOnly && this.scheduledNotes.some(voice => voice.trackId === note.trackId
          && voice.noteId === note.id && voice.startTime <= this.context!.currentTime && voice.endTime > this.context!.currentTime)) continue;
        this.scheduleNote({ ...note, startBeat: beat, durationBeats: remaining }, absoluteBeat, clock);
      }
    }
  }

  private tick(): void {
    if (!this.context || this.state() !== 'playing') return;
    try {
      if (this.context.state !== 'running') {
        throw new Error('Audio was interrupted. Press Play to resume when audio is available.');
      }
      this.advancePlayback();
    } catch (error: unknown) {
      this.pause();
      this.playbackError.set(error instanceof Error ? error.message : 'Audio playback was interrupted. Press Play to retry.');
      console.error('Audio playback interrupted.', this.playbackDiagnostics(), error);
    }
  }

  private advancePlayback(): void {
    this.scheduledNotes = this.scheduledNotes.filter(note => note.endTime > this.context!.currentTime);
    const absoluteBeat = this.currentAbsoluteBeat();
    const stopAt = this.loopEnabled() ? Number.POSITIVE_INFINITY : this.duration();
    if (absoluteBeat >= stopAt) {
      this.clearScheduler();
      this.stopSources();
      this.position.set(this.duration());
      this.playbackState.set('stopped');
      return;
    }
    // Keep scheduling in hidden tabs without publishing visual playhead updates.
    if (globalThis.document?.visibilityState !== 'hidden') this.position.set(this.currentSongBeat());
    // Catch up without stopping existing voices.
    const schedulerGap = this.context!.currentTime - this.lastScheduleTime;
    if (schedulerGap > this.scheduleAheadSeconds) {
      const previousLookaheadSeconds = this.scheduleAheadSeconds;
      // Limit future voice allocation even after a long stall.
      this.scheduleAheadSeconds = Math.min(MAX_SCHEDULE_AHEAD_SECONDS, Math.max(this.scheduleAheadSeconds, schedulerGap * 2));
      this.lastDelayedTickTime = this.context!.currentTime;
      this.playbackError.set(SCHEDULER_DELAY_MESSAGE);
      this.catchUpSchedule(absoluteBeat);
      console.warn('Audio scheduler underrun.', { ...this.playbackDiagnostics(), schedulerGap, previousLookaheadSeconds });
    } else {
      if (schedulerGap > SCHEDULE_AHEAD_SECONDS) this.lastDelayedTickTime = this.context!.currentTime;
      else if (this.context!.currentTime - this.lastDelayedTickTime >= LOOKAHEAD_RECOVERY_SECONDS) {
        // After five healthy seconds, return gradually to the normal horizon.
        // Previously queued notes drain naturally; shrinking never cancels them.
        this.scheduleAheadSeconds = Math.max(SCHEDULE_AHEAD_SECONDS, this.scheduleAheadSeconds - schedulerGap * 0.2);
        if (this.error() === SCHEDULER_DELAY_MESSAGE) this.playbackError.set('');
      }
      this.scheduleAhead();
    }
  }

  private catchUpSchedule(absoluteBeat: number): void {
    const { startBeat, endBeat } = this.loopBounds();
    const length = endBeat - startBeat;
    const cycle = this.loopEnabled() && length > 0 ? Math.max(0, Math.floor((absoluteBeat - startBeat) / length)) : 0;
    const beat = absoluteBeat - cycle * length;
    this.resetQueue(beat);
    this.cycle = cycle;
    this.scheduleAhead(clock => this.resumeSustainedNotes(beat, clock, absoluteBeat, true));
  }

  private scheduleAhead(beforeNotes?: (clock?: MidiClock) => void): void {
    if (!this.context || !this.master || this.duration() <= 0) return;
    this.lastScheduleTime = this.context.currentTime;
    const clock = this.midi.selectedOutput()
      ? { audioTime: this.lastScheduleTime, offsetMs: performance.now() - this.lastScheduleTime * 1000 } : undefined;
    if (clock) this.midi.flushPending();
    const currentBeat = this.currentAbsoluteBeat();
    const currentSeconds = this.absoluteSeconds(currentBeat);
    const horizonSeconds = currentSeconds + this.scheduleAheadSeconds;
    this.scheduleGlides(currentSeconds, horizonSeconds, clock);
    beforeNotes?.(clock);
    const { startBeat, endBeat } = this.loopBounds();
    const cycleBeats = endBeat - startBeat;
    let scheduled = 0;
    while (scheduled < 5000) {
      if (this.nextNote >= this.queuedNotes.length) {
        if (!this.loopEnabled() || this.queuedNotes.length === 0) return;
        this.cycle++;
        this.nextNote = 0;
      }
      const note = this.queuedNotes[this.nextNote];
      const absoluteStartBeat = note.startBeat + this.cycle * cycleBeats;
      if (this.absoluteSeconds(absoluteStartBeat) > horizonSeconds) return;
      this.nextNote++;
      scheduled++;
      if (absoluteStartBeat < currentBeat - 0.04) continue;
      this.scheduleNote(this.loopEnabled()
        ? { ...note, durationBeats: Math.min(note.durationBeats, endBeat - note.startBeat) } : note, absoluteStartBeat, clock);
    }
  }

  /** Schedule controllers independently of note onsets, including silent gaps and loop wraps. */
  private scheduleGlides(current: number, horizon: number, clock?: MidiClock): void {
    if (!this.context || !this.channelGlides.size) return;
    const tempo = this.tempoMap;
    const secondsAt = (beat: number) => beatToSeconds(tempo, beat);
    const beatAt = (seconds: number) => secondsToBeat(tempo, seconds);
    const { startBeat, endBeat } = this.loopBounds();
    const loopStart = secondsAt(startBeat), loopEnd = secondsAt(endBeat), length = loopEnd - loopStart;
    const loop = this.loopEnabled() && length > 0;
    if (!loop) horizon = Math.min(horizon, secondsAt(this.duration()));
    let from = Math.max(current, this.glidesScheduledTo ?? current);
    let cycle = loop ? Math.max(0, Math.floor((from - loopStart) / length)) : 0;
    while (from < horizon) {
      const shift = loop ? cycle++ * length : 0;
      const to = loop ? Math.min(horizon, loopEnd + shift) : horizon;
      if (to <= from) continue;
      const start = loop ? Math.max(startBeat, beatAt(from - shift)) : beatAt(from);
      const end = loop ? Math.min(endBeat, beatAt(to - shift)) : beatAt(to);
      const offset = this.originTime + shift;
      for (const [channel, curves] of this.channelGlides) {
        const audio = this.glideAudio.get(channel);
        for (const lane of GLIDE_LANES) {
          const segments = curves[lane];
          if (!segments.length) continue;
          if (clock) {
            midiGlideEvents(lane, segments, start, end, secondsAt, beatAt, (time, value) =>
              this.midi.scheduleGlide(channel, lane, value, clock.offsetMs + (time + offset) * 1000),
            this.mixProject?.pitchGlideRanges[channel - 1]);
          } else {
            const param = lane === 'pitch' ? audio?.pitch?.offset : audio?.volume?.gain;
            if (param) scheduleGlideParam(param, lane, segments, start, end, tempo, offset);
          }
        }
      }
      from = to;
    }
    this.glidesScheduledTo = from;
  }

  private scheduleNote(note: ScheduledNote, absoluteBeat: number, clock?: MidiClock): void {
    if (!this.context) return;
    const context = this.context;
    const bus = this.buses.get(note.trackId);
    if (!bus) return;
    const external = this.midi.selectedOutput();
    if (external && note.velocity <= 0) return;
    const startTime = Math.max((clock?.audioTime ?? context.currentTime) + 0.003, this.originTime + this.absoluteSeconds(absoluteBeat));
    const duration = Math.max(note.pitchChanges ? 0 : 0.035, this.absoluteSeconds(absoluteBeat + note.durationBeats) - this.absoluteSeconds(absoluteBeat));
    if (external) {
      const project = this.mixProject;
      const track = this.audibleMidiTracks.get(note.trackId);
      if (track && project) {
        const offsetMs = clock?.offsetMs ?? performance.now() - context.currentTime * 1000;
        this.midi.schedule(this.midiTrack(track), note.midi, note.velocity, offsetMs + startTime * 1000, duration,
          track.role === 'drums' ? this.drumSlotsFor(project) : undefined);
        this.scheduledNotes.push({ trackId: note.trackId, noteId: note.id, startTime, endTime: startTime + duration });
      }
      return;
    }
    if (!this.synth) return;
    const songTime = beatToSeconds(this.tempoMap, note.startBeat);
    const cutBeat = Math.min(note.cutBeat ?? Infinity, this.loopEnabled() ? this.loopBounds().endBeat : Infinity);
    const cutTime = Number.isFinite(cutBeat) ? startTime + beatToSeconds(this.tempoMap, cutBeat) - songTime : Infinity;
    const voices = scheduleVoice(this.synth, bus.gain, this.programs.get(note.trackId) ?? 0,
      note.role === 'drums', note, startTime, duration, songTime, cutTime, this.glideAudio.get(bus.track.midiChannel)?.pitch,
      instrumentToneForBank(bus.track.instrumentTone, this.engineKind, this.mixProject?.soundbankName));
    if (voices.length) this.scheduledNotes.push({ trackId: note.trackId, noteId: note.id, startTime, endTime: startTime + duration });
    for (const voice of voices) {
      this.activeSources.set(voice, startTime);
      voice.onEnded(() => {
        this.activeSources.delete(voice);
        voice.dispose();
      });
    }
  }

  private drumSlotsFor(project: CompositionProject, extraPitches: readonly number[] = []): ReturnType<typeof resolvedDrumSlots> {
    const cached = this.previewDrumSlots;
    if (cached?.project === project && cached.preview === this.phrasePreview
      && extraPitches.every(pitch => cached.slots[pitch] !== undefined)) return cached.slots;
    const pitches = this.draftDrumPitches(project, this.phrasePreview);
    const slots = resolvedDrumSlots(project, [...pitches, ...extraPitches]);
    this.previewDrumSlots = { project, preview: this.phrasePreview, slots };
    return slots;
  }

  private draftDrumPitches(project: CompositionProject, preview: PlaybackPhrasePreview | null): number[] {
    const drumIds = new Set(project.tracks.filter(track => track.role === 'drums' && track.drumSlotPitch === undefined).map(track => track.id));
    return preview?.notes.filter(note => drumIds.has(note.trackId)).map(note => note.midi) ?? [];
  }

  private playbackDiagnostics(): object {
    const range = this.loopBounds();
    const next = this.queuedNotes[this.nextNote];
    const nextAbsoluteBeat = next ? next.startBeat + this.cycle * (range.endBeat - range.startBeat) : null;
    return { contextState: this.context?.state, audioTime: this.context?.currentTime,
      beat: this.state() === 'playing' ? this.currentSongBeat() : this.beat(), engine: this.engineKind, midiOutput: this.midi.selectedOutput()?.id ?? null,
      absoluteBeat: this.currentAbsoluteBeat(), loopRange: range, nextNoteBeat: next?.startBeat ?? null,
      secondsUntilNextNote: nextAbsoluteBeat === null ? null
        : this.originTime + this.absoluteSeconds(nextAbsoluteBeat) - (this.context?.currentTime ?? 0),
      nextNote: this.nextNote, queuedNotes: this.queuedNotes.length, cycle: this.cycle,
      activeVoices: this.activeSources.size, lookaheadSeconds: this.scheduleAheadSeconds,
      clockMode: this.clockMode,
      visibility: globalThis.document?.visibilityState ?? 'unknown' };
  }

  private currentAbsoluteBeat(): number {
    if (!this.context) return 0;
    const seconds = Math.max(this.context.currentTime, this.midiStartTime) - this.originTime;
    const { startBeat, endBeat } = this.loopBounds();
    const endSeconds = beatToSeconds(this.tempoMap, endBeat);
    if (!this.loopEnabled() || seconds < endSeconds) return secondsToBeat(this.tempoMap, seconds);
    const startSeconds = beatToSeconds(this.tempoMap, startBeat), length = endSeconds - startSeconds;
    const offset = seconds - startSeconds;
    const cycles = Math.floor(offset / length);
    return cycles * (endBeat - startBeat) + secondsToBeat(this.tempoMap, startSeconds + (offset - cycles * length));
  }

  private absoluteSeconds(beat: number): number {
    const { startBeat, endBeat } = this.loopBounds();
    if (!this.loopEnabled() || beat < endBeat) return beatToSeconds(this.tempoMap, beat);
    const length = endBeat - startBeat, cycles = Math.floor((beat - startBeat) / length);
    const startSeconds = beatToSeconds(this.tempoMap, startBeat);
    const cycleSeconds = beatToSeconds(this.tempoMap, endBeat) - startSeconds;
    // Use the same quotient to obtain the remainder. Floating-point division
    // can round to an integer while `%` still returns almost a full loop,
    // otherwise delaying a boundary note by an entire cycle (e.g. 3 * 89.033).
    return cycles * cycleSeconds + beatToSeconds(this.tempoMap, startBeat + (beat - startBeat - cycles * length));
  }

  private loopBounds(): PlaybackRange {
    if (this.recordingBacking) return this.recordingBacking.range;
    const duration = this.duration();
    const startBeat = Math.max(this.timelineStart(), this.selectedLoopRange?.startBeat ?? this.timelineStart());
    const endBeat = Math.min(duration, this.selectedLoopRange?.endBeat ?? duration);
    return endBeat > startBeat ? { startBeat, endBeat } : { startBeat: this.timelineStart(), endBeat: duration };
  }

  private currentSongBeat(): number {
    const beat = this.currentAbsoluteBeat();
    const { startBeat, endBeat } = this.loopBounds();
    if (this.loopEnabled() && endBeat > startBeat && beat >= endBeat) {
      const length = endBeat - startBeat, cycles = Math.floor((beat - startBeat) / length);
      return startBeat + (beat - startBeat - cycles * length);
    }
    return Math.min(beat, this.duration());
  }

  private safeStartBeat(beat: number): number {
    if (this.loopEnabled()) {
      const { startBeat, endBeat } = this.loopBounds();
      return beat >= startBeat && beat < endBeat ? beat : startBeat;
    }
    return beat >= this.duration() ? this.timelineStart() : Math.max(this.timelineStart(), beat);
  }

  private resetQueue(beat: number): void {
    const { startBeat, endBeat } = this.loopBounds();
    this.queuedNotes = this.loopEnabled() ? this.notes.flatMap(note => {
      if (note.startBeat >= endBeat) return [];
      if (note.startBeat >= startBeat) return [note];
      const remaining = note.startBeat + note.durationBeats - startBeat;
      return note.pitchChanges && remaining > 0 ? [{ ...note, startBeat, durationBeats: remaining }] : [];
    }).sort((left, right) => left.startBeat - right.startBeat) : this.notes;
    this.nextNote = this.queuedNotes.findIndex((note) => note.startBeat >= beat);
    if (this.nextNote < 0) this.nextNote = this.queuedNotes.length;
    this.cycle = 0;
  }

  private restartAt(beat: number): void {
    if (!this.context || !this.mixProject) return;
    const elapsed = this.recordingBacking ? this.recordingBacking.offset + this.currentAbsoluteBeat() - this.recordingBacking.range.startBeat : 0;
    const now = this.context.currentTime;
    this.stopSources();
    this.prepareMix(this.mixProject, this.context, true);
    this.setPlaybackOrigin(now, beat);
    if (this.recordingBacking) this.recordingBacking.offset = elapsed - (beat - this.recordingBacking.range.startBeat);
    this.position.set(beat);
    this.resetQueue(beat);
    this.scheduleAhead(clock => this.resumeSustainedNotes(beat, clock));
  }

  private setPlaybackOrigin(now: number, beat: number): void {
    // Keep the new schedule spaced in time while the previous MIDI queue drains.
    this.midiStartTime = this.midi.selectedOutput() ? this.context!.currentTime + this.midi.resetDelaySeconds() : 0;
    this.originTime = Math.max(now, this.midiStartTime) - this.absoluteSeconds(beat);
  }

  private clearScheduler(): void {
    if (this.schedulerWorker) {
      this.schedulerWorker.onmessage = null;
      this.schedulerWorker.onerror = null;
      this.schedulerWorker.terminate();
      this.schedulerWorker = undefined;
    }
    this.clockMode = 'idle';
    if (this.scheduler !== undefined) {
      clearInterval(this.scheduler);
      this.scheduler = undefined;
    }
  }

  private stopSources(): void {
    this.scheduledNotes = [];
    this.glidesScheduledTo = undefined;
    this.midi.silence();
    const context = this.context;
    const now = context?.currentTime ?? 0;
    const fadeEnd = context?.state === 'running' ? now + MIX_FADE_SECONDS : undefined;
    const mix = this.mixBus;
    const fadeInStart = this.mixFadeInStart;
    const buses = [...this.buses.values()];
    const glides = this.glideAudio;
    this.mixBus = undefined;
    this.mixFadeInStart = undefined;
    this.buses.clear();
    this.glideAudio = new Map();
    const disconnect = () => {
      for (const { pan, gain } of buses) {
        pan.disconnect();
        gain.disconnect();
      }
      mix?.disconnect();
      disposeChannelGlideAudio(glides);
    };
    if (mix && context && fadeEnd !== undefined && this.activeSources.size) {
      if (typeof mix.gain.cancelAndHoldAtTime === 'function') mix.gain.cancelAndHoldAtTime(now);
      else mix.gain.cancelScheduledValues(now);
      const level = fadeInStart === undefined ? 1 : Math.min(1, Math.max(0, (now - fadeInStart) / MIX_FADE_SECONDS));
      mix.gain.setValueAtTime(level, now);
      mix.gain.linearRampToValueAtTime(0, fadeEnd);
      // Keep channel glides and the old mix connected until the audio clock
      // completes the fade, including when a new mix starts in the meantime.
      const fadeClock = context.createConstantSource();
      fadeClock.offset.value = 0;
      fadeClock.connect(mix);
      fadeClock.onended = () => { fadeClock.disconnect(); disconnect(); };
      fadeClock.start(now);
      fadeClock.stop(fadeEnd);
    } else disconnect();

    for (const [source, start] of this.activeSources) {
      try {
        if (fadeEnd === undefined || start > now) source.stop();
        else if (source.stopTime > fadeEnd) source.stop(fadeEnd);
      } catch { /* It may have ended between scheduler ticks. */ }
    }
    this.activeSources.clear();
  }
}
