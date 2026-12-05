import { UiPreferencesService } from './ui-preferences.service';
import { resolveProjectTimeline } from '../music/project-timeline';
import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { ARRANGED_PARTS, tracksInRoleOrder, type ArrangedPart } from '../music/part-role';
import { ProjectService } from '../project/project.service';
import type { ArrangementSection } from '../project/arrangement.model';

export type SettingsTarget =
  | { readonly kind: 'arrangement' }
  | { readonly kind: 'global-role'; readonly role: ArrangedPart }
  | { readonly kind: 'global-track'; readonly trackId: string }
  | { readonly kind: 'section'; readonly sectionId: string; readonly sectionIds?: readonly string[] }
  | { readonly kind: 'section-role'; readonly sectionId: string; readonly role: ArrangedPart }
  | { readonly kind: 'section-track'; readonly sectionId: string; readonly trackId: string };

export interface SettingsSelection {
  readonly target: SettingsTarget;
  readonly trackId: string;
}

function contiguousSectionIds(sections: readonly ArrangementSection[], selected: readonly string[]): readonly string[] {
  const indices = sections.flatMap((section, index) => selected.includes(section.id) ? [index] : []);
  return indices.length ? sections.slice(indices[0], indices.at(-1)! + 1).map(section => section.id) : [];
}

@Injectable({ providedIn: 'root' })
export class WorkspaceUiService {
  private readonly preferences = inject(UiPreferencesService);
  private readonly projects = inject(ProjectService);
  readonly selectedTrackId = signal('track-bass-1');
  private readonly target = signal<SettingsTarget>({ kind: 'global-track', trackId: 'track-bass-1' });
  readonly settingsTarget = computed<SettingsTarget>(() => {
    const target = this.target();
    const project = this.projects.project();
    if (target.kind === 'section' && target.sectionIds) {
      const previous = target.sectionIds;
      const sectionIds = contiguousSectionIds(project.arrangement, previous);
      if (sectionIds.length === previous.length && sectionIds.every((id, index) => id === previous[index])) return target;
      if (sectionIds.length) {
        const sectionId = sectionIds.includes(target.sectionId) ? target.sectionId : sectionIds[0];
        return sectionIds.length > 1 ? { kind: 'section', sectionId, sectionIds } : { kind: 'section', sectionId };
      }
    }
    const validSection = !('sectionId' in target) || project.arrangement.some((section) => section.id === target.sectionId);
    const validTrack = !('trackId' in target) || project.tracks.some((track) => track.id === target.trackId);
    if (validSection && validTrack) return target;
    return { kind: 'global-track', trackId: project.tracks[0]?.id ?? '' };
  });
  readonly selectedRole = computed(() => {
    const target = this.settingsTarget();
    return target.kind === 'global-role' ? target.role : null;
  });
  readonly editingNoteId = signal<string | null>(null);
  private readonly sectionSelection = signal<readonly string[]>([]);
  private readonly sectionFocusRequest = signal(0);
  readonly sectionFocusRevision = computed(() => this.sectionFocusRequest());
  private readonly sectionAnchor = signal<string | null>(null);
  private readonly focusedSection = signal<string | null>(null);
  readonly selectedSectionIds = computed(() => {
    // Imports, reordering, undo, and deletion must also preserve a contiguous selection.
    return contiguousSectionIds(this.projects.project().arrangement, this.sectionSelection());
  }, { equal: (left, right) => left.length === right.length && left.every((id, index) => id === right[index]) });
  readonly selectedSectionId = computed(() => {
    const selected = this.selectedSectionIds();
    const focused = this.focusedSection();
    return focused && selected.includes(focused) ? focused : selected.at(-1) ?? null;
  });
  readonly sectionRange = computed(() => {
    const selected = this.selectedSectionIds();
    if (!selected.length) return null;
    const sections = resolveProjectTimeline(this.projects.projectWithoutVolumeChanges()).sections;
    return { startBeat: sections.find(section => section.sectionId === selected[0])!.startBeat,
      endBeat: sections.find(section => section.sectionId === selected.at(-1))!.endBeat };
  }, { equal: (left, right) => left?.startBeat === right?.startBeat && left?.endBeat === right?.endBeat });

  constructor() {
    effect(() => {
      const tracks = this.projects.project().tracks;
      if (tracks.length && !tracks.some((track) => track.id === this.selectedTrackId())) {
        this.selectedTrackId.set(tracks[0].id);
      }
    });
  }

  selectArrangement(): void { this.target.set({ kind: 'arrangement' }); }

  selectTrack(trackId: string): void {
    if (!this.projects.project().tracks.some((track) => track.id === trackId)) return;
    this.selectedTrackId.set(trackId);
    this.target.set({ kind: 'global-track', trackId });
  }

  captureSettingsSelection(): SettingsSelection {
    return { target: this.settingsTarget(), trackId: this.selectedTrackId() };
  }

  restoreSettingsSelection(selection: SettingsSelection): void {
    this.target.set(selection.target);
    const target = this.settingsTarget();
    const trackId = 'trackId' in target ? target.trackId : selection.trackId;
    const tracks = this.projects.project().tracks;
    this.selectedTrackId.set(tracks.some(track => track.id === trackId) ? trackId : tracks[0]?.id ?? '');
  }

  selectRole(role: ArrangedPart): void {
    this.target.set({ kind: 'global-role', role });
    const firstTrack = this.projects.project().tracks.find((track) => track.role === role);
    if (firstTrack) this.selectedTrackId.set(firstTrack.id);
  }

  clearSectionSelection(): void {
    this.sectionSelection.set([]);
    this.sectionAnchor.set(null);
    this.focusedSection.set(null);
    if (this.settingsTarget().kind === 'section') this.selectTrack(this.selectedTrackId());
  }

  clearSelection(): void {
    this.clearSectionSelection();
    this.selectTrack(this.selectedTrackId());
  }

  selectCell(sectionId: string, role: ArrangedPart): void {
    if (!this.projects.project().arrangement.some((section) => section.id === sectionId)) return;
    this.target.set({ kind: 'section-role', sectionId, role });
  }

  selectSectionTrack(sectionId: string, trackId: string): void {
    const project = this.projects.project();
    if (!project.arrangement.some((section) => section.id === sectionId)
        || !project.tracks.some((track) => track.id === trackId)) return;
    this.selectedTrackId.set(trackId);
    this.target.set({ kind: 'section-track', sectionId, trackId });
  }

  moveSettingsSelection(direction: -1 | 1): void {
    const target = this.settingsTarget();
    if (target.kind === 'global-track' || target.kind === 'section-track') {
      const tracks = tracksInRoleOrder(this.projects.project().tracks);
      const index = tracks.findIndex(track => track.id === target.trackId);
      const next = index >= 0 ? tracks[index + direction] : undefined;
      if (!next) return;
      if (target.kind === 'global-track') this.selectTrack(next.id);
      else this.selectSectionTrack(target.sectionId, next.id);
    } else if (target.kind === 'global-role' || target.kind === 'section-role') {
      const role = ARRANGED_PARTS[ARRANGED_PARTS.indexOf(target.role) + direction];
      if (!role) return;
      if (target.kind === 'global-role') this.selectRole(role);
      else this.selectCell(target.sectionId, role);
    }
  }

  setSectionSelection(sectionId: string | null, preserveSettingsTarget = false): void {
    // Explicit selection (including Compose Preview) must refit a manually moved
    // score even when the selected IDs and musical bounds are unchanged.
    this.sectionFocusRequest.set(this.sectionFocusRequest() + 1);
    this.sectionSelection.set(sectionId ? [sectionId] : []);
    this.sectionAnchor.set(sectionId);
    this.focusedSection.set(sectionId);
    // Preview moves the loop and score focus independently of the inspector.
    if (!preserveSettingsTarget) {
      if (sectionId) this.target.set({ kind: 'section', sectionId });
      else this.selectTrack(this.selectedTrackId());
    }
  }

  selectSection(sectionId: string, modifiers: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; altKey?: boolean } = {}): void {
    const sections = this.projects.project().arrangement;
    const index = sections.findIndex((section) => section.id === sectionId);
    if (index < 0) return;
    const selected = this.selectedSectionIds();
    let next: readonly string[];
    if (this.preferences.matchesModifiers('rangeSections', modifiers) && selected.length) {
      const anchor = sections.findIndex((section) => section.id === this.sectionAnchor());
      const start = anchor >= 0 ? anchor : sections.findIndex((section) => section.id === selected[0]);
      next = sections.slice(Math.min(start, index), Math.max(start, index) + 1).map((section) => section.id);
    } else if (this.preferences.matchesModifiers('extendSections', modifiers) && selected.length) {
      const selectedIndex = selected.indexOf(sectionId);
      if (selectedIndex >= 0) {
        // Removing an interior section discards the entire right-hand remainder.
        next = selectedIndex === 0 ? selected.slice(1) : selected.slice(0, selectedIndex);
      } else {
        const first = sections.findIndex((section) => section.id === selected[0]);
        const last = sections.findIndex((section) => section.id === selected.at(-1));
        next = sections.slice(Math.min(first, index), Math.max(last, index) + 1).map((section) => section.id);
      }
    } else {
      next = selected.length === 1 && selected[0] === sectionId ? [] : [sectionId];
      this.sectionAnchor.set(next.length ? sectionId : null);
    }
    this.sectionSelection.set(next);
    this.focusedSection.set(next.includes(sectionId) ? sectionId : next.at(-1) ?? null);
    if (!next.includes(this.sectionAnchor() ?? '')) this.sectionAnchor.set(next[0] ?? null);
    if (next.length) this.target.set({
      kind: 'section', sectionId: this.focusedSection()!, ...(next.length > 1 ? { sectionIds: next } : {}),
    });
    else this.selectTrack(this.selectedTrackId());
  }
}
