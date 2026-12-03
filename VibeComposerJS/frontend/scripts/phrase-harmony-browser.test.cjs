const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { Midi } = require('@tonejs/midi');
const { connectToPage, createBrowserServer, closeBrowser, findBrowser, launchBrowser, listen,
  requireProductionBuild } = require('./support/browser-harness.cjs');
const { multiSectionProject } = require('./support/multi-section-project.cjs');
const { withPhraseDraftReader } = require('./support/phrase-draft-browser.cjs');
const { readSessionProject } = require('./support/workspace-browser.cjs');

const browser = findBrowser();
test('phrase harmony previews a MIDI draft and commits equal-length chords through project history', { skip: !browser, timeout: 45000 }, async () => {
  const root = requireProductionBuild();
  const project = multiSectionProject();
  const melody = project.tracks.find(track => track.role === 'melody');
  melody.mix = { ...melody.mix, program: 11 };
  project.scale = 'major';
  project.transposeSemitones = -19;
  project.progression = [1, 5, 6, 4];
  const section = project.arrangement[0];
  Object.assign(section, { measures: 4, context: { tempoBpm: 150 }, trackPhrases: { [melody.id]: [] } });
  section.trackPresence[melody.id] = true;
  const midi = new Midi();
  const take = midi.addTrack();
  for (const [beat, duration, pitches] of [[0, 4, [72, 76, 79]], [4, 4, [77, 81, 84]], [8, 4, [69, 72, 76]],
    [12, 2, [74, 77, 81]], [14, 2, [71, 74, 79]]]) {
    for (const pitch of pitches) take.addNote({ midi: pitch - 31, ticks: beat * 480, durationTicks: duration * 480, velocity: 100 / 127 });
  }
  const html = withPhraseDraftReader(fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace('</head>', `<script>
    sessionStorage.setItem('vibecomposer.project.v12', ${JSON.stringify(JSON.stringify(project))});
    const packets = [];
    let clears = 0;
    const output = { id: 'preview', name: 'Harmony test instrument', state: 'connected',
      async open() {}, async close() {}, clear() { clears++; },
      send(data, time) { packets.push({ data: Array.from(data), time }); } };
    Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => ({
      outputs: new Map([[output.id, output]]), addEventListener() {},
    }) });
  </script></head>`));
  const server = createBrowserServer({ root, html });
  await listen(server);
  const child = launchBrowser(browser, ['--headless', '--disable-gpu', '--no-first-run', '--disable-background-networking',
    '--remote-debugging-port=0', '--window-size=1280,950', 'http://127.0.0.1:' + server.address().port]);
  let socket;
  try {
    const connection = await connectToPage(child);
    socket = connection.socket;
    const result = await connection.command('Runtime.evaluate', { awaitPromise: true, returnByValue: true, userGesture: true,
      expression: `(async () => {
        const wait = async (read, label) => {
          for (let i = 0; i < 250; i++) {
            const value = read();
            if (value) return value;
            await new Promise(resolve => setTimeout(resolve, 20));
          }
          throw Error('Timed out: ' + label);
        };
        const check = (condition, label) => { if (!condition) throw Error(label); };
        const read = ${readSessionProject};
        const saved = () => read().arrangement[0];
        const one = selector => document.querySelector(selector);
        const button = (parent, text) => [...parent.querySelectorAll('button')].find(item => item.textContent.trim() === text);
        const harmony = () => one('vc-phrase-harmony');
        const dialog = () => one('vc-harmony-inference-dialog');
        const infer = () => button(harmony(), 'Infer');
        const durations = () => [...harmony().querySelectorAll('input[type="number"]')].map(input => input.valueAsNumber);
        const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
        const apply = () => button(harmony(), 'Apply to Section');
        const changeDuration = (index, duration) => {
          const input = harmony().querySelectorAll('input[type="number"]')[index];
          input.value = String(duration);
          input.dispatchEvent(new Event('input', { bubbles: true }));
        };
        (await wait(() => one('.midi-port-button'), 'MIDI routes')).click();
        (await wait(() => button(document, 'Harmony test instrument'), 'mock instrument')).click();
        await wait(() => one('.midi-connected'), 'connected instrument');
        one('.track-group.melody .track-select').click();
        (await wait(() => [...one('#part-inspector').querySelectorAll('button')].find(item =>
          item.textContent.trim().startsWith('Edit notes')), 'Melody editor')).click();
        await wait(harmony, 'phrase Harmony inspector');
        const initial = [4, 4, 4, 4], split = [4, 4, 4, 2, 2];
        const opening = read();
        check(same(durations(), initial) && apply().disabled, 'existing section chord durations loaded');
        check(harmony().querySelector('.chordlet-duration').parentElement.textContent.indexOf('beats') === -1, 'duration fields have no visible unit suffix');
        harmony().querySelector('[aria-label="Add chord"]').click();
        await wait(() => durations().length === 5, 'fifth chord');
        check(apply().disabled && harmony().textContent.includes('20 / 16 beats'), 'different beat length disables apply');
        changeDuration(3, 2);
        changeDuration(4, 2);
        await wait(() => same(durations(), split) && !apply().disabled, 'equal total enables Apply to Section');
        harmony().querySelector('[aria-label="Remove chord 5"]').click();
        await wait(() => durations().length === 4, 'fifth chord removed');
        changeDuration(3, 4);
        await wait(() => same(durations(), initial), 'remove chord and duration');
        check(same(read(), opening), 'manual draft edits publish nothing');

        const data = new DataTransfer();
        data.items.add(new File([new Uint8Array(${JSON.stringify([...midi.toArray()])})], 'take.mid'));
        one('.score-panel').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
        await wait(() => !button(harmony(), 'Infer').disabled, 'imported notes enable Infer');
        const draft = await readPhraseDraft();
        check(draft.length === 15 && saved().trackPhrases[${JSON.stringify(melody.id)}].length === 0, 'inference starts from unsaved MIDI');
        one('[aria-label="Play"]').click();
        await wait(() => one('[aria-label="Pause"]'), 'song playing');
        Object.assign(infer().style, { position: 'fixed', top: '24px', left: '18px' });
        infer().click();
        await wait(() => dialog()?.querySelectorAll('input[type="radio"]').length > 1, 'multiple suggestions');
        await wait(() => dialog().getBoundingClientRect().top >= infer().getBoundingClientRect().bottom + 4, 'popup opens below Infer');
        const chordWidth = Math.max(...[...dialog().querySelectorAll('.progression')].map(progression =>
          [...progression.children].reduce((width, chord) => width + chord.getBoundingClientRect().width + 4, 0)));
        check(dialog().getBoundingClientRect().width < chordWidth + 100, 'popup fits its chords without excess width');
        check(!one('.cdk-overlay-backdrop-showing'), 'popup has no modal backdrop');
        const selectAll = button(one('#part-inspector'), 'Select all');
        selectAll.scrollIntoView({ block: 'nearest' });
        const bounds = selectAll.getBoundingClientRect();
        check(selectAll.contains(document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2)),
          'popup leaves background controls reachable by pointer');
        selectAll.click();
        await wait(() => dialog() && selectedNoteCount() === 15, 'phrase controls work with the popup open');
        check(one('[aria-label="Play"]') && dialog().textContent.includes('150 BPM'), 'Infer stops song and shows local tempo');
        packets.length = 0;
        const play = dialog().querySelector('[aria-label="Play suggestion 1"]');
        check(play.textContent.trim() === '▶', 'audition uses transport play symbol');
        play.click();
        const channel = ${melody.midiChannel - 1};
        const attack = await wait(() => packets.find(packet => packet.data[0] === (0x90 | channel) && packet.data[1] === 41), 'phrase audition note');
        const chordPitches = packets.filter(packet => packet.data[0] === (0x90 | channel) && packet.data[2] === 56 && packet.time === attack.time);
        check(same(chordPitches.map(packet => packet.data[1]).sort((a, b) => a - b), [60, 65, 69]), 'transposed F chord stays in the middle C octave');
        const chord = chordPitches[0];
        check(chord && packets.some(packet => packet.data[0] === (0xc0 | channel) && packet.data[1] === 11), 'chord and phrase use the same program and onset');
        const release = packets.find(packet => packet.data[0] === (0x80 | channel) && packet.data[1] === chord.data[1]);
        check(release && Math.abs(release.time - chord.time - 1600) < 1, 'chord holds for four beats at section tempo');
        const beforeCancel = clears;
        button(dialog(), 'Cancel').click();
        await wait(() => !dialog(), 'cancelled popup');
        check(clears > beforeCancel && same(durations(), initial) && same(read(), opening), 'cancel stops audition and discards suggestions');

        Object.assign(infer().style, { top: 'auto', bottom: '12px' });
        infer().click();
        const suggestionText = item => [...item.querySelectorAll('.chord')].map(chord => chord.textContent.trim()).join('|');
        const first = suggestionText(await wait(() => dialog()?.querySelector('.suggestion'), 'reopened Infer'));
        await wait(() => dialog().getBoundingClientRect().bottom <= infer().getBoundingClientRect().top - 4, 'popup flips above Infer');
        button(dialog(), 'Apply').click();
        await wait(() => !dialog() && same(durations(), split), 'chosen suggestion changes chordlets only');
        button(harmony(), 'Infer').click();
        await wait(() => dialog()?.querySelector('.suggestion'), 'Infer with staged harmony');
        check([...dialog().querySelectorAll('.suggestion')].every(item => suggestionText(item) !== first), 'already staged chords and durations are omitted');
        button(dialog(), 'Cancel').click();
        await wait(() => !dialog(), 'return to staged harmony');
        infer().removeAttribute('style');
        check(same(read(), opening) && !apply().disabled, 'popup Apply has not committed project');
        apply().click();
        await wait(() => same(saved().customDurations, split), 'section harmony applied');
        check(harmony() && same(await readPhraseDraft(), draft) && saved().trackPhrases[${JSON.stringify(melody.id)}].length === 0,
          'phrase editor stays open with unsaved notes intact');
        const history = one('[aria-label="Project history"]');
        history.querySelector('[aria-label="Undo"]').click();
        await wait(() => same(durations(), initial) && !saved().customDurations, 'project undo reloads chordlets');
        history.querySelector('[aria-label="Redo"]').click();
        await wait(() => same(durations(), split) && same(saved().customDurations, split), 'project redo reloads chordlets');
        button(harmony(), 'Reset').click();
        await wait(() => same(durations(), initial), 'Reset restores opening chordlets');
        check(same(saved().customDurations, split), 'Reset only changes the draft');
        apply().click();
        await wait(() => same(saved(), opening.arrangement[0]), 'applying Reset restores opening harmony');
        return true;
      })()` });
    assert.equal(result.exceptionDetails, undefined, JSON.stringify(result.exceptionDetails));
    assert.equal(result.result.value, true);
  } finally {
    await closeBrowser({ child, server, socket });
  }
});
