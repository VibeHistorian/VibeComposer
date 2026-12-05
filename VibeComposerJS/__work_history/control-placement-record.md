> Archived 2026-10-11 from [CONTROL_PLACEMENT_MAP.md](../CONTROL_PLACEMENT_MAP.md). This historical snapshot preserves completed implementation records, validation evidence and their original planning context. Earlier limitations and next-step statements describe the checkpoint at the time; the [active backlog](../CONTEXTUAL_CONTROLS_PLAN.md) and [remaining inventory](../CONTROL_PLACEMENT_MAP.md) are authoritative for unfinished work. Read this record only when that history or detailed provenance is needed.

# Legacy control placement map

Companion to [CONTEXTUAL_CONTROLS_PLAN.md](contextual-controls-record.md). Symbols reflect the Java source inspected on 2026-10-08. Multiple symbols on a row form a related control family; each must be traced independently before porting. This is a placement backlog, not a claim of completed TypeScript parity.

P5b/P6f (2026-10-10) completes the supported Chords Pattern join, Transition chance/split, Strum/type and Strum pause consumers with scoped editors. Expanded Tracks headers now expose Strum/Struminess, Split/Max transition, Max strum pause and Expand; Sustain chance already belongs to instrument policy. Struminess deliberately fixes Java's ignored argument while preserving its weights at 50. See the contextual checkpoint for seed/duration alignment changes and remaining advanced exclusions; the 288-case oracle compares complete musical phrases, not unseeded GUI rerolls.

## Pre-P5 alignment (2026-10-09)

The contextual plan's **P1b → P4f → P4g** gates take precedence over earlier stage labels in this inventory. Before P5, deliver current block-based Melody with minimum controls, single-pitch drum tracks, and shared musical controls in every applicable role. Earlier Chords-only pattern/grid/velocity slices are implementation starting points, not role restrictions. Existing checkpoint descriptions remain historical evidence of the current build.

| Foundation | Java lookup / ownership | Required before P5 |
| --- | --- | --- |
| Block melody | `generation/MelodyGenerator`, `generation/MelodyBlockSkeletonGenerator`, block/target/rhythm/note-processing helpers; `MelodyPanel` → `MelodyPart` | Real deterministic generated phrases; Speed, Fill Pauses, note targets and block structure, applicable shared controls, and the block options required by the supported path. Validate complete supported phrases and seed offsets; extended options remain P5 |
| Drum track identity | `DrumPanel.instrument` starts at 36 → inherited `DrumPart.instrument`; `DrumPhraseGenerator.generateDrumPatternFromPart()` | One selected GM percussion pitch and its own rhythm per default/new track; replace per-track `groove` presets. Combined independent drum tracks form the groove. Keep channel 10 and track-owned identity; initial output omits pitch-changing variations |
| Shared musical controls | `InstPanel` → `InstPart` plus each role's current generation consumer | Extend working controls across applicable roles, including rhythm/custom velocity families and shared musical fields originally tagged P5. Quick and inspector use the same scoped data/commands; expose no inert controls |

Role applicability must follow the current consumer, not merely inheritance. `accents` is declared in `InstPart`, but its musical consumer is `MelodyExpansion`: **Accent is Melody-only**. Split Swing and Accent into distinct controls. Voices/stretch belongs to Chords/Arpeggio. Melody's targets, block structure and generated/custom durations are distinct from the generic rhythm grid. Percussion chooses a drum note rather than pitched transpose. Audit span/repeat and velocity indexing separately per role; do not copy the chord loop into all consumers. Any additional exception needs source evidence; missing TypeScript support is prerequisite work.

## Lookup and destination key

All Java paths in this document are relative to [the Java package](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer). Links identify real source files; symbols are stable search targets even as line numbers change. The old UI is now largely under `gui/`, not directly in `VibeComposerGUI.java`.

- **Q:** between-canvas Part settings panel, with the same complete control in inspector. Available for global role/track and section role/track, where musically supported.
- **I:** detailed musical settings in inspector; no default quick-panel slot. Old global-only values stay global/role settings until a scoped generator consumer exists.
- **H:** track-generation policy directly in expanded Tracks group header. The editable total beside the role name remains visible when collapsed; separate Count/Generate N controls are removed.
- **HI:** advanced track-generation policy, now shown directly in the expanded Tracks group alongside H controls (P6 visual addendum). No reroll policy or actions in the part inspector.
- **Other:** transport, harmony panel, arrangement toolbar/section inspector, track row, mixer, editor, or deferred preferences as specified.

Quick priority is a proposed product decision. Preserve old parameter semantics, not old widget positions. The model/control reference distinguishes a selected value from the policy that chooses it.

## Shared part settings and track actions

Track-row P/dB mini knobs use muted accents at center/unity, an immediate 25% accent floor for any deviation, and a square-root ramp to full accent at either limit. Volume supports silence through +6 dB, retains unity (`-0.0`) as its default, and inverts the configured accent above unity. The mixer and project validation share the same gain limit; fractional linear gain values persist through history and imports.

References: [InstPanel](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/Panels/InstPanel.java), [InstPart](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/Parts/InstPart.java), [VisualPatternPanel](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/Panels/VisualPatternPanel.java).

| Old label/function | UI/model lookup | Destination | Stage/notes |
| --- | --- | --- | --- |
| Transpose | `InstPanel.transpose` → `InstPart.transpose` | Q | P3; part transpose separate from transport transpose |
| Length | `noteLengthMultiplier` | Q | P3; preserve percent units, not score timing length |
| Velocity range | `minMaxVelSlider` → `velocityMin`, `velocityMax` | Q | P3; range control, not track volume; validate ordering |
| Fill ALL/ODD/EVEN/F1…/HALF… | `chordSpanFill`, `fillFlip` → same fields | Q | P4a implemented for Bass/Chords/Arp/Drums at all four scopes; [ChordSpanFill](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/Enums/ChordSpanFill.java); Java ODD starts at the second chord, HALF1 uses floor(n/2), Flip complements the mask |
| Hits, Span, Repeat | `hitsPerPattern`, `chordSpan`, `patternRepeat` | Q | P4g: Hits 1–32 and Span 1–4 across Bass grid paths/Chords/Arpeggio/Drums; Repeat 1–4 is consumed only by Arpeggio. Hits replaces the coarse arp Rate selector; saved Rate supplies 8/16 when Hits is omitted. Actual values, unlike reroll hit rules |
| Rhythm pattern + inverse | `pattern`, `patternFlip` | Q | P4b Chords static patterns + flip, P4c EUCLID, and P4d CUSTOM implemented; [RhythmPattern](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/Enums/RhythmPattern.java). Stored TS full/half/sparse map to FULL/ALT/ONEPER4; one-six maps to ONESIX. MELODY1 remains deferred |
| Euclidean Pulses | `comboPanel.getTruePattern()` / `customPattern` positive-entry count; `InstPanel.getFinalPatternCopy()`, `InstPart.getFinalPatternCopy()`, `RhythmPattern.makeEuclideanPattern()` | Q | P4c Chords: `euclideanPulses` 0–32 (default 4) is an explicit requested count in the translation, capped by Hits when generating. Java derives this count from the first Hits grid cells. Shift rotates the Euclidean grouped list before trimming to Hits; flip complements the result. Preview shares generation logic |
| Pattern grid | `comboPanel` → `customPattern` | Q | Binary rhythm grids remain in quick access and inspector at all supported scopes. Retain 32-cell arrays and commit once per gesture; rotate before Hits truncation. |
| VGRID / custom velocities, velocity grid | `comboPanel` → `customVelocities`; `useCustomVelocities` | I | Inspector only across applicable roles and all four scopes. Velocities address displayed subdivisions without Shift/Flip and allow 0–127, with 0 silent. `useCustomVelocities` enables the retained 32-cell grid; disabling retains it. |
| Rhythm preview | Shared generated rhythm mask | I | Inspector only wherever the role supports the generic rhythm grid; editable custom rhythm grids remain Q. |
| Shift | `patternShift` | Q | P4b/P4c Chords implemented (0–8); static padded repeats and Euclidean grouping rotate before Hits truncation, per `RhythmPattern.getPatternByLength()`/`makeEuclideanPattern()`/`InstPart.getFinalPatternCopy()`. Distinct from Shift% reroll chance |
| Pause%, Split% | `pauseChance`, `exceptionChance` | Q | P4g: Pause on Melody/Chords/Arpeggio/Drums; shared Split on Arpeggio/Drums. Bass consumes neither field; Chords uses a separate advanced transition split. Melody split remains extended P5 work. Phrase probabilities, not reroll rules |
| Swing% | `swingPercent` | Q | P4g: Melody/Chords/Arpeggio/Drums. Bass wrapper does not swing. Chords/Arpeggio/Drums suppress swing for odd Hits. Uses track → cell → section-track precedence; no new global swing override |
| Accent | `MelodyPanel.accents` → `InstPart.accents`; `MelodyExpansion` consumer | I initially | Melody-only, despite base-class storage; P1b/P4g shared-control applicability audit |
| Voices + enable | `chordNotesStretch`, `stretchEnabled` | Q for chords/arp | P4g implemented: 2–6 voices via production reduction/octave expansion semantics; not reroll VOICES mode/bounds |
| Offset | `offset` | Q + I | P4g all roles: −1000…1000 thousandths of a beat; applied after section layout, negative timeline onsets clip at zero |
| Delays, FB Dur., FB Vol. | `feedbackCount`, `feedbackDuration`, `feedbackVol` | I | Inspector only for all roles: count 0–5, duration −2000…2000 thousandths of a beat, velocity 10–150% compounded per echo. Produces MIDI notes; shared timing follows arrangement cropping |
| Seed/Clear seed | `patternSeed` → `patternSeed`, `getPatternSeedWithPartOffset()` | I; Clear seed action | Inspector only for all roles: Java int, zero follows project/track seed; nonzero overrides derived seed before role offsets. P6 retains reroll policy/actions as distinct work |
| Instrument, MIDI channel | `instrument`, `midiChannel` | Track row compact selectors + mixer | P1/P5; base identity stays track-owned; section instrument switching needs a deliberate playback/export design |
| Lock / `?` reroll | `lockInst`, `randomizeButton` | Tracks row; future per-control markers | Whole-track lock/reroll remains. Dedicated instrument lock/reroll buttons removed by user request. Later place a clickable ⍟ beside main/global randomizable controls for independent locks, companion to section inheritance/customization snowflakes |
| Exclude generation | `muteInst` → `InstPart.muted` | Q + I Generate notes | P4g all roles, all four scopes. The row G action is removed; Generate notes remains in the musical editors. Manual replacements remain explicit. Mixer mute and section presence stay independent |
| Volume, pan, solo/mute | `volSlider`, `panSlider`, `soloMuter` | Mixer + row M/S; role M/S after track count; global M/S after LIVE | M/S reflects all/partial/off track states; clicking an active or partial aggregate clears it, clicking off enables it. Enabling solo clears mute and enabling mute clears solo. Middle-click S or the Tracks track/role label solos only that selection; arrangement middle-click retains presence behavior. Group/global gestures use one undo entry and update live mixing; musical velocity remains separate |
| Copy, delete, order | `copyButton`, `removeButton`, `panelOrder`, `orderOffset` | Track row/inspector actions | Preserve IDs and seed-order correspondence; no settings knob |
| MIDI edits/import | `midiMVI`, `customMidi` | In-canvas editor + inspector | P3/P5; section/track phrase ownership must be explicit |

P4g completes the shared rhythm/grid/velocity controls above for Bass's grid paths and Arpeggio, in addition to Chords and Drums. Earlier P4b–P4f table entries describe their first implementation slices. Melody retains its block path. Bass alternating bypasses grid/span/custom velocities, so those controls hide while random bounds remain available. Genuine consumer exceptions and the complete applicability matrix are recorded in contextual checkpoint 12. The new complete Java drum fixtures and shared helper fixtures do not claim complete Java Bass/Chord/Arpeggio generator parity; those existing simplified pitch/articulation paths and advanced options retain their documented P5 limits.

## Role-specific musical controls

| Role | Old control symbols → stored fields | Quick subset | Remaining inspector controls / notes |
| --- | --- | --- | --- |
| Bass | [BassPanel](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/Panels/BassPanel.java): `useRhythm`, `alternatingRhythm`, `doubleOct`, `noteVariation`, `melodyPattern`, `patternJoinMode` → [BassPart](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/Parts/BassPart.java) | Note variance, Octave interval, rhythm picker (`alternating` = Random Alt. Rhythm) | P5a implemented: inspector Pattern join NOJOIN/EXPAND/JOIN at all four scopes; omitted mode retains translated NOJOIN (Java default EXPAND). Alternating bypasses join/grid. Use Pattern and Melody1 Pattern checkboxes are hidden in Java and their fields have no current phrase consumer; omit them. The separate MELODY1 rhythm consumer remains a later section-melody dependency slice. |
| Chords | [ChordPanel](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/Panels/ChordPanel.java): `strum`, `strumType`, `strumPauseChance`, `transitionChance`, `transitionSplit`, `patternJoinMode`, `instPoolPicker` → [ChordPart](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/Parts/ChordPart.java) | Strum + type; Voices from shared controls | Strum Pause, Transition%, transition split, **Pattern join (required for Chords too; Bass P5a does not complete it)**. `instPoolPicker` is a reroll instrument-pool choice: HI, not a note control. P5/P6 |
| Arp | [ArpPanel](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/Panels/ArpPanel.java): `arpPattern`, `arpPatternRotate`, `arpContour`, `arpContourChordMode` → [ArpPart](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/Parts/ArpPart.java): `arpPatternCustom` plus corresponding fields | Pitch direction/picker, Rotate, Voices | P5c implemented: all eight directions, rotation/custom direction, contour/chord-relative contour, octave adjustments and melody correction. Advanced controls in I; all four typed part scopes. MELODY1 rhythm uses same-section Melody context. Pitch direction stays separate from rhythm. |
| Drums | [DrumPanel](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/Panels/DrumPanel.java): `instrument`, `isVelocityPattern` → [DrumPart](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/Parts/DrumPart.java) | Drum-note selector plus shared pattern/velocity and Ghosts | P5d implemented: half-velocity Ghosts, same-section MELODY1 rhythm, inspector Humanize and Q/I immediate Multiply Hits. The groove remains the combined independent track output; Dynamic/Ghosts selection/Overrandomize policies stay P6g. |
| Melody | [MelodyPanel](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/Panels/MelodyPanel.java): `speed`, `fillPauses`, `noteTargets`, `patternStructure`, `patternFlexible`, `maxBlockChange`, `blockJump` → [MelodyPart](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/Parts/MelodyPart.java): `chordNoteChoices`, `melodyPatternOffsets`, corresponding scalar fields | Speed, Fill Pauses, editable block structure and note-target lists | P1b before P5: current block generator and minimum controls, including Flex/Max Block Change/Block Jump as required by the supported path. P5: extended target/block editors and options |
| Melody exceptions/rhythm | `maxNoteExceptions`, `alternatingRhythmChance`, `doubledRhythmChance`, `splitChance`, `noteExceptionChance`, `leadChordsChance`, `startNoteChance` | Split Long% as optional melody knob | P5e part checkpoint implemented: six active controls in I at all four part scopes; musical probabilities and per-chord exception limit, separate from reroll policies. `alternatingRhythmChance` has no current block/expansion consumer and is excluded with its legacy-only branch. Second P5e checkpoint implements global Single note exceptions via `melodyGlobal`, independently of part patches. |
| Melody durations | `customDurationValues`, `customDurationChances` → `customDurationNotes`, `customDurationChances` | Compact duration-editor opener | Full custom rhythm/duration editor in I/editor; coordinate with melody global duration flags. P5 |

Current TS bass `noteVariation`/`octaveInterval` and chord `noteLengthPercent` already cover small parts of these families. The current bass/chord rhythm enums and two arp rates/octaves are simplified generators. P4f now replaces multi-voice drum groove presets with one percussion pitch per track, sharing the rhythm/grid/velocity editor and helpers with Chords. Track identity is a named Java percussion-pool selector in the global track inspector and mixer; section musical patches and Copy/Freeze omit identity. The Tracks label follows the selected pitch. Default/new parts are Kick (36), FULL/four Hits, channel 10. See contextual checkpoint 11 and the complete Java drum phrase fixtures; the remaining cross-role shared controls are still P4g.

The P1a checkpoint added Melody's role identity, red presentation, manual-note editing, instrument/mix/channel routing and section presence. P1b now implements the current generated-block path and minimum musical controls at all four scopes: Speed, Fill Pauses, note targets, block structure, Flex, Max Block Change, Block Jump, Pause, Swing, Melody-only Accent, fill/flip, velocity, length, transpose and Seed. The implementation lives in `core/music/melody-blocks.ts`/`melody-generator.ts`; the supported fixed inputs and 80 complete Java phrase comparisons are documented in [the fixture instructions](java-fixtures-record.md) and contextual checkpoint 10. Static block catalogue selection/preferences are implemented in P5e checkpoint 5; chord-driven targeting/inference and remaining extended melody options remain P5; reroll policies remain P6. P4g remains required before P5. Melody presence defaults follow [Arrangement.defaultSections](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/Arrangement.java), whose `Section` constructor arguments use Melody first, followed by Bass, Chords, Arp and Drums.

P4a fill consumers: `BassPhraseGenerator` skips unfilled chords before shared random draws; `ChordPhraseGenerator` skips before chord-local dynamics; `ArpPhraseGenerator` and `DrumPhraseGenerator` convert excluded slots into rests while retaining their random draws. The translated role generators now consume `chordSpanFill`/`fillFlip` through `core/music/chord-span-fill.ts`. This ports fill masks and their supported consumer behavior without claiming that the remaining simplified rhythm engines have reached complete Java parity. Fill selection is musical Q; the checkbox choosing fills on track rerolls remains H/P6.

## Track-generation policies

Shared [InstGUI](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/gui/InstGUI.java) owns `addPanelButton`, `generatePanelButton`, `randomPanelsToGenerate`: translated as compact Add/Reroll and an editable total beside the role name (H). Separate Count/Generate N controls are removed. Existing tracks retain IDs when rerolled. `enabledCheckBox` is role enable (musical/arrangement control), and `groupFilterSlider` (LP) is mix/device control, not randomization policy. [PartManagerPanel](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/Panels/PartManagerPanel.java) presets/overwrite actions belong in inspector/header menu later; do not mix them into pattern controls.

### Arpeggio

P6a implements the supported policy subset below in expanded Tracks headers and the global Arpeggio inspector: fixed/random/shared hits and weighted 2ⁿ candidates; fills and supported static patterns; max split and length bounds; plus advanced span, transpose, repeat, shift, voices and velocity bounds. Group and individual rerolls update existing unlocked global track bases in one command. Full-track reroll locks are separate from generation enable, presence and mixer mute. Instrument rules, Generate N and automatic Compose triggers remain later P6 slices. Pattern/Fill disabled means preserve the current value in this translation, rather than Java's unconditional FULL/ALL replacement. Transpose now intentionally consults its toggle. Shared hits guarantees equal final hit counts across eligible tracks; Java's later per-track span multiplication is not reproduced. No unimplemented policy control is active.

Source: [ArpGUI](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/gui/ArpGUI.java), especially `initArpGenSettings()` and `createRandomArpPanels()`.

| Old label | Exact symbol(s) | Placement | Relationship |
| --- | --- | --- | --- |
| Arp#, Random#, One#, Limit 2^n | `randomArpHitsPicker`, `randomArpHitsPerPattern`, `randomArpAllSameHits`, `randomArpLimitPowerOfTwo` | H | Choose fixed/random/shared hit counts; Java uses weighted powers-of-two candidates, not an arbitrary divisibility filter |
| Fills, Transpose, Patterns | `randomArpUseChordFill`, `randomArpTranspose`, `randomArpPattern` | H | Policy for choosing corresponding actual part settings; see caveat below |
| VOICES mode/number/Chance | `randomArpStretchType`, `randomArpStretchPicker`, `randomArpStretchGenerationChance` | H | NONE/FIXED/AT_MOST voice expansion policy |
| Max Split%, length bounds | `randomArpMaxExceptionChance`, `randomArpMinLength`, `randomArpMaxLength` | H | Chooses `exceptionChance`/`noteLengthMultiplier`, including fast-arp adjustments |
| Shift%, Max Repeat | `randomArpShiftChance`, `randomArpMaxRepeat` | HI | Chooses actual shift/repeat values |
| Min Vel, Max Vel | `randomArpMinVel`, `randomArpMaxVel` | HI | Writes track velocity bounds on reroll; selected-track velocity range is Q |
| One Inst., Arp#1 Copy Melody Inst. | `randomArpAllSameInst`, `arpCopyMelodyInst` | HI | P6c One instrument shares a program across eligible targets. Skip the special Melody-copy rule by user request; defer universal dynamic source-track selection in every instrument picker (see P6c in the contextual plan) |
| on Compose | `randomArpsGenerateOnCompose` | H | Automatic track-settings generation trigger |
| Clear Seeds | local `clearArpPatternSeeds` action | Header menu / I action | Changes actual part seeds, not policy |

Exceptions: `randomArpUseOctaveAdjustments` (Rand. Oct.) and `randomArpCorrectMelodyNotes` (Correct Notes by Melody) are **I musical role settings**, optionally Q later. `saveToConfig()` writes `useOctaveAdjustments` and `randomArpCorrectMelodyNotes`; [ArpPhraseGenerator](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/generation/ArpPhraseGenerator.java) consumes them during note generation. `arpAffectsBpm` is global musical behavior in I, with a later explicit tempo policy. `randomArpTranspose` is constructed/displayed but the inspected `createRandomArpPanels()` transpose branch does not consult it; record this legacy discrepancy and implement the new policy intentionally, rather than promise parity with an ineffective toggle.

P5c implements the Arpeggio musical octave/correction switches above as `useOctaveAdjustments`/`correctMelodyNotes` through typed effective part inputs at all four scopes. They remain in the musical inspector rather than reroll policy headers.

### Chords

Source: [ChordGUI](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/gui/ChordGUI.java), `initChordGenSettings()`/`createRandomChordPanels()` and config save/load; [ChordGenSettings](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/Panels/ChordGenSettings.java).

| Control family | Exact symbols | Placement |
| --- | --- | --- |
| Automatic generation | `randomChordsGenerateOnCompose` | H |
| Fills, Transpose, Patterns, Vary Length | `randomChordUseChordFill`, `randomChordTranspose`, `randomChordPattern`, `randomChordVaryLength` | H |
| Delay, Strum, Split, strum amount policy | `randomChordDelay`, `randomChordStrum`, `randomChordSplit`, `randomChordStruminess` | H, amount detail HI |
| Voice expansion | `randomChordStretchType`, `randomChordStretchPicker`, `randomChordStretchGenerationChance`, `randomChordExpandChance` | H, expansion detail HI |
| Max Split, sustain, shift, strum pauses | `randomChordMaxSplitChance`, `randomChordSustainChance`, `randomChordShiftChance`, `randomChordMaxStrumPauseChance` | Max Split H; rest HI |
| Velocity bounds | `randomChordMinVel`, `randomChordMaxVel` | HI |

`randomChordVoicingChance` (Flatten Voicing%) is an **I global harmony-generation setting**, not merely a track-reroll checkbox: it is saved in `ChordGenSettings.flattenVoicingChance` and consumed by MidiGenerator, MelodyChordInference and SectionGenerationPlanner. Keep it with detailed harmony and expose scoped variants only when those consumers accept them.

### Drums

Source: [DrumGUI](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/gui/DrumGUI.java), `initDrumGenSettings()`/`createRandomDrumPanels()`; [DrumGenSettings](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/Panels/DrumGenSettings.java).

| Control family | Exact symbols | Placement |
| --- | --- | --- |
| on Compose, Fills, Patterns | `randomDrumsGenerateOnCompose`, `randomDrumUseChordFill`, `randomDrumPattern` | H |
| Max Swing+-, Random Offset | `randomDrumMaxSwingAdjust`, `randomDrumSlide` | H |
| On Generate hits multiplier | `randomDrumHitsMultiplierOnGenerate` | H |
| Dynamic%, Shift% | `randomDrumVelocityPatternChance`, `randomDrumShiftChance` | HI; chooses Ghosts/velocity pattern and shift |
| Multiply Hits By (immediate action) | `randomDrumHitsMultiplier` | Q cell/group action or I | P5d implemented: ×½/×¾/×1½/×2 per effective member, atomic history and CUSTOM repeat/shift reset. Melody rhythm derives its hit count and rejects this action. |
| Humanize | `humanizeDrums` | I musical role setting | P5d implemented as scoped `humanize` (0–100 /10000 beat), production bounded onset/duration variation; omission 0. Manual replacements retain ownership. |
| Mapping, combined export, display ordering | `drumCustomMapping`, `drumCustomMappingNumbers`, `combineDrumTracks`, `bottomUpReverseDrumPanels` | Deferred device/export/UI settings | Keep independent track identity even if export combines drums |

### Bass and melody policies

[BassGUI](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/gui/BassGUI.java) exposes shared Add/Generate/count and presets rather than a large dedicated checkbox policy. Trace `createRandomBassPanels()` and its shared instrument-randomization dependency; do not move `BassPanel.alternatingRhythm` or Note Variance into H just because they affect randomness.

[MelodyGUI](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/gui/MelodyGUI.java): `generateMelodiesOnCompose`, `randomMelodyOnRegenerate`, `randomMelodySameSeed`, `melodyTargetNotesRandomizeOnCompose`, `melodyPatternRandomizeOnCompose` → H/HI trigger/seed policy, backed by `createRandomMelodyPanels()` and `applyGeneratedTargetNotes()`. Actual target values and block structure remain Q/I. `combineMelodyTracks` → deferred export setting. Block weights and New Blocks% are musical generator inputs, not track-reroll policies.

## Melody global musical settings and exclusions

These are currently owned by [MelodyGUI](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/gui/MelodyGUI.java), serialized through GUIConfig, and consumed across [MelodyGenerator](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/generation/MelodyGenerator.java), [MelodyBlockSkeletonGenerator](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/generation/MelodyBlockSkeletonGenerator.java), and helpers. Put them in the melody musical inspector initially, preserving their global/role scope. Add section/track scope only by supplying typed effective generation inputs, not by assuming every Java GUI field is already per-part.

P5e's second checkpoint implements `melodySingleNoteExceptions`, `melodyMaxDirChanges` and `melodyFillPausesPerChord` in the global Melody inspector, visible from global role/track selections. Their shared project inputs are `melodyGlobal.singleNoteExceptions`, `maxDirectionChanges` and `fillPausesPerChord`; default false/2/false preserves the preceding supported path. They affect every generated Melody scope and its section dependencies. The remaining global inventory below stays open.

P5e's third checkpoint implements `melodyPatternEffect` and `melodyArpySurprises` in that same global inspector as `melodyGlobal.patternEffect` (0 Rhythm / 1 Notes / 2 Rhythm + Notes, default 2) and `arpySurprises` (default false). Pattern effect belongs to Shape; Arpy surprises belongs to Rhythm. Both apply to all generated Melody tracks/sections and the resulting Arpeggio/Drums dependencies, independently of part patches and reroll policies. Pattern flip remains with the later rhythm-accent/dependency-map slice.

P5e's fourth checkpoint implements `melodyTargetNoteVariation`, `noteTargetDirectionChoice`, `melodyUseDirectionsFromProgression` and `melody1ForcePatterns` as `melodyGlobal.targetNoteVariation` (1–6, default 3), `targetDirection` (ANY/ASC/DESC, default ASC), `useDirectionsFromProgression` and `forceFirstOutline` (both default false). Their global Structure area explains Compose/enabled-Regenerate preparation. Input edits retain current note-target lists until an event runs; Automatic targets retains permission ownership. Force first outline copies the first stored Melody member's supported `MelodyPanel.overridePatterns` fields to unlocked members during preparation, preserving section patches, seeds, Flex, Lead/Start, identity and manual notes. Checkpoint 9 extends the original tonic-relative diatonic context to all three target modes and Chordlet preparation. See `melody-targets.ts` and `ProjectService.generateComposition()`.

P5e's fifth checkpoint adds New blocks and the expanded Block catalogue area in the global Melody inspector. Optional `melodyGlobal.newBlocksChance` (0–100, **default 25 as revised by user request in checkpoint 6**), `blockTypeWeights` (seven 0–100 integers, default all 100) and `blockChangePreference` (empty uniform or permutation 0–7) reach every generated Melody scope and its dependency maps. Default order uses `0,7,4,3,1,2,5,6`. These are musical shape preferences, separate from track-reroll rules. The primary Java weight filter handles the first five families; replacement draws use all seven, and fallback can select other families. See `melody-catalogue.ts`, 4,500 helper/random-state comparisons and 1,536 complete phrase comparisons.

P5e's sixth checkpoint adds `melodyPatternFlip` and `melodyEmphasizeKey` as optional `melodyGlobal.patternFlip` and `emphasizeKey`, both false by default. Pattern flip belongs to Rhythm and inverts the first Melody's pre-swing dependency grid, leaving Melody notes intact; independent dependent-part Pattern flip remains scoped. Emphasize key belongs to Pitch and reorders new-identity block durations using mode-aware production priorities and cache rules. Drum-driven rhythm accents are deferred to P10; percentages are delivered in checkpoints 7–8 below. All knobs/native comboboxes support right-click default reset through existing scope/history/validation handlers; the snowflake continues to remove explicit overrides separately.

P5e's seventh checkpoint adds `melodyTonicNoteTarget` / `melodyModeNoteTarget` as optional `melodyGlobal.tonicNoteTarget` / `modeNoteTarget` (0–100%, default 0) in the global inspector's Pitch area. Both reach the shared generated-phrase/dependency/playback/MIDI pipeline and preserve manual ownership. Tonic repair runs only on the main seed pass and adjusts at most one noninitial D/B per chord; mode repair orders noninitial candidates by semitone distance, retaining Java's original histogram and existing-target eligibility. Major targets tonic; natural minor targets its sixth degree before scale conversion. These percentages are best-effort requests before pauses, not guaranteed quotas. Both knobs reset to 0 on right-click. See `melody-tonal-targets.ts` and 1,920 complete production Java phrase comparisons. Checkpoint 9 completes target modes; custom durations/rhythm accents are deferred to P9/P10.

P5e's eighth checkpoint implements `melodyChordNoteTarget` (0–100%, default 0) and `melodyReplaceAvoidNotes` (0 Off / 1 / 2, default Off) as optional `melodyGlobal.chordNoteTarget` / `replaceAvoidNotes` in global Pitch. Chord correction follows tonic/mode targets in original note order with a per-chord budget, nearest within-octave pitch and voicing-order ties. Avoid replacement follows interval repair and consumes an independent base-seed boolean only for each eligible note, moving one scale step; tonic/fifth/chord tones are safe in pre-conversion repair coordinates. Full ordered degree/Chordlet harmony reaches both the shared phrase pipeline and section dependencies; section degree overrides replace global Chordlets. Key/scale normalization occurs at that translation boundary before the existing final mode conversion. Both controls support right-click reset and preserve manual ownership/history/persistence. See `melody-chord-targets.ts`, 2,304 complete production Java phrases and the contextual plan's bounded parity notes. Target modes and Basic chords only reachability are completed/audited in checkpoint 9; melody-to-chord inference remains a separate harmony integration audit.

P5e's ninth checkpoint completes `melodyBlockTargetMode` as optional `melodyGlobal.blockTargetMode` (0 Chord note index / 1 Chord root + offset / 2 MIDI 60 + offset, default 2). It appears in global Structure, reinterprets existing targets immediately and prepares new lists on permitted Compose/Regenerate events with the full unsquished, inversion-free Chordlet context. Mode 0 reaches indexed chord notes and extension octave rules; mode 1 uses chord root plus degrees; mode 2 preserves the existing tonic-relative behavior and last-target rule. Manual phrases, local patches, locks and preparation permissions retain ownership. Note targets accept −24–24 to accommodate mode-0 automatic draws; Java null-pitch indices recover to the nearest valid index toward zero. The post-expansion minor-chord adjustment is also ported. Basic chords only constructs a list used solely for unchanged iteration count in the current block path; its pitch consumers are legacy-only, so no ineffective musical toggle is exposed. See 20,736 production target/starting-note cases and 1,152 complete mode phrases, plus the contextual plan's bounded parity/recovery notes. P5e target modes are complete.

Phase reassignment requested 2026-10-11: Melody custom duration editors/behavior are **P9**, drum-driven Melody rhythm accents are **P10**, and imported melody is **P11**, with dedicated scope/exit criteria in the contextual plan.

| Family | Exact controls | Placement/stage |
| --- | --- | --- |
| Tonal targeting | `melodyChordNoteTarget`, `melodyTonicNoteTarget`, `melodyModeNoteTarget`, `melodyEmphasizeKey`, `melodyBasicChordsOnly`, `melodyReplaceAvoidNotes` | I, P5; Emphasize key checkpoint 6, tonic/mode percentages checkpoint 7, chord percentage/avoid correction checkpoint 8; Basic chords only audited as ineffective in current block path, omitted |
| Block/target generation | `melodyNewBlocksChance`, `melodyBlockTargetMode`, `melodyTargetNoteVariation`, `noteTargetDirectionChoice`, `melodyUseDirectionsFromProgression`, `melodyMaxDirChanges` | I; selected New Blocks/target mode optional Q after core, P5; all three target modes and Chordlet preparation implemented checkpoint 9 |
| Block preferences | `melodyBlockTypePreference`, `melodyBlockChoicePreference` | I expanded catalogue editor, P5e checkpoint 5 implemented; weights reach both primary selection and family replacement, ranked changes reach current block selection |
| Pattern/rhythm effects | `melody1ForcePatterns`, `melodyPatternFlip`, `melodyPatternEffect`, `melodyArpySurprises`, `melodySingleNoteExceptions`, `melodyFillPausesPerChord` | I, P5; not reroll-policy toggles |
| Rhythm accents | `melodyRhythmAccents`, `melodyRhythmAccentsMode`, `melodyRhythmAccentsPocket` | I, P10 (deferred from P5e by user request) |
| Custom duration behavior | `melodyUseCustomDurations`, `melodyCustomDurationsRandomWeighting`, `melodyCustomDurationsStrictMode` | I custom duration editor, P9 (deferred from P5e by user request) |
| Imported melody | `useUserMelody`, `dropPane`, `userMelodyScaleModeSelect` | Editor/import + I, P11 (deferred from P5e by user request) |
| Excluded old skeleton | `melodyUseOldAlgoChance`, `melodyAvoidChordJumpsLegacy`; old-only usages of `melodyFirstNoteFromChord`, `randomChordNote` | No port; verify consumer reachability before including any old-only control |
| Old algorithm selector | `melodyLegacyMode` | No port: `MelodyGenerator.makeFullMelodyMap()` uses it to select `legacySkeletonGenerator.generate()` instead of the block skeleton |

The forbidden implementation is [LegacyMelodySkeletonGenerator](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/generation/LegacyMelodySkeletonGenerator.java). Do not introduce an algorithm chooser containing it. Keep currently useful block-based inputs even if old source labels are confusing.

## Harmony, arrangement, transport, and app-level controls

| Old source/control family | Destination and references | Timing |
| --- | --- | --- |
| Primary chords, Custom Chords, Custom Durations | Transport Chordlets; `ChordGUI.userChords`, `userChordsEnabled`, `userDurationsEnabled`, `userChordsDurations` | Roots/spices/inversions and drag/remove/wheel menus implemented; custom durations and N/S/Dd shortcuts remain deferred |
| Chord count/repeats/spice/first/last/formula | Harmony quick subset: `chordProgressionLength`, `allowChordRepeats`, `spiceChance`, `firstChordSelection`, `lastChordSelection`; I: `spiceAllowDimAug`, `spiceAllow9th13th`, `spiceFlattenBigChords`, `spiceParallelChance`, `spiceForceScale`, `chordSlashChance`, `useChordFormula`, `longProgressionSimilarity`, `squishChordsProgressively` | Detailed harmony buildout; policies choose harmony, not instrument track parameters |
| Copy generated chords | `ChordGUI.copyChordsAfterGenerate` | Deferred UI/export preference |
| Key/transpose, tempo, mode, main seed | Transport; [GenerationGUI](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/gui/GenerationGUI.java): `mainBpm`, `scaleMode`, `randomSeed`; global transpose lookup in VibeComposerGUI | Transpose/BPM knobs, effective key below Transpose, arrowless content-fitting Mode and exact decimal seed; CREATE panel removed |
| Global swing override, beat duration multiplier | `GenerationGUI.globalSwingOverride`, `globalSwingOverrideValue`, `globalSwingOverrideApplyButton`, `beatDurationMultiplier` | I global musical settings; optional quick project context later |
| Randomize instruments/BPM/key on Compose | `GenerationGUI.randomizeInstOnComposeOrGen`, `randomizeBpmOnCompose`, `randomizeTransposeOnCompose`, `switchOnComposeRandom` | Project policy inspector; compact master action, not every role header |
| Sidechain patterns (All/Tab), transpose batch actions | `GenerationGUI.sidechainPatterns`, `sidechainPatternsTab`; transpose action lookup in GenerationGUI | Scoped musical batch actions in I/menu; automatic rules deferred |
| Regenerate on Change, loop behavior | `GenerationGUI.regenerateWhenValuesChange`, `loopBeatCount` and playback owner | Transport/preferences; distinguish regeneration from settings reroll |
| ARRANGE/randomize/on Compose, variation chances | [ArrangementGUI](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/gui/ArrangementGUI.java): `useArrangement`, `randomizeArrangementOnCompose`, `arrangementVariationChance`, `arrangementPartVariationChance` | Arrangement toolbar + inspector; presence/variation policies separate from part settings |
| Parts/Vars/Patterns | Arrangement inclusion/variation/pattern popup actions; [ArrangementPartInclusionPopup](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/Popups/ArrangementPartInclusionPopup.java), `Section.partMap`/variation data | Arrangement inspector/context menus; resolve realized choices independently from their chances |
| MANUAL, Global/section selector, Apply/Apply.. | `ArrangementGUI.manualArrangement`, `isCustomSection()`, `applyCustomPanelsToSection()`, `switchPanelsForSectionSelection()`; [ApplyCustomSectionPopup](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/Popups/ApplyCustomSectionPopup.java) | New explicit context, auto-created local overrides, scoped apply/copy, P3/P7 |
| Customized role lists and clear/reset | [Section](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/Section.java): `getInstPartList()`, `setInstPartList()`, `hasCustomizedParts()`, `resetCustomizedParts()` | Sparse role/track patches, customized badges, reset to inheritance, P3/P7 |
| Section harmony/length | `Section.customChordsEnabled`, `customDurationsEnabled`, `customChords`, `customDurations`, measures | Header-selected section inspector, P5; harmony quick access follows section scope |
| Section swing/BPM/key/scale/timing | [SectionConfig](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/SectionConfig.java): `sectionSwingOverride`, `sectionBpm`, `customKeyChange`, `customScale`, `customKeyChangeType`, `beatDurationMultiplierIndex` | Section inspector, P5 slices; add tempo maps/export behavior first |
| Recompose/replace/reset custom on compose | `ArrangementGUI.recomposeSection()`, `replaceSection()`, `prepareForCompose()`, `arrangementResetCustomPanelsOnCompose` | Section actions and explicit project policy; preserve local changes by default, P6/P7 |
| Scale MIDI velocity | `ArrangementGUI.arrangementScaleMidiVelocity` | I global/arrangement musical behavior later; never confuse with score shading |

## ExtraSettingsGUI deferred inventory

Source: [ExtraSettingsGUI](../../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/gui/ExtraSettingsGUI.java). Defer this panel's buildout to P8, but do not lose its MIDI-affecting inputs when designing global generation state.

| Family | Symbols | Eventual home |
| --- | --- | --- |
| Musical timing/output | `humanizeNotes`, `globalNoteLengthMultiplier`, `swingUnitMultiplier`, `stretchMidi`, `padGeneratedMidi`, `padGeneratedMidiValues` | Global musical/output inspector |
| Scale rules | `customMidiForceScale`, `transposedNotesForceScale`, `keyChangeTypeSelection` | Global musical inspector/import behavior |
| Automatic randomization | `randomizeTimingsOnCompose`, `sidechainPatternsOnCompose`, `bpmLow`, `bpmHigh`, `orderedTransposeGeneration`, `patternApplyPausesWhenGenerating` | Project policy inspector; ordered transpose may later specialize role policies |
| Instrument pools | `bannedInsts`, `useAllInsts`, `reinitInstPools` | Advanced instrument-reroll policy |
| Playback position | `pauseBehaviorCombobox`, `startFromBar`, `rememberLastPos`, `snapStartToBeat`, `moveStartToCustomizedSection`, `transposeNotePreview` | Playback preferences |
| Devices/MIDI | `soundbankFilename`, `useMidiCC`, `reuseMidiChannelAfterCopy` | Device/export preferences; translate Java-specific behavior deliberately |
| Presentation | `displayVeloRectValues`, `knobControlByDragging`, `highlightPatterns` | UI preferences |
| Persistence/validation/export naming | `customFilenameAddTimestamp`, `configHistoryStoreRegeneratedTracks`, `allowValuesOutOfRange` | App preferences; keep current validation safe until explicitly designed |

Implementation lookup workflow: search the exact symbol, follow save/load into GUIConfig/InstPart, then locate the phrase or reroll consumer. Record unsupported/no-op branches before deciding whether to reproduce or fix them. All newly active controls need matching generation, serialization, history, and scope support; inspector completeness is delivered with each implemented slice, while explicitly deferred capabilities remain in this backlog.

## Implemented workflow slice — P7a

The old MANUAL/Apply family (`ArrangementGUI.applyCustomPanelsToSection()`, `switchPanelsForSectionSelection()`, `Section.setInstPartList()`, and `ApplyCustomSectionPopup`) is now partially represented by explicit local actions in the quick panel and inspector. These are deliberate sparse-patch equivalents, rather than a Java full-list storage port:

| New action | Scope and effect | Implementation lookup |
| --- | --- | --- |
| Copy to Section(s) (n) | Merge explicit source fields at the same layer in header-selected destinations; preserve destination track exceptions | `ProjectService.applyPartSettingsToSections(..., 'overrides')` |
| Copy All to Section(s) (n) | Replace current matching track patches with independent source-effective snapshots at each destination | `ProjectService.applyPartSettingsToSections(..., 'effective')` |
| Freeze effective settings / Freeze current tracks | Snapshot supported part values per current track in the source section; preserve mixed values | `ProjectService.freezePartSettings()` |
| Reset cell + track overrides | Clear both layers for the selected role and its current tracks | `ProjectService.resetCellPartSettings()` |

All actions share `PartScopeActionsComponent` and `WorkspaceCanvasComponent.runPartWorkflow()` in the central Part settings header. Duplicate reset/freeze/clear/copy controls were removed from the inspector; it retains editing and customization markers. The source section is excluded from range copying. Track presence, instruments, manual phrases and global values are preserved. Freeze covers implemented part controls only; global harmony/seed and future unported controls continue to follow their own settings. Apply to Global remains deferred.

## Implemented P6b policy placement

All Tracks groups now share group/per-track Reroll, locks and a distinct Generate N action that appends new generated tracks. Headers show supported frequent policies; Advanced opens the global role inspector. Part settings remain between arrangement and score. Policies never become section musical overrides. See checkpoint 15 in [CONTEXTUAL_CONTROLS_PLAN.md](contextual-controls-record.md) for deterministic streams, program-pool translation and branch exclusions.

- Bass uses primary/secondary creation choices without new checkbox policies. Java Pause is GUI pattern baking and remains excluded from this consumer.
- Chords: Vary Length/Fills/Patterns/Transpose in H; Delay/Shift/Voices/velocity bounds in I. Strum/transition/Expand policies await P5. Flatten Voicing stays with harmony.
- Drums: Patterns/Fills/Max Swing/Random Offset/On reroll hits multiplier in H; Shift in I. Blueprint pitch is retained. Dynamic/Ghosts, Overrandomize and melody-following remain deferred; the immediate Multiply Hits action is separate and still deferred.
- Melody: supported creation parameters plus explicit Reroll seeds/Same seed/Block patterns in H/I. Automatic Compose/Regenerate and note-target triggers remain deferred; target lists remain musical part values.
- Arpeggio retains P6a controls and gains Generate N. Instrument permission/pools and automatic triggers remain deferred for all roles.

## P6 visual organization addendum (2026-10-09)

This placement supersedes earlier inspector-policy references and compact/advanced header splits. The editable boxed role total stays visible in collapsed role groups; separate Count/Generate N controls are removed; expanding shows every supported policy control without roll counters or explanatory text. Reroll actions remain in Tracks. The Inspector contains musical settings, identity and existing scoped workflows.

Part settings and the Inspector share Core, Rhythm, Pitch, Shape, Dynamics, Structure and Other areas, omitting empty areas. The shared pastel category palette is independent of role colors; Drums has no Pitch area. Bass now uses blue, and the track count sits in a bordered box beside the role name. Control applicability, values, scope and generator semantics are unchanged.

P6 inline identity follow-up: each expanded Tracks group contains compact instrument/percussion and MIDI-channel selectors on each track line. They edit that track by ID without changing the active settings selection. Native arrows are hidden; borders, input surfaces, hover and keyboard focus communicate editability. Percussion remains on channel 10. The duplicate Inspector instrument/channel section and row G toggle are removed.

## P6e / P7b automatic triggers and global copy (2026-10-10)

Expanded Melody/Chords/Arpeggio/Drums groups now expose **On Compose**. Melody also has **On Regenerate**, **Automatic targets** and **Automatic block patterns**; these are role-wide event rules, separate from explicit reroll policies and section part settings. Transport's ✦ Compose and ↻ Regenerate call `ProjectService.generateComposition()`. Setting edits, live reload and playback do not run them. Compose retains the current track totals and displayed seed/progression. See contextual P6e for defaults, Java trigger correspondence and the fixed supported target inputs.

The central local workflow header now exposes **Copy to Globals**, backed by `ProjectService.copyPartSettingsToGlobals()`. It promotes each selected current track's effective values, preserving mixed cell values and individual exceptions independently. All section patches remain explicit; this action updates global musical bases only and validates every effective section range atomically. It supersedes earlier deferred Apply to Global notes. At narrow widths Tracks uses one column, and the wrapped transport has reserved document space.

## P6 count interaction revision (2026-10-10)

Click the boxed total beside the role name to edit it, including while collapsed. This supersedes historical Generate N placement above. The effective total is max(locked track count, requested total). Less removes unlocked tracks starting with the highest number; more appends newly generated tracks; same does nothing. Use one undo entry, clean up removed tracks' section references, preserve surviving tracks and locks, allow zero, and respect the 64-track project capacity. New generated tracks have numbers above surviving members.

## Implemented P6c instruments (2026-10-10)

Expanded Tracks headers contain Randomize instruments, role Instrument pool, Chords Sustain chance % for Chord / Pluck and Arpeggio One instrument. Track rows retain whole-track lock/reroll (⍟/↻). Dedicated instrument lock/reroll buttons and the group instrument-only action were removed by user request; instruments randomize through existing track/group rerolls when permission is enabled. Permission defaults **on** and applies to settings rerolls/count increases; explicit saved opt-outs remain respected. Melody/Bass/Chord/Pluck/Long Pad/All pools retain production catalogue ordering; Drums uses its percussion-note catalogue on channel 10. Chosen pitched pool identity persists for Chords creation branches; manual program changes clear it. Complete GM pickers in Tracks and Mixer display every generated program. See `core/music/instrument-generation.ts` and `ProjectService.updateInstrumentPolicy()`.

This supersedes earlier notes saying instrument permission/pools are deferred. Automatic Compose/Regenerate triggers and P8 banned-program/use-all preferences remain deferred. Arp#1 Copy Melody Inst. is skipped by user request: later add a universal instrument-picker choice referencing another track by ID, dynamically following its current instrument whenever it changes. The full future-system requirement is recorded in contextual checkpoint P6c.

Future global lock system: place a compact clickable ⍟ next to each main/global track control that participates in randomization, allowing controls to be locked/unlocked independently. This complements the snowflake for arrangement-section inheritance/customization, with separate persisted state and behavior. Defer this system; do not replace the removed instrument buttons with new symbols yet. See the individual global randomization locks requirement in contextual checkpoint P6c.

Main rerolls and count increases also choose Arpeggio note direction from all supported selections and Bass Note variance from 0–50% inclusive. The cap applies to randomization only; manual Bass variance still supports 0–100%. Whole-track locks and section customization remain preserved.

## Implemented P6d drum kit rerolls (2026-10-10)

Drums now follows `createRandomDrumPanels` for sorted pitch sampling, kick/snare coverage with at least three eligible reroll targets, duplicate thinning and the distinct add-track candidate pool. Untouched/locked drums count toward coverage. `setupBlueprintedDrum` uses the final pitch's `DrumDefaults` family, multiplier, velocity bounds, shift/swing/offset, blueprint resets, dense-kit FULL→ALT adjustment, baked pauses and 5% one-hit growth. Count increases reuse existing non-straight swing. Patterns/Fills/instrument opt-outs remain supported; Ghosts/Dynamic, MELODY1 and Overrandomize remain P5-dependent exclusions. See contextual P6d and `core/music/drum-reroll.ts`; the Java oracle extracts the production pitch block verbatim for 480 comparisons. This supersedes older notes deferring drum GUI pause baking/growth.

## Placement entries retired from the active map (2026-12-05)

### Melody setting scopes

Project-wide melody controls live in **Project Settings → Melody** and are saved in the project's `melodyGlobal`, alongside Contextual Melody (enabled by default). **Settings → New Project Defaults → Melody** supplies defaults when creating a project.

| Project-wide settings | Melody track settings in the inspector |
| --- | --- |
| Target mode, Target variation, Directions from progression, Force first outline | Target direction; Melody Low MIDI, Melody High MIDI, Melody Tension |
| Avoid | Chord, Tonic and Mode target percentages; Emphasize key |
| Pattern effect | Max direction changes |
| Seven catalogue block-type weights; Change preference | New blocks |
| — | Fill pauses per chord |
| Phrase bars, beats per bar, chromatic approaches and Compose range randomization | Ending, Style and Form (one stack of three compact selectors) |

Track settings use the normal track base → section role → section track resolution, mixed selection, inherited reset, copy/freeze, history and project persistence. Automatic target preparation reads each track's base Target direction on Compose and enabled Regenerate, retaining explicit section target arrays. Contextual Melody reads the resolved direction for each phrase. The removed project-wide Melody pattern flip does not affect a track's custom-duration/grid Pattern flip.

Global Melody controls use a plain settings layout with centered knob labels. Melody pattern flip and its published-onset inversion are removed. Compose range randomization writes eligible Melody track ranges; Regenerate retains them.

### Java lookups for delivered controls

| Work | Java reference | Angular placement |
| --- | --- | --- |
| Arrangement variations | `gui/ArrangementGUI.java`: `arrangementVariationChance`, `arrangementPartVariationChance`; `Popups/ArrangementPartInclusionPopup.java`; `Section` variation data | Canvas indicators and variation popup. Choices are saved separately from chances and presence. |
| Global humanization | `gui/ExtraSettingsGUI.java`: `humanizeNotes` and its generation consumer | Project Settings → General. Seeded timing and duration offsets run in the shared note layout. |
| MIDI padding | `gui/ExtraSettingsGUI.java`: `padGeneratedMidi`, `padGeneratedMidiValues`, `MidiGenerator.OutputOptions` | Project Settings → MIDI. Per-role minimum track counts apply during composition MIDI export. |
| Section velocity scaling | `gui/ArrangementGUI.java`: `arrangementScaleMidiVelocity`; saved `scaleMidiVelocityInArrangement` | Section inspector per-role dB knobs with explicit MIDI velocity mapping, separate from mixer gain. |
| Compose BPM bounds | `gui/ExtraSettingsGUI.java`: `bpmLow`, `bpmHigh` | Project Settings → General sets the range for tempo randomization on Compose. |
