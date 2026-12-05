# Contextual controls: future work

[Completed contextual controls](__work_history/contextual-controls-record.md)

Scope reviewed 2026-12-05. Only the items under Planned work are implementation commitments. Other Java differences below are outside this plan and must not be promoted into work without a new scope decision.

Use [translation rules](TRANSLATION_RULES.md), [workspace contracts](WORKSPACE_CONTRACTS.md), the [frontend entry map](frontend/AGENTS.md), and the [project ownership guide](frontend/src/app/core/project/README.md) for enduring implementation contracts. [CONTROL_PLACEMENT_MAP.md](CONTROL_PLACEMENT_MAP.md) owns Java symbol lookups and exclusions. Do not duplicate those rules or completed checkpoint narratives here.

## Planned work

The following groups describe scope, not a mandatory delivery order. Define interactions between timing, variations, section instruments, locks and links before implementing their shared resolution paths.

### Harmony spice options and persistent progression constraints

- Add controls for allowed spice families, parallel spice chance, force-to-scale behavior and slash-chord chance. Trace the relevant Java consumers and integrate the options with the project’s existing spiciness setting.
- Extend first/last-chord constraints beyond the Chordlet picker session. Define saved project settings for automatic progression generation and decide whether a constraint specifies a root or a chord quality as well. Define how constraints interact with progression strategy, short progressions and explicit Chordlet edits.
- Validate seeded generation, saved policy values, history and the resulting shared harmony used by dependent parts and exports.

### Global custom chord durations

- Add editable project-level durations alongside the primary Chordlets, with validated positive beat values and explicit reset to default timing.
- Define how durations follow chord add/remove/reorder and progression generation, and how section duration overrides inherit or replace them.
- Resolve chord boundaries once for all roles, phrase dependencies, score, playback, loops and MIDI/audio export. Persist durations with project history and JSON/session state.
- Show each slot’s duration as a proportion of the total width. A two-beat slot is half as wide as a four-beat slot.

### Scale inference from an open phrase

- Infer candidate scales from the open phrase draft, including material imported through the phrase editor’s MIDI import workflow. Offer explicit application to project or section context. Keep note pitch changes under the phrase editor’s own Apply actions.
- Validate representative generated, manual and imported phrases, candidate stability, scoped application, persistence and shared harmony consumers.

### Global swing, swing unit and beat duration multiplier

- Add project musical settings for global swing and beat duration multiplier, with an explicit enable/inherit model where needed.
- Add a swing unit multiplier choice to control the rhythmic subdivision swing acts on. Define supported choices, defaults and interaction with beat duration multiplication and section timing.
- Define precedence against part swing and section timing overrides, including each role's musical exceptions. Specify whether any Apply action writes scoped values or changes a resolved project setting; do not mix those semantics.
- Apply timing once through shared resolution. Score boundaries, dependent rhythms, playhead, loops, playback, tempo maps and MIDI/audio export must agree.

### Context-aware sidechaining

- Redesign pattern sidechaining for Angular's active project, role, track and section contexts. Define the musical transformation from the Java consumer before designing its controls.
- Provide explicit source and destination selection, with a visible scope summary. A section action must use same-section resolved source material and affect only its chosen destinations.
- Define handling for absent, muted, empty and manual sources, local overrides and incompatible roles. Preserve unrelated settings and manual-note ownership.
- Specify whether an operation writes a rhythm patch or establishes a continuing dependency. Coordinate continuing dependencies with parameter linking and reject dependency cycles.
- Preview changes before one historical Apply; Cancel must discard the draft. Java's All/Tab layout and automatic-on-Compose option are not requirements.

### Arrangement variations

The [arrangement variations plan](ARRANGEMENT_VARIATIONS_PLAN.md) tracks shared harmony and timing, additional fills and ramps, Melody-source events and interactions with locks and links.

### Instrument pool presets

- Extend the built-in instrument pool selector with named, user-configurable pools for instrument choices and rerolls. Pool presets contain instrument membership, not track settings or manual phrases.
- Support creating, editing, deleting, importing and exporting pools, plus resetting to app defaults. Define reset behavior for custom pools and current selections before implementation.
- Validate instruments and percussion compatibility, empty/duplicate entries, name collisions, deleted presets and invalid imports. Specify how current track instruments outside a selected pool are displayed and treated on the next reroll.
- Separate the reusable preset library from project references or snapshots so exported projects have explicit, reproducible pool membership on another installation. Define history for project selection and independent persistence for the library.
- Preserve deterministic selection from a stable pool order and honor locks and links.
- Later, ship optional importable genre pools such as EDM and Pop through the same format. Shipping those collections is a later extension, not a prerequisite for the editor.

### Section-specific instrument identity

- Add a sparse instrument override for a section and track, with explicit inheritance, reset, copy and duplication behavior. Keep instrument identity separate from musical part patches and track presence.
- Provide contextual editing with a visible indication of the effective instrument and its source. A section edit must not silently change the global track instrument.
- Resolve instruments at section boundaries for playback and export. Handle overlapping notes and pickup/tail notes by their owning section; avoid program changes retimbreing another active voice on a shared MIDI channel.
- Define channel allocation/export strategy, percussion compatibility, source deletion and interaction with pool presets, parameter links and randomization locks.

### Instrument and linked-value locks

- Replace dedicated instrument-lock buttons with the instrument parameter’s lock while preserving existing lock behavior and accessibility.
- Define how the unified instrument lock behaves during copy and duplication. Specify how individual and combined parameter locks interact with linked values.

### General parameter linking

- Allow a compatible parameter to follow another parameter by stable source identity. Instrument choice is one supported use case, not a separate instrument-only system.
- Define eligible parameter types, source/destination scopes and compatibility rules. Establish direct value-following first; transformations or cross-type mappings require separate design.
- Show the resolved value and link source, provide link/unlink actions, and specify whether unlinking keeps the effective value or restores local inheritance.
- Propagate source edits and rerolls through a shared resolver. Define interactions with section overrides, pool restrictions, manual notes and per-control locks.
- Handle chains, reject cycles, and specify missing/deleted sources, duplication and import validation. Resolve links deterministically without reactive update loops or extra history entries for derived values.
- Persist link definitions, preserve independent track identities, and make score, generators, playback and exports consume the same effective values.

## Far-future candidates

These ideas are deferred and are not current implementation commitments.

### Free audio tracks (likely desktop-only)

- Allow imported audio clips to play alongside MIDI/synth tracks in free waveform lanes below the main arrangement rows. Preserve the arrangement's visible height; access additional lanes through the existing scroll area and share its timeline, zoom and playhead.
- Likely target the desktop app so source audio can remain on disk, with project metadata storing file references rather than embedding full audio files. Browser support is undecided; durable disk access and reference persistence are reasons to prefer desktop support.
- Before implementation, define relative/absolute reference handling, missing or moved file relinking, project portability and optional asset collection. Keep audio data out of project JSON and undo snapshots.
- Resolve tempo behavior, section moves/deletion/regeneration, seeking and looping, live MIDI edits, shared mix controls, audio export and decoded-audio memory limits. Recording and pitch-preserving time stretching require separate scope decisions.

## Other remaining differences: no implementation planned

These are scope boundaries, not a deferred delivery queue. Existing exclusions and Angular-specific contracts documented in the linked owners above remain authoritative.

| Family | Difference remaining outside the planned scope |
| --- | --- |
| Harmony generation | Java repeat policy, chord formula and long-progression similarity controls; Java N/S/Dd shortcuts; copy-generated-chords preference. |
| Melody custom durations | Optional non-strict duration reassignment and MIDI transfer inside the duration popup. Dedicated Java duration-oracle evidence remains a validation gap, not a claim of full parity. |
| Drum-driven Melody accents | `melodyRhythmAccents`, mode and pocket postprocessing. Do not fold these into part Accent or implicitly add them to sidechaining. |
| Imported Melody source | Java's dedicated imported-Melody source/scale policy and separate drop area stay excluded; use the phrase editor’s MIDI import and the scale inference proposed above. |
| Other global musical/output rules | Arpeggio-affects-BPM, global note-length multiplier, MIDI stretch, and Java global force-scale rules. |
| Automatic/batch behavior | Compose timing randomization, ordered transpose generation, automatic sidechaining, pattern-pause policy, transpose batch actions and automatic reset of customized settings on Compose. Dedicated section recompose/replace actions are also outside scope. |
| Other preferences | Java playback-position/pause/start/snap/preview options, configurable MIDI CC/channel-copy behavior, velocity-value/pattern presentation options, regeneration-history policy, timestamp preference and permissive out-of-range values. |
| Instrument policy beyond presets | Java-specific banned-instrument/all-instrument/reinitialization switches need not be reproduced as separate controls. Design preset membership and reset behavior directly. |

## Validation for future changes

For each slice, trace UI → saved model → effective resolver → musical/output consumer. Define defaults, scope precedence, manual ownership, reset/copy behavior, validation, history and JSON/session persistence before exposing an active control. Keep random streams explicit and distinguish Java comparisons from intentional Angular behavior.

Run the relevant checks from the [frontend test guide](frontend/scripts/README.md). Build production assets before affected browser suites. Review both editors, expanded/collapsed headers, mixed scopes, section ranges, keyboard/device alternatives and history/persistence. Include 30-track layouts at 1440/780px and the arrangement zoom/device-scale matrix when changes affect workspace layout. Record fresh evidence for each delivered slice; do not treat old test counts as acceptance.
