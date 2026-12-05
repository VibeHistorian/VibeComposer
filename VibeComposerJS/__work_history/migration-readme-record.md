> Archived 2026-10-11 from [README.md](../README.md). This historical snapshot preserves completed implementation records, validation evidence and their original planning context. Earlier limitations and next-step statements describe the checkpoint at the time; the [active backlog](../CONTEXTUAL_CONTROLS_PLAN.md) and [remaining inventory](../CONTROL_PLACEMENT_MAP.md) are authoritative for unfinished work. Read this record only when that history or detailed provenance is needed.

# VibeComposerJS

The starting point for the Angular rewrite of VibeComposer. The desktop window is provided by Wails v2; the UI lives in `frontend/` and Go methods exposed to Angular live in `App`.

This project is separate from the existing Java application. The rewrite can move feature by feature while the Java app remains available as a reference and working product.

Then start the desktop app from this directory:

```powershell
wails dev
```

Wails runs the Angular dev server and refreshes the desktop window as the UI changes. Its frontend install and build commands are configured in `wails.json`.

To work on the UI in a browser without starting Wails:

```powershell
cd frontend
npm install
npm start
```

The Angular shell reports when it is running outside Wails. To make a desktop build, run `wails build`; the generated application is written under `build/bin/`.

## Project layout

```text
VibeComposerJS/
  App.go                 Go methods bound to the web UI
  main.go                Wails desktop entry point
  frontend/
    src/app/core/        Wails bridge and app-wide services
    src/app/features/    Angular feature areas for the rewrite
    src/app/shared/      Reusable UI pieces
    src/styles.css       Global visual system
  wails.json             Wails and Angular development/build commands
```

The starter bridge is intentionally small. Add generator operations to Go only when they need native or long-running work; keep presentation and interaction in Angular. Wails generates its JavaScript bindings during `wails dev` / `wails build`.

## Audio playback

Browser and desktop playback use `webaudio-tinysynth` 1.1.3 with its higher-quality GM synthesis bank. Instrument programs select individual presets; percussion pitches 35–81 select the GM drum map. Sounds are synthesized locally without sample downloads. These are synthesized approximations of acoustic instruments.

`frontend/src/app/core/audio/tiny-synth-engine.ts` adapts the bank to the existing playback scheduler and per-track mixer buses. One engine and AudioContext are reused across transport starts and LIVE reloads. Each note owns its sources, envelopes and release time, preserving overlapping notes and independent track programs even when exported MIDI channels match. Stop, pause and LIVE crossfades cancel every operator, including queued percussion. MIDI export still uses the stored track programs and channels.

The adapter deliberately uses the pinned library's `_note`, `_releaseNote`, timbre bank and voice handles: the public channel/pitch note-off API cannot express independent overlapping voices. Revalidate this bridge before upgrading TinySynth. The engine's internal housekeeping timer remains a single app-lifetime timer; it is not recreated per track or reload.

From `frontend/`, run `npm run test:playback` for transport/routing checks and `npm run test:synth:browser` for actual Chromium offline audio rendering of GM presets, percussion, distinct bass timbres and voice cancellation. The browser test auto-detects Chrome/Edge, or accepts `OVERVIEW_TEST_BROWSER` pointing to a Chromium executable.

## UI organization

Build VibeComposerJS as one persistent music workspace. Keep grouped instrument tracks at left, arrangement and dense score together in the center, selection-aware settings at right, and playback plus editable key, mode, transpose, and tempo in the bottom transport. Primary chord setup sits above Tracks, and a mixer icon opens the mixer popup.

Arrange sections directly in the canvas. Selecting a score note or choosing Edit notes in the track inspector opens the relevant piano roll or drum grid, including empty tracks; Apply commits the phrase and returns to arrangement, while Cancel discards the draft. Group selection exposes settings shared by that instrument type, and track selection exposes its local generator and instrument settings.

Melody is the first role and uses a red theme. Its current role shell supports manual notes, independent instruments/channels/mixing, arrangement presence and MIDI export; automatic melody generation is not available yet. Existing saved projects retain their tracks: use + in Melody to add the first melody track. Any role may be empty and added back; the project retains at least one track. See the P1a checkpoint in [CONTEXTUAL_CONTROLS_PLAN.md](contextual-controls-record.md) for the next block-generator slice.

Section part settings offer Freeze and Copy workflows in the quick panel header. Select destination section headers, then click the source cell or track; Copy shows the count and excludes the source. Copy preserves destination exceptions; Copy All snapshots each current track's effective values independently. Hover text explains the actions. Freeze keeps current part values from following inherited settings; new tracks still inherit. Reset cell + track overrides clears both local layers for a group. Each action is one undo step. See the P7a checkpoint in [CONTEXTUAL_CONTROLS_PLAN.md](contextual-controls-record.md).

Fill and Fill flip select which progression chords generate notes for Bass, Chords, Arpeggio and Drums at global or section-local scope. Java's ODD means the second/fourth/etc. chords, EVEN the first/third/etc.; HALF1 uses the first floor(n/2), HALF2 the remainder. Flip reverses the choice (flipped ALL is silence). Fill preserves section presence and timing; saved manual notes still replace generated notes. See the P4a checkpoint in [CONTEXTUAL_CONTROLS_PLAN.md](contextual-controls-record.md).

Chords also expose Hits, Shift and Pattern flip beside their Rhythm pattern picker, including one-six, euclid and custom. Hits subdivides each four-beat chord; Shift rotates the rhythm, and Pattern flip swaps notes/rests within that grid. Euclid distributes the requested Pulses (default 4) across Hits. Pulses is capped at Hits during generation but retained when Hits is reduced. Custom exposes an editable 32-cell grid: click/drag paints notes/rests with one undo entry, and reducing Hits retains hidden cells. The compact preview and both editors share the generator's pattern logic. Custom velocities enables 0–127 per-subdivision sliders in place of random Min/Max dynamics; zero silences a hit. Disabling retains the 32-cell grid. Velocity values stay at their displayed subdivision when rhythm Shift/Flip changes. Fill still controls which whole chords play. Rhythm identities and static masks come from `frontend/src/app/core/music/rhythm-patterns.ts`; UI, validation, model types and generators share that catalogue, with explicit subsets for currently supported role consumers. See P4b–P4e in [CONTEXTUAL_CONTROLS_PLAN.md](contextual-controls-record.md).

Use the feature and shared UI READMEs for the workspace behavior and Angular ownership boundaries. Preserve useful density in piano rolls and drum grids, use role colors consistently, and use shared theme tokens for the rest of the interface.

## Workspace and MIDI project import (2026-12-05)

The app uses one persistent workspace with grouped Tracks, arrangement/score, contextual musical editors, a mixer popup and bottom transport. Melody uses the current block generator; all five roles support independent tracks, manual-note replacement, history, persistence and playback/MIDI output. Role totals support zero tracks, including an empty project.

Use **Open…** to load a beat-based format 0 or 1 MIDI file as a project. The importer preserves note timing, velocities and instrument programs, and uses meter, tempo and markers to build the arrangement. It estimates track roles and harmony and stores the performance as editable section phrases. The project opens in a new tab by default and follows the existing replacement preference. The import status reports approximations such as skipped automation or material that exceeds project capacity.

Imported drums are split by MIDI note number. The first 15 sounds get their own tracks and sounds 16 onward share the last track. Playback and General MIDI output retain the original pitches. Chromatic MIDI output uses one slot for the shared track.
