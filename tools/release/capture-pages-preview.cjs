const {
  findBrowser, requireProductionBuild, createBrowserServer, listen, launchBrowser, connectToPage, closeBrowser,
} = require('../../VibeComposerJS/frontend/scripts/support/browser-harness.cjs');

const width = 1680;
const height = 1050;

async function capturePreview() {
  const browser = findBrowser();
  if (!browser) throw new Error('A Chromium browser is required to capture the Pages preview.');
  const server = createBrowserServer({ root: requireProductionBuild() });
  const [serve] = server.listeners('request');
  server.off('request', serve).on('request', (request, response) => {
    // Use the built-in project and default appearance even if the release has hosted defaults.
    if (request.url === '/startup.json') {
      response.setHeader('Content-Type', 'application/json');
      response.end('{}');
      return;
    }
    serve(request, response);
  });
  await listen(server);
  const child = launchBrowser(browser, [
    '--headless', '--disable-gpu', '--no-first-run', '--disable-background-networking',
    '--remote-debugging-port=0', `http://127.0.0.1:${server.address().port}/`,
  ]);
  let socket;
  try {
    const connection = await connectToPage(child);
    socket = connection.socket;
    await connection.command('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 1, mobile: false,
    });
    const ready = await connection.command('Runtime.evaluate', {
      awaitPromise: true,
      returnByValue: true,
      expression: `(async () => {
        const deadline = performance.now() + 10000;
        while (!document.querySelector('.project-pill.active') ||
               !document.querySelector('.score-canvas-host canvas')) {
          if (performance.now() > deadline) throw new Error('Project or score did not render');
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        await document.fonts.ready;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return true;
      })()`,
    });
    if (ready.result?.value !== true) {
      throw new Error(ready.exceptionDetails?.exception?.description || 'Pages preview did not render.');
    }
    const { data } = await connection.command('Page.captureScreenshot', { format: 'png' });
    const png = Buffer.from(data, 'base64');
    if (png.readUInt32BE(16) !== width || png.readUInt32BE(20) !== height) {
      throw new Error(`Expected a ${width} × ${height} Pages preview.`);
    }
    return data;
  } finally {
    await closeBrowser({ child, server, socket });
  }
}

capturePreview().then(data => console.log(data)).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
