import type { ArrangementSection, SectionType } from '../project/arrangement.model';
import type { SectionTypeChanceSettings } from '../project/section-type-chances';
import type { CompositionTrack } from '../project/track.model';

export interface ArrangementIntent {
  /** Orchestration density and anticipation are independent, normalized 0–1. */
  readonly energy: number;
  readonly tension: number;
  readonly motion: 'establish' | 'rise' | 'sustain' | 'release' | 'resolve';
}

export interface PresenceTexture {
  readonly energy: number;
  readonly buildupLimit: number;
  add(track: CompositionTrack): void;
  benefit(track: CompositionTrack): number;
}

const PROFILES: Record<SectionType, readonly [number, number]> = {
  INTRO: [.2, .1], VERSE1: [.4, .2], VERSE2: [.45, .25], VERSE3: [.55, .35],
  BUILDUP1: [.6, .7], BUILDUP2: [.7, .95],
  CHORUS1: [.7, .25], CHORUS2: [.8, .3], CHORUS3: [.9, .35], CLIMAX: [1, .4],
  BREAKDOWN: [.25, .15], CHILL: [.35, .2], HALF_CHORUS: [.65, .2], OUTRO: [.15, 0],
};

/** Derived from the current ordering, so moving/changing sections cannot leave stale intent.
 * Future variations can consume this without interpreting section names themselves.
 */
export function resolveArrangementIntent(sections: readonly Pick<ArrangementSection, 'type'>[], index: number): ArrangementIntent {
  const [energy, tension] = PROFILES[sections[index].type];
  const previous = index > 0 ? PROFILES[sections[index - 1].type] : undefined;
  const next = sections[index + 1] ? PROFILES[sections[index + 1].type] : undefined;
  const motion = !previous ? 'establish' : !next ? 'resolve'
    : previous[1] - tension > .3 ? 'release'
    : energy > previous[0] || tension > previous[1] ? 'rise' : 'sustain';
  return { energy, tension, motion };
}

/** One shared ranking per reroll retains track identity across adjacent sections.
 * Preferences are selection weights, not independent coin flips. Zero is a hard exclusion.
 * Presence stays explicit; intent never changes notes, patches or manual ownership.
 */
export function generateContextualPresence(
  tracks: readonly CompositionTrack[],
  sections: readonly (Pick<ArrangementSection, 'type'> & Partial<Pick<ArrangementSection, 'trackPresence'>>)[],
  preferences: SectionTypeChanceSettings,
  random: () => number,
  targetIndex?: number,
  analyze?: (index: number, intent: ArrangementIntent, eligible: readonly CompositionTrack[]) => PresenceTexture,
): Readonly<Record<string, boolean>>[] {
  const identities = new Map(tracks.map(track => [track.id, .25 + random() * 1.5]));
  let previous: Readonly<Record<string, boolean>> = {};
  let previousEnergy = 0;
  return sections.map((section, index) => {
    if (targetIndex !== undefined && index !== targetIndex) {
      previous = section.trackPresence ?? {};
      if (analyze && index + 1 === targetIndex && resolveArrangementIntent(sections, targetIndex).motion === 'release') {
        const present = tracks.filter(track => previous[track.id]);
        const texture = analyze(index, resolveArrangementIntent(sections, index), present);
        for (const track of present) texture.add(track);
        previousEnergy = texture.energy;
      }
      return previous;
    }
    const intent = resolveArrangementIntent(sections, index);
    const weights = preferences[section.type];
    const eligible = tracks.filter(track => weights[track.role] > 0);
    const presence: Record<string, boolean> = Object.fromEntries(tracks.map(track => [track.id, false]));
    if (!eligible.length) {
      previous = presence;
      previousEnergy = 0;
      return presence;
    }
    const texture = analyze?.(index, intent, eligible);
    const buildup = intent.tension >= .7;
    const release = intent.motion === 'release';
    const budget = Math.min(eligible.length, Math.max(1, Math.ceil(tracks.length * intent.energy)));
    let selected = 0;
    const add = (track: CompositionTrack) => {
      if (presence[track.id]) return;
      presence[track.id] = true;
      selected++;
      texture?.add(track);
    };
    const score = (track: CompositionTrack): number => {
      // Keep the rhythm foundation at releases; anticipation favors pulse over bass weight.
      const foundation = intent.energy >= .65 && (track.role === 'bass' || track.role === 'drums') ? 2 : 0;
      const anticipation = intent.tension >= .7 && track.role === 'drums' ? 3 : 0;
      const anchor = track.role === 'chords' || track.role === 'melody' ? .35 : 0;
      return foundation + anticipation + anchor + weights[track.role] / 100
        + identities.get(track.id)! + (previous[track.id] ? .6 : 0)
        + (texture?.benefit(track) ?? 0);
    };
    const best = (candidates: readonly CompositionTrack[]): CompositionTrack | undefined => {
      let winner: CompositionTrack | undefined;
      let highest = -Infinity;
      for (const track of candidates) {
        const value = score(track);
        if (value > highest || value === highest && winner && track.id.localeCompare(winner.id) < 0) {
          winner = track;
          highest = value;
        }
      }
      return winner;
    };
    const selectRole = (roles: readonly string[]) => {
      const candidate = best(eligible.filter(track => roles.includes(track.role)));
      if (candidate) add(candidate);
    };
    // Anchor sparse passages in pitched material whenever available.
    selectRole(['melody', 'chords', 'arpeggio', 'bass']);
    if (intent.energy >= .65) {
      selectRole(['bass']);
      selectRole(['drums']);
    } else if (intent.tension >= .7) selectRole(['drums']);
    const priorIntent = index > 0 ? resolveArrangementIntent(sections, index - 1) : undefined;
    const retain = priorIntent && intent.energy >= priorIntent.energy && !release;
    if (texture && retain) {
      for (const track of eligible) if (previous[track.id]) add(track);
    }
    // Reserve room for the release when the buildup already has sufficient weight.
    while (selected < budget && (!texture || !buildup || texture.energy < texture.buildupLimit)) {
      const candidate = best(eligible.filter(track => !presence[track.id]));
      if (!candidate) break;
      add(candidate);
    }
    // Use up to one more layer to restore contrast on a weak release.
    if (texture && release && previousEnergy > 0 && texture.energy < previousEnergy * 1.05) {
      const candidate = best(eligible.filter(track => !presence[track.id]));
      if (candidate) add(candidate);
    }
    if (!texture && retain) {
      for (const track of eligible) if (previous[track.id]) add(track);
    }
    previousEnergy = texture?.energy ?? 0;
    previous = presence;
    return presence;
  });
}
