const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { findBrowser, requireProductionBuild, createBrowserServer, listen, launchBrowser, closeBrowser, watchBrowser } = require('./support/browser-harness.cjs');
const { readWorkspace, readWorkspaceManifest, workspaceStore, readSetting } = require('./support/workspace-browser.cjs');
const { fixture } = require('./support/project-fixture.cjs');

const browser = findBrowser();
async function runPersistenceScenario(script, setup) {
  const root = requireProductionBuild();
  let resolve, reject;
  const result = new Promise((done, fail) => { resolve = done; reject = fail; });
  result.catch(() => {});
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace('</body>', script + '</body>');
  const server = createBrowserServer({ root, html, resolve, reject });
  if (setup) {
    const serve = server.listeners('request')[0];
    server.removeAllListeners('request');
    server.on('request', (request, response) => {
      if (request.url !== '/') return serve(request, response);
      response.setHeader('Content-Type', 'text/html');
      response.end(setup);
    });
  }
  await listen(server);
  const profile = fs.mkdtempSync(path.resolve(__dirname, '../.angular/project-persistence-browser-'));
  const child = launchBrowser(browser, ['--headless', '--disable-gpu', '--no-first-run', '--window-size=1440,1000', '--user-data-dir=' + profile,
    'http://127.0.0.1:' + server.address().port], { stdio: ['ignore', 'ignore', 'pipe'] });
  const watchdog = watchBrowser(child, reject, 30000);
  try { const value = await result; assert.equal(value.error, undefined, value.error); assert.equal(value.ok, true); }
  finally { await closeBrowser({ child, server, profile, watchdog }); }
}

test('production project edits render before storage writes and immediate reload flushes pending history', { skip: !browser }, async () => {
  const script = `<script>(async () => {
    const wait = async (read, label) => {
      for (let index = 0; index < 250; index++) { const value = await read(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 20)); }
      throw Error('Timed out: ' + label);
    };
    const ensure = (value, label) => { if (!value) throw Error(label); };
    const pill = () => document.querySelector('button.project-pill.active');
    const project = () => JSON.parse(sessionStorage.getItem('vibecomposer.project.v12'));
    const workspace = ${readWorkspace};
    try {
      await wait(pill, 'project UI');
      if (sessionStorage.getItem('persistence-reload')) {
        ensure(pill().textContent.trim() === 'Pending reload save', 'reload restores the final pending edit');
        ensure(project().name === 'Pending reload save', 'session and active workspace agree');
        const undo = document.querySelector('[aria-label="Undo"]');
        ensure(!undo.disabled, 'reload retains history');
        undo.click();
        await wait(() => [sessionStorage.getItem('persistence-original-name'), 'Deferred save'].includes(pill()?.textContent.trim()), 'undo restored edit');
        document.querySelector('[aria-label="Redo"]').click();
        await wait(() => pill()?.textContent.trim() === 'Pending reload save', 'redo restored edit');
        await fetch('/result', { method: 'POST', body: JSON.stringify({ ok: true }) });
        return;
      }
      await wait(async () => project() && await workspace(), 'initial persistence');
      sessionStorage.setItem('persistence-original-name', pill().textContent.trim());
      let sessionWrites = 0, workspaceWrites = 0, snapshotWrites = 0;
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (key === 'vibecomposer.project.v12') sessionWrites++;
        return setItem.call(this, key, value);
      };
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function(value, key) {
        if (this.name === 'workspaces' && key === 'current') workspaceWrites++;
        if (this.name === 'workspaces' && key.startsWith('snapshot:')) snapshotWrites++;
        return put.call(this, value, key);
      };
      const rename = async name => {
        pill().click();
        const input = await wait(() => document.querySelector('input[aria-label="Project name"]'), 'rename input');
        await wait(() => document.activeElement === input, 'rename focus');
        input.value = name;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        const before = [sessionWrites, workspaceWrites, snapshotWrites];
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        ensure(sessionWrites === before[0] && workspaceWrites === before[1] && snapshotWrites === before[2],
          'edit must not synchronously write storage');
      };
      await rename('Deferred save');
      await wait(() => pill()?.textContent.trim() === 'Deferred save', 'immediate rendered edit');
      await wait(async () => project().name === 'Deferred save'
        && (await workspace())?.tabs.some(tab => tab.project.name === 'Deferred save'), 'deferred save');
      ensure(sessionWrites === 1 && workspaceWrites === 1, 'one write to each store');
      ensure(snapshotWrites === 1, 'only the new project snapshot was written');
      await rename('Pending reload save');
      sessionStorage.setItem('persistence-reload', 'true');
      location.reload();
    } catch (error) { await fetch('/result', { method: 'POST', body: JSON.stringify({ error: error.stack }) }); }
  })();</script>`;
  await runPersistenceScenario(script);
});

for (const version of [1, 2]) test(`database upgrade from version ${version} retains the workspace and settings`, { skip: !browser }, async () => {
  const { service, uiPreferences } = fixture();
  const project = JSON.parse(service.exportProjectJson());
  const preferences = JSON.parse(uiPreferences.exportJson());
  delete preferences.sectionTypeChances;
  const preset = { name: 'Legacy bass', role: 'bass', tracks: project.tracks.filter(track => track.role === 'bass') };
  const setup = `<script>(async () => {
    try {
      localStorage.setItem('vibecomposer.ui-preferences.v1', JSON.stringify(${JSON.stringify({ ...preferences, midiPpq: 240 })}));
      localStorage.setItem('vibecomposer.section-type-settings.v1', JSON.stringify({ INTRO: { bass: 67, drums: 102 } }));
      localStorage.setItem('vibecomposer.track-presets', JSON.stringify([${JSON.stringify(preset)}]));
      await new Promise((resolve, reject) => {
        const request = indexedDB.open('vibecomposer', ${version});
        request.onerror = () => reject(request.error);
        request.onupgradeneeded = () => {
          const database = request.result;
          if (${version} === 2) database.createObjectStore('settings').put({ retained: true }, 'version-two-setting');
          database.createObjectStore('workspaces').put({ activeId: 'original', revision: 'previous', tabs: [{
            id: 'original', project: ${JSON.stringify({ ...project, name: 'Previous workspace' })},
            past: [${JSON.stringify(project)}], future: [], automaticSeed: true
          }] }, 'current');
        };
        request.onsuccess = () => { request.result.close(); resolve(); };
      });
      location.replace('/?seeded=1');
    } catch (error) { await fetch('/result', { method: 'POST', body: JSON.stringify({ error: error.stack }) }); }
  })();</script>`;
  const script = `<script>(async () => {
    const report = result => fetch('/result', { method: 'POST', body: JSON.stringify(result) });
    const readSetting = ${readSetting};
    const manifest = ${readWorkspaceManifest};
    const preferencesKey = 'vibecomposer.ui-preferences.v1';
    const presetsKey = 'vibecomposer.track-presets';
    const chancesKey = 'vibecomposer.section-type-settings.v1';
    try {
      for (let index = 0; index < 200 && !document.querySelector('.project-pill.active'); index++) {
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      const read = ${readWorkspace};
      let workspace;
      for (let index = 0; index < 200; index++) {
        workspace = await read();
        if (workspace?.snapshotVersion === 1) break;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      if (workspace.activeId !== 'original' || workspace.tabs[0]?.past.length !== 1
        || workspace.snapshotVersion !== 1 || document.querySelector('.project-pill.active')?.textContent.trim() !== 'Previous workspace') {
        throw Error('Previous workspace or history was lost');
      }
      if (${version} === 2 && !(await readSetting('version-two-setting'))?.retained) throw Error('Existing settings were lost');
      const preferences = await readSetting(preferencesKey);
      if (preferences?.midiPpq !== 240 || preferences.sectionTypeChances.INTRO.bass !== 67
        || preferences.sectionTypeChances.INTRO.melody !== 20 || preferences.sectionTypeChances.INTRO.drums !== 20
        || await readSetting(chancesKey) !== undefined) throw Error('Section chances were not merged into preferences');
      const presets = await readSetting(presetsKey);
      if (presets?.length !== 1 || presets[0].name !== 'Legacy bass' || !presets[0].tracks.length) {
        throw Error('Legacy preset was lost');
      }
      if ([preferencesKey, presetsKey, chancesKey].some(key => localStorage.getItem(key) !== null)) {
        throw Error('Migrated entries remain in localStorage');
      }
      const tab = (await manifest()).tabs[0];
      const snapshotKeys = JSON.stringify([tab.project, ...tab.past]);
      if (!sessionStorage.getItem('settings-upgrade-reloaded')) {
        sessionStorage.setItem('settings-upgrade-reloaded', snapshotKeys);
        sessionStorage.setItem('settings-upgrade-revision', workspace.revision);
        location.reload();
        return;
      }
      // Wait for the startup save to prove it reused the original keys.
      const revision = workspace.revision;
      if (revision === sessionStorage.getItem('settings-upgrade-revision')) {
        for (let index = 0; index < 200 && (await manifest()).revision === revision; index++) {
          await new Promise(resolve => setTimeout(resolve, 25));
        }
      }
      const latest = await manifest();
      const reloaded = latest.tabs[0];
      if (latest.revision === sessionStorage.getItem('settings-upgrade-revision')
        || JSON.stringify([reloaded.project, ...reloaded.past]) !== sessionStorage.getItem('settings-upgrade-reloaded')) {
        throw Error('Reload replaced unchanged snapshot keys');
      }
      await report({ ok: true });
    } catch (error) { await report({ error: error.stack }); }
  })();</script>`;
  await runPersistenceScenario(script, setup);
});

test('an aborted workspace transaction shows a warning and reload recovers the latest active edit', { skip: !browser }, async () => {
  const script = `<script>(async () => {
    const wait = async (read, label) => {
      for (let index = 0; index < 250; index++) { const value = await read(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 20)); }
      throw Error('Timed out: ' + label);
    };
    const readWorkspace = ${readWorkspace};
    const savedSeed = async () => {
      const workspace = await readWorkspace();
      return workspace?.tabs.find(tab => tab.id === workspace.activeId)?.project.seed;
    };
    const sessionSeed = () => JSON.parse(sessionStorage.getItem('vibecomposer.project.v12'))?.seed;
    const warning = () => document.querySelector('.workspace-alerts [role="alert"]')?.textContent;
    const report = result => fetch('/result', { method: 'POST', body: JSON.stringify(result) });
    const store = ${workspaceStore};
    const readManifest = ${readWorkspaceManifest};
    let abortWrites = sessionStorage.getItem('quota-reload') === 'true';
    const attemptedSnapshots = [];
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(value, key) {
      // Adding an existing key causes a request failure and aborts the transaction.
      if (abortWrites && this.name === 'workspaces' && key === 'current') return this.add(value, key);
      if (abortWrites && this.name === 'workspaces' && key.startsWith('snapshot:')) attemptedSnapshots.push(key);
      return put.call(this, value, key);
    };
    try {
      const input = await wait(() => document.querySelector('[aria-label="Generation seed"]'), 'seed control');
      const setSeed = value => {
        input.focus();
        input.value = value;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        input.blur();
      };
      if (sessionStorage.getItem('quota-reload')) {
        await wait(() => input.value === '44', 'recovered parameter');
        await wait(() => warning()?.includes('Reloading this tab can recover the active project'), 'warning after reload');
        if (await savedSeed() !== '42' || sessionSeed() !== '44') throw Error('expected the recovered session copy to survive reload');
        abortWrites = false;
        setSeed('45');
        await wait(async () => await savedSeed() === '45' && !warning(), 'successful save clears the warning');
        await report({ ok: true });
        return;
      }
      await wait(savedSeed, 'initial workspace');
      setSeed('42');
      await wait(async () => await savedSeed() === '42', 'parameter saved to IndexedDB');
      const original = JSON.stringify(await readManifest());
      abortWrites = true;
      setSeed('43');
      await wait(() => warning()?.includes('Reloading this tab can recover the active project'), 'autosave warning');
      if (await savedSeed() !== '42' || sessionSeed() !== '43') throw Error('expected a newer session copy');
      if (JSON.stringify(await readManifest()) !== original || attemptedSnapshots.length !== 1
        || await store('readonly', records => records.get(attemptedSnapshots[0])) !== undefined) {
        throw Error('Failed transaction leaked a snapshot or replaced the previous manifest');
      }
      sessionStorage.setItem('quota-reload', 'true');
      setSeed('44');
      location.reload();
    } catch (error) { await report({ error: error.stack }); }
  })();</script>`;
  await runPersistenceScenario(script);
});

test('legacy tabs migrate with their history and grow past the Web Storage quota', { skip: !browser }, async () => {
  const { service } = fixture();
  const project = JSON.parse(service.exportProjectJson());
  const script = `<script>(async () => {
    const key = 'vibecomposer.project-tabs.v1';
    const reloading = sessionStorage.getItem('large-workspace-reload');
    if (!reloading) {
      const project = ${JSON.stringify({ ...project, name: 'Migrated project', seed: '9223372036854775807' })};
      localStorage.setItem(key, JSON.stringify({ activeId: 'legacy-active', revision: 'legacy-revision', tabs: [
        { id: 'legacy-inactive', project: {...project, name: 'Other tab'}, past: [], future: [], automaticSeed: true },
        { id: 'legacy-active', project, past: [{ ...project, name: 'x'.repeat(2800000) }],
          future: [{ ...project, name: 'Redo state' }], automaticSeed: false }
      ] }));
    }
    const read = ${readWorkspace};
    const readManifest = ${readWorkspaceManifest};
    const wait = async (check, label) => {
      for (let index = 0; index < 250; index++) {
        const value = await check();
        if (value) return value;
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      throw Error('Timed out: ' + label);
    };
    const report = result => fetch('/result', { method: 'POST', body: JSON.stringify(result) });
    try {
      const active = await wait(() => document.querySelector('.project-pill.active'), 'active project');
      const expectedName = reloading ? reloading : 'Migrated project';
      if (active.textContent.trim() !== expectedName) throw Error('active workspace was not restored');
      const migrated = await wait(async () => {
        const saved = await read();
        return saved?.tabs.length === (reloading ? 3 : 2) && !localStorage.getItem(key)
          && saved.revision !== sessionStorage.getItem('large-workspace-revision') && saved;
      }, 'committed migration');
      const tab = migrated.tabs.find(tab => tab.id === migrated.activeId);
      if (tab.project.seed !== '9223372036854775807' || tab.past[0]?.name.length !== 2800000
        || tab.future[0]?.name !== 'Redo state' || tab.automaticSeed
        || !migrated.tabs.find(tab => tab.id === 'legacy-inactive')?.automaticSeed) {
        throw Error('migration or reload changed the workspace state');
      }
      if (reloading) {
        if (JSON.stringify(migrated).length <= 5 * 1024 * 1024) throw Error('workspace must exceed the Web Storage quota');
        const before = await readManifest();
        const writes = [];
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function(value, key) {
          if (this.name === 'workspaces') writes.push({ key, bytes: new Blob([JSON.stringify(value)]).size });
          return put.call(this, value, key);
        };
        const seed = document.querySelector('[aria-label="Generation seed"]');
        seed.focus();
        seed.value = '43';
        seed.dispatchEvent(new Event('change', { bubbles: true }));
        seed.blur();
        const after = await wait(async () => {
          const saved = await readManifest();
          return saved.revision !== before.revision && saved;
        }, 'incremental save');
        if (writes.length !== 2 || writes.filter(write => write.key.startsWith('snapshot:')).length !== 1
          || writes.reduce((bytes, write) => bytes + write.bytes, 0) >= 65536
          || JSON.stringify(before.tabs.filter(tab => tab.id !== before.activeId)) !== JSON.stringify(after.tabs.filter(tab => tab.id !== after.activeId))) {
          throw Error('An ordinary edit rewrote unchanged snapshot data');
        }
        await report({ ok: true });
        return;
      }
      document.querySelector('[aria-label="Branch project"]').click();
      const saved = await wait(async () => {
        const workspace = await read();
        return workspace?.tabs.length === 3 && workspace;
      }, 'save large workspace');
      sessionStorage.setItem('large-workspace-reload', saved.tabs.find(tab => tab.id === saved.activeId).project.name);
      sessionStorage.setItem('large-workspace-revision', saved.revision);
      // Exercise durable reload without the session copy.
      sessionStorage.removeItem('vibecomposer.project.v12');
      location.reload();
    } catch (error) { await report({ error: error.stack }); }
  })();</script>`;
  await runPersistenceScenario(script);
});

test('missing saved history keeps the project and prunes only unreachable snapshots', { skip: !browser }, async () => {
  const { service } = fixture();
  const project = JSON.parse(service.exportProjectJson());
  const setup = `<script>(async () => {
    const store = ${workspaceStore};
    const project = ${JSON.stringify(project)};
    try {
      await store('readwrite', records => {
        for (const name of ['Active', 'Inactive', 'Nearest past', 'Nearest future', 'Older past', 'Older future']) {
          records.put({ ...project, name }, 'snapshot:' + name);
        }
        return records.put({ snapshotVersion: 1, projectSettingsVersion: 1, revision: 'seeded', activeId: 'active', tabs: [
          { id: 'active', project: 'snapshot:Active', past: [], future: [], automaticSeed: false },
          { id: 'inactive', project: 'snapshot:Inactive', past: ['snapshot:Older past', 'snapshot:Missing past', 'snapshot:Nearest past'],
            future: ['snapshot:Older future', 'snapshot:Missing future', 'snapshot:Nearest future'], automaticSeed: false },
        ] }, 'current');
      });
      location.replace('/?seeded=1');
    } catch (error) { await fetch('/result', { method: 'POST', body: JSON.stringify({ error: error.stack }) }); }
  })();</script>`;
  const script = `<script>(async () => {
    const report = result => fetch('/result', { method: 'POST', body: JSON.stringify(result) });
    const read = ${readWorkspace};
    const store = ${workspaceStore};
    const wait = async (check, label) => {
      for (let index = 0; index < 250; index++) {
        const value = await check();
        if (value) return value;
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      throw Error('Timed out: ' + label);
    };
    const warning = () => document.querySelector('[aria-label="Dismiss history recovery warning"]');
    try {
      await wait(() => document.querySelector('.project-pill.active'), 'workspace launch');
      const workspace = await wait(async () => {
        const saved = await read();
        return saved.revision !== 'seeded' && saved;
      }, 'saved workspace');
      const tab = workspace.tabs.find(tab => tab.id === 'inactive');
      if (workspace.activeId !== 'active' || tab.project.name !== 'Inactive'
        || tab.past.length !== 1 || tab.past[0].name !== 'Nearest past'
        || tab.future.length !== 1 || tab.future[0].name !== 'Nearest future') throw Error('Incorrect history recovery');

      if (sessionStorage.getItem('history-reloaded')) {
        if (warning()) throw Error('Recovered history warned again');
        await report({ ok: true });
        return;
      }
      const dismiss = await wait(warning, 'history recovery warning');
      dismiss.click();
      await wait(() => !warning(), 'warning dismissal');
      const keys = await wait(async () => {
        const keys = await store('readonly', records => records.getAllKeys());
        return !keys.includes('snapshot:Older past') && !keys.includes('snapshot:Older future') && keys;
      }, 'unreferenced history cleanup');
      if (keys.sort().join('|') !== ['current', 'snapshot:Active', 'snapshot:Inactive', 'snapshot:Nearest future', 'snapshot:Nearest past'].join('|')) {
        throw Error('Cleanup changed a reachable snapshot');
      }
      sessionStorage.setItem('history-reloaded', '1');
      location.reload();
    } catch (error) { await report({ error: error.stack }); }
  })();</script>`;
  await runPersistenceScenario(script, setup);
});
