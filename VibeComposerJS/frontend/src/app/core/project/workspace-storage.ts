import { inject, Injectable } from '@angular/core';
import { BrowserDatabase } from '../storage/browser-database';
import type { encodeProjectStorage } from './project-storage';

const KEY = 'current';
const LEGACY_KEY = 'vibecomposer.project-tabs.v1';
const SNAPSHOT_PREFIX = 'snapshot:';

type EncodedProject = ReturnType<typeof encodeProjectStorage>;
interface WorkspaceTab<T> {
  readonly id: string;
  readonly project: T;
  readonly past: readonly T[];
  readonly future: readonly T[];
  readonly automaticSeed: boolean;
  readonly portableSaved?: true;
}
interface Workspace<T> {
  readonly activeId: string;
  readonly revision: string;
  readonly projectSettingsVersion: number;
  readonly tabs: readonly WorkspaceTab<T>[];
}
interface WorkspaceManifest extends Workspace<string> {
  readonly snapshotVersion: 1;
}

function isManifest(value: unknown): value is WorkspaceManifest {
  return !!value && typeof value === 'object' && 'snapshotVersion' in value && value.snapshotVersion === 1;
}

function mapTab<T, U>(tab: WorkspaceTab<T>, snapshot: (value: T) => U): WorkspaceTab<U> {
  return { ...tab, project: snapshot(tab.project), past: tab.past.map(snapshot), future: tab.future.map(snapshot) };
}

function snapshotKeys(value: unknown): Set<string> {
  const keys = new Set<string>();
  const add = (key: unknown) => {
    if (typeof key === 'string' && key.startsWith(SNAPSHOT_PREFIX)) keys.add(key);
  };
  if (isManifest(value) && Array.isArray(value.tabs)) {
    for (const tab of value.tabs) {
      if (!tab || typeof tab !== 'object') continue;
      add(tab.project);
      if (Array.isArray(tab.past)) tab.past.forEach(add);
      if (Array.isArray(tab.future)) tab.future.forEach(add);
    }
  }
  return keys;
}

@Injectable({ providedIn: 'root' })
export class WorkspaceStorage {
  private readonly database = inject(BrowserDatabase);
  private initialWorkspace: unknown;
  private legacySource?: string;
  private readonly snapshotIds = new WeakMap<object, string>();
  private cleanupTimer?: ReturnType<typeof setTimeout>;
  private sweepNeeded = true;
  private readonly unreferenced = new Set<string>();

  async initialize(): Promise<void> {
    try {
      this.initialWorkspace = await this.readWorkspace();
      if (this.initialWorkspace !== undefined) return;
    } catch (error) {
      console.warn('Could not read the workspace database.', error);
    }
    try {
      const raw = globalThis.localStorage?.getItem(LEGACY_KEY);
      if (raw) {
        this.initialWorkspace = JSON.parse(raw);
        this.legacySource = raw;
      }
    } catch { /* The session copy can still be restored. */ }
  }

  takeInitialWorkspace(): unknown {
    const workspace = this.initialWorkspace;
    this.initialWorkspace = undefined;
    return workspace;
  }

  snapshotKey(value: unknown): string | undefined {
    return value && typeof value === 'object' ? this.snapshotIds.get(value) : undefined;
  }

  async write(workspace: Workspace<EncodedProject>): Promise<void> {
    const snapshots = new Map<string, EncodedProject>();
    const reference = (project: EncodedProject) => {
      let key = this.snapshotIds.get(project);
      if (!key) {
        key = SNAPSHOT_PREFIX + globalThis.crypto.randomUUID();
        this.snapshotIds.set(project, key);
      }
      snapshots.set(key, project);
      return key;
    };
    const manifest: WorkspaceManifest = { ...workspace, snapshotVersion: 1, tabs: workspace.tabs.map(tab => mapTab(tab, reference)) };
    const removed = await this.withCurrent('readwrite', (store, current) => {
      const previous = snapshotKeys(current);
      for (const [key, project] of snapshots) {
        // A stale window may still have a snapshot that another window has pruned.
        if (!previous.delete(key)) store.put(project, key);
      }
      store.put(manifest, KEY);
      store.transaction.commit?.();
      return previous;
    });
    for (const key of removed) this.unreferenced.add(key);
    if (this.unreferenced.size || this.sweepNeeded) this.scheduleCleanup();
    if (this.legacySource !== undefined) {
      try {
        if (globalThis.localStorage.getItem(LEGACY_KEY) === this.legacySource) {
          globalThis.localStorage.removeItem(LEGACY_KEY);
        }
      } catch { /* The migrated IndexedDB copy is already committed. */ }
      this.legacySource = undefined;
    }
  }

  ngOnDestroy(): void { clearTimeout(this.cleanupTimer); }

  private async readWorkspace(): Promise<unknown> {
    const snapshots = new Map<string, unknown>();
    const workspace = await this.withCurrent('readonly', (store, current) => {
      for (const key of snapshotKeys(current)) {
        const request = store.get(key);
        request.onsuccess = () => {
          const value: unknown = request.result;
          snapshots.set(key, value);
          if (value && typeof value === 'object') this.snapshotIds.set(value, key);
        };
      }
      return current;
    });
    if (!isManifest(workspace) || !Array.isArray(workspace.tabs)) return workspace;
    const resolve = (key: unknown) => typeof key === 'string' ? snapshots.get(key) : undefined;
    return { ...workspace, tabs: workspace.tabs.map(tab => !tab || typeof tab !== 'object' ? tab : {
      ...tab, project: resolve(tab.project),
      past: Array.isArray(tab.past) ? tab.past.map(resolve) : tab.past,
      future: Array.isArray(tab.future) ? tab.future.map(resolve) : tab.future,
    }) };
  }

  private scheduleCleanup(): void {
    this.cleanupTimer ??= setTimeout(() => {
      this.cleanupTimer = undefined;
      const sweep = this.sweepNeeded;
      const candidates = [...this.unreferenced];
      this.sweepNeeded = false;
      this.unreferenced.clear();
      void this.withCurrent('readwrite', (store, current) => {
        const live = snapshotKeys(current);
        const prune = (keys: readonly IDBValidKey[]) => {
          for (const key of keys) if (typeof key === 'string' && !live.has(key)) store.delete(key);
        };
        if (sweep) {
          // Reclaim records left behind if a previous page closed before cleanup.
          const keys = store.getAllKeys(IDBKeyRange.bound(SNAPSHOT_PREFIX, SNAPSHOT_PREFIX + '\uffff'));
          keys.onsuccess = () => prune(keys.result);
        } else prune(candidates);
      }).catch(() => { this.sweepNeeded = true; });
    }, 1000);
  }

  /** Resolve after commit so a failed save leaves the previous manifest and its records intact. */
  private withCurrent<T>(mode: IDBTransactionMode, use: (store: IDBObjectStore, current: unknown) => T): Promise<T> {
    return new Promise((resolve, reject) => {
      const transaction = this.database.openTransaction('workspaces', mode);
      const store = transaction.objectStore('workspaces');
      const request = store.get(KEY);
      let result: T;
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(transaction.error ?? new Error('Workspace transaction aborted.'));
      request.onsuccess = () => {
        try { result = use(store, request.result); }
        catch (error) { transaction.abort(); reject(error); }
      };
    });
  }
}
