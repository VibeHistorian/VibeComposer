const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { closeBrowser, connectToPage, createBrowserServer, findBrowser, launchBrowser, listen, requireProductionBuild } = require('./support/browser-harness.cjs');
const { readSessionProject } = require('./support/workspace-browser.cjs');
const { multiSectionProject } = require('./support/multi-section-project.cjs');

const browser = findBrowser();
test('phrase lanes draw and save one undoable controller stroke through the score UI', { skip: !browser, timeout: 45000 }, async () => {
  const root = requireProductionBuild();
  const base = multiSectionProject();
  const bass = base.tracks.find(track => track.role === 'bass');
  const volume = value => [{ lane: 'volume', startBeat: 0, endBeat: 8,
    segments: [{ startBeat: 0, endBeat: 8, startValue: value, endValue: value }] }];
  const shared = { ...bass, id: 'shared-channel', name: 'Shared voice', phraseGlides: volume(.25) };
  const unrelated = { ...bass, id: 'different-channel', name: 'Different channel', midiChannel: 16, phraseGlides: volume(.7) };
  const fixture = { ...base, tracks: [...base.tracks, shared, unrelated],
    arrangement: base.arrangement.map((section, index) => ({ ...section,
      trackPresence: { ...section.trackPresence, [bass.id]: true, [shared.id]: true, [unrelated.id]: true },
      ...(index === 1 ? { trackGlides: { [bass.id]: [{ lane: 'volume', startBeat: 0, endBeat: 4, pickupBeats: 2,
        segments: [{ startBeat: -2, endBeat: 0, startValue: .6, endValue: .6 }] }] } } : {}),
    })) };
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace('</head>',
    `<script>sessionStorage.setItem('vibecomposer.project.v12', ${JSON.stringify(JSON.stringify(fixture))})</script></head>`);
  const server = createBrowserServer({ root, html });
  await listen(server);
  const child = launchBrowser(browser, ['--headless', '--disable-gpu', '--no-first-run', '--disable-background-networking',
    '--remote-debugging-port=0', '--window-size=1280,940', 'http://127.0.0.1:' + server.address().port]);
  let socket;
  try {
    const connection = await connectToPage(child);
    socket = connection.socket;
    const { command } = connection;
    const evaluate = async body => {
      const result = await command('Runtime.evaluate', { awaitPromise: true, returnByValue: true, expression: `(async () => {
        const wait = async read => {
          for (let i = 0; i < 180; i++) {
            const value = read(); if (value) return value;
            await new Promise(resolve => setTimeout(resolve, 25));
          }
          throw Error('Timed out waiting for the phrase editor');
        };
        const project = ${readSessionProject};
        const buttons = (selector, label) => [...document.querySelectorAll(selector)].find(button => button.textContent.trim() === label);
        const edit = label => buttons('.score-display-header button', label);
        const tool = label => buttons('.score-lane-controls button', label);
        const channel = name => document.querySelector('vc-select[aria-label="MIDI channel ' + name + '"]');
        const lane = () => document.querySelector('vc-score-glide-lane canvas');
        const laneMarkers = () => [...document.querySelectorAll('.lane-scale span')].map(marker => marker.textContent.trim());
        const choose = async value => changeControl(await wait(() => document.querySelector('#phrase-lane')), value);
        const open = async () => {
          (await wait(() => document.querySelector('.track-group.bass .track-select'))).click();
          (await wait(() => [...document.querySelectorAll('#part-inspector button')].find(button => button.textContent.trim().startsWith('Edit notes')))).click();
          await wait(() => edit('✔Global') && !edit('Export Phrase').disabled);
        };
        const ink = () => lane().getContext('2d').getImageData(0, 0, lane().width, lane().height).data
          .filter((value, index) => index % 4 === 3 && value > 20).length;
        ${body}
      })()` });
      assert.equal(result.exceptionDetails, undefined, JSON.stringify(result.exceptionDetails));
      return result.result.value;
    };
    const hoverChannel = async name => {
      const point = await evaluate(`
        const trigger = await wait(() => channel(${JSON.stringify(name)}));
        if (trigger.hasAttribute('title')) throw Error('MIDI channel still has a native tooltip');
        trigger.scrollIntoView({ block: 'nearest' });
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const rect = trigger.getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      `);
      await command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
      return evaluate(`return (await wait(() => [...document.querySelectorAll('.vc-tooltip')]
        .find(tip => tip.textContent.includes('MIDI channel')))).textContent.trim();`);
    };
    assert.equal(await hoverChannel('M1'), 'MIDI channel 4');
    assert.equal(await hoverChannel('B1'), 'MIDI channel 1 · Volume glide');
    assert.deepEqual(await evaluate(`
      const dot = (name, pseudo) => {
        const style = getComputedStyle(channel(name), pseudo);
        return [style.content, style.bottom, style.right];
      };
      return [dot('M1', '::before')[0], dot('B1', '::after')[0], dot('B1', '::before')];
    `), ['none', 'none', ['""', '0px', '-1px']]);
    const knob = await evaluate(`
      const input = await wait(() => document.querySelector('input[aria-label="Decay B1"]'));
      input.scrollIntoView({ block: 'nearest' });
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const rect = input.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, value: input.getAttribute('aria-valuetext') };
    `);
    await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: knob.x, y: knob.y });
    const tooltip = await evaluate(`return (await wait(() => [...document.querySelectorAll('.vc-tooltip')].find(tip => tip.textContent.startsWith('Decay B1')))).textContent;`);
    assert.ok(tooltip.includes(knob.value) && tooltip.includes('Default'), 'hover shows the instrument default immediately');
    await command('Input.dispatchMouseEvent', { type: 'mousePressed', x: knob.x, y: knob.y, button: 'left', buttons: 1, clickCount: 1 });
    await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: knob.x, y: knob.y - 18, button: 'left', buttons: 1 });
    const preview = await evaluate(`
      return (await wait(() => [...document.querySelectorAll('.vc-tooltip')].find(tip => tip.textContent.startsWith('Decay B1') && !tip.textContent.includes('Default')))).textContent;
    `);
    assert.equal(await evaluate(`return project()?.tracks.find(track => track.id === 'track-bass-1').instrumentTone ?? null;`), null);
    await command('Input.dispatchMouseEvent', { type: 'mouseReleased', x: knob.x, y: knob.y - 18, button: 'left', clickCount: 1 });
    const decay = await evaluate(`
      const track = () => project()?.tracks.find(track => track.id === 'track-bass-1');
      const amount = await wait(() => track()?.instrumentTone?.decayMs);
      document.querySelector('input[aria-label="Decay B1"]').dispatchEvent(new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true }));
      await wait(() => !track()?.instrumentTone);
      return amount;
    `);
    assert.ok(decay > 0 && preview.includes(String(decay)), 'drag commits the previewed value and reset removes the override');
    const pill = await evaluate(`
      const mode = await wait(() => document.querySelector('vc-select[aria-label="Voice mode B1"]'));
      await changeControl(mode, 'legato');
      const input = await wait(() => document.querySelector('input[aria-label="Glide time B1"]'));
      input.scrollIntoView({ block: 'nearest' });
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const rect = input.getBoundingClientRect();
      const channelRect = channel('B1').getBoundingClientRect();
      const instrument = document.querySelector('vc-menu-select[aria-label="Instrument B1"]').getBoundingClientRect();
      const lower = mode.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2,
        hit: document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)?.outerHTML.slice(0, 200),
        aligned: rect.top >= channelRect.bottom && lower.top >= instrument.bottom && Math.abs(lower.right - instrument.right) < 1 };
    `);
    assert.ok(pill.aligned);
    assert.match(pill.hit, /Glide time B1/);
    for (const modifiers of [0, 8]) {
      await command('Input.dispatchMouseEvent', { type: 'mousePressed', x: pill.x, y: pill.y, button: 'left', buttons: 1, modifiers, clickCount: 1 });
      await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pill.x, y: pill.y - 10, button: 'left', buttons: 1, modifiers });
      await command('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pill.x, y: pill.y - 10, button: 'left', modifiers, clickCount: 1 });
      const glide = await evaluate(`
        const input = document.querySelector('input[aria-label="Glide time B1"]');
        const value = await wait(() => project()?.tracks.find(track => track.id === 'track-bass-1').glideMs);
        input.dispatchEvent(new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true }));
        await wait(() => project()?.tracks.find(track => track.id === 'track-bass-1').glideMs === 0);
        return value;
      `);
      assert.ok(modifiers ? glide < 60 : glide > 60, 'the pill uses the existing fine-drag modifier');
    }
    await evaluate(`await changeControl(document.querySelector('vc-select[aria-label="Voice mode B1"]'), 'poly');`);
    const geometry = await evaluate(`
      await open();
      const select = document.querySelector('#phrase-lane');
      const defaultLane = select.textContent.trim();
      const velocityMarkers = laneMarkers();
      const toggle = select.nextElementSibling;
      const bounds = element => element.getBoundingClientRect();
      const laneScale = document.querySelector('.lane-scale');
      const collapsedHeight = bounds(laneScale).height;
      if (toggle.textContent.trim() !== '⊞' || toggle.getAttribute('aria-expanded') !== 'false'
        || bounds(toggle).left < bounds(select).right) throw Error('The lane toggle should start collapsed beside the combobox');
      toggle.click();
      await wait(() => bounds(laneScale).height === collapsedHeight * 5);
      if (toggle.textContent.trim() !== '⊟' || toggle.getAttribute('aria-expanded') !== 'true') throw Error('The lane toggle should show expanded');
      await choose('pitch');
      await wait(lane);
      await wait(() => ink() > 0);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      lane().scrollIntoView({ block: 'nearest' });
      const rect = lane().getBoundingClientRect();
      if (rect.height !== collapsedHeight * 5 || lane().height !== Math.round(rect.height * Math.min(2, devicePixelRatio))) {
        throw Error('The expanded glide canvas should use the full lane height');
      }
      return { defaultLane, velocityMarkers, pitchMarkers: laneMarkers(), initialInk: ink(), height: rect.height,
        x0: rect.left + rect.width * .25, x1: rect.left + rect.width * .6,
        y0: rect.bottom - 5, y1: rect.top + 5 };
    `);
    assert.match(geometry.defaultLane, /Note velocity/);
    assert.deepEqual(geometry.velocityMarkers, ['127', '0']);
    assert.deepEqual(geometry.pitchMarkers, ['+2 st', '0', '−2 st']);
    const { x0, x1, y0, y1, initialInk } = geometry;
    await command('Input.dispatchMouseEvent', { type: 'mousePressed', x: x0, y: y0, button: 'left', buttons: 1, clickCount: 1 });
    await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: (x0 + x1) / 2, y: (y0 + y1) / 2, buttons: 1 });
    assert.equal(await evaluate(`return edit('✔Global').disabled;`), true, 'preview changes no draft history until release');
    await command('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x1, y: y1, button: 'left', clickCount: 1 });
    assert.ok(await evaluate(`
      await wait(() => !edit('✔Global').disabled && !tool('Clear lane').disabled);
      return ink();
    `) > initialInk + 30);
    assert.equal(await evaluate(`return channel('B1').classList.contains('has-pitch-glide');`), false, 'drafts leave the committed indicator unchanged');
    const screenshot = await command('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.resolve(__dirname, '../.angular/phrase-glides.png'), Buffer.from(screenshot.data, 'base64'));
    const ctrl = 2, shift = 8; // Chrome DevTools Protocol modifier flags.
    const startX = x0 + (x1 - x0) * .22, sampleX = x0 + (x1 - x0) * .57, endX = x0 + (x1 - x0) * .8;
    const startY = (y0 + y1) / 2;
    const mouse = (type, x, y, modifiers) => command('Input.dispatchMouseEvent', {
      type, x, y, modifiers, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1,
    });
    const cursor = () => evaluate(`
      const text = (await wait(() => document.querySelector('.glide-cursor')?.textContent)).trim();
      const [, beat, value] = text.match(/^Beat ([\\d.]+) · ([+-]?[\\d.]+) st$/);
      return { beat: Number(beat), value: Number(value) };
    `);
    await mouse('mousePressed', startX, startY, ctrl);
    const start = await cursor();
    await mouse('mouseMoved', sampleX, startY, ctrl);
    assert.ok((await cursor()).value > start.value, 'horizontal motion follows the existing ramp');
    await mouse('mouseReleased', endX, startY, ctrl);
    await evaluate(`
      edit('Undo').click();
      await wait(() => edit('✔Global').disabled && tool('Clear lane').disabled); // The horizontal drag added no undo step.
      edit('Redo').click();
      await wait(() => !edit('✔Global').disabled);
    `);
    for (const modifiers of [ctrl, ctrl | shift]) {
      await mouse('mousePressed', startX, startY, modifiers);
      await mouse('mouseMoved', sampleX, startY, modifiers);
      const baseline = await cursor();
      assert.equal(Number.isInteger(baseline.beat * 4), modifiers === ctrl, 'Shift independently bypasses the quarter-beat grid');
      const fineY = startY - 5 * (geometry.height - 8) / 26;
      await mouse('mouseMoved', sampleX, fineY, modifiers);
      const adjusted = await cursor();
      assert.equal(adjusted.beat, baseline.beat);
      assert.ok(Math.abs(adjusted.value - baseline.value - .077) < .011, 'the change is a fine offset from the curve');
      await mouse('mouseReleased', endX, fineY, modifiers);
      await mouse('mousePressed', sampleX, startY, modifiers);
      assert.deepEqual(await cursor(), adjusted, 'release stores the previewed relative value in the draft');
      await mouse('mouseReleased', sampleX, startY, modifiers);
      await evaluate(`
        edit('Undo').click();
        await wait(() => !edit('Redo').disabled && !tool('Clear lane').disabled);
      `);
    }
    assert.equal(await evaluate(`
      await choose('volume');
      await wait(() => tool('Fade in') && tool('Clear lane').disabled);
      const toggle = document.querySelector('#phrase-lane').nextElementSibling;
      if (lane().getBoundingClientRect().height !== ${geometry.height}) throw Error('Switching lanes should preserve the expanded height');
      toggle.click();
      await wait(() => lane().getBoundingClientRect().height === ${geometry.height / 5});
      tool('Fade in').click();
      await wait(() => !tool('Clear lane').disabled);
      await wait(() => document.querySelector('.glide-legend'));
      const sectionRect = document.querySelector('.score-ruler-section').getBoundingClientRect();
      const laneRect = lane().getBoundingClientRect();
      const hoverAt = fraction => lane().dispatchEvent(new PointerEvent('pointermove', {
        clientX: sectionRect.left + sectionRect.width * fraction, clientY: laneRect.top + laneRect.height / 2,
      }));
      hoverAt(.5);
      const hover = await wait(() => document.querySelector('.glide-cursor')?.textContent);
      if (!hover.includes('Channel 25% · Shared voice') || hover.includes('Different channel')) {
        throw Error('Wrong shared MIDI channel output shown: ' + hover);
      }
      hoverAt(.875);
      await wait(() => document.querySelector('.glide-cursor')?.textContent.includes('VERSE1 · bar 3 60%'));
      edit('✔Section').click();
      const section = await wait(() => project()?.arrangement.find(section => section.trackGlides?.['track-bass-1']
        ?.some(edit => edit.lane === 'pitch')));
      const glides = section.trackGlides['track-bass-1'];
      if (section.trackPhrases?.['track-bass-1'] || glides.length !== 2) throw Error('Unexpected saved edits ' + JSON.stringify(glides));
      const stroke = glides.find(edit => edit.lane === 'pitch').runs;
      const firstRun = stroke?.[0];
      if (!(firstRun?.[1 + firstRun.length % 2] < 0 && stroke.at(-1).at(-1) > 0)) throw Error('Unexpected stroke ' + JSON.stringify(stroke));
      await open();
      await choose('volume');
      await wait(() => !tool('Clear lane').disabled);
      tool('Clear lane').click();
      edit('Cancel').click();
      await open();
      await choose('volume');
      await wait(() => !tool('Clear lane').disabled);
      const clean = edit('✔Global').disabled;
      edit('Cancel').click();
      return clean;
    `), true, 'local save kept both controllers and cancel discarded the cleared lane');
    assert.equal(await hoverChannel('B1'), 'MIDI channel 1 · Pitch glide · Volume glide');
    assert.equal(await hoverChannel('Shared voice'), 'MIDI channel 1 · Pitch glide · Volume glide');
    assert.equal(await hoverChannel('Different channel'), 'MIDI channel 16 · Volume glide');
    assert.ok(await evaluate(`
      await document.fonts.ready;
      return ['M1', 'B1', 'Different channel'].every(name => {
        const trigger = channel(name);
        const button = trigger.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(trigger.querySelector('.select-value'));
        const label = range.getBoundingClientRect();
        const style = getComputedStyle(trigger);
        const contentLeft = button.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
        const innerRight = button.right - parseFloat(style.borderRightWidth);
        const clearsDots = ['::before', '::after'].every(pseudo => {
          const dot = getComputedStyle(trigger, pseudo);
          return dot.content === 'none' || label.right < innerRight - parseFloat(dot.right) - parseFloat(dot.width);
        });
        return Math.abs(label.left - contentLeft) <= 1
          && Math.abs((label.top + label.bottom) - (button.top + button.bottom)) <= 1
          && clearsDots;
      });
    `), 'channel labels are left-aligned, vertically centered and clear the corner dots');
    assert.deepEqual(await evaluate(`
      const trigger = channel('B1');
      const pitch = getComputedStyle(trigger, '::after'), volume = getComputedStyle(trigger, '::before');
      const laneColor = property => {
        const swatch = document.createElement('span');
        swatch.style.color = 'var(' + property + ')';
        trigger.append(swatch);
        const color = getComputedStyle(swatch).color;
        swatch.remove();
        return color;
      };
      return [pitch.top, pitch.right, volume.bottom, volume.right,
        pitch.backgroundColor === laneColor('--pitch-glide-color'),
        volume.backgroundColor === laneColor('--volume-glide-color')];
    `), ['0px', '-1px', '0px', '-1px', true, true]);
    await evaluate(`await open();`);
    for (const [laneName, penName, ticks] of [['pitch', 'S-shape', 240], ['volume', 'Triangle tremolo', 480]]) {
      const box = await evaluate(`
        await choose('${laneName}');
        await wait(() => tool('Freehand')?.getAttribute('aria-pressed') === 'true');
        if (!tool('Clear lane').disabled) tool('Clear lane').click();
        tool('${penName}').click();
        const field = await wait(() => document.querySelector('.glide-pen-width input'));
        field.value = '${ticks}';
        field.dispatchEvent(new Event('input', { bubbles: true }));
        await wait(() => tool('${penName}').getAttribute('aria-pressed') === 'true');
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const rect = lane().getBoundingClientRect();
        return { x0: rect.left + rect.width * .25, x1: rect.left + rect.width * .6,
          y0: rect.bottom - 3, y1: rect.top + 3, ink: ink() };
      `);
      await mouse('mousePressed', box.x0, box.y0, 0);
      await mouse('mouseMoved', box.x1, box.y1, 0);
      if (laneName === 'pitch') assert.equal((await cursor()).value, 2);
      await evaluate(`
        await wait(() => ink() > ${box.ink});
        if (!tool('Clear lane').disabled) throw Error('A shaped preview must not edit the draft');
      `);
      await mouse('mouseReleased', box.x1, box.y1, 0);
      await evaluate(`
        await wait(() => !tool('Clear lane').disabled);
        edit('Undo').click();
        await wait(() => tool('Clear lane').disabled);
        edit('Redo').click();
        await wait(() => !tool('Clear lane').disabled);
      `);
    }
    const savedPens = await evaluate(`
      const saved = () => project()?.arrangement.flatMap(section => section.trackGlides?.['track-bass-1'] ?? []);
      const before = JSON.stringify(saved());
      edit('✔Section').click();
      const after = await wait(() => JSON.stringify(saved()) !== before && saved());
      const values = laneName => after.find(edit => edit.lane === laneName).runs.flatMap(run =>
        run.filter((_, index) => index % 2 !== run.length % 2));
      return { pitch: values('pitch'), volume: values('volume') };
    `);
    assert.ok(savedPens.pitch.includes(-1) && savedPens.pitch.includes(0) && savedPens.pitch.includes(1));
    assert.deepEqual([...new Set(savedPens.volume)], [0, 1], 'triangle tremolo saved both drag extrema');
    for (const width of [700, 1051]) {
      await command('Emulation.setDeviceMetricsOverride', { width, height: 600, deviceScaleFactor: 1, mobile: false });
      const { above, overflow } = await evaluate(`
        await open();
        await choose('volume');
        const toggle = document.querySelector('#phrase-lane').nextElementSibling;
        const collapsedHeight = (await wait(lane)).getBoundingClientRect().height;
        toggle.click();
        const expanded = await wait(() => {
          const rect = lane().getBoundingClientRect();
          return rect.height === collapsedHeight * 5 && rect;
        });
        const score = document.querySelector('.score-canvas-host').getBoundingClientRect();
        edit('Cancel').click();
        return { above: expanded.top - score.top, overflow: expanded.bottom - score.bottom };
      `);
      assert.ok(above > 0 && overflow <= 0, 'the expanded lane fits below the note grid at ' + width + 'px: ' + JSON.stringify({ above, overflow }));
    }
  } finally {
    await closeBrowser({ child, server, socket });
  }
});
