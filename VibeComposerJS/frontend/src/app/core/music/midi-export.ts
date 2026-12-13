import { resolveProjectTimeline } from './project-timeline';
import { resolvedDrumSlots } from '../project/project-drum-kit';
import { DEFAULT_MIDI_PPQ, validMidiPpq } from './midi-resolution';
import { drumChannelPan, midiDrumVelocity, mixEnabled, withDrumChannelPan, withMasterVolume } from '../audio/mix-values';
import type { CompositionProject } from '../project/project.model';
import type { CompositionTrack } from '../project/track.model';
import type { PhraseNote } from './phrase-note';
import { ARRANGED_PARTS, tracksInRoleOrder } from './part-role';
import { mapDrumPitch, resolveDrumMapping, type DrumMapping, type DrumSlots } from './drum-instruments';
import { writeMidi, type MidiEvent } from 'midi-file';
import { GLIDE_LANES, glideNeutral, glidesByChannel, type PhraseGlides } from './phrase-glides';
import { DEFAULT_PITCH_GLIDE_RANGE } from './pitch-glide-range';
import { MIDI_EXPRESSION_CC, midiGlideEvents, midiGlideValue, pitchBendSensitivity } from './midi-glides';
import { midiVoicingControls } from './track-voicing';
import { mergeMidiIntervals, midiExportSetup, midiExportVolume, midiSetupTransitions, planMidiRoutes,
  type MidiExportRouting, type MidiRoute } from './midi-export-routing';

interface PhraseExportTrack {
  readonly track: CompositionTrack;
  readonly notes: readonly PhraseNote[];
  readonly glides?: PhraseGlides;
}

interface ExportTrack {
  readonly name: string;
  readonly source?: PhraseExportTrack;
  readonly channel?: number;
  readonly roleOrder?: number;
  readonly drum?: boolean;
}

export interface MidiExportResult {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly warning: string;
}

interface TimedEvent { readonly tick: number; readonly event: MidiEvent; }

function namedTrack(name: string): TimedEvent[] {
  return [{ tick: 0, event: { type: 'trackName', deltaTime: 0, meta: true, text: name } }];
}

function eventOrder(event: MidiEvent): number {
  if (event.type === 'trackName') return 0;
  if (event.type === 'noteOff') return 1;
  return event.type === 'noteOn' ? 3 : 2;
}

function trackEvents(events: TimedEvent[]): MidiEvent[] {
  events.sort((a, b) => a.tick - b.tick || eventOrder(a.event) - eventOrder(b.event));
  let previous = 0;
  const serialized = events.map(({ tick, event }) => {
    const deltaTime = tick - previous;
    previous = tick;
    return { ...event, deltaTime };
  });
  serialized.push({ type: 'endOfTrack', deltaTime: 0, meta: true });
  return serialized;
}

/** Export the current editor draft in phrase-relative beats, regardless of mute/solo state.
 * Prepend pickup time and preserve tails. Notes already contain their sounding pitches. */
export function generatePhraseMidi(name: string, tempoBpm: number, tracks: readonly PhraseExportTrack[],
  _phraseBeats: number, drumMapping: DrumMapping = 'general-midi', ppq = DEFAULT_MIDI_PPQ, drumSlots?: DrumSlots): Uint8Array {
  return exportPhraseMidi(name, tempoBpm, tracks, drumMapping, ppq, drumSlots).bytes;
}

export function exportPhraseMidi(name: string, tempoBpm: number, tracks: readonly PhraseExportTrack[],
  drumMapping: DrumMapping = 'general-midi', ppq = DEFAULT_MIDI_PPQ, drumSlots?: DrumSlots,
  routing: MidiExportRouting = 'project', pitchGlideRanges?: readonly number[]): MidiExportResult {
  const start = tracks.reduce((start, { notes }) =>
    notes.reduce((minimum, note) => Math.min(minimum, note.startBeat), start), 0);
  return writeExport(name, tracks.map(source => ({ name: source.track.name, source })), start, [{ beat: 0, bpm: tempoBpm }],
    beat => beat * 60 / tempoBpm, seconds => seconds * tempoBpm / 60, drumMapping, ppq, drumSlots, routing, pitchGlideRanges);
}

/** Serialize every independent instrument track with its assigned channel and mix controls. */
export function generateCompositionMidi(project: CompositionProject,
  drumMapping = resolveDrumMapping(project.behaviorSettings?.drumMapping ?? 'auto', false), ppq = DEFAULT_MIDI_PPQ): Uint8Array {
  return exportCompositionMidi(project, drumMapping, ppq).bytes;
}

export function exportCompositionMidi(project: CompositionProject,
  drumMapping = resolveDrumMapping(project.behaviorSettings?.drumMapping ?? 'auto', false), ppq = DEFAULT_MIDI_PPQ,
  routing: MidiExportRouting = 'project'): MidiExportResult {
  const timeline = resolveProjectTimeline(project);
  const anySolo = project.tracks.some(track => track.mix.solo);
  let tracks: ExportTrack[] = [];
  const orderedTracks = tracksInRoleOrder(project.tracks);
  const enabled = orderedTracks.filter(track => mixEnabled(track.mix, anySolo)
    && timeline.notesByTrack[track.id].some(note => note.velocity > 0 && note.durationBeats > 0));
  const soundingChannels = new Set(enabled.filter(track => track.mix.volumePercent > 0).map(track => track.midiChannel));
  // A zero-level track can retain its notes where it can configure its channel silently.
  const exportedIds = new Set(enabled.filter(track => track.mix.volumePercent > 0 || !soundingChannels.has(track.midiChannel))
    .map(track => track.id));
  const roleOrder = new Map(ARRANGED_PARTS.map((role, index) => [role, index]));
  tracks = orderedTracks.map(track => {
    const notes = timeline.notesByTrack[track.id];
    const source = exportedIds.has(track.id)
      ? { track: withMasterVolume(track, project.masterVolumePercent), notes, glides: timeline.glidesByTrack[track.id] }
      : undefined;
    return { name: track.name, source, channel: track.midiChannel, roleOrder: roleOrder.get(track.role)!, drum: track.role === 'drums' };
  });
  if ((project.midiExportTrackOrder ?? 'midi-channel') === 'track-role') {
    for (const role of ARRANGED_PARTS) {
      const members = orderedTracks.filter(track => track.role === role);
      for (let index = members.length; index < (project.midiPadding?.[role] ?? 0); index++) {
        tracks.push({ name: `${role} padding ${index + 1}` });
      }
    }
  } else {
    if (project.midiExportChannelPadding ?? true) {
      const audibleChannels = [...new Set(enabled
        .filter(track => track.role !== 'drums' && track.mix.volumePercent > 0 && (project.masterVolumePercent ?? 100) > 0)
        .map(track => track.midiChannel))].sort((a, b) => a - b);
      if (audibleChannels.length > 1) {
        for (let channel = audibleChannels[0] + 1; channel < audibleChannels.at(-1)!; channel++) {
          if (channel !== 10 && !audibleChannels.includes(channel)) {
            tracks.push({ name: `MIDI ch. ${channel} filler`, channel, roleOrder: -1 });
          }
        }
      }
    }
    tracks.sort((left, right) => {
      const leftDrum = left.roleOrder === roleOrder.get('drums');
      const rightDrum = right.roleOrder === roleOrder.get('drums');
      return Number(leftDrum) - Number(rightDrum)
        || (left.channel ?? 0) - (right.channel ?? 0)
        || (left.roleOrder ?? -1) - (right.roleOrder ?? -1);
    });
  }
  return writeExport(project.name, tracks, timeline.soundingBounds.startBeat, timeline.tempoMap,
    timeline.beatToSeconds, timeline.secondsToBeat, drumMapping, ppq, resolvedDrumSlots(project), routing, project.pitchGlideRanges,
    project.midiCombineDrumTracks ?? true);
}

function writeExport(name: string, tracks: readonly ExportTrack[], start: number, tempos: readonly { beat: number; bpm: number }[],
  secondsAt: (beat: number) => number, beatAt: (seconds: number) => number,
  drumMapping: DrumMapping, ppq: number, drumSlots: DrumSlots | undefined, routing: MidiExportRouting,
  pitchGlideRanges?: readonly number[], combineDrumTracks = false): MidiExportResult {
  if (!validMidiPpq(ppq)) throw new Error('Unsupported MIDI PPQ');
  const sources = tracks.flatMap(({ source }) => source ? [source] : []);
  for (const { glides } of sources) {
    start = Math.min(start, glides?.pitch[0]?.startBeat ?? Infinity, glides?.volume[0]?.startBeat ?? Infinity);
  }
  const tickAt = (beat: number) => Math.round((beat - start) * ppq);
  const header = namedTrack(name);
  const tempoEvent = (tick: number, bpm: number) => header.push({
    tick, event: { type: 'setTempo', meta: true, deltaTime: 0, microsecondsPerBeat: Math.floor(60000000 / bpm) },
  });
  if (tickAt(tempos[0].beat) > 0) tempoEvent(0, tempos[0].bpm);
  for (const tempo of tempos) tempoEvent(tickAt(tempo.beat), tempo.bpm);

  const outputTrackIndices: number[] = [];
  const outputTracks: { name: string }[] = [];
  let combinedDrumIndex: number | undefined;
  for (const track of tracks) {
    if (combineDrumTracks && track.drum) {
      if (combinedDrumIndex === undefined) {
        combinedDrumIndex = outputTracks.length;
        outputTracks.push({ name: 'Drums' });
      }
      outputTrackIndices.push(combinedDrumIndex);
    } else {
      outputTrackIndices.push(outputTracks.length);
      outputTracks.push({ name: track.name });
    }
  }
  const events = outputTracks.map(({ name }) => namedTrack(name));
  const drumTracks = sources.filter(({ track, notes, glides }) => track.role === 'drums'
    && (notes.some(note => note.velocity > 0 && note.durationBeats > 0) || glides?.pitch.length || glides?.volume.length));
  const kitPan = drumChannelPan(drumTracks.map(({ track }) => track));
  const drumVolumes = new Map<number, number>();
  for (const { track } of drumTracks) {
    drumVolumes.set(track.midiChannel, Math.max(drumVolumes.get(track.midiChannel) ?? 0, midiExportVolume(track.mix.volumePercent)));
  }

  const notesByTrack = new Map<number, { start: number; end: number; pitch: number; velocity: number }[]>();
  const routes: MidiRoute[] = [];
  const glidesByTrack: Record<string, PhraseGlides> = Object.create(null);
  for (const [index, { source }] of tracks.entries()) {
    if (!source) continue;
    const { track, notes, glides } = source;
    const drumVolume = track.role === 'drums' ? drumVolumes.get(track.midiChannel) : undefined;
    const rowVolume = midiExportVolume(track.mix.volumePercent);
    const setup = midiExportSetup(withDrumChannelPan(track, kitPan), drumVolume);
    const pitchedNotes = notes.flatMap(note => {
      if (note.durationBeats <= 0 || note.velocity <= 0) return [];
      const velocity = drumVolume === undefined ? note.velocity : midiDrumVelocity(note.velocity, rowVolume, drumVolume);
      if (velocity <= 0) return [];
      const start = tickAt(note.startBeat);
      const end = Math.max(start + 1, tickAt(note.startBeat + note.durationBeats));
      const pitch = track.role === 'drums' ? mapDrumPitch(note.midi, drumMapping, drumSlots, track.drumSlotPitch) : note.midi;
      return [{ start, end, pitch, velocity }];
    });
    const intervals = pitchedNotes.map(({ start, end }) => ({ start, end }));
    if (glides) {
      for (const lane of GLIDE_LANES) for (const segment of glides[lane]) {
        const start = tickAt(segment.startBeat);
        intervals.push({ start, end: Math.max(start + 1, tickAt(segment.endBeat)) });
      }
      glidesByTrack[track.id] = glides;
    }
    if (!intervals.length) continue;
    notesByTrack.set(index, pitchedNotes);
    routes.push({ track, index, setup, glides, intervals: mergeMidiIntervals(intervals) });
  }

  const plan = planMidiRoutes(routes, routing);
  for (const [channelNumber, group] of plan.byChannel) {
    const channel = channelNumber - 1;
    midiSetupTransitions(group, (tick, { index, setup }, previous) => {
      const add = events[outputTrackIndices[index]];
      if (setup.program !== null) {
        add.push({ tick, event: { type: 'programChange', deltaTime: 0, channel, programNumber: setup.program } });
      }
      addController(add, tick, channel, 7, setup.volume);
      addController(add, tick, channel, 10, setup.pan);
      if (setup.explicitVoiceMode || previous && previous.voiceMode !== 'poly') {
        for (const [controller, value] of midiVoicingControls(setup)) addController(add, tick, channel, controller, value);
      }
    });
    for (const route of group) {
      for (const { start, end, pitch, velocity } of notesByTrack.get(route.index)!) {
        events[outputTrackIndices[route.index]].push(
          { tick: start, event: { type: 'noteOn', deltaTime: 0, channel, noteNumber: pitch, velocity } },
          { tick: end, event: { type: 'noteOff', deltaTime: 0, channel, noteNumber: pitch, velocity: 0 } },
        );
      }
    }
  }

  const glides = glidesByChannel(routes.map(({ track }) => ({ id: track.id, midiChannel: plan.assignments.get(track.id)! })), glidesByTrack);
  for (const [channel, curves] of glides) {
    const index = Math.min(...plan.byChannel.get(channel)!.map(route => outputTrackIndices[route.index]));
    writeGlides(events[index], channel - 1, curves, tickAt, secondsAt, beatAt,
      pitchGlideRanges?.[channel - 1] ?? DEFAULT_PITCH_GLIDE_RANGE);
  }

  const output = [header, ...events].map(trackEvents);
  const bytes = new Uint8Array(writeMidi({ header: { format: 1, numTracks: output.length, ticksPerBeat: ppq }, tracks: output }));
  const channels = [...plan.conflictsByChannel].sort((a, b) => a - b);
  const warning = channels.length
    ? `Tracks share incompatible settings on MIDI ${channels.length === 1 ? 'channel' : 'channels'} ${channels.join(', ')}. `
      + (routing === 'project' ? 'Try exporting with spare channels.' : 'The available spare channels could not separate every overlap.')
    : '';
  return { bytes, warning };
}

function addController(events: TimedEvent[], tick: number, channel: number, controllerType: number, value: number): void {
  events.push({ tick, event: { type: 'controller', deltaTime: 0, channel, controllerType, value } });
}

function writeGlides(events: TimedEvent[], channel: number, curves: PhraseGlides,
  tickAt: (beat: number) => number, secondsAt: (beat: number) => number, beatAt: (seconds: number) => number,
  pitchRange: number): void {
  if (curves.pitch.length) for (const [controller, value] of pitchBendSensitivity(pitchRange)) {
    addController(events, 0, channel, controller, value);
  }
  for (const lane of GLIDE_LANES) {
    const segments = curves[lane];
    if (!segments.length) continue;
    const end = segments.at(-1)!.endBeat;
    const neutral = midiGlideValue(lane, glideNeutral(lane), pitchRange);
    const values = new Map<number, number>([[0, neutral]]);
    midiGlideEvents(lane, segments, segments[0].startBeat, end, secondsAt, beatAt,
      (seconds, value) => values.set(tickAt(beatAt(seconds)), value), pitchRange);
    values.set(tickAt(end), neutral);
    for (const [tick, value] of values) {
      if (lane === 'volume') addController(events, tick, channel, MIDI_EXPRESSION_CC, value);
      else events.push({ tick, event: { type: 'pitchBend', deltaTime: 0, channel, value } });
    }
  }
}
