// From frontend/: node scripts/benchmark-compose.cjs project.vibe.json [production-build-directory]
// Emits one JSON result per run. Compare the project and MIDI digests for every seed.
const fs = require('node:fs');
const path = require('node:path');
const { closeBrowser, createBrowserServer, findBrowser, launchBrowser, listen, requireProductionBuild,
  watchBrowser } = require('./support/browser-harness.cjs');

async function measure(project) {
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function wait(read, label) {
    for (let i = 0; i < 250; i++) {
      const value = read();
      if (value) return value;
      await delay(20);
    }
    throw new Error('Timed out waiting for ' + label);
  }
  const compose = await wait(() => document.querySelector('button[aria-label="Compose"]'), 'Compose');
  const seedInput = document.querySelector('input[aria-label="Generation seed"]');
  if (seedInput.value !== project.seed) throw new Error('Expected to load the supplied project seed');
  seedInput.value = '0';
  seedInput.dispatchEvent(new Event('change', { bubbles: true }));
  await document.fonts.ready;
  await delay(500);
  let elapsed, blob;
  const log = console.log.bind(console);
  console.log = (...args) => {
    const match = /^\[Compose\] ([\d.]+) ms$/.exec(args[0]);
    if (match) elapsed = Number(match[1]);
    log(...args);
  };
  HTMLAnchorElement.prototype.click = function () { blob = fetch(this.href).then(response => response.blob()); };
  async function download(label) {
    blob = undefined;
    document.querySelector('button[aria-label="Export"]').click();
    const item = await wait(() => [...document.querySelectorAll('[role="menu"][aria-label="Export"] button')]
      .find(button => button.textContent.trim() === label), label);
    item.click();
    return wait(() => blob, 'download ' + label);
  }
  async function digest(bytes) {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return [...hash].map(byte => byte.toString(16).padStart(2, '0')).join('');
  }
  const runs = [];
  for (const seed of [17029, -7451, 20011, 91759, -1933, 81239, 65537, -39119, 13007, 71023]) {
    await delay(300);
    const random = crypto.getRandomValues;
    crypto.getRandomValues = function (values) {
      if (values instanceof Int32Array && values.length === 1) {
        values[0] = seed;
        return values;
      }
      return random.call(this, values);
    };
    elapsed = undefined;
    const start = performance.now();
    try { compose.click(); } finally { crypto.getRandomValues = random; }
    const handler = performance.now() - start;
    await wait(() => elapsed, 'Compose render');
    const projectBytes = await (await download('Export Project')).arrayBuffer();
    const saved = JSON.parse(new TextDecoder().decode(projectBytes));
    if (saved.name !== project.name || saved.seed !== String(seed)) throw new Error('Compose failed for seed ' + seed);
    const midi = await (await download('Export MIDI')).arrayBuffer();
    if (new TextDecoder().decode(midi.slice(0, 4)) !== 'MThd') throw new Error('Expected MIDI');
    runs.push({ seed, handlerMs: +handler.toFixed(1), renderedMs: elapsed,
      projectHash: await digest(projectBytes), midiHash: await digest(midi) });
  }
  return runs;
}

async function main() {
  const browser = findBrowser();
  if (!browser) throw new Error('Chromium is required for the Compose benchmark.');
  const project = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  const root = requireProductionBuild(process.argv[3]);
  const fixture = JSON.stringify(project).replaceAll('<', '\\u003c');
  const setup = '<script>sessionStorage.setItem("vibecomposer.project.v12", JSON.stringify(' + fixture + '))</script>';
  const run = '<script>(' + measure + ')(' + fixture + ').catch(error => ({error: error.stack})).then(result => '
    + 'fetch("/result", {method:"POST", body:JSON.stringify(result)}))</script>';
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace('<head>', () => '<head>' + setup)
    .replace('</body>', () => run + '</body>');
  const { promise, resolve, reject } = Promise.withResolvers();
  const server = createBrowserServer({ root, html, resolve, reject });
  await listen(server);
  const child = launchBrowser(browser, ['--headless', '--no-first-run', '--disable-background-networking',
    '--window-size=1440,1000', 'http://127.0.0.1:' + server.address().port]);
  const watchdog = watchBrowser(child, reject, 90000);
  try {
    const result = await promise;
    if (result.error) throw new Error(result.error);
    console.log(JSON.stringify(result, null, 2));
  } finally { await closeBrowser({ child, server, watchdog }); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
