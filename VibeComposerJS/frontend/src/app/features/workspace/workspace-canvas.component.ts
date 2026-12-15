import { TooltipDirective } from '../../shared/tooltip.directive';
import { MIDI_DRAG_AVAILABLE, MidiDragTileComponent } from '../../shared/midi-drag-tile.component';
import { LiveRecordingService } from '../../core/audio/live-recording.service';
import { ProjectTabsComponent } from '../project-tabs/project-tabs.component';
import { drumSelectionSlot, projectDrumPitches, resolvedDrumSlots } from '../../core/project/project-drum-kit';
import { MenuSelectComponent } from '../../shared/menu-select.component';
import { INSTRUMENT_MENU_GROUPS, DRUM_MENU_GROUPS } from './instrument-menu-groups';
import { UiPreferencesService } from '../../core/ui/ui-preferences.service';
import { shortcutLabel } from '../../core/ui/shortcuts';
import { ContextMenuComponent, type ContextMenuItem, type ContextMenuAction } from '../../shared/context-menu.component';
import { DuplicateTrackDialogComponent } from '../tracks/duplicate-track-dialog.component';
import { Dialog } from '@angular/cdk/dialog';
import { Overlay } from '@angular/cdk/overlay';
import { CdkScrollable } from '@angular/cdk/scrolling';
import { TrackPresetDialogComponent } from '../tracks/track-preset-dialog.component';
import { BUILTIN_TRACK_PRESETS, BUILTIN_MULTI_ROLE_PRESETS } from '../../core/project/builtin-track-presets';
import type { TrackPreset } from '../../core/project/track-presets';
import { TrackPresetStorage } from '../../core/ui/track-preset-storage';
import { ArrangementVariationsDialogComponent } from '../arrangement/arrangement-variations-dialog.component';
import type { VariationScope } from '../../core/project/arrangement-variation-draft';
import { isScaleMode } from '../../core/music/scales';
import { NgTemplateOutlet } from '@angular/common';
import { SectionContextEditorComponent } from '../arrangement/section-context-editor.component';
import { resolveProjectTimeline, resolveSectionTrackGlides } from '../../core/music/project-timeline';
import { MAX_GLIDE_MS, VOICE_MODES, type VoiceMode } from '../../core/music/track-voicing';
import { clipGlideSegments, glidesByChannel, shiftGlideSegments, withGlidePreview, type GlideReplacement, type GlideSegment, type PhraseGlides } from '../../core/music/phrase-glides';
import type { ScoreGlideReference } from '../score/score-glide-lane.component';
import { sectionDurationBeats } from '../../core/music/section-context';
import { sectionPhraseBounds } from '../../core/music/phrase-bounds';
import { sectionHarmonyDisplay } from '../../core/music/harmony-display';
import { MAX_VOLUME_PERCENT, mixEnabled, validVolumePercent } from '../../core/audio/mix-values';
import { INSTRUMENT_TONE_CONTROLS, type InstrumentToneKey } from '../../core/audio/instrument-tone';
import { InstrumentSettingsService } from '../../core/audio/instrument-settings.service';
import { synthInstrumentEnvelopes } from '../../core/audio/tiny-synth-engine';
import { customSynthKind, loadCustomSynthPatches } from '../../core/audio/built-in-soundbanks';
import { samePhraseInputs } from '../../core/music/phrase-inputs';
import { partEditorContext } from '../part-settings/part-editor-context';
import { ChangeDetectionStrategy, Component, computed, effect, inject, resource, signal, untracked, viewChild } from '@angular/core';
import { type ArrangedPart, ARRANGED_PARTS, PART_GENERATION_AVAILABLE, tracksInRoleOrder } from '../../core/music/part-role';
import { type ArrangementSection, type SectionType, SECTION_TYPES } from '../../core/project/arrangement.model';
import { drumPanIsAutomatic, type CompositionTrack } from '../../core/project/track.model';
import type { CompositionProject } from '../../core/project/project.model';
import type { PartSettingsScope } from '../../core/project/part-settings-scope';
import type { TrackGenerationPolicyPatch, InstrumentGenerationPolicy, InstrumentPool } from '../../core/music/generation-policy.model';
import { DEFAULT_MIX, DEFAULT_TRACKS } from '../../core/project/project-defaults';
import { AudioPlaybackService, type HeldAudition } from '../../core/audio/audio-playback.service';
import { shouldGenerateTrackInSection } from '../../core/music/arrangement-generator';
import { DRUM_INSTRUMENTS, MAX_DRUM_SOUNDS } from '../../core/music/drum-instruments';
import { MidiOutputService } from '../../core/audio/midi-output.service';
import { GM_INSTRUMENTS } from '../../core/music/gm-instruments';
import { trackPhraseSource } from '../../core/music/phrase';
import { hasManualPhrase } from '../../core/music/phrase-range-edit';
import { BASE_KEY, getDiatonicChords } from '../../core/music/harmony';


import { ProjectService } from '../../core/project/project.service';
import { WorkspaceUiService } from '../../core/ui/workspace-ui.service';
import type { SettingsSelection } from '../../core/ui/workspace-ui.service';
import { ArrangementOverviewComponent } from '../arrangement/arrangement-overview.component';
import { ScoreCanvasComponent } from '../score/score-canvas.component';
import { harmonicNotePitchBounds } from '../score/score-geometry';
import { ScoreChordLabelsDirective } from '../score/score-chord-labels.directive';
import type { ScoreAudition, ScoreCanvasNote, ScoreCanvasTrack, ScoreTimeFocus, ScoreViewport } from '../score/score-canvas.component';
import { EditWorkspaceComponent } from '../edit/edit-workspace.component';
import { PartSettingsEditorComponent } from '../part-settings/part-settings-editor.component';
import { PartScopeActionsComponent } from '../part-settings/part-scope-actions.component';
import { CompactKnobComponent } from '../../shared/compact-knob.component';
import { CompactToggleComponent } from '../../shared/compact-toggle.component';
import { MixButtonsComponent } from '../tracks/mix-buttons.component';
import { SelectComponent } from '../../shared/select.component';
import { TrackGenerationPolicyComponent } from '../tracks/track-generation-policy.component';
import { DEFAULT_TRACK_POLICIES } from '../../core/music/track-generation';
import { DEFAULT_INSTRUMENT_POLICIES, INSTRUMENT_POOLS } from '../../core/music/instrument-generation';
import { resolvePartTrack, settingsValues, partValuesEqual, type PartSettingValue } from '../../core/music/part-settings';

type TrackRow = CompositionTrack & {
  readonly color: ArrangedPart;
};

interface TimelineSection {
  readonly section: ArrangementSection;
  readonly startBeat: number;
  readonly startMeasure: number;
  readonly widthPercent: number;
}

type ScoreNote = ScoreCanvasNote;

const ROLE_NAMES: Readonly<Record<ArrangedPart, string>> = {
  melody: 'Melody', bass: 'Bass', chords: 'Chords', arpeggio: 'Arps', drums: 'Drums',
};


@Component({
  selector: 'vc-workspace-canvas',
  imports: [TooltipDirective, MidiDragTileComponent, ProjectTabsComponent, MenuSelectComponent, ContextMenuComponent, NgTemplateOutlet, SectionContextEditorComponent, ArrangementOverviewComponent, PartSettingsEditorComponent, PartScopeActionsComponent, EditWorkspaceComponent, ScoreCanvasComponent, ScoreChordLabelsDirective, CompactKnobComponent, CompactToggleComponent, MixButtonsComponent, SelectComponent, TrackGenerationPolicyComponent, CdkScrollable],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:resize)': 'updatePartSettingsLayout()' },
  templateUrl: './workspace-canvas.component.html',
  styleUrl: './workspace-canvas.component.css',
})
export class WorkspaceCanvasComponent {
  protected readonly midiDragAvailable = inject(MIDI_DRAG_AVAILABLE);
  private readonly contextOverlay = inject(Overlay);
  readonly trackMenus = computed(() => {
    const tracks = this.projectTracks();
    return new Map(tracks.map(track => [track.id, this.trackContextItems(track, tracks.length)]));
  });
  private trackContextItems(track: CompositionTrack, trackCount: number): readonly ContextMenuItem[] {
    const disabled = this.editing();
    const items: ContextMenuItem[] = [
      { id: 'edit-notes', label: 'Edit notes', disabled },
      { id: 'duplicate', label: 'Duplicate', disabled: disabled || trackCount >= 64,
        children: [{ id: 'empty', label: 'Global (empty)' }, { id: 'events', label: 'Global + Events' }] },
    ];
    if (hasManualPhrase(track) && this.generationAvailable[track.role]) {
      items.push({ id: 'restore-generated', label: 'Restore generated', disabled });
    }
    if (trackCount > 1) items.push({ id: 'remove', label: 'Remove', disabled });
    return items;
  }
  trackContextAction(trackId: string, action: ContextMenuAction): void {
    const track = this.project().tracks.find(track => track.id === trackId);
    if (this.editing() || !track) return;
    if (action.id === 'edit-notes') {
      this.openTrackEditor(trackId);
    } else if (action.id === 'restore-generated') {
      this.restoreTrackPhrase(track);
    } else if (action.id === 'remove') {
      this.removeTrack(trackId);
    } else if (action.id === 'empty') {
      this.projects.duplicateTrack(trackId, { manualNotes: false, presences: false, overrides: false, variations: false });
    } else if (action.id === 'events') {
      this.presetDialogs.open(DuplicateTrackDialogComponent, {
        ariaLabel: 'Duplicate track with events', data: { trackId }, backdropClass: 'cdk-overlay-transparent-backdrop',
        positionStrategy: this.contextOverlay.position().global()
          .left(`${Math.max(8, Math.min(action.x, window.innerWidth - 308))}px`)
          .top(`${Math.max(8, Math.min(action.y, window.innerHeight - 300))}px`),
      });
    }
  }
  openArrangementVariations(all = false): void {
    const target = this.settingsTarget();
    const scope: VariationScope = all || !('sectionId' in target) ? {} : target.kind === 'section' && target.sectionIds
      ? { sectionIds: target.sectionIds } : {
      sectionId: target.sectionId, ...('role' in target ? { role: target.role } : {}),
      ...('trackId' in target ? { trackId: target.trackId } : {}),
    };
    this.presetDialogs.open(ArrangementVariationsDialogComponent, { ariaLabel: 'Arrangement variations', data: scope });
  }
  private readonly presetDialogs = inject(Dialog);
  openTrackPresets(role: ArrangedPart | 'all'): void {
    this.presetDialogs.open(TrackPresetDialogComponent, { ariaLabel: `${role === 'all' ? 'All roles' : ROLE_NAMES[role]} preset manager`, data: { role, name: role === 'all' ? 'All roles' : ROLE_NAMES[role] } });
  }
  private readonly trackPresetStorage = inject(TrackPresetStorage);
  private invertQuickPresetReplace = false;
  refreshQuickPresets(event?: MouseEvent): void {
    this.invertQuickPresetReplace = event?.shiftKey === true;
  }
  private presetContextItems(role: ArrangedPart | 'all'): readonly ContextMenuItem[] {
    const items = (presets: readonly TrackPreset[], source: string) => presets.filter(preset => preset.role === role)
      .map(preset => ({ id: `${source}:${preset.name}`, label: `${preset.name} (${preset.tracks.length})`, disabled: this.editing() }));
    const user = items(this.trackPresetStorage.library() ?? [], 'user');
    return [{ id: 'factory', label: 'Factory', children: items([...BUILTIN_TRACK_PRESETS, ...BUILTIN_MULTI_ROLE_PRESETS], 'factory') },
      ...(user.length ? [{ id: 'user', label: 'User', children: user }] : [])];
  }
  readonly rolePresetItems = computed(() => Object.fromEntries(
    ([...ARRANGED_PARTS, 'all'] as const).map(role => [role, this.presetContextItems(role)])));

  private findQuickPreset(role: ArrangedPart | 'all', presetId: string): TrackPreset | undefined {
    const factory = presetId.startsWith('factory:');
    const source = factory ? [...BUILTIN_TRACK_PRESETS, ...BUILTIN_MULTI_ROLE_PRESETS] : this.trackPresetStorage.library() ?? [];
    return source.find(preset => preset.role === role && `${factory ? 'factory' : 'user'}:${preset.name}` === presetId);
  }

  loadQuickPreset(role: ArrangedPart | 'all', action: ContextMenuAction): void {
    if (this.editing()) return;
    const preset = this.findQuickPreset(role, action.id);
    if (!preset) return;
    const replace = this.preferences.replacePresetTracks();
    const result = this.projects.loadTrackPreset(role, preset.tracks, this.invertQuickPresetReplace ? !replace : replace);
    this.allRoleMessage.set(result === 'invalid' ? 'Cannot load preset. Check track capacity and local settings.' : '');
  }

  loadRoleCellPreset({ sectionId, role, presetId }: { sectionId: string; role: ArrangedPart; presetId: string }): void {
    if (this.editing()) return;
    const preset = this.findQuickPreset(role, presetId);
    if (!preset) return;
    const result = this.projects.loadSectionRolePreset(sectionId, role, preset.tracks);
    this.allRoleMessage.set(result === 'invalid' ? 'Cannot load preset. Check section settings.' : '');
  }
  readonly allRoleExpanded = signal(false);
  readonly allRoleMessage = signal('');
  readonly allTrackIds = computed(() => this.projectTracks().map(track => track.id));
  readonly canRerollAll = computed(() => this.project().tracks.some(track => !track.rerollLocked));
  rerollAll(instrumentsOnly = false, overrideRoleToggles = false): void {
    if (this.editing()) return;
    const result = this.projects.rerollAllTracks(instrumentsOnly, overrideRoleToggles);
    this.allRoleMessage.set(result === 'invalid' ? 'Reroll conflicts with local settings. Change cancelled.'
      : result === 'unchanged' ? 'No eligible track settings changed.' : '');
  }
  previewMasterVolume(value: number): void {
    this.playback.updateMasterVolume(value);
  }
  updateMasterVolume(value: number): void {
    this.projects.updateSettings({ masterVolumePercent: value });
    this.playback.updateMasterVolume(this.project().masterVolumePercent ?? 100);
  }
  readonly instrumentMenuGroups = INSTRUMENT_MENU_GROUPS;
  readonly drumMenuGroups = DRUM_MENU_GROUPS;
  readonly drumSelectOptions = computed(() => {
    const project = this.projects.projectWithoutVolumeChanges(), slots = resolvedDrumSlots(project);
    const pool = INSTRUMENT_POOLS[this.instrumentPolicyFor('drums').pool as Exclude<InstrumentPool, 'AUTO'>];
    return Object.fromEntries(project.tracks.filter(track => track.role === 'drums').map(track => {
      const retained = projectDrumPitches(project, [track.id]);
      return [track.id, this.drumInstruments.map(instrument => {
        const slot = track.drumSlotPitch === undefined
          ? drumSelectionSlot(instrument.midi, track.generatorSettings.pitch, retained, slots) : slots[track.drumSlotPitch];
        const inPool = !this.preferences.limitInstrumentsToPool() || pool.includes(instrument.midi) || instrument.midi === track.generatorSettings.pitch;
        return { value: instrument.midi, label: this.midi.drumLabel(instrument.midi, slot === undefined ? slots : { [instrument.midi]: slot })
          + (slot === undefined ? ` · ${MAX_DRUM_SOUNDS} sounds in use` : !inPool ? ' · outside pool' : ''), disabled: slot === undefined || !inPool };
      })];
    }));
  });
  readonly instrumentSelectOptions = computed(() => Object.fromEntries(Object.entries(this.trackInstrumentOptions()).map(([id, options]) => [id, options.map(instrument => ({ value: instrument.program, label: `${instrument.name} · ${instrument.program + 1}` }))])));
  readonly channelSelectOptions = computed(() => this.midiChannels.map(channel => ({ value: channel, label: 'CH ' + channel.toString().padStart(2, '0') })));
  channelOptionsFor(track: CompositionTrack) { return track.role === 'drums'
    ? [{ value: 10, label: 'CH 10' }]
    : this.channelSelectOptions(); }
  readonly sectionSelectOptions = computed(() => this.sectionTypes.map(type => ({ value: type, label: this.sectionLabel(type) })));

  readonly partSettingsInInspector = signal(this.isPartSettingsHeightLimited());
  updatePartSettingsLayout(): void {
    this.partSettingsInInspector.set(this.isPartSettingsHeightLimited());
  }
  private isPartSettingsHeightLimited(): boolean {
    return typeof window !== 'undefined' && window.matchMedia(
      '(max-height: 865px), (max-width: 1400px) and (max-height: 1005px)',
    ).matches;
  }
  readonly toggleBoolean = (value: boolean) => !value;
  private emptyMiddlePress: { pointerId: number; eligible: boolean; released: boolean } | null = null;
  private isEmptyMiddleTarget(event: MouseEvent): boolean {
    const target = event.target;
    return target instanceof Element && !target.closest('button, input, select, vc-select, vc-menu-select, textarea, a, canvas, vc-score-canvas, vc-compact-knob, vc-compact-toggle, vc-mix-buttons');
  }
  beginEmptyMiddleClick(event: PointerEvent): void {
    if (event.button !== 1) return;
    this.emptyMiddlePress = { pointerId: event.pointerId, eligible: this.editing() && this.isEmptyMiddleTarget(event), released: false };
  }
  endEmptyMiddleClick(event: PointerEvent): void {
    if (this.emptyMiddlePress?.pointerId !== event.pointerId) return;
    this.emptyMiddlePress.eligible &&= this.isEmptyMiddleTarget(event);
    this.emptyMiddlePress.released = true;
  }
  cancelEmptyMiddleClick(): void { this.emptyMiddlePress = null; }
  readonly defaultMix = DEFAULT_MIX;
  defaultChannel(track: CompositionTrack): number { return DEFAULT_TRACKS.find(item => item.role === track.role)!.midiChannel; }
  readonly maximumVolume = MAX_VOLUME_PERCENT;
  readonly maximumGlide = MAX_GLIDE_MS;
  readonly voiceModeOptions = VOICE_MODES.map(value => ({ value, label: value[0].toUpperCase() + value.slice(1) }));
  readonly preferences = inject(UiPreferencesService);
  readonly fineGlideShortcut = computed(() => this.preferences.shortcuts().fineGlide.map(shortcutLabel).join(' or '));
  readonly drumPanIsAutomatic = drumPanIsAutomatic;
  readonly projects = inject(ProjectService);
  readonly playback = inject(AudioPlaybackService);
  readonly workspaceUi = inject(WorkspaceUiService);
  readonly project = this.projects.project;

  private readonly phraseProject = computed(() => this.project(), { equal: samePhraseInputs });
  readonly instruments = GM_INSTRUMENTS;
  readonly trackInstrumentOptions = computed(() => {
    const limited = this.preferences.limitInstrumentsToPool();
    return Object.fromEntries(this.project().tracks.filter(track => track.role !== 'drums').map(track => {
      const pool = this.instrumentPolicyFor(track.role).pool;
      const programs = pool === 'AUTO' ? [...INSTRUMENT_POOLS.CHORD, ...INSTRUMENT_POOLS.PLUCK] : INSTRUMENT_POOLS[pool];
      return [track.id, limited ? this.instruments.filter(instrument =>
        instrument.program === track.mix.program || programs.includes(instrument.program)) : this.instruments];
    }));
  });
  readonly midi = inject(MidiOutputService);
  private readonly instrumentSettings = inject(InstrumentSettingsService);
  private readonly customSynthPatches = resource({
    params: () => customSynthKind(this.instrumentSettings.kind()),
    loader: ({ params }) => loadCustomSynthPatches(params),
  });
  readonly toneProfiles = computed(() => {
    const profiles = new Map<number, ReturnType<typeof instrumentToneProfile>>();
    if (this.midi.selectedOutput()) return profiles;
    const kind = this.instrumentSettings.kind(), bank = this.instrumentSettings.selectedBank();
    const custom = customSynthKind(kind);
    const name = this.project().soundbankName ?? 'synth';
    // An unavailable saved bank uses TinySynth temporarily. Its overrides belong to the saved bank.
    if (kind === 'synth' && name !== 'synth' || custom && !this.customSynthPatches.hasValue()) return profiles;
    const patches = custom ? this.customSynthPatches.value() : undefined;
    for (const { role, mix: { program } } of this.project().tracks) {
      if (role === 'drums' || profiles.has(program)) continue;
      const envelopes = bank ? (bank.presets.find(preset => preset.bank === 0 && preset.program === program)?.regions ?? []).map(region => ({
        attack: region.ampAttack ?? 0, decay: region.ampDecay, sustain: region.ampSustain, release: region.ampRelease ?? 0,
      })) : synthInstrumentEnvelopes(program, patches);
      if (envelopes.length) profiles.set(program, instrumentToneProfile(`${kind}:${program}`, name, envelopes));
    }
    return profiles;
  });
  readonly drumInstruments = DRUM_INSTRUMENTS;
  readonly sectionTypes = SECTION_TYPES;
  readonly chords = computed(() => getDiatonicChords(BASE_KEY, this.project().scale));
  readonly midiChannels = Array.from({ length: 16 }, (_, index) => index + 1).filter(channel => channel !== 10);
  readonly roles = ARRANGED_PARTS.map((role) => ({ role, name: ROLE_NAMES[role] }));
  readonly generationAvailable = PART_GENERATION_AVAILABLE;
  protected readonly hasManualPhrase = hasManualPhrase;
  readonly selectedTrackId = this.workspaceUi.selectedTrackId;
  readonly selectedRole = this.workspaceUi.selectedRole;
  readonly editingNoteId = this.workspaceUi.editingNoteId;
  readonly selectedSectionId = this.workspaceUi.selectedSectionId;
  readonly selectedSectionIds = this.workspaceUi.selectedSectionIds;
  readonly settingsTarget = this.workspaceUi.settingsTarget;
  readonly partPanelExpanded = signal(true);
  readonly individualGroupSettings = signal(false);
  readonly groupSettingsSelected = computed(() => {
    const kind = this.settingsTarget().kind;
    return kind === 'global-role' || kind === 'section-role';
  });
  readonly showGroupTrackSettings = computed(() => this.groupSettingsSelected() && this.individualGroupSettings());
  readonly usePartSettingsInspector = computed(() => this.partSettingsInInspector() && !this.showGroupTrackSettings());
  toggleGroupTrackSettings(): void {
    this.individualGroupSettings.update(value => !value);
    this.partPanelExpanded.set(true);
  }
  private readonly rerollFeedback = signal<{ project: CompositionProject; role: ArrangedPart; message: string } | null>(null);
  readonly rerollMessage = computed(() => this.rerollFeedback()?.project === this.project() ? this.rerollFeedback()?.message : null);
  readonly minimumRoleCount = computed(() => {
    const tracks = this.project().tracks;
    return Object.fromEntries(ARRANGED_PARTS.map(role =>
        [role, tracks.some(track => track.role !== role) ? 0 : 1],
    )) as Record<ArrangedPart, number>;
  });

  private readonly trackGenerationPolicies = computed(() => this.project().trackGenerationPolicies);
  readonly rolePolicies = computed(() => {
    const policies = this.trackGenerationPolicies();
    return Object.fromEntries(ARRANGED_PARTS.map(role =>
      [role, { ...DEFAULT_TRACK_POLICIES[role], ...policies?.[role] }]));
  });
  instrumentPolicyFor(role: ArrangedPart) { return this.project().instrumentGenerationPolicies?.[role] ?? DEFAULT_INSTRUMENT_POLICIES[role]; }
  updateInstrumentPolicy(role: ArrangedPart, patch: Partial<InstrumentGenerationPolicy>): void {
    if (this.editing()) return;
    const result = this.projects.updateInstrumentPolicy(role, patch);
    this.rerollFeedback.set(result === 'invalid' ? { project: this.project(), role, message: 'Invalid instrument rule.' } : null);
  }
  canRerollRole(role: ArrangedPart): boolean { return this.project().tracks.some(track => track.role === role && !track.rerollLocked); }
  rerollMessageFor(role: ArrangedPart): string | null | undefined { return this.rerollFeedback()?.role === role ? this.rerollMessage() : null; }

  changeRoleCount(role: ArrangedPart, event: Event): void {
    if (this.editing()) return;
    const element = event.target as HTMLInputElement;
    const result = this.projects.setRoleTrackCount(role, element.value.trim() === '' ? NaN : Number(element.value));
    element.value = String(this.tracksFor(role).length);
    this.rerollFeedback.set(result === 'invalid' ? { project: this.project(), role,
      message: 'Cannot change the track count. Check capacity and local settings.' } : null);
  }

  updateRolePolicy(role: ArrangedPart, patch: TrackGenerationPolicyPatch): void {
    if (this.editing()) return;
    const result = this.projects.updateTrackGenerationPolicy(role, patch);
    this.rerollFeedback.set(result === 'invalid' ? { project: this.project(), role,
      message: 'Invalid reroll limits. Minimum values must not exceed maximum values.' } : null);
  }

  reseedRole(role: ArrangedPart): void {
    if (this.editing()) return;
    const result = this.projects.reseedRoleTracks(role);
    this.rerollFeedback.set(result === 'changed' ? null : { project: this.project(), role,
      message: result === 'invalid' ? 'Reseed conflicts with local settings.' : 'No eligible tracks to reseed.' });
  }

  rerollRole(role: ArrangedPart, trackId?: string): void {
    if (this.editing()) return;
    const result = this.projects.rerollRoleTracks(role, trackId);
    this.rerollFeedback.set(result === 'changed' ? null : { project: this.project(), role, message: result === 'invalid'
      ? 'Reroll conflicts with local settings. Adjust the rules or local overrides.'
      : 'No track settings changed.' });
  }

  readonly localPartTarget = computed(() => {
    const target = this.settingsTarget();
    return target.kind === 'section-role' || target.kind === 'section-track' ? target : null;
  });
  readonly contextTracks = computed(() => {
    const target = this.settingsTarget();
    if ('trackId' in target) return this.project().tracks.filter((track) => track.id === target.trackId);
    if ('role' in target) return this.project().tracks.filter((track) => track.role === target.role);
    return [];
  });
  readonly contextLocationLabel = computed(() => {
    const target = this.settingsTarget();
    const section = 'sectionId' in target ? this.project().arrangement.find((item) => item.id === target.sectionId) : null;
    return section ? `${this.project().arrangement.indexOf(section) + 1} · ${this.sectionLabel(section.type)}` : 'Global';
  });
  readonly contextPartLabel = computed(() => {
    const target = this.settingsTarget();
    if ('role' in target) return this.roleName(target.role);
    if ('trackId' in target) return this.contextTracks()[0]?.name ?? 'Track';
    return '';
  });
  readonly contextLabel = computed(() => [this.contextLocationLabel(), this.contextPartLabel()].filter(Boolean).join(' · '));
  readonly partScope = computed<PartSettingsScope | null>(() => {
    const target = this.settingsTarget();
    return target.kind === 'section' || target.kind === 'arrangement' ? null : target;
  });
  readonly editableScopes = computed(() => {
    const scope = this.partScope();
    if (!scope || !this.contextTracks().length || !this.partGenerationAvailable()) return [];
    return [{ scope, key: JSON.stringify(scope) }];
  });
  readonly partRole = computed(() => {
    const target = this.settingsTarget();
    return 'role' in target ? target.role : this.contextTracks()[0]?.role ?? 'bass';
  });
  readonly partGenerationAvailable = computed(() => this.generationAvailable[this.partRole()]);
  readonly contextSection = computed(() => {
    const target = this.localPartTarget();
    return target ? this.project().arrangement.find((section) => section.id === target.sectionId) : undefined;
  });
  readonly groupTrackSettings = computed(() => {
    if (!this.showGroupTrackSettings() || !this.partGenerationAvailable()) return [];
    const section = this.contextSection();
    return this.contextTracks().map(track => {
      const scope: PartSettingsScope = section
        ? { kind: 'section-track', sectionId: section.id, trackId: track.id }
        : { kind: 'global-track', trackId: track.id };
      return { track, scope, key: JSON.stringify(scope),
        overriddenKeys: Object.keys(section?.trackPartOverrides?.[track.id] ?? {}) };
    });
  });
  readonly partValues = computed(() => {
    const scope = this.partScope();
    return scope ? partEditorContext(this.project(), scope).values : {};
  });
  readonly overriddenKeys = computed(() => {
    const target = this.localPartTarget();
    return target ? partEditorContext(this.project(), target).overriddenKeys : [];
  });
  readonly partResetChangesValues = computed(() => {
    const target = this.localPartTarget();
    const section = this.contextSection();
    if (!target || !section || !this.overriddenKeys().length) return false;
    const rolePartOverrides = { ...section.rolePartOverrides };
    const trackPartOverrides = { ...section.trackPartOverrides };
    if (target.kind === 'section-role') {
      delete rolePartOverrides[target.role];
      for (const track of this.contextTracks()) delete trackPartOverrides[track.id];
    }
    else delete trackPartOverrides[target.trackId];
    const inheritedSection = { ...section, rolePartOverrides, trackPartOverrides };
    return this.contextTracks().some(track => {
      const current = settingsValues(resolvePartTrack(track, section, this.project().melodyGlobal).generatorSettings, track.role);
      const inherited = settingsValues(resolvePartTrack(track, inheritedSection, this.project().melodyGlobal).generatorSettings, track.role);
      return Object.keys(current).some(key => !partValuesEqual(current[key], inherited[key]));
    });
  });
  readonly partPanelLabel = computed(() => {
    const scope = this.partScope();
    if (!scope || !this.contextTracks().length) return 'Quick access settings';
    const location = scope.kind.startsWith('section-') ? 'Section' : 'Global';
    const part = 'role' in scope ? this.roleName(scope.role) : 'part';
    return `${location} ${part} settings`;
  });
  readonly inheritanceLabel = computed(() => {
    const target = this.localPartTarget();
    if (!target) return 'Global part settings';
    if (this.overriddenKeys().length) return target.kind === 'section-role' ? 'Customized cell' : 'Customized track part';
    return target.kind === 'section-track' && Object.keys(this.contextSection()?.rolePartOverrides?.[this.partRole()] ?? {}).length
      ? 'Inherited from cell settings' : 'Inherited from global tracks';
  });
  readonly trackExceptionCount = computed(() => {
    const target = this.localPartTarget();
    return target?.kind === 'section-role' ? this.contextTracks().filter((track) =>
      Object.keys(this.contextSection()?.trackPartOverrides?.[track.id] ?? {}).length).length : 0;
  });
  readonly manualTrackNames = computed(() => {
    const section = this.contextSection();
    return this.contextTracks().filter(track => section?.trackPhrases?.[track.id] !== undefined
      || hasManualPhrase(track) && !section?.generatedTrackIds?.includes(track.id)).map(track => track.name).join(', ');
  });
  readonly partDestinations = computed(() => this.project().arrangement.filter((section) =>
    this.selectedSectionIds().includes(section.id) && section.id !== this.localPartTarget()?.sectionId));
  readonly partCopyAvailability = computed(() => {
    const scope = this.localPartTarget();
    const ids = this.partDestinations().map((section) => section.id);
    return { overrides: !!scope && this.projects.partSettingsCopyWouldChange(scope, ids, 'overrides'),
      effective: !!scope && this.projects.partSettingsCopyWouldChange(scope, ids, 'effective') };
  });
  private readonly workflowFeedback = signal<{ scope: string; destinations: string; project: CompositionProject; message: string } | null>(null);
  readonly partWorkflowMessage = computed(() => {
    const feedback = this.workflowFeedback();
    return feedback?.scope === JSON.stringify(this.localPartTarget()) && feedback.project === this.project()
      && feedback.destinations === JSON.stringify(this.partDestinations().map((section) => section.id)) ? feedback.message : null;
  });
  private readonly editFailure = signal<{ scope: string; message: string } | null>(null);
  readonly partEditError = computed(() => this.editFailure()?.scope === JSON.stringify(this.partScope()) ? this.editFailure()?.message : null);
  partEditErrorFor(scope: PartSettingsScope): string | null {
    return this.editFailure()?.scope === JSON.stringify(scope) ? this.editFailure()!.message : null;
  }
  readonly editor = viewChild<EditWorkspaceComponent>('phraseEditor');
  readonly editSectionId = signal<string | null>(null);
  readonly editStartBeat = signal(0);
  readonly editPhraseLength = signal(16);
  readonly editNoteBeat = signal<number | null>(null);
  readonly displayedRoles = signal(new Set<ArrangedPart>(ARRANGED_PARTS));
  toggleScoreRole(role: ArrangedPart): void {
    this.displayedRoles.update(roles => { const next = new Set(roles); if (next.has(role)) next.delete(role); else next.add(role); return next; });
  }
  soloScoreRole(event: MouseEvent, role: ArrangedPart): void {
    if (event.button !== 1) return;
    event.preventDefault();
    this.displayedRoles.update(roles => new Set<ArrangedPart>(
      roles.size === 1 && roles.has(role) ? ARRANGED_PARTS : [role]));
  }
  readonly editing = signal(false);
  private workspaceBeforeEditing: { selection: SettingsSelection; partPanelExpanded: boolean } | null = null;
  readonly hiddenTracks = signal(new Set<string>());
  readonly editingHiddenTracks = new Set<string>();
  readonly collapsedGroups = signal(new Set<ArrangedPart>(ARRANGED_PARTS));
  private readonly groupExpansionEffect = effect(() => {
    this.settingsTarget();
    const selected = this.selectedRole();
    this.collapsedGroups.set(new Set(ARRANGED_PARTS.filter(role => role !== selected)));
  });
  readonly scoreSectionFocus = computed<ScoreTimeFocus>(() => {
    if (this.editing()) return this.scoreDraftBounds();
    this.projects.projectActivation();
    this.workspaceUi.sectionFocusRevision();
    this.selectedSectionIds();
    // A new selection requests a fit even when its bounds match the old selection.
    // Fitting the full score uses the current canvas extent, which can change as notes regenerate.
    const range = this.workspaceUi.sectionRange();
    return range ? { ...range } : { fullScore: true };
  });
  readonly scoreViewport = signal<ScoreViewport>({ scale: 1, offsetPercent: 0, width: 0, laneHeight: 40, verticalOffset: 0, scoreHeight: 0 });

  readonly scoreEditBounds = computed(() => {
    const project = this.projects.projectWithoutVolumeChanges();
    const section = project.arrangement.find(section => section.id === this.editSectionId());
    const bounds = this.editor()?.editBounds() ?? (section ? sectionPhraseBounds(project, section)
      : { startBeat: -4, endBeat: this.editPhraseLength() + 4 });
    return { startBeat: this.editStartBeat() + bounds.startBeat, endBeat: this.editStartBeat() + bounds.endBeat };
  });
  readonly scoreDraftBounds = computed(() => {
    const bounds = this.editor()?.draftBounds();
    if (!bounds) return this.scoreEditBounds();
    const origin = this.editStartBeat();
    return { startBeat: origin + bounds.startBeat, endBeat: origin + bounds.endBeat };
  });
  private readonly glidePreview = computed<GlideReplacement | null>(() => {
    const editor = this.editing() ? this.editor() : undefined;
    if (!editor?.draftReady()) return null;
    const changes = editor.changedGlides();
    if (!changes.length) return null;
    const origin = this.editStartBeat();
    return {
      ...this.scoreEditBounds(),
      glides: changes.map(change => ({ ...change, segments: shiftGlideSegments(change.segments, origin) })),
    };
  });
  private readonly phrasePreview = computed(() => {
    const editor = this.editing() ? this.editor() : undefined;
    return editor?.draftReady() ? {
      ...this.scoreEditBounds(),
      noteRange: { ...this.scoreDraftBounds(), sectionId: this.editSectionId() ?? undefined },
      trackIds: editor.editedTrackIds(),
      notes: editor.notes().map(note => ({ ...note, startBeat: note.startBeat + this.editStartBeat() })),
      glides: this.glidePreview()?.glides ?? [],
    } : null;
  });
  private readonly phrasePlaybackEffect = effect(() => {
    this.projects.projectWithoutVolumeChanges();
    const preview = this.phrasePreview();
    untracked(() => this.playback.setPhrasePreview(this.project(), preview));
  });
  readonly scoreTimelineBounds = computed(() => {
    const bounds = this.timeline().soundingBounds;
    if (!this.editing()) return bounds;
    const edit = this.scoreDraftBounds();
    return { startBeat: Math.min(bounds.startBeat, edit.startBeat), endBeat: Math.max(bounds.endBeat, edit.endBeat) };
  });
  readonly scoreTimelineBeats = computed(() => this.scoreTimelineBounds().endBeat - this.scoreTimelineBounds().startBeat);
  private readonly recording = inject(LiveRecordingService);
  readonly scorePlayheadFlashing = computed(() => this.editing() && this.recording.countInFlash());
  readonly scoreRecordingColumnBeat = computed(() => {
    if (!this.editing() || !this.editor()?.recordingBeatColumn()) return null;
    const recordingBeat = this.recording.phraseBeat();
    return recordingBeat === null ? null : Math.floor(this.editStartBeat() + recordingBeat);
  });
  readonly scorePlayheadPercent = computed(() => {
    const recordingBeat = this.editing() ? this.recording.phraseBeat() : null;
    const beat = recordingBeat === null ? this.playback.beat() : recordingBeat + this.editStartBeat();
    return (beat - this.scoreTimelineBounds().startBeat) / Math.max(1, this.scoreTimelineBeats()) * 100;
  });
  readonly totalMeasures = computed(() => this.project().arrangement.reduce((sum, section) => sum + section.measures, 0));
  readonly selectedSectionBeats = computed(() => { const section = this.selectedSection(); return section ? sectionDurationBeats(this.project(), section) : 0; });
  readonly timeline = computed(() => resolveProjectTimeline(this.phraseProject()));
  readonly channelGlides = computed(() => glidesByChannel(this.phraseProject().tracks, this.timeline().glidesByTrack));
  readonly scoreTrackGlides = computed<ReadonlyMap<string, PhraseGlides>>(() => {
    const tracks = this.phraseProject().tracks;
    const preview = this.glidePreview();
    const channels = preview ? glidesByChannel(tracks, withGlidePreview(this.timeline().glidesByTrack, preview)) : this.channelGlides();
    const curvesByTrack = new Map<string, PhraseGlides>();
    if (channels.size) for (const track of tracks) {
      const curves = channels.get(track.midiChannel);
      if (curves) curvesByTrack.set(track.id, curves);
    }
    return curvesByTrack;
  });

  channelTooltip(track: TrackRow, pitchGlide: boolean, volumeGlide: boolean): string {
    const channel = track.role === 'drums' ? 'Percussion uses MIDI channel 10' : `MIDI channel ${track.midiChannel}`;
    return channel + (pitchGlide ? ' · Pitch glide' : '') + (volumeGlide ? ' · Volume glide' : '');
  }

  readonly glideReference = computed<ScoreGlideReference | null>(() => {
    const editor = this.editor();
    const lane = editor?.glideLane(), owner = editor?.glideTrack();
    if (!this.editing() || !lane || !owner) return null;
    const project = this.projects.projectWithoutVolumeChanges();
    const timeline = resolveProjectTimeline(project);
    const tracks = project.tracks.filter(track => track.midiChannel === owner.midiChannel);
    const byTrack = withGlidePreview(timeline.glidesByTrack, this.glidePreview());
    const origin = this.editStartBeat();
    const relative = (segments: readonly GlideSegment[]) => shiftGlideSegments(segments, -origin);
    const sources = tracks.flatMap(track => {
      const segments = Object.hasOwn(byTrack, track.id) ? byTrack[track.id][lane] : [];
      return segments.length ? [{ label: track.name, segments: relative(segments) }] : [];
    }).reverse();
    const ghosts = tracks.flatMap(track => {
      if (track.id !== owner.id) {
        const segments = Object.hasOwn(byTrack, track.id) ? byTrack[track.id][lane] : [];
        return segments.length ? [{ label: track.name, segments: relative(segments) }] : [];
      }
      const bounds = this.scoreEditBounds();
      return timeline.sections.flatMap((section, index) => {
        const item = project.arrangement[index];
        const curves = resolveSectionTrackGlides(project, track, item, section)[lane];
        const segments = section.sectionId === this.editSectionId()
          ? [...clipGlideSegments(curves, -Infinity, bounds.startBeat), ...clipGlideSegments(curves, bounds.endBeat, Infinity)] : curves;
        return segments.length ? [{ label: `${track.name} · ${this.sectionLabel(item.type)} · bar ${section.startMeasure}`,
          segments: relative(segments) }] : [];
      });
    });
    const effective = relative(glidesByChannel(tracks, byTrack).get(owner.midiChannel)?.[lane] ?? []);
    return ghosts.length ? { ghosts, sources, effective } : null;
  });
  readonly totalBeats = computed(() => this.timeline().arrangementBounds.endBeat);
  readonly loopRange = computed(() => this.playback.loopEnabled()
    ? this.workspaceUi.sectionRange() ?? this.timeline().soundingBounds : null);

  seek(beat: number): void {
    this.playback.seek(this.project(), beat);
  }

  seekAdjacentBoundary(direction: -1 | 1): void {
    const timeline = this.timeline();
    const section = this.editing() ? timeline.sections.find(section => section.sectionId === this.editSectionId()) : undefined;
    if (this.editing() && !section) return;
    const boundaries = section
      ? section.slots.map(slot => slot.startBeat)
      : [...timeline.sections.map(section => section.startBeat), timeline.arrangementBounds.endBeat];
    const beat = this.playback.beat();
    // Treat rounding noise at a fractional grid boundary as already on that boundary.
    const next = direction === -1
      ? boundaries.reverse().find(boundary => boundary < beat - 1e-7)
      : boundaries.find(boundary => boundary > beat + 1e-7);
    if (next !== undefined) this.seek(next);
  }
  readonly playheadPercent = computed(() => this.totalBeats() > 0
    ? this.playback.beat() / this.totalBeats() * 100 : 0);
  readonly timelineSections = computed<TimelineSection[]>(() => this.timeline().sections.map((item, index) => ({
    section: this.project().arrangement[index], startBeat: item.startBeat, startMeasure: item.startMeasure,
    widthPercent: (item.endBeat - item.startBeat) / this.totalBeats() * 100,
  })));
  readonly sectionHarmony = computed(() => Object.fromEntries(this.phraseProject().arrangement.map(section =>
    [section.id, sectionHarmonyDisplay(this.phraseProject(), section)])));
  readonly scoreRulerSections = computed(() => this.timelineSections().map((item, sectionIndex) => {
    const harmony = this.sectionHarmony()[item.section.id];
    const timing = this.timeline().sections[sectionIndex];
    const durationBeats = timing.endBeat - timing.startBeat;
    const slots = timing.slots.map((timing, index) => {
      const duration = timing.endBeat - timing.startBeat;
      const slot = { id: `${item.section.id}:${index}`, startBeat: timing.startBeat, endBeat: timing.endBeat,
        widthPercent: duration / durationBeats * 100, chord: harmony.chords[index % harmony.chords.length],
        measureRange: index === item.section.measures - 1
          ? (item.section.measures === 1 ? '' : item.startMeasure.toString().padStart(2, '0') + '–')
            + (item.startMeasure + item.section.measures - 1).toString().padStart(2, '0') : '',
        endMeasure: (item.startMeasure + item.section.measures - 1).toString().padStart(2, '0') };
      return slot;
    });
    return { ...item, slots };
  }));
  readonly scoreChordBoundaries = computed(() => this.scoreRulerSections().flatMap(section =>
    section.slots.map(slot => ({ beat: slot.endBeat, hue: slot.chord.hue }))));
  scoreHeaderX(beat: number): number {
    const viewport = this.scoreViewport();
    // Match the canvas's floor(x) + 0.5 stroke center with a one-pixel DOM strip.
    return Math.floor(((beat - this.scoreTimelineBounds().startBeat) / Math.max(1, this.scoreTimelineBeats()) - viewport.offsetPercent / 100) * viewport.width * viewport.scale);
  }
  readonly scoreHeaderSections = computed(() => this.scoreRulerSections().map(section => {
    const left = this.scoreHeaderX(section.startBeat);
    const end = this.scoreHeaderX(section.slots.at(-1)?.endBeat ?? section.startBeat);
    return { ...section, left, width: end - left, slots: section.slots.map((slot, index) => {
      const start = this.scoreHeaderX(slot.startBeat), end = this.scoreHeaderX(slot.endBeat);
      return { ...slot, left: start - left, width: end - start, endX: end - left, sectionEnd: index === section.slots.length - 1 };
    }) };
  }));
  private readonly projectTracks = computed(() => this.project().tracks);
  readonly tracks = computed<TrackRow[]>(() => this.projectTracks().map((track) => ({
    ...track,
    color: track.role,
  })));
  readonly tracksByRole = computed(() => {
    const tracks: Record<ArrangedPart, TrackRow[]> = { melody: [], bass: [], chords: [], arpeggio: [], drums: [] };
    for (const track of this.tracks()) tracks[track.role].push(track);
    return tracks;
  });
  readonly trackIdsByRole = computed(() => Object.fromEntries(ARRANGED_PARTS.map(role =>
    [role, this.tracksByRole()[role].map(track => track.id)])));
  readonly arrangedTracks = computed(() => tracksInRoleOrder(this.tracks()));
  private readonly scoreVisibleTrackIds = computed(() => {
    const tracks = this.project().tracks;
    const highlightAudible = this.preferences.syncScoreMix();
    const anySolo = tracks.some(track => track.mix.solo);
    return new Set(tracks.filter(track => this.displayedRoles().has(track.role)
      && (!highlightAudible || mixEnabled(track.mix, anySolo))).map(track => track.id));
  });
  readonly scoreTracks = computed(() => this.arrangedTracks().filter(track => this.editing()
    ? this.selectedPart() === 'drums' ? track.role === 'drums' : track.id === this.selectedTrackId() : this.scoreVisibleTrackIds().has(track.id))
    .map(track => ({ ...track, trackOrder: this.tracksFor(track.role).findIndex(candidate => candidate.id === track.id) + 1,
      drumPitch: track.role === 'drums' ? track.drumSlotPitch ?? track.generatorSettings.pitch : undefined })));
  readonly canvasNotes = computed<ScoreNote[]>(() => {
    const editor = this.editor();
    if (!this.editing() || !editor) return this.scoreNotes().filter(note => this.editing()
      ? this.displayedRoles().has(note.color) : this.scoreVisibleTrackIds().has(note.part));
    const section = this.project().arrangement.find(section => section.id === this.editSectionId());
    return editor.canvasNotes().map(note => {
      const track = this.project().tracks.find(track => track.id === note.trackId)!;
      const changed = editor.changedTracks().some(changed => changed.id === track.id);
      return { ...note, startBeat: note.startBeat + this.editStartBeat(), part: note.trackId,
        trackCount: this.tracksFor(track.role).length, trackName: track.name, instrumentProgram: track.mix.program, trackOrder: this.tracksFor(track.role).findIndex(candidate => candidate.id === track.id) + 1,
        phraseSource: changed ? section ? 'section-edited' : 'global-edited' : trackPhraseSource(track, section, this.project()),
        color: track.role, topPercent: 0, opacity: 0.5 + note.velocity / 127 * 0.5 };
    });
  });
  readonly overviewNotePitchBounds = computed(() => this.editing() || this.preferences.shrinkPianoRollToVisibleNotes()
    ? null : harmonicNotePitchBounds(this.scoreNotes()));
  readonly ghostNotes = computed<ScoreNote[]>(() => {
    const editor = this.editor();
    if (!this.editing() || !editor || !this.preferences.scoreGhostNotes()) return [];
    const editedIds = new Set(editor.editedTracks().map(track => track.id));
    const displayedRoles = this.displayedRoles();
    const { startBeat: start, endBeat: end } = this.scoreDraftBounds();
    return this.scoreNotes().filter(note => displayedRoles.has(note.color) && !editedIds.has(note.part)
      && note.startBeat < end && note.startBeat + note.durationBeats > start);
  });
  applyOnEmptyMiddleClick(event: MouseEvent): void {
    if (event.button !== 1 || !this.editing()) return;
    const press = this.emptyMiddlePress;
    this.emptyMiddlePress = null;
    if (!press?.eligible || !press.released || !this.isEmptyMiddleTarget(event)) return;
    event.preventDefault();
    this.editor()?.smartExit();
  }
  canvasNoteChanged(note: ScoreNote | import('../../core/music/phrase-note').PhraseNote): void {
    this.editor()?.replaceNote({ ...note, startBeat: note.startBeat - this.editStartBeat() });
  }
  canvasNoteAdded(position: { trackId?: string; midi: number; startBeat: number; durationBeats?: number; velocity?: number }): void {
    this.editor()?.addNoteAt({ ...position, startBeat: position.startBeat - this.editStartBeat() });
  }
  canvasNotesChanged(change: { notes: readonly import('../../core/music/phrase-note').PhraseNote[]; duplicate: boolean }): void {
    this.editor()?.replaceNotes(change.notes.map(note => ({ ...note, startBeat: note.startBeat - this.editStartBeat() })), change.duplicate);
  }
  private canvasAuditions: HeldAudition[] = [];
  private cancelCanvasAuditions(): void {
    for (const audition of this.canvasAuditions) audition.cancel();
    this.canvasAuditions = [];
  }
  auditionCanvasNotes(request: ScoreAudition): void {
    if (request === 'release') {
      for (const audition of this.canvasAuditions) audition.release();
      return;
    }
    this.cancelCanvasAuditions();
    if (request === 'cancel') return;
    const editor = this.editor();
    if (!editor) return;
    if ('placement' in request) {
      const position = request.placement;
      const note = editor.noteForPlacement({ ...position, startBeat: position.startBeat - this.editStartBeat() });
      const track = note && editor.editedTracks().find(track => track.id === note.trackId);
      if (note && track) this.canvasAuditions.push(this.playback.holdAudition(track, [note], this.project()));
      return;
    }
    for (const track of editor.editedTracks()) {
      const owned = request.notes.filter(note => editor.notes().some(draft => draft.id === note.id && draft.trackId === track.id));
      if (!owned.length) continue;
      if (request.held) this.canvasAuditions.push(this.playback.holdAudition(track, owned, this.project()));
      else void this.playback.audition(track, owned, this.project());
    }
  }
  canvasSplit(position: { id: string; beat: number }): void {
    this.editor()?.splitNotes({ ...position, beat: position.beat - this.editStartBeat() });
  }
  canvasDelete(id: string): void {
    const editor = this.editor();
    if (!editor) return;
    if (!editor.selectedNoteIds().includes(id)) editor.selectNote(id);
    editor.deleteSelected();
  }
  canvasNoteSelected(note: ScoreNote): void {
    if (this.editing()) this.editor()?.selectNote(note.id); else this.openNoteEditor(note);
  }
  selectNoteTrack(note: ScoreNote): void {
    if (this.editing()) return;
    const track = this.project().tracks.find(track => track.id === note.part);
    if (!track) return;
    const section = this.timelineSections().find((item, index, all) => note.sectionId ? item.section.id === note.sectionId
      : note.startBeat >= item.startBeat && note.startBeat < (all[index + 1]?.startBeat ?? this.totalBeats()))?.section;
    if (section && (Object.keys(section.trackPartOverrides?.[track.id] ?? {}).length > 0
        || Object.keys(section.rolePartOverrides?.[track.role] ?? {}).length > 0)) {
      this.selectSectionTrack(section.id, track.id);
    } else {
      this.selectTrack(track.id);
    }
  }
  readonly selectedTrack = computed<TrackRow>(() => this.tracks().find((track) => track.id === this.selectedTrackId()) ?? this.tracks()[0]);
  readonly selectedPart = computed(() => this.selectedTrack().role);
  readonly hasChannelCollision = computed(() => this.tracks().some((track) => track.id !== this.selectedTrack().id
    && !(track.role === 'drums' && this.selectedTrack().role === 'drums')
    && track.midiChannel === this.selectedTrack().midiChannel));
  readonly selectedSection = computed(() => {
    const target = this.settingsTarget();
    return target.kind === 'section' ? this.project().arrangement.find((section) => section.id === target.sectionId) ?? null : null;
  });
  readonly bulkSectionIds = computed(() => {
    const target = this.settingsTarget();
    if (target.kind === 'arrangement') return this.project().arrangement.map(section => section.id);
    return target.kind === 'section' ? target.sectionIds : undefined;
  });
  readonly sectionRangeTitle = computed(() => {
    const target = this.settingsTarget();
    if (target.kind !== 'section' || !target.sectionIds) return null;
    const first = this.project().arrangement.findIndex(section => section.id === target.sectionIds![0]) + 1;
    return `Sections #${first}-${first + target.sectionIds.length - 1}`;
  });
  readonly selectedSectionIndex = computed(() => this.project().arrangement.findIndex((section) => section.id === this.selectedSectionId()));
  readonly sectionChordDegrees = computed(() => {
    const section = this.selectedSection();
    return section ? Array.from({ length: section.measures }, (_, measure) =>
      section.chordDegrees?.[measure] ?? this.project().progression[measure % this.project().progression.length]) : [];
  });
  private readonly trackPhrases = computed(() => this.timeline().notesByTrack);
  readonly scoreNotes = computed<ScoreNote[]>(() => {
    const tracks = this.tracks(), phrases = this.trackPhrases();
    const counts = new Map<ArrangedPart, number>(), orders = new Map<ArrangedPart, number>();
    let drumMin = Infinity, drumMax = -Infinity;
    for (const track of tracks) {
      counts.set(track.role, (counts.get(track.role) ?? 0) + 1);
      if (track.role === 'drums') for (const note of phrases[track.id] ?? []) {
        drumMin = Math.min(drumMin, note.midi);
        drumMax = Math.max(drumMax, note.midi);
      }
    }
    const result: ScoreNote[] = [];
    for (const track of tracks) {
      const trackCount = counts.get(track.role)!;
      const trackOrder = (orders.get(track.role) ?? 0) + 1;
      orders.set(track.role, trackOrder);
      const notes = phrases[track.id];
      if (!notes?.length) continue;
      let minPitch = drumMin, maxPitch = drumMax;
      if (track.role !== 'drums') {
        minPitch = Infinity; maxPitch = -Infinity;
        for (const note of notes) {
          minPitch = Math.min(minPitch, note.midi);
          maxPitch = Math.max(maxPitch, note.midi);
        }
      }
      const pitchSpan = Math.max(12, maxPitch - minPitch);
      for (const note of notes) {
        // Preserve source/extension fields on a detached copy, then add display metadata.
        const projected = { ...note } as { -readonly [K in keyof ScoreNote]: ScoreNote[K] };
        projected.part = track.id;
        projected.trackName = track.name;
        projected.instrumentProgram = track.mix.program;
        projected.trackCount = trackCount;
        projected.trackOrder = trackOrder;
        projected.color = track.role;
        projected.topPercent = (maxPitch - note.midi) / pitchSpan * 86 + 3;
        projected.opacity = 0.4 + note.velocity / 127 * 0.6;
        result.push(projected);
      }
    }
    return result;
  });
  private tracksFor(role: ArrangedPart): readonly TrackRow[] { return this.tracksByRole()[role]; }

  isGroupCollapsed(role: ArrangedPart): boolean { return this.collapsedGroups().has(role); }

  toggleGroupCollapsed(role: ArrangedPart): void {
    const next = new Set(this.collapsedGroups());
    if (next.has(role)) next.delete(role);
    else next.add(role);
    this.collapsedGroups.set(next);
  }

  selectTrack(trackId: string): void {
    if (this.editing()) return;
    if (!this.project().tracks.some((track) => track.id === trackId)) return;
    this.workspaceUi.selectTrack(trackId);
  }

  selectRoleHeading(role: ArrangedPart): void {
    if (this.editing()) return;
    if (this.selectedRole() === role) this.toggleGroupCollapsed(role);
    else this.selectRole(role);
  }

  selectRole(role: ArrangedPart): void {
    if (this.editing()) return;
    this.workspaceUi.selectRole(role);
  }

  selectSection(section: ArrangementSection, trackId: string, modifiers: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; altKey?: boolean } = {}): void {
    this.workspaceUi.selectSection(section.id, modifiers);
  }

  selectOverviewSection(sectionId: string, trackId: string, modifiers: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; altKey?: boolean } = {}): void {
    const section = this.project().arrangement.find((item) => item.id === sectionId);
    if (section) this.selectSection(section, trackId, modifiers);
  }

  toggleArrangementTrack(sectionId: string, trackId: string, present: boolean): void {
    const index = this.project().arrangement.findIndex((section) => section.id === sectionId);
    if (index >= 0) this.projects.setSectionTrackPresence(index, trackId, present);
  }

  selectCell(sectionId: string, role: ArrangedPart): void {
    if (!this.editing()) this.workspaceUi.selectCell(sectionId, role);
  }

  selectSectionTrack(sectionId: string, trackId: string): void {
    if (!this.editing()) this.workspaceUi.selectSectionTrack(sectionId, trackId);
  }

  toggleQuickSettingsEdit(): void {
    if (this.preferences.editingQuickSettings()) this.preferences.saveQuickSettings();
    else {
      this.partPanelExpanded.set(true);
      this.preferences.beginQuickSettings();
    }
  }

  toggleContextTrackPresence(track: CompositionTrack): void {
    const target = this.localPartTarget();
    if (!target) return;
    const section = this.project().arrangement.find((item) => item.id === target.sectionId);
    if (section) this.toggleArrangementTrack(section.id, track.id, !shouldGenerateTrackInSection(section, track));
  }

  contextTrackPresent(track: CompositionTrack): boolean {
    const target = this.localPartTarget();
    const section = target ? this.project().arrangement.find((item) => item.id === target.sectionId) : null;
    return section ? shouldGenerateTrackInSection(section, track) : true;
  }

  editPartSettings(scope: PartSettingsScope, change: { key: string; value: PartSettingValue }): void {
    // The emitted scope belongs to this editor instance; never redirect a delayed gesture into a new selection.
    const before = this.project();
    this.projects.dismissGenerationError();
    this.projects.updatePartSettings(scope, { [change.key]: change.value });
    const row = this.groupTrackSettings().find(item => item.key === JSON.stringify(scope));
    this.editFailure.set(!this.projects.generationError() && this.project() === before && !partValuesEqual((row ? partEditorContext(this.project(), scope).values : this.partValues())[change.key], change.value)
      ? { scope: JSON.stringify(scope), message: 'Change cancelled because this value conflicts with another track or cell setting. Previous value kept.' } : null);
  }

  resetPartSettings(scope: PartSettingsScope, field?: string | readonly string[]): void {
    const before = this.project();
    const keys = this.groupTrackSettings().find(item => item.key === JSON.stringify(scope))?.overriddenKeys ?? this.overriddenKeys();
    const hadOverride = field ? (typeof field === 'string' ? [field] : field).some(key => keys.includes(key)) : keys.length > 0;
    this.projects.dismissGenerationError();
    this.projects.resetPartSettings(scope, field);
    this.editFailure.set(!this.projects.generationError() && this.project() === before && hadOverride ? { scope: JSON.stringify(scope),
      message: 'Reset cancelled because it conflicts with another track or cell setting. Previous values kept.' } : null);
  }

  randomizeArrangement(): void {
    this.projects.randomizeArrangement();
    if (this.project().arrangementPreview) {
      const sectionId = this.playback.previewArrangement(this.project());
      if (sectionId && this.playback.loopEnabled()) this.workspaceUi.setSectionSelection(sectionId, true);
    }
  }

  readonly canCopyPartGlobals = computed(() => {
    const scope = this.localPartTarget();
    return !!scope && this.projects.partSettingsGlobalsWouldChange(scope);
  });

  runPartWorkflow(action: 'freeze' | 'overrides' | 'effective' | 'reset-cell' | 'globals'): void {
    const scope = this.localPartTarget();
    if (!scope || !this.partGenerationAvailable() || !this.contextTracks().length) return;
    const destinations = this.partDestinations().map((section) => section.id);
    const result = action === 'freeze' ? this.projects.freezePartSettings(scope)
      : action === 'globals' ? this.projects.copyPartSettingsToGlobals(scope)
      : action === 'reset-cell' ? scope.kind === 'section-role' ? this.projects.resetCellPartSettings(scope) : 'invalid'
      : this.projects.applyPartSettingsToSections(scope, destinations, action);
    const message = result === 'invalid'
      ? 'No settings changed. A destination or inherited velocity range conflicts with this action.'
      : result === 'unchanged' ? 'Settings already match; no changes were needed.'
      : action === 'freeze' ? 'Effective settings frozen for the current track(s) in this section.'
      : action === 'reset-cell' ? 'Cell and individual track overrides reset to global inheritance.'
      : action === 'globals' ? 'Effective values copied to each current track’s global settings. Section overrides retained.'
      : `${action === 'overrides' ? 'Overrides' : 'Effective values'} applied to ${destinations.length} selected section(s).`;
    this.editFailure.set(null);
    this.workflowFeedback.set(result === 'unchanged' ? null : {
      scope: JSON.stringify(scope), destinations: JSON.stringify(destinations), project: this.project(), message,
    });
  }

  dismissPartWorkflowFeedback(): void { this.workflowFeedback.set(null); }

  openTrackEditor(trackId: string): void {
    this.openPhraseEditor(trackId);
  }

  openNoteEditor(note: ScoreNote): void {
    this.openPhraseEditor(note.part, note);
  }

  private openPhraseEditor(trackId: string, note?: ScoreNote): void {
    const project = this.project();
    if (this.editing() || !project.tracks.some(track => track.id === trackId)) return;
    this.workspaceBeforeEditing = {
      selection: this.workspaceUi.captureSettingsSelection(),
      partPanelExpanded: this.partPanelExpanded(),
    };
    const target = this.settingsTarget();
    const sectionId = 'sectionId' in target ? target.sectionId : this.selectedSectionId() ?? project.arrangement[0]?.id ?? null;
    const sections = this.timeline().sections;
    const owner = note && sections.find(section => note.sectionId ? section.sectionId === note.sectionId
      : note.startBeat >= section.startBeat && note.startBeat < section.endBeat);
    const timing = owner ?? sections.find(section => section.sectionId === sectionId);
    const section = project.arrangement.find(section => section.id === timing?.sectionId);
    const startBeat = timing?.startBeat ?? 0;
    this.editSectionId.set(section?.id ?? null);
    this.editStartBeat.set(startBeat);
    this.editPhraseLength.set(section ? sectionDurationBeats(project, section) : Math.min(project.progression.length * 4, this.totalBeats()));
    this.workspaceUi.selectedTrackId.set(trackId);
    this.editingNoteId.set(note?.id ?? null);
    this.editNoteBeat.set(note ? note.startBeat - startBeat : null);
    this.projects.beginPhraseHistory();
    this.partPanelExpanded.set(false);
    this.editing.set(true);
  }

  closeEditor(): void {
    if (this.workspaceBeforeEditing) {
      this.workspaceUi.restoreSettingsSelection(this.workspaceBeforeEditing.selection);
      this.partPanelExpanded.set(this.workspaceBeforeEditing.partPanelExpanded);
      this.workspaceBeforeEditing = null;
    }
    this.cancelCanvasAuditions();
    this.editing.set(false);
    this.editingNoteId.set(null);
    this.editNoteBeat.set(null);
    this.projects.endPhraseHistory();
  }

  ngOnDestroy(): void {
    this.cancelCanvasAuditions();
    if (this.editing()) this.projects.endPhraseHistory();
  }


  addSection(type: SectionType): void {
    if (!SECTION_TYPES.includes(type) || this.project().arrangement.length >= 32 || this.totalMeasures() + 4 > 128) return;
    const index = this.selectedSectionIndex() < 0 ? this.project().arrangement.length - 1 : this.selectedSectionIndex();
    this.projects.addSection(type, index);
    const added = this.project().arrangement[index + 1];
    if (added) {
      this.workspaceUi.setSectionSelection(added.id);
    }
  }

  changeOverviewTracks(event: { sectionId: string; role?: ArrangedPart; trackId?: string; action: 'reroll' | 'reset' }): void {
    if (this.editing()) return;
    this.projects.changeOverviewTracks(event.trackId ? { kind: 'section-track', sectionId: event.sectionId, trackId: event.trackId }
      : event.role ? { kind: 'section-role', sectionId: event.sectionId, role: event.role }
      : { kind: 'section', sectionId: event.sectionId }, event.action);
  }

  duplicateSection(sectionId?: string): void {
    if (this.editing()) return;
    const index = sectionId === undefined ? this.selectedSectionIndex() : this.project().arrangement.findIndex(section => section.id === sectionId);
    if (index < 0 || this.project().arrangement.length >= 32
        || this.totalMeasures() + this.project().arrangement[index].measures > 128) return;
    this.projects.duplicateSection(index);
    this.workspaceUi.setSectionSelection(this.project().arrangement[index + 1]?.id ?? null);
  }

  removeSection(sectionId?: string): void {
    if (this.editing()) return;
    const index = sectionId === undefined ? this.selectedSectionIndex() : this.project().arrangement.findIndex(section => section.id === sectionId);
    if (index < 0 || this.project().arrangement.length <= 1) return;
    const selected = this.selectedSectionIds();
    const clearSelection = !selected.length || selected.includes(this.project().arrangement[index].id);
    this.projects.removeSection(index);
    if (clearSelection) this.workspaceUi.setSectionSelection(null);
  }

  moveSection(offset: -1 | 1): void {
    const index = this.selectedSectionIndex();
    if (index < 0) return;
    this.projects.moveSection(index, offset);
  }

  updateSectionType(selection: string): void {
    const type = selection as SectionType;
    if (SECTION_TYPES.includes(type) && this.selectedSectionIndex() >= 0) this.projects.updateSection(this.selectedSectionIndex(), { type });
  }

  updateSectionMeasures(event: Event): void {
    const measures = Number(this.inputValue(event));
    const section = this.selectedSection();
    if (Number.isInteger(measures) && measures >= 1 && measures <= 32 && section
        && this.totalMeasures() - section.measures + measures <= 128 && this.selectedSectionIndex() >= 0) {
      this.projects.updateSection(this.selectedSectionIndex(), { measures });
    }
  }

  maxSectionMeasures(): number {
    const section = this.selectedSection();
    return section ? Math.min(32, 128 - (this.totalMeasures() - section.measures)) : 32;
  }

  updateSectionChord(measure: number, event: Event): void {
    this.projects.setSectionChordDegree(this.selectedSectionIndex(), measure, Number(this.inputValue(event)));
  }

  clearSectionProgression(): void { this.projects.clearSectionChordOverrides(this.selectedSectionIndex()); }

  trackPresent(section: ArrangementSection, track: TrackRow): boolean {
    return shouldGenerateTrackInSection(section, track);
  }

  toggleSectionTrack(section: ArrangementSection, track: TrackRow, event: Event): void {
    const index = this.project().arrangement.findIndex((item) => item.id === section.id);
    this.projects.setSectionTrackPresence(index, track.id, (event.target as HTMLInputElement).checked);
  }

  randomizeSectionPresence(section: ArrangementSection): void {
    this.projects.randomizeArrangementPresence(section.id);
  }

  updateScale(event: Event): void {
    const scale = this.inputValue(event);
    if (isScaleMode(scale)) this.projects.updateSettings({ scale });
  }

  updateTempo(event: Event): void {
    const tempo = Number(this.inputValue(event));
    if (Number.isInteger(tempo) && tempo >= 30 && tempo <= 240) this.projects.updateSettings({ tempoBpm: tempo });
  }

  updateTranspose(event: Event): void {
    const transpose = Number(this.inputValue(event));
    if (Number.isInteger(transpose) && transpose >= -24 && transpose <= 24) this.projects.updateSettings({ transposeSemitones: transpose });
  }

  addTrack(role: ArrangedPart): void {
    const trackId = this.projects.addTrack(role);
    if (trackId) this.selectTrack(trackId);
  }

  addScoreTrack(point: { role: ArrangedPart; beat: number; midi: number; scope: 'section' | 'global' }): void {
    if (this.editing()) return;
    const sections = this.timelineSections();
    const section = sections.find((entry, index) => point.beat >= entry.startBeat
      && point.beat < (sections[index + 1]?.startBeat ?? entry.startBeat + sectionDurationBeats(this.project(), entry.section)));
    if (!section) return;
    const trackId = this.projects.addTrack(point.role, { sectionId: section.section.id, midi: point.midi, scope: point.scope });
    if (trackId) this.selectTrack(trackId);
  }

  removeScoreTrack(action: { note: ScoreNote; scope: 'section' | 'global' | 'track' }): void {
    if (this.editing()) return;
    if (action.scope === 'track') { this.removeTrack(action.note.part); return; }
    const section = this.timelineSections().find((entry, index, all) => action.note.sectionId
      ? entry.section.id === action.note.sectionId
      : action.note.startBeat >= entry.startBeat && action.note.startBeat < (all[index + 1]?.startBeat ?? this.totalBeats()));
    if (action.scope === 'section' && !section) return;
    this.projects.clearTrackPresence(action.note.part, action.scope === 'section' ? section!.section.id : undefined);
  }

  removeTrack(trackId: string): void {
    const current = this.tracks();
    const index = current.findIndex((track) => track.id === trackId);
    if (index < 0 || current.length <= 1) return;
    this.projects.removeTrack(trackId);
    if (this.selectedTrackId() === trackId) this.selectTrack(this.project().tracks[Math.max(0, index - 1)].id);
  }

  canRemoveTrack(trackId: string): boolean {
    const track = this.project().tracks.find((candidate) => candidate.id === trackId);
    return !!track && this.tracks().length > 1;
  }

  canMoveTrack(trackId: string, offset: -1 | 1): boolean {
    return this.projects.canMoveTrack(trackId, offset);
  }

  instrumentName(track: TrackRow): string {
    return track.role === 'drums' ? this.midi.drumLabel(track.generatorSettings.pitch, this.project().drumSlots) : this.instruments.find((item) => item.program === track.mix.program)?.name ?? `GM ${track.mix.program + 1}`;
  }

  drumPitch(track: CompositionTrack): number | undefined {
    return track.role === 'drums' ? track.generatorSettings.pitch : undefined;
  }

  updateDrumPitch(track: CompositionTrack, selection: string): void {
    if (track.role === 'drums') this.projects.updateTrackGeneratorSettings(track.id, { pitch: Number(selection) });
  }

  reorderTrack(trackId: string, offset: -1 | 1): void {
    this.projects.reorderTrack(trackId, offset);
  }

  toggleVisibility(trackId: string): void {
    const next = new Set(this.hiddenTracks());
    if (next.has(trackId)) next.delete(trackId);
    else next.add(trackId);
    this.hiddenTracks.set(next);
  }

  isVisible(trackId: string): boolean {
    return !this.hiddenTracks().has(trackId);
  }

  isScoreTrackVisible(track: ScoreCanvasTrack): boolean {
    return (track.trackIds ?? [track.id]).some(id => this.isVisible(id));
  }

  isScoreTrackSelected(track: ScoreCanvasTrack): boolean {
    return (track.trackIds ?? [track.id]).includes(this.selectedTrackId());
  }

  toggleMix(trackId: string, setting: 'muted' | 'solo'): void {
    const track = this.project().tracks.find((candidate) => candidate.id === trackId);
    if (!track) return;
    this.projects.updateTrack(trackId, { mix: { [setting]: !track.mix[setting] } });
    this.playback.updateMix(this.project());
  }

  soloSelection(event: MouseEvent, trackIds: readonly string[]): void {
    if (event.button !== 1 || this.editing()) return;
    event.preventDefault();
    event.stopPropagation();
    this.projects.toggleTrackMix(trackIds, 'solo', true);
    this.playback.updateMix(this.project());
  }

  preventSelectionScroll(event: MouseEvent): void {
    if (event.button === 1) event.preventDefault();
  }

  updateTrackVolume(trackId: string, volumePercent: number): void {
    this.projects.updateTrack(trackId, { mix: { volumePercent } });
    const track = this.project().tracks.find(candidate => candidate.id === trackId);
    if (track) this.playback.updateTrackVolume(trackId, track.mix.volumePercent);
  }

  updateTrackPan(trackId: string, panPercent: number): void {
    this.projects.updateTrack(trackId, { mix: { panPercent } });
    this.playback.updateMix(this.project());
  }

  previewTrackPan(trackId: string, panPercent: number): void {
    const project = this.project();
    this.playback.updateMix({ ...project, tracks: project.tracks.map((track) => track.id === trackId
      ? { ...track, mix: { ...track.mix, panPercent } } : track) });
  }

  sectionLabel(type: string): string { return type.replaceAll('_', ' '); }
  roleName(role: ArrangedPart): string { return ROLE_NAMES[role]; }

  updateTrackName(event: Event): void {
    this.projects.updateTrack(this.selectedTrackId(), { name: this.inputValue(event) });
  }
  restoreTrackPhrase(track: CompositionTrack = this.selectedTrack()): void {
    if (!this.generationAvailable[track.role]) return;
    this.projects.clearTrackPhrase(track.id);
  }
  updateChannel(track: CompositionTrack, selection: string): void {
    if (this.editing() || track.role === 'drums') return;
    const channel = Number(selection);
    if (Number.isInteger(channel)) this.projects.updateTrack(track.id, { midiChannel: channel });
  }
  updateVoiceMode(track: CompositionTrack, mode: string): void {
    if (!this.editing()) this.projects.updateTrack(track.id, { voiceMode: mode as VoiceMode });
  }
  updateInstrument(track: CompositionTrack, selection: string): void {
    if (track.role === 'drums') return;
    const program = Number(selection);
    if (this.instruments.some((instrument) => instrument.program === program)) {
      this.projects.updateTrack(track.id, { mix: { program } });
      this.playback.updateMix(this.project());
    }
  }
  updateInstrumentTone(track: CompositionTrack, soundbankName: string, key: InstrumentToneKey, value: number | undefined): void {
    if (!this.midi.selectedOutput()) {
      this.projects.updateTrackInstrumentTone(track.id, track.mix.program, soundbankName, key, value);
    }
  }
  updateVolume(event: Event): void {
    const volumePercent = Number(this.inputValue(event));
    if (validVolumePercent(volumePercent)) {
      this.updateTrackVolume(this.selectedTrackId(), volumePercent);
    }
  }
  updatePan(event: Event): void {
    const panPercent = Number(this.inputValue(event));
    if (Number.isInteger(panPercent) && panPercent >= -100 && panPercent <= 100) {
      this.updateTrackPan(this.selectedTrackId(), panPercent);
    }
  }
  panName(value: number): string {
    if (value === 0) return 'Center';
    return `${Math.abs(value)}% ${value < 0 ? 'Left' : 'Right'}`;
  }

  private inputValue(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }
}

function instrumentToneProfile(id: string, soundbankName: string,
  envelopes: readonly { attack: number; decay: number; sustain: number; release: number }[]) {
  const values = {
    attackMs: envelopes.map(envelope => envelope.attack * 1000),
    decayMs: envelopes.map(envelope => envelope.decay * 1000),
    sustainPercent: envelopes.map(envelope => envelope.sustain * 100),
    releaseMs: envelopes.map(envelope => envelope.release * 1000),
    vibratoCents: [0], tremoloPercent: [0],
  };
  return { soundbankName, controls: INSTRUMENT_TONE_CONTROLS.map(control => {
    const range = values[control.key];
    const defaultValue = range.reduce((max, value) => Math.max(max, value), 0);
    const minimum = range.reduce((min, value) => Math.min(min, value), defaultValue);
    const min = Number(minimum.toFixed(2));
    const max = Number(defaultValue.toFixed(2));
    return { ...control, id: `${id}:${control.key}`, defaultValue, varied: minimum !== defaultValue,
      defaultText: `${min === max ? max : `${min}–${max}`}${control.unit}`,
    };
  }) };
}
