# Control placement and Java reference

[Completed control placements](__work_history/control-placement-record.md)

Companion to the [future-work plan](CONTEXTUAL_CONTROLS_PLAN.md). The plan defines the implementation scope. The Java symbols below are reference points for that work.

Musical values belong with their applicable project or part settings; policies choosing track values belong in expanded Tracks headers. Keep instrument identity, track presence, manual phrases and application preferences separate. Use the existing scoped commands and shared effective-value resolvers.

All Java paths below are relative to [the Java package](../midimasterpiece/src/main/java/org/vibehistorian/vibecomposer/). Port consumer behavior rather than legacy widget layout.

For Melody settings ownership, see [the project-state guide](frontend/src/app/core/project/README.md#melody-setting-scopes).

## Planned work: Java lookups and Angular destinations

| Work | Java reference | Angular destination / design boundary |
| --- | --- | --- |
| Spice options, persistent first/last constraints | `gui/ChordGUI.java`: `spiceAllowDimAug`, `spiceAllow9th13th`, `spiceParallelChance`, `spiceForceScale`, `chordSlashChance`, `firstChordSelection`, `lastChordSelection` | Add policy options to the existing spiciness control and extend picker-only root constraints to automatic generation. |
| Global custom chord durations | `gui/ChordGUI.java`: `userDurationsEnabled`, `userChordsDurations` | Primary Chordlet durations with section inheritance and shared boundaries. |
| Phrase scale inference | `useUserMelody`, `dropPane`, `userMelodyScaleModeSelect` and imported-source inference as source context | Infer candidate scales from the open phrase draft and explicitly apply to project or section context. Reuse phrase-editor MIDI import. |
| Global swing, swing unit, beat duration | `gui/GenerationGUI.java`: `globalSwingOverride`, `globalSwingOverrideValue`, `globalSwingOverrideApplyButton`, `beatDurationMultiplier`; `gui/ExtraSettingsGUI.java`: `swingUnitMultiplier` | Global musical settings with explicit part/section precedence and shared timing. |
| Context-aware sidechaining | `gui/GenerationGUI.java`: `sidechainPatterns`, `sidechainPatternsTab`, `sidechainPatterns(...)` | Scoped source/destination workflow; redesign for Angular contexts. |
| Instrument pool presets | `InstUtils` pool catalogues; `gui/ExtraSettingsGUI.java`: `bannedInsts`, `useAllInsts`, `reinitInstPools` as source context | Configurable pool library with import/export/reset; genre collections later. No legacy-switch parity requirement. |
| Section instrument identity | Section customized `InstPart` instruments and Java playback/export consumers | Sparse section/track identity override and explicit playback/MIDI routing. |
| Instrument and linked-value locks | Angular design | Integrate instrument identity into the per-parameter lock system and define linked-destination lock behavior. |
| Parameter linking | Angular design; `arpCopyMelodyInst` only as legacy context | General compatible-parameter links, including instrument choice. Do not add the special one-time Arp#1 copy rule. |

## Placement question outside the active backlog

The previous map also proposed a single arrangement-wide MIDI velocity control. Before adding it, decide how it would combine with section velocity scaling and remain separate from mixer gain. Java reference is `gui/ArrangementGUI.java` (`arrangementScaleMidiVelocity` and saved `scaleMidiVelocityInArrangement`).

See the [future-work plan](CONTEXTUAL_CONTROLS_PLAN.md#other-remaining-differences-no-implementation-planned) for other differences outside the active backlog.

## Exclusions and deliberate role differences

Keep these exclusions; they are not missing work:

- Exclude `LegacyMelodySkeletonGenerator`, `melodyLegacyMode`, `melodyUseOldAlgoChance`, `melodyAvoidChordJumpsLegacy`, and legacy-only uses of `melodyFirstNoteFromChord` / `randomChordNote`, per the translation rules.
- Omit `alternatingRhythmChance` and Basic chords only: they have no applicable current block/expansion pitch consumer.
- Keep Melody Doubled rhythm, Lead chords, Max exceptions, Note exceptions, global Single note exceptions and Arpy surprises excluded. The fixture exclusions are documented in the [test guide](frontend/scripts/README.md).
- Keep the removed Arpeggio Correct by melody feature and project-wide Melody pattern flip excluded. Part custom-duration/grid Pattern flip has separate ownership.
- Bass has no production Pause consumer or GUI pause-baking/growth branch; do not add ineffective Bass controls. Automatic Bass MELODY1 choices resolve to FULL, while Chords creation does not select MELODY1.
- Accent is Melody-only; voice expansion belongs to Chords/Arpeggio. A drum track owns one percussion note and rhythm.

Java panel paths using unseeded randomness require an explicit deterministic Angular seed policy; do not claim replay compatibility with an unrecorded Java run. Java contextual phrase-planner and block-generator behavior are distinct comparison targets.
