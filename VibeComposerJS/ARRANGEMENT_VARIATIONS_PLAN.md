# Context-aware arrangement variations

[Completed variation work](__work_history/arrangement-variations-record.md)

This plan expands the remaining arrangement-variation work in the [contextual controls backlog](CONTEXTUAL_CONTROLS_PLAN.md).

## Shared harmony and timing

Design automatic key changes, chord substitutions and tempo changes as shared musical context. Specify precedence against explicit harmony and timing overrides, propagation to dependent phrases, and channel and export consequences. Coordinate timing changes with project-wide durations and swing before exposing them. Use the existing harmony selection path for explicit choices.

## Further fills, Melody-source events and ramps

- Add harmonic and contour fills, multi-instrument drum fills, and adapters for more rhythm types and instruments. Specify which layer owns each fill and how it can be combined with other changes. Use section intent to guide candidate selection while keeping it independent of presence and explicit musical or manual overrides.
- Design continuous register ramps and beat-window contour lifts. Keep register movement octave-safe and treat activity, tension and weight as musical tendencies. Bass can retain its foundation at a peak, and quiet solo material can retain its activity.
- Define how Melody-source events affect dependent rhythms. Realize any event that changes source onsets before publishing dependency maps. Share the result across score, loops, playback and MIDI/audio export.
- Resolve new event windows against actual section and chord durations, including short sections and nonuniform timing. Define ownership of onsets, sustains, pickups and tails across repeated slots. Specify whether manual regions block an event or split its eligible window, and preserve manual notes and seeded phrase identity outside that window.

## Additional strength and allocation controls

- Add further typed strengths where the consumer supports a meaningful adjustment, such as fill spacing or window length and velocity-envelope window or curve. Define concrete units, defaults, bounds and compatibility for each operation. Capture values on saved choices so later project default changes leave their realization intact.
- Design conflict and application order before allowing multiple operations on one track. Keep functional compatibility and manual ownership distinct from automatic suitability, allocation and budget.
- Define how automatic variations honor individual parameter locks and future links. Decide how links to a variation-affected value and locks on a linked destination resolve through the shared effective-settings path. Reject dependency cycles before activation.
- Consider optional renderer-specific default profiles. Keep user controls compatible with the actual sound source. Instrument-pool audition can inform defaults.

## Validation

Trace new behavior from command or UI through saved state, effective resolution and the musical consumers. Check exact-seed determinism, stream isolation, meaningful effects, shared budgets, explicit override precedence, absent tracks, manual ownership, import rejection, history, duplication/deletion and dependent rhythms.

Use multi-seed output checks, music theory and established arrangement practices when expanding the catalogue. Listening through a soundfont, synth or DAW is optional feedback. Run the relevant functional checks and production build. For UI changes, use the relevant browser suites and cover 30-track layouts at 1440px and 780px, arrangement zoom and device scale, and accessible interactions. See the [frontend test guide](frontend/scripts/README.md).
