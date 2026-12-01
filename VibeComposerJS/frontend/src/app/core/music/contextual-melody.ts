import type { MelodyGlobalSettings, MelodySettings } from './part-settings.model';
import type { PhraseNote } from './phrase-note';
import { chordPitches, getPitchClass, progressionChords, scaleNotes, type ProgressionChord, type ScaleMode } from './harmony';
import type { GenerationHarmony } from './harmony-voicing';
import { JavaRandom } from './java-random';
import { ContextualCatalogue } from './contextual-catalogue';
import { resolveMelodyInputs } from './melody-global-settings';
import { partFillMask } from './chord-span-fill';
import { velocityBounds } from './part-settings';
import { mixContextualSeed } from './contextual-harmony';
import { convertScalePitch } from './scales';
import { durationBlocks } from './durations';
import { melodyGrid } from './melody-grid';

const BEAT = 960;
const mod = (n: number, d = 12) => (n % d + d) % d;
type Purpose = 'STATEMENT' | 'CONTINUATION' | 'QUESTION' | 'ANSWER' | 'CLOSING';
interface Phrase { start: number; end: number; motif: number; purpose: Purpose }
interface Slot { start: number; duration: number; rest: boolean; phrase: Phrase; arrival: boolean; appoggiatura: boolean }
interface RhythmStep { end: number; pauseRoll?: number; entryRest?: boolean }
type Role = 'CHORD' | 'EXTENSION' | 'PASSING' | 'CHROMATIC' | 'APPOGGIATURA' | 'SUSPENSION';
interface Planned { slot: Slot; pitch: number; role: Role }
interface State { path: Planned[]; score: number; last: number; previous: number; first: number; phraseFirst: number;
  phraseStart: number; run: number; lastDirection: number; reversals: number; serial: number }
interface Candidate extends State { planned: Planned }
const BEAM_WIDTH = 32;
const rankCandidates = (a: Candidate, b: Candidate) => b.score - a.score || a.serial - b.serial;

// Section variants with the same seed and tick use the identical private stream for pitch ranking.
const preferenceCache = new Map<bigint, Float64Array>();
function pitchPreferences(seed: bigint): Float64Array {
  const cached = preferenceCache.get(seed);
  if (cached) return cached;
  const random = new JavaRandom(seed);
  const values = new Float64Array(128);
  for (let pitch = 0; pitch < values.length; pitch++) values[pitch] = random.nextDouble() * 0.25;
  if (preferenceCache.size >= 512) preferenceCache.delete(preferenceCache.keys().next().value!);
  preferenceCache.set(seed, values);
  return values;
}

function pitchReuseMatches(slots: readonly Slot[]): ReadonlyMap<number, { previous: number; source: number; sourcePrevious: number }> {
  const attacks = new Map<Phrase, number[]>();
  slots.forEach((slot, index) => {
    if (slot.rest) return;
    const indices = attacks.get(slot.phrase);
    if (indices) indices.push(index);
    else attacks.set(slot.phrase, [index]);
  });
  const sources = new Map<number, number[]>();
  const matches = new Map<number, { previous: number; source: number; sourcePrevious: number }>();
  for (const [phrase, indices] of attacks) {
    const source = sources.get(phrase.motif);
    if (!source) {
      sources.set(phrase.motif, indices);
      continue;
    }
    const sourceStart = slots[source[0]].phrase.start;
    let cursor = 0, previous: number | undefined, sourcePrevious: number | undefined;
    for (const index of indices) {
      const tick = slots[index].start - phrase.start + sourceStart;
      // Match nearby attacks in order so a pickup or rest need not shift the entire motif.
      while (cursor + 1 < source.length && slots[source[cursor + 1]].start <= tick) cursor++;
      if (cursor + 1 < source.length && Math.abs(slots[source[cursor + 1]].start - tick) < Math.abs(slots[source[cursor]].start - tick)) cursor++;
      if (cursor >= source.length || Math.abs(slots[source[cursor]].start - tick) > BEAT / 2) continue;
      if (previous !== undefined && sourcePrevious !== undefined) {
        matches.set(index, { previous, source: source[cursor], sourcePrevious });
      }
      previous = index;
      sourcePrevious = source[cursor++];
    }
  }
  return matches;
}

/** Match earlier slots by motif and beat. Rests can be the matched slot; its predecessor must sound. */
function motifDirectionMatches(slots: readonly Slot[]) {
  const byMotif = new Map<number, Map<number, { slot: number; previous: number }>>();
  let previous = -1;
  return slots.map((slot, index) => {
    let positions = byMotif.get(slot.phrase.motif);
    if (!positions) { positions = new Map(); byMotif.set(slot.phrase.motif, positions); }
    const beat = slot.start % (4 * BEAT);
    const match = positions.get(beat);
    if (previous >= 0) positions.set(beat, { slot: index, previous });
    if (!slot.rest) previous = index;
    return match;
  });
}

const MAX_CONTEXTUAL_RESULTS = 64;
const contextualResults = new Map<string, ReturnType<typeof planContextualMelody>>();

/** Presence and mix edits replace the project but leave these musical inputs intact.
 * Keep a bounded value cache across project snapshots; copy results so callbacks and
 * editors cannot mutate a later generation's notes, pattern or skeleton.
 */
export function generateContextualMelody(...args: Parameters<typeof planContextualMelody>): ReturnType<typeof planContextualMelody> {
  const [seed, tonic, scale, degrees, settings, offset, globals, custom, harmony] = args;
  const key = JSON.stringify([String(seed), tonic, scale, degrees, settings, offset, globals, custom,
    harmony?.soundingVoicings, harmony?.durations]);
  let result = contextualResults.get(key);
  if (result) contextualResults.delete(key);
  else result = planContextualMelody(...args);
  contextualResults.set(key, result);
  if (contextualResults.size > MAX_CONTEXTUAL_RESULTS) contextualResults.delete(contextualResults.keys().next().value!);
  return {
    notes: result.notes.map(note => ({ ...note })),
    pattern: result.pattern.map(note => ({ ...note })),
    skeleton: result.skeleton.map(chord => chord.map(note => ({ ...note }))),
  };
}

/** Contextual planning operates on realized harmony before track/key transposition.
 * Rhythm is phrase based; a bounded beam resolves every ornament and respects range,
 * leap and ending constraints. It bypasses the old melody quota/repair passes.
 */
function planContextualMelody(seed: bigint | number, key: string, scale: ScaleMode,
  degrees: readonly number[], settings: MelodySettings, offset: number, global: MelodyGlobalSettings,
  custom?: readonly (ProgressionChord | null)[], harmony?: GenerationHarmony): {
    notes: PhraseNote[]; pattern: Pick<PhraseNote, 'midi' | 'startBeat'>[]; skeleton: { midi: number; rhythm: number }[][];
  } {
  const options = resolveMelodyInputs(settings, global), tonic = getPitchClass(key)!;
  if (options.rangeMin > options.rangeMax) throw new RangeError('Melody Low MIDI must not exceed Melody High MIDI.');
  const notesInScale = scaleNotes(scale), scaleClasses = new Set(notesInScale.map(p => mod(p)));
  const definitions = progressionChords(key, scale, degrees, custom);
  const chords = harmony?.soundingVoicings ?? definitions.map(c => chordPitches(c, 60));
  const events = chords.map((pitches, index) => ({ classes: new Set(pitches.map(p => mod(p - tonic))), root: mod(definitions[index].root - tonic),
    duration: Math.round((harmony?.durations?.[index] ?? 4) * BEAT), start: 0, end: 0 }));
  let total = 0;
  for (const event of events) { event.start = total; total += event.duration; event.end = total; }
  const at = (tick: number) => events.find(event => tick >= event.start && tick < event.end)!;
  const baseSeed = BigInt(settings.patternSeed || Number(BigInt.asIntN(32, BigInt(seed)))) + BigInt(offset);
  const motifs = settings.melodyPatternOffsets ?? [1,2,1,3], targets = settings.chordNoteChoices ?? [0,2,2,4];
  const span = options.phraseBars * options.beatsPerBar * BEAT, phrases: Phrase[] = [];
  for (let start = 0; start < total; start += span) {
    const index = phrases.length, end = Math.min(total, start + span);
    let purpose: Purpose = options.form === 'QUESTION_ANSWER' ? index % 2 === 0 ? 'QUESTION' : 'ANSWER'
      : options.form === 'SENTENCE' && index % 3 === 2 ? 'CONTINUATION' : index % 2 === 0 ? 'STATEMENT' : 'CONTINUATION';
    if (end === total && options.ending === 'CLOSED') purpose = 'CLOSING';
    phrases.push({ start, end, purpose, motif: motifs[index % motifs.length] });
  }
  const fill = partFillMask(degrees.length, settings), leap = Math.min(24, 2 + (settings.maxBlockChange ?? 7) + (settings.blockJump ?? 1));
  const syncopation = settings.syncopation ?? 0, rhythmicReuse = settings.rhythmicReuse ?? 0;
  const requestedMotif = (settings.motifLength ?? 0) * options.beatsPerBar * BEAT;
  const motifLength = requestedMotif < span ? requestedMotif : 0;
  const variationLocation = (settings.variationLocation ?? 0) / 100;
  const entryPlacement = settings.entryPlacement ?? 0, rhythmicGrouping = (settings.rhythmicGrouping ?? 0) / 100;
  const pitchReuse = (settings.pitchReuse ?? 0) / 100;
  const grid = melodyGrid(settings), hits = settings.hitsPerPattern ?? 8;
  const tickSeed = (tick: number) => BigInt(grid ? Math.round(tick) : tick);
  const overlapping = (slot: Slot) => grid ? [at(slot.start)]
    : events.filter(event => event.start < slot.start + slot.duration && event.end > slot.start);
  const makeRhythm = (variant: number, shapeRhythm: boolean): Slot[] => {
    const slots: Slot[] = [];
    if (grid) {
      for (const [chord, event] of events.entries()) {
        let step = 0;
        for (const value of grid) {
          const start = event.start + step / hits * event.duration;
          const phrase = phrases.find(phrase => start >= phrase.start && start < phrase.end)!;
          slots.push({ start, duration: Math.abs(value) / hits * event.duration, rest: value < 0 || !fill[chord],
            phrase, arrival: step === 0 || start === phrase.start, appoggiatura: false });
          step += Math.abs(value);
        }
      }
      return slots;
    }
    if (settings.rhythm === 'durations') {
      for (let chord = 0; chord < events.length; chord++) {
        const event = events[chord];
        const motif = motifs[chord % motifs.length];
        const durations = durationBlocks(settings, Number(BigInt.asIntN(32, baseSeed)), chord,
          options.patternEffect !== 1 ? Math.max(0, Math.abs(motif) - 1) : -1).flat();
        let cursor = event.start, elapsed = 0;
        for (const value of durations) {
          elapsed += Math.abs(value);
          const end = Math.min(event.end, event.start + Math.round(elapsed / 4 * event.duration));
          if (end <= cursor) throw new RangeError('A custom duration is too short for this chord. Increase its length.');
          // Custom lanes are per chord; split only at phrase boundaries to retain phrase ownership.
          while (cursor < end) {
            const phrase = phrases.find(phrase => cursor >= phrase.start && cursor < phrase.end)!;
            const boundary = Math.min(end, phrase.end);
            slots.push({ start: cursor, duration: boundary - cursor, rest: value < 0 || !fill[chord], phrase,
              arrival: cursor === phrase.start || cursor === event.start, appoggiatura: false });
            cursor = boundary;
          }
        }
      }
      return slots;
    }
    const references = new Map<number, RhythmStep[]>();
    const cellLength = shapeRhythm && rhythmicReuse > 0 ? motifLength : 0;
    for (const phrase of phrases) {
      const word = Math.abs(phrase.motif);
      const rhythmSeed = baseSeed ^ 0x72687974686dn ^ 0x9e3779b97f4a7c15n * BigInt(word) ^ BigInt(variant);
      const random = new JavaRandom(rhythmSeed);
      const reuseEnabled = shapeRhythm && rhythmicReuse > 0;
      const reference = reuseEnabled ? references.get(word) : undefined;
      const recorded: RhythmStep[] | undefined = reuseEnabled && !reference ? [] : undefined;
      const reuseRandom = (reference || reuseEnabled && cellLength > 0)
        ? new JavaRandom(mixContextualSeed(rhythmSeed ^ BigInt(phrase.start) ^ 0x7265757365n)) : undefined;
      const phraseReuseEnd = phrase.end - BEAT;
      const reuseEnd = cellLength || variationLocation < 0 ? phrase.end : phraseReuseEnd;
      const variedTail = phrase.purpose === 'ANSWER' || phrase.purpose === 'CONTINUATION';
      const arrivals = [phrase.start];
      if (phrase.end - phrase.start > 2 * BEAT || phrase.purpose === 'CLOSING' && phrase.end - phrase.start > BEAT) arrivals.push(phrase.end - BEAT);
      let entry = phrase.start;
      if (shapeRhythm && entryPlacement > 0) {
        const entryRandom = new JavaRandom(mixContextualSeed(rhythmSeed ^ 0x656e747279n));
        const draw = entryRandom.nextInt(100);
        const event = at(entry);
        if (draw < entryPlacement && fill[events.indexOf(event)]) {
          const limit = Math.min(event.end, arrivals[1] ?? phrase.end, cellLength ? phrase.start + cellLength : Infinity);
          const delay = draw + 65 < entryPlacement && entry + 1.5 * BEAT < limit ? 1.5 * BEAT : BEAT / 2;
          if (entry + delay < limit) {
            entry += delay;
            arrivals[0] = entry;
            slots.push({ start: phrase.start, duration: delay, rest: true, phrase, arrival: false, appoggiatura: false });
            if (cellLength) recorded?.push({ end: delay, entryRest: true });
          }
        }
      }
      const grouping = shapeRhythm ? rhythmicGrouping : 0;
      const bar = options.beatsPerBar * BEAT;
      const groupStart = grouping > 0
        ? new JavaRandom(mixContextualSeed(rhythmSeed ^ 0x67726f7570n)).nextInt(options.beatsPerBar * 2) * BEAT / 2 : 0;
      let index = 0, referenceIndex = 0, previousCell = 0;
      for (let cursor = entry; cursor < phrase.end; index++) {
        const event = at(cursor), arrival = arrivals.includes(cursor);
        const relative = cursor - phrase.start;
        const cellPosition = cellLength ? relative % cellLength : relative;
        const cellOffset = relative - cellPosition;
        if (cellOffset !== previousCell) {
          referenceIndex = 0;
          previousCell = cellOffset;
        }
        let available = Math.min(phrase.end, ...arrivals.filter(t => t > cursor)) - cursor;
        if (cellLength) available = Math.min(available, cellLength - cellPosition);
        if (cursor % BEAT !== 0) available = Math.min(available, BEAT - cursor % BEAT);
        const nextEvent = event.end < total ? at(event.end) : undefined;
        const change = nextEvent && (event.classes.size !== nextEvent.classes.size || [...event.classes].some(pc => !nextEvent.classes.has(pc)));
        const approach = change && event.end - cursor <= BEAT;
        if (approach) available = Math.min(available,event.end - cursor);
        let preferred = (35 - (settings.speed ?? 50)) / 50;
        if (cursor % BEAT !== 0) preferred -= 0.25;
        if (phrase.purpose === 'CONTINUATION') preferred -= 0.2;
        if (approach) {
          preferred -= 0.45;
          if (event.classes.has(mod(event.root + 4)) && event.classes.has(mod(event.root + 10)) && mod(nextEvent.root - event.root) === 5) preferred -= 0.25;
        }
        if (arrival) preferred += 0.45;
        const groupPhase = grouping > 0 ? mod(cursor - phrase.start - groupStart, bar) : 0;
        const inGroup = groupPhase < BEAT;
        if (grouping > 0) preferred += grouping * (inGroup ? -1.65 : 0.4);
        const durations = [240,480,960,1920], weights = durations.map((duration,i) => duration > available ? 0 : Math.exp(-0.5 * ((i - 2 - preferred) / 0.9) ** 2));
        if (grouping > 0 && !inGroup) {
          // Keep some weight on longer slots while giving the next burst a chance to begin on the grid.
          weights.forEach((weight, i) => { if (durations[i] > bar - groupPhase) weights[i] = weight * (1 - 0.7 * grouping); });
        }
        const peak = Math.max(...weights);
        weights.forEach((weight,i) => { if (durations[i] <= available) weights[i] = weight + peak * 0.002; });
        let roll = random.nextDouble() * weights.reduce((sum,w) => sum+w,0);
        let duration = Math.min(240,available);
        for (let i = 0; i < weights.length; i++) if (weights[i] && (roll -= weights[i]) < 0) { duration = durations[i]; break; }
        let reused: RhythmStep | undefined;
        let reuseChance = rhythmicReuse;
        if (!cellLength && cursor >= phraseReuseEnd) reuseChance = 0;
        else if (!cellLength && variedTail && cursor >= phraseReuseEnd - BEAT) reuseChance *= 0.65;
        if (variationLocation !== 0) {
          const bias = (2 * relative / (phrase.end - phrase.start) - 1) * Math.sign(variationLocation);
          const target = bias < 0 ? rhythmicReuse - bias * (100 - rhythmicReuse) : reuseChance * (1 - 0.9 * bias);
          reuseChance += Math.abs(variationLocation) * (target - reuseChance);
        }
        const source = reference ?? (cellOffset > 0 ? recorded : undefined);
        if (source && reuseRandom && cursor < reuseEnd && reuseRandom.nextInt(100) < reuseChance) {
          // Find the next reference boundary, even after a locally varied slot.
          while (referenceIndex < source.length && source[referenceIndex].end <= cellPosition) referenceIndex++;
          const step = source[referenceIndex], end = step && phrase.start + cellOffset + step.end;
          if (end !== undefined && end <= cursor + available && end <= reuseEnd) {
            duration = end - cursor;
            reused = step;
          }
        }
        if (phrase.purpose === 'CLOSING' && phrase.end - cursor <= BEAT) {
          duration = cellLength ? Math.min(phrase.end - cursor, cellLength - cellPosition) : phrase.end - cursor;
        }
        const pauseRoll = index > 0 && cursor + duration < phrase.end ? random.nextInt(100) : undefined;
        let pause = (settings.pauseChance ?? 0) + (phrase.purpose === 'QUESTION' ? 8 : 0);
        if (grouping > 0 && pause < 100) {
          pause += grouping * (inGroup ? -0.9 * pause : 0.9 * Math.min(pause, 100 - pause));
        }
        const rest = (!arrival && reused?.entryRest === true)
          || (pauseRoll !== undefined && (reused?.pauseRoll ?? pauseRoll) < pause);
        // A protected source attack can recur where a later cell would normally roll for Pause.
        if (cellOffset === 0) recorded?.push({ end: relative + duration, pauseRoll: cellLength ? pauseRoll ?? Infinity : pauseRoll });
        const appoggiatura = !rest && phrase.purpose === 'CONTINUATION' && cursor % BEAT === 0 && random.nextInt(100) < 12;
        const chordIndex = events.indexOf(event);
        const muted = rest || !fill[chordIndex] || arrival && cursor + duration < total
          && new JavaRandom(baseSeed ^ BigInt(cursor) ^ 0x7374617274n).nextInt(100) >= (settings.startNoteChance ?? 100);
        const slot = { start: cursor, duration, rest: muted, phrase, arrival, appoggiatura };
        if (!muted && duration >= BEAT && new JavaRandom(baseSeed ^ BigInt(cursor) ^ 0x73706c6974n).nextInt(100) < (settings.splitChance ?? 0)) {
          slots.push({ ...slot, duration: duration / 2 }, { ...slot, start: cursor + duration / 2, duration: duration / 2, arrival: false, appoggiatura: false });
        } else slots.push(slot);
        cursor += duration;
      }
      if (recorded) references.set(word, recorded);
    }
    if (shapeRhythm && syncopation > 0) {
      for (let index = 1; index < slots.length; index++) {
        const slot = slots[index], previous = slots[index - 1];
        if (slot.rest || slot.arrival || slot.appoggiatura || slot.start % BEAT !== 0 || previous.phrase !== slot.phrase
          || previous.duration < BEAT / 2) continue;
        const relative = slot.start - slot.phrase.start, word = Math.abs(slot.phrase.motif);
        const random = new JavaRandom(mixContextualSeed(baseSeed ^ 0x73796e636f70n ^ BigInt(variant)
          ^ BigInt(relative) * 0x9e3779b97f4a7c15n ^ BigInt(word) * 0xd1b54a32d192ed03n));
        if (random.nextInt(100) >= syncopation) continue;
        const event = at(slot.start);
        // Move the shared boundary, keeping the attack count and surrounding rhythm.
        const shift = previous.duration >= BEAT && slot.start - BEAT / 2 >= event.start && random.nextBoolean()
          ? BEAT / 2 : BEAT / 4;
        if (slot.start - shift < event.start || cellLength && shift > relative % cellLength) continue;
        previous.duration -= shift;
        slot.start -= shift;
        slot.duration += shift;
      }
    } else if (shapeRhythm && syncopation < 0) {
      for (let index = 1; index < slots.length; index++) {
        const slot = slots[index], previous = slots[index - 1], subdivision = slot.start % BEAT;
        if (slot.rest || slot.arrival || !subdivision || previous.phrase !== slot.phrase) continue;
        const event = at(slot.start);
        const earliest = previous.start + Math.min(BEAT / 4, previous.duration);
        const latest = slot.start + slot.duration - Math.min(BEAT / 4, slot.duration);
        const before = slot.start - subdivision, after = before + BEAT;
        const next = slots[index + 1];
        const beforeRest = previous.start === before && previous.rest && !previous.arrival;
        const afterRest = next?.start === after && next.phrase === slot.phrase && next.rest && !next.arrival;
        const cellPosition = cellLength ? (slot.start - slot.phrase.start) % cellLength : 0;
        const canMoveBefore = before >= event.start && (!cellLength || subdivision <= cellPosition) && (before >= earliest || beforeRest);
        const canMoveAfter = after < event.end && (!cellLength || BEAT - subdivision < cellLength - cellPosition) && (after <= latest || afterRest);
        const target = canMoveBefore && (!canMoveAfter || subdivision < BEAT / 2) ? before
          : canMoveAfter ? after : slot.start;
        if (target === slot.start) continue;
        const random = new JavaRandom(mixContextualSeed(baseSeed ^ 0x70756c7365n ^ BigInt(variant)
          ^ BigInt(slot.start - slot.phrase.start) * 0x9e3779b97f4a7c15n ^ BigInt(Math.abs(slot.phrase.motif)) * 0xd1b54a32d192ed03n));
        if (random.nextInt(100) >= -syncopation) continue;
        // Use a vacant beat where possible. Otherwise move the shared boundary to the beat.
        const vacantBeat = target === before && beforeRest ? previous : target === after && afterRest ? next : undefined;
        if (vacantBeat) {
          vacantBeat.rest = false;
          slot.rest = true;
          continue;
        }
        const shift = target - slot.start;
        previous.duration += shift;
        slot.start = target;
        slot.duration -= shift;
      }
    }
    return slots;
  };
  const contour = (phrase: Phrase) => options.targetDirection === 'ASC' ? 0 : options.targetDirection === 'DESC' ? 1
    : (Number(mixContextualSeed(baseSeed ^ BigInt(Math.abs(phrase.motif)) * 0x9e3779b97f4a7c15n ^ 0x636f6e746f7572n) & 3n) ^ (phrase.motif < 0 ? 1 : 0));
  const stableRole = (event: typeof events[number], pitch: number): Role | undefined => {
    if (event.classes.has(mod(pitch))) return 'CHORD';
    const interval = mod(pitch - event.root);
    if (options.style === 'JAZZ' && options.tension > 0 && scaleClasses.has(mod(pitch))
      && (interval === 2 || interval === 9 || interval === 11 && event.classes.has(mod(event.root + 4)) && !event.classes.has(mod(event.root + 10))
        || interval === 10 && event.classes.has(mod(event.root + 3)))) return 'EXTENSION';
    return undefined;
  };
  const pending = (role: Role) => role !== 'CHORD' && role !== 'EXTENSION';
  let result: Planned[] | undefined;
  const shapeRhythm = !grid && settings.rhythm !== 'durations' && (syncopation !== 0 || rhythmicReuse > 0 || entryPlacement > 0 || rhythmicGrouping > 0);
  // Rhythm shaping is a preference. Retry the original rhythms if the pitch search cannot resolve one.
  for (let attempt = 0; attempt < (grid ? 1 : shapeRhythm ? 6 : 3) && !result; attempt++) {
    const variant = attempt % 3;
    const rhythm = makeRhythm(variant === 2 ? 0 : variant, shapeRhythm && attempt < 3);
    const slots = variant === 2 ? rhythm.flatMap(slot => {
      const split: Slot[] = [];
      for (let cursor = slot.start; cursor < slot.start + slot.duration;) {
        const end = Math.min(slot.start + slot.duration, at(cursor).end);
        split.push({ ...slot, start: cursor, duration: end - cursor, arrival: cursor === slot.start && slot.arrival }); cursor = end;
      }
      return split;
    }) : rhythm;
    const pitchMatches = pitchReuse > 0 ? pitchReuseMatches(slots) : undefined;
    const motifMatches = motifDirectionMatches(slots);
    const finalIndex = slots.reduce((last,slot,i) => slot.rest ? last : i, -1);
    const catalogue = new ContextualCatalogue(baseSeed, options.newBlocksChance);
    const soundsRemaining = Array<number>(slots.length);
    let remaining = 0;
    for (let index = slots.length - 1; index >= 0; index--) {
      soundsRemaining[index] = remaining;
      if (!slots[index].rest) remaining++;
    }
    const nextLoopArrival = options.ending === 'LOOP' && finalIndex >= 0 ? new Float64Array(128) : undefined;
    if (nextLoopArrival) {
      const chords = overlapping(slots[finalIndex]);
      let nearest = Infinity;
      for (let pitch = options.rangeMax; pitch >= options.rangeMin; pitch--) {
        if (chords.every(chord => stableRole(chord, pitch))) nearest = pitch;
        nextLoopArrival[pitch] = nearest;
      }
    }
    let serial = 0;
    let phraseSounds = 0;
    let beam: State[] = [{ path: [], score: 0, last: -1, previous: -1, first: -1, phraseFirst: -1, phraseStart: -1,
      run: 0, lastDirection: 0, reversals: 0, serial: serial++ }];
    for (let index = 0; index < slots.length && beam.length; index++) {
      const slot = slots[index], event = at(slot.start), next: Candidate[] = [];
      if (slots[index - 1]?.phrase !== slot.phrase) phraseSounds = 0;
      const previousSounds = phraseSounds;
      if (!slot.rest) phraseSounds++;
      let cutoff = -Infinity;
      const pitchMatch = pitchMatches?.get(index);
      const motifMatch = motifMatches[index];
      const accented = slot.start % BEAT === 0 && (slot.start / BEAT % options.beatsPerBar === 0
        || options.beatsPerBar % 2 === 0 && slot.start / BEAT % options.beatsPerBar === options.beatsPerBar / 2) || slot.duration >= BEAT;
      const preferences = pitchPreferences(baseSeed ^ tickSeed(slot.start) * 0x9e3779b97f4a7c15n);
      const remainingReach = soundsRemaining[index] * leap;
      // Harmony and contour are fixed for this slot, independent of the beam state.
      const overlaps = overlapping(slot);
      const stableRoles: (Role | undefined)[] = [];
      for (let pitch = options.rangeMin; pitch <= options.rangeMax; pitch++) {
        let role = stableRole(event, pitch);
        if (!overlaps.every(chord => stableRole(chord, pitch))) role = undefined;
        else if (overlaps.some(chord => !chord.classes.has(mod(pitch)))) role = 'EXTENSION';
        stableRoles[pitch] = role;
      }
      const kind = contour(slot.phrase), position = (slot.start - slot.phrase.start) / (slot.phrase.end - slot.phrase.start);
      const width = Math.min(5,(options.rangeMax - options.rangeMin) / 4), center = (options.rangeMin + options.rangeMax) / 2;
      const arc = kind <= 1 ? position * 2 * width * (kind === 0 ? 1 : -1) : Math.sin(position * Math.PI) * width * (kind === 2 ? 1 : -1);
      const direction = kind === 0 ? 1 : kind === 1 ? -1 : (position < 0.5 ? 1 : -1) * (kind === 2 ? 1 : -1);
      const arrivalClass = slot.arrival ? mod(notesInScale[mod(targets[events.indexOf(event) % targets.length], notesInScale.length)]) : undefined;
      for (const state of beam) {
        const prior = state.path.at(-1);
        const samePhrase = state.phraseStart === slot.phrase.start;
        const lastDirection = samePhrase ? state.lastDirection : 0;
        const reversals = samePhrase ? state.reversals : 0;
        if (slot.rest) {
          if (!prior || prior.pitch < 0 || !pending(prior.role)) next.push({
            path: state.path, score: state.score, last: state.last, previous: state.previous, first: state.first,
            phraseFirst: samePhrase ? state.phraseFirst : -1, phraseStart: slot.phrase.start, run: 0, lastDirection, reversals,
            planned: { slot, pitch: -1, role: 'CHORD' }, serial: serial++ });
          continue;
        }
        const origin = samePhrase && state.phraseFirst >= 0 ? state.phraseFirst
          : center + (kind === 0 ? -width : kind === 1 ? width : kind === 2 ? -width / 2 : width / 2);
        const reusedPitch = pitchMatch && state.path[pitchMatch.previous].pitch
          + state.path[pitchMatch.source].pitch - state.path[pitchMatch.sourcePrevious].pitch;
        // Each candidate compares with the same earlier motif and catalogue prefix.
        const motifDirection = motifMatch && Math.sign(state.path[motifMatch.slot].pitch - state.path[motifMatch.previous].pitch);
        const earlier = state.path.at(-2);
        const cataloguePrefix = prior && prior.pitch >= 0 && prior.slot.phrase.start === slot.phrase.start
          ? earlier && earlier.pitch >= 0 && earlier.slot.phrase.start === slot.phrase.start ? [earlier.pitch, prior.pitch] : [prior.pitch] : undefined;
        const catalogueChord = cataloguePrefix ? at((cataloguePrefix.length === 2 ? earlier! : prior!).slot.start).classes : undefined;
        const affinity = cataloguePrefix && catalogue.nextPitchAffinity(cataloguePrefix, catalogueChord!, scaleClasses,
          options.blockTypeWeights, slot.phrase.motif, Math.max(0, previousSounds - cataloguePrefix.length), direction);
        const lowest = state.last < 0 ? options.rangeMin : Math.max(options.rangeMin, state.last - leap);
        const highest = state.last < 0 ? options.rangeMax : Math.min(options.rangeMax, state.last + leap);
        for (let pitch = lowest; pitch <= highest; pitch++) {
          let role = stableRoles[pitch];
          if (!role) {
            if (options.tension === 0 || index === finalIndex) continue;
            if (overlaps.length === 2 && event.classes.has(mod(pitch)) && !overlaps[1].classes.has(mod(pitch))
              && event.end - slot.start >= 240 && slot.start + slot.duration - event.end <= BEAT) role = 'SUSPENSION';
            else if (slot.appoggiatura && slot.duration <= BEAT && state.last >= 0 && Math.abs(pitch - state.last) > 2 && scaleClasses.has(mod(pitch))) role = 'APPOGGIATURA';
            else if (!accented && state.last >= 0 && prior?.role === 'CHORD' && Math.abs(pitch - state.last) <= 2 && slot.start + slot.duration < event.end) {
              role = scaleClasses.has(mod(pitch)) ? 'PASSING' : options.chromaticApproaches ? 'CHROMATIC' : undefined;
            }
            if (!role) continue;
          }
          const movement = state.last < 0 ? 0 : pitch - state.last;
          if (nextLoopArrival) {
            const first = state.first < 0 ? pitch : state.first;
            // A stable ending must be within one leap of the first pitch and reachable from here.
            const low = Math.max(options.rangeMin, first - leap, pitch - remainingReach);
            if (nextLoopArrival[low] > Math.min(first + leap, pitch + remainingReach)) continue;
          }
          if (prior && prior.pitch >= 0 && pending(prior.role) && (pending(role)
            || (prior.role === 'SUSPENSION' ? movement >= 0 || movement < -2
              : movement === 0 || Math.abs(movement) > (prior.role === 'CHROMATIC' ? 1 : 2)))) continue;
          if (index === finalIndex && options.ending === 'CLOSED' && event.classes.has(0) && mod(pitch) !== 0) continue;
          if (index === finalIndex && options.ending === 'LOOP' && state.first >= 0 && Math.abs(pitch - state.first) > leap) continue;
          let score = state.score + preferences[pitch] + slot.duration / BEAT * (pending(role) ? -(1 - options.tension / 100) : accented ? 2 : 0.5)
            - Math.abs(pitch - origin - arc) * 0.18;
          if (reusedPitch !== undefined) score -= Math.min(12, Math.abs(pitch - reusedPitch)) * (1.8 * pitchReuse);
          if (state.last >= 0) {
            score -= Math.abs(movement) * 0.3;
            score += direction * Math.sign(movement) * Math.min(3,Math.abs(movement)) * (options.targetDirection === 'ANY' ? 0.35 : 0.6);
            score += movement === 0 ? -0.9 - Math.min(4,Math.max(0,state.run - 1)) * 0.3 : Math.abs(movement) <= 2 ? 0.5 : 0;
            if (state.previous >= 0 && Math.abs(state.last - state.previous) > 4) score += Math.sign(movement) === -Math.sign(state.last - state.previous) && Math.abs(movement) <= 2 ? 1.5 : -1.5;
            if (prior && prior.slot.start < event.start && options.style !== 'MODAL') {
              const before = at(prior.slot.start);
              if (mod(event.root - before.root) === 5 && before.classes.has(mod(before.root + 4))) {
                if (mod(state.last - before.root) === 4) score += movement === 1 ? 5 : -3;
                if (before.classes.has(mod(before.root + 10)) && mod(state.last - before.root) === 10) score += movement < 0 && movement >= -2 ? 4 : -3;
              }
            }
            // Java applies the history penalty only when this note introduces a reversal.
            if (state.previous >= 0 && movement !== 0 && state.last !== state.previous
                && Math.sign(movement) !== Math.sign(state.last - state.previous)) {
              const changes = reversals + (lastDirection && Math.sign(movement) !== lastDirection ? 1 : 0);
              score -= Math.max(0,changes - options.maxDirectionChanges) * 0.8;
            }
            if (motifDirection !== undefined) score += Math.sign(movement) === motifDirection ? 0.8 : -0.4;
            if (affinity) score += affinity(pitch);
          }
          if (arrivalClass !== undefined) score -= Math.min(mod(pitch - arrivalClass),mod(arrivalClass - pitch)) * 0.6;
          if (index === finalIndex && options.ending === 'LOOP' && state.first >= 0) score -= Math.abs(pitch - state.first) * 0.75;
          // Once 32 earlier candidates dominate this score, later ties also lose by serial.
          if (score <= cutoff) continue;
          next.push({ path: state.path, planned: { slot, pitch, role }, score, last: pitch, previous: state.last,
            first: state.first < 0 ? pitch : state.first, phraseFirst: samePhrase && state.phraseFirst >= 0 ? state.phraseFirst : pitch,
            phraseStart: slot.phrase.start, run: samePhrase && prior?.pitch === pitch ? state.run + 1 : 1, lastDirection, reversals, serial: serial++ });
          if (next.length === BEAM_WIDTH * 2) {
            next.sort(rankCandidates);
            next.length = BEAM_WIDTH;
            cutoff = next[BEAM_WIDTH - 1].score;
          }
        }
      }
      // Only surviving candidates need an extended history. Rejected candidates
      // previously copied the entire path just to be discarded by this sort.
      next.sort(rankCandidates);
      const survivors = next.slice(0, BEAM_WIDTH);
      for (const survivor of survivors) {
        // Count adjacent, non-repeating sounded intervals by the phrase of their ending slot.
        // Rests retain the history, but an interval across a rest is never part of it.
        const previous = survivor.path.at(-1)?.pitch ?? -1, pitch = survivor.planned.pitch;
        if (previous >= 0 && pitch >= 0 && pitch !== previous) {
          const direction = Math.sign(pitch - previous);
          if (survivor.lastDirection && direction !== survivor.lastDirection) survivor.reversals++;
          survivor.lastDirection = direction;
        }
        survivor.path = [...survivor.path, survivor.planned];
      }
      beam = survivors;
    }
    result = beam[0]?.path;
  }
  if (!result) throw new RangeError(grid
    ? 'No contextual melody fits this pattern with the current harmony, range, leap and ending settings.'
    : 'No contextual melody satisfies the range, leap and ending constraints.');
  const [low,high] = velocityBounds(settings,[80,105]), pattern: Pick<PhraseNote, 'midi' | 'startBeat'>[] = [];
  const skeleton: { midi: number; rhythm: number }[][] = events.map(() => []);
  const articulation = (settings.articulationContrast ?? 0) / 100, contrast = (settings.velocityContrast ?? 0) / 100;
  const length = (settings.noteLengthMultiplier ?? 100), swing = (settings.swingPercent ?? 50) / 50 - 1;
  const performedStart = (tick: number, event = at(tick)) => grid ? tick / BEAT
    : Math.max(event.start / BEAT, Math.min((event.end - 1) / BEAT, tick / BEAT + (tick % BEAT === BEAT / 2 ? swing * 0.5 : 0)));
  const notes = result.flatMap((note,index,path) => {
    const slot = note.slot, event = at(slot.start);
    pattern.push({ midi: note.pitch < 0 ? -1 : note.pitch + tonic + (settings.transpose ?? 0), startBeat: slot.start / BEAT });
    skeleton[events.indexOf(event)].push({ midi: note.pitch < 0 ? -1 : convertScalePitch(note.pitch,notesInScale,scaleNotes('major')), rhythm: slot.duration / BEAT });
    if (note.pitch < 0) return [];
    const performance = new JavaRandom(baseSeed ^ tickSeed(slot.start) * 0xd1b54a32d192ed03n);
    let velocity = low + performance.nextInt(high - low + 1);
    if (slot.arrival && performance.nextInt(100) < (settings.accents ?? 100)) velocity = Math.min(high,velocity + Math.max(1,Math.trunc((high-low)/4)));
    const startBeat = performedStart(slot.start, event), horizon = event.end / BEAT - startBeat;
    const beats = slot.duration / BEAT;
    const duration = (grid ? beats : beats * 0.95 * (0.9 + performance.nextDouble() * 0.1)) * length / 100;
    let gate = Math.min(duration,horizon);
    const subdivision = slot.start % BEAT;
    const anticipation = subdivision !== 0 && subdivision + slot.duration > BEAT;
    const ornament = pending(note.role);
    if (contrast !== 0) {
      const afterRest = path[index - 1]?.slot.rest;
      const downbeat = slot.start % (options.beatsPerBar * BEAT) === 0;
      const emphasis = slot.arrival ? 1 : anticipation ? 0.9 : downbeat ? 0.8 : afterRest ? 0.7
        : subdivision === 0 ? 0.55 : ornament ? 0.1 : 0.25;
      // Fade the seeded performance into the phrased dynamic profile within the user's velocity range.
      const weight = contrast > 0 ? emphasis : 1 - emphasis;
      velocity = Math.round(velocity + Math.abs(contrast) * (low + (high - low) * weight - velocity));
    }
    if (articulation !== 0) {
      const landmark = slot.arrival || anticipation || slot.duration >= BEAT && !ornament;
      const amount = landmark ? 0.45 : ornament ? -0.55 : -0.4;
      const factor = 1 + amount * articulation;
      if (factor > 1) {
        let next = index + 1;
        while (next < path.length && path[next].pitch < 0) next++;
        const room = next < path.length ? performedStart(path[next].slot.start) - startBeat : horizon;
        // Extend landmarks up to the next attack. Any overlap already requested by Note Length is preserved.
        gate = Math.min(gate * factor, Math.max(gate,room), horizon);
      } else {
        gate *= factor;
      }
    }
    return [{ id: `melody-${index}`, midi: Math.max(0,Math.min(127,note.pitch + tonic + (settings.transpose ?? 0))), startBeat,
      durationBeats: Math.max(1 / BEAT,gate), velocity }];
  });
  // The app's phrase contract uses four beats per chord; arrangement mapping then
  // restores each actual duration. Plan on actual beats, invert that mapping once here.
  const gridBeat = (beat: number) => {
    if (beat >= total / BEAT) return events.length * 4;
    const event = at(Math.max(0,beat * BEAT));
    return events.indexOf(event) * 4 + (beat * BEAT - event.start) / event.duration * 4;
  };
  const onset = (beat: number) => grid ? Math.round(gridBeat(beat) * hits / 4) * 4 / hits : gridBeat(beat);
  return { notes: notes.map(note => {
    const startBeat = onset(note.startBeat);
    return { ...note, startBeat, durationBeats: gridBeat(note.startBeat + note.durationBeats) - startBeat };
  }),
    pattern: pattern.map(note => ({ ...note, startBeat: onset(note.startBeat) })),
    skeleton: skeleton.map((notes,index) => notes.map(note => ({ ...note, rhythm: note.rhythm * 4 * BEAT / events[index].duration }))) };
}
