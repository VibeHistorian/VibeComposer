const assert = require('node:assert/strict');
const test = require('node:test');
const { loadMusic } = require('./music-loader.cjs');
const { decodeProject, isProject } = loadMusic('../project/project-codec.ts');
const { formatProjectJson } = loadMusic('../project/project-json.ts');
const { copyDefaultProject } = loadMusic('../project/project-defaults.ts');
const { projectLoadIssues } = loadMusic('../project/project-load-diagnostics.ts');
const { DEFAULT_SECTION_TYPE_CHANCES } = loadMusic('../project/section-type-chances.ts');
const commands = loadMusic('../project/project-arrangement-commands.ts');

function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

test('compact project exports preserve JSON data and keep numeric arrays and manual notes inline', () => {
  const input = copyDefaultProject();
  input.name = 'Quotes " and brackets [1, 2] and newline\nwith backslash \\';
  input.seed = '9223372036854775807';
  input.soundbankName = 'My soundbank.sf2';
  const notes = [
    { id: 'n"1', midi: 48, startBeat: 0, durationBeats: 0.5, velocity: 90 },
    { id: 'n2', midi: 55, startBeat: 0.5, durationBeats: 1, velocity: 85 },
  ];
  input.editedPhrases = { bass: notes };
  const track = input.tracks.find(track => track.role === 'bass');
  track.editedPhrase = notes;
  input.arrangement[0].trackPhrases = { [track.id]: notes };
  input.arrangement[0].rolePartOverrides = {};
  input.arrangement[0].generatedTrackIds = [];
  input.randomizeTempoOnCompose = undefined;
  const originalJson = JSON.stringify(input);
  const exported = formatProjectJson(freeze(input));
  assert.deepEqual(JSON.parse(exported).tracks, JSON.parse(originalJson).tracks);
  assert.equal(JSON.stringify(input), originalJson);
  assert.ok(exported.includes(`"progression": [${input.progression.join(', ')}]`));
  assert.ok(exported.includes('"generatedTrackIds": []'));
  assert.ok(exported.includes('"rolePartOverrides": {}'));
  const noteLines = exported.split('\n').filter(line => line.includes('"startBeat":'));
  assert.equal(noteLines.length, 6, 'all three phrase scopes contain one line per note');
  for (const line of noteLines) {
    const note = JSON.parse(line.trim().replace(/,$/, ''));
    assert.deepEqual(note, notes.find(item => item.id === note.id));
  }
  const decoded = decodeProject(JSON.parse(exported), DEFAULT_SECTION_TYPE_CHANCES, () => 0.5);
  assert.ok(decoded);
  assert.equal(decoded.soundbankName, input.soundbankName);
  assert.deepEqual(decoded, decodeProject(JSON.parse(originalJson), DEFAULT_SECTION_TYPE_CHANCES, () => 0.5));
  assert.deepEqual(decoded.tracks.find(item => item.id === track.id).editedPhrase, notes);
});

test('project storage packs exact glide runs in both scopes and reads legacy segment objects', () => {
  const input = copyDefaultProject();
  const track = input.tracks.find(track => track.role === 'bass');
  const section = input.arrangement[0];
  const step = 0.012397416616618988;
  track.phraseGlides = [{ lane: 'pitch', startBeat: 0, endBeat: 4, pickupBeats: 1, tailBeats: 1, segments: [
    { startBeat: -2 * step, startValue: 0, endBeat: -step, endValue: 0.2 },
    { startBeat: -step, startValue: 0.2, endBeat: 0, endValue: 0.3 },
    { startBeat: 0, startValue: 0.3, endBeat: step, endValue: 1 },
    { startBeat: step, startValue: -1, endBeat: 0.375, endValue: 0 },
    { startBeat: 4, startValue: 0, endBeat: 4.5, endValue: 0.3 },
  ] }];
  const offGrid = 2 * step + Number.EPSILON;
  section.trackGlides = { [track.id]: [
    { lane: 'pitch', startBeat: 0, endBeat: 4, segments: [] },
    { lane: 'volume', startBeat: 0, endBeat: 4, segments: [
      { startBeat: 0, startValue: 1, endBeat: step, endValue: 0.5 },
      { startBeat: step, startValue: 0.5, endBeat: offGrid, endValue: 0.4 },
    ] },
  ] };
  const decode = value => decodeProject(value, DEFAULT_SECTION_TYPE_CHANCES, () => 0.5);
  const legacy = decode(JSON.parse(JSON.stringify(input)));
  assert.ok(legacy);
  const stored = JSON.parse(formatProjectJson(freeze(input)));
  const [storedGlobal] = stored.tracks.find(item => item.id === track.id).phraseGlides;
  assert.equal(Object.hasOwn(storedGlobal, 'segments'), false);
  assert.deepEqual(storedGlobal.runs, [[step, -2, 0, -1, 0.2, 0, 0.3, 1, 1], [step, -1, 0.375, 0], [4, 0, 4.5, 0.3]]);
  const [clear, volume] = stored.arrangement[0].trackGlides[track.id];
  assert.deepEqual(clear.runs, []);
  assert.deepEqual(volume.runs, [[0, 1, step, 0.5, offGrid, 0.4]]);
  assert.deepEqual(decode(stored), legacy);
});

test('stored glide runs retain the existing validation and report malformed project data', () => {
  const input = copyDefaultProject();
  const trackId = 'track-bass-1';
  const section = input.arrangement[0];
  const invalidRuns = [
    [[0, 0]], // Too few points.
    [[0, 0, 0, 1, 0]], // Zero grid step.
    [[0.25, 0, 0, 1.5, 1]], // Fractional grid index.
    [[1, 0, 1, 0]], // Backwards time.
    [[0, 0, 5, 1]], // Beyond the edit window.
    [[0, 0, 1, 2]], // Outside the volume lane.
    [[0, 0, 1, 1], [0.5, 0, 1.5, 1]], // Overlapping runs.
    [Array.from({ length: 4098 }, (_, index) => [index / 2048, 0]).flat()], // Too many segments.
  ];
  for (const runs of invalidRuns) {
    section.trackGlides = { [trackId]: [{ lane: 'volume', startBeat: 0, endBeat: 4, runs }] };
    assert.equal(decodeProject(input, DEFAULT_SECTION_TYPE_CHANCES, () => 0.5), undefined);
  }
  const [edit] = section.trackGlides[trackId];
  edit.runs = [[0, 0, 1, 1]];
  assert.ok(decodeProject(input, DEFAULT_SECTION_TYPE_CHANCES, () => 0.5));
  assert.equal(isProject(input, DEFAULT_SECTION_TYPE_CHANCES, () => 0.5), false);
  edit.segments = [];
  assert.equal(decodeProject(input, DEFAULT_SECTION_TYPE_CHANCES, () => 0.5), undefined);
  assert.ok(projectLoadIssues(input, DEFAULT_SECTION_TYPE_CHANCES, () => 0.5)
    .some(issue => issue.includes(`trackGlides.${trackId}`)));
});

test('project decoding works without Angular or storage and preserves import defaults and exact seeds', () => {
  const input = copyDefaultProject();
  input.seed = '9223372036854775807';
  input.schemaVersion = 'informational';
  // Optional metadata is defaulted at the import boundary.
  delete input.transposeSemitones;
  freeze(input);

  assert.equal(isProject(input, DEFAULT_SECTION_TYPE_CHANCES, () => 0.5), true);
  const decoded = decodeProject(input, DEFAULT_SECTION_TYPE_CHANCES, () => 0.5);
  assert.ok(decoded);
  assert.equal(Object.hasOwn(decoded, 'key'), false);
  assert.equal(decoded.seed, '9223372036854775807');
  assert.equal(decoded.transposeSemitones, 0);
  assert.equal(decoded.tracks.find(track => track.role === 'melody').generatorSettings.algorithm, 'block');
  assert.equal(isProject(decoded, DEFAULT_SECTION_TYPE_CHANCES, () => 0.5), true);
  assert.equal(input.transposeSemitones, undefined);
});

test('decoded local phrases and settings are detached from input and reject dangling references', () => {
  const input = copyDefaultProject();
  const trackId = 'track-bass-1';
  input.arrangement[0].rolePartOverrides = { bass: { transpose: 12 } };
  input.arrangement[0].trackPartOverrides = { [trackId]: { transpose: 0 } };
  input.arrangement[0].trackPhrases = {
    [trackId]: [{ id: 'manual', midi: 48, startBeat: 0, durationBeats: 1, velocity: 90 }],
  };
  const decoded = decodeProject(freeze(input), DEFAULT_SECTION_TYPE_CHANCES, () => 0.5);
  assert.ok(decoded);
  decoded.arrangement[0].trackPhrases[trackId][0].midi = 60;
  decoded.arrangement[0].rolePartOverrides.bass.transpose = -12;
  assert.equal(input.arrangement[0].trackPhrases[trackId][0].midi, 48);
  assert.equal(input.arrangement[0].rolePartOverrides.bass.transpose, 12);

  decoded.arrangement[0].trackPhrases.missing = decoded.arrangement[0].trackPhrases[trackId];
  assert.equal(decodeProject(decoded, DEFAULT_SECTION_TYPE_CHANCES, () => 0.5), undefined);
  assert.equal(isProject(decoded, DEFAULT_SECTION_TYPE_CHANCES, () => 0.5), false);
});

test('decoding uses supplied section preferences while preserving explicitly stored presence', () => {
  const input = copyDefaultProject();
  const chances = Object.fromEntries(Object.keys(DEFAULT_SECTION_TYPE_CHANCES).map(type => [type,
    { melody: 100, bass: 0, chords: 100, arpeggio: 0, drums: 100 },
  ]));
  input.arrangement.push({ ...input.arrangement[0], id: 'explicit-presence' });
  delete input.arrangement[0].trackPresence;
  input.arrangement[1].trackPresence = Object.fromEntries(input.tracks.map(track => [track.id, false]));
  const decoded = decodeProject(freeze(input), chances, () => 0.5);
  assert.ok(decoded);
  for (const track of decoded.tracks) {
    assert.equal(decoded.arrangement[0].trackPresence[track.id], chances[decoded.arrangement[0].type][track.role] === 100);
    assert.equal(decoded.arrangement[1].trackPresence[track.id], false);
  }
});

test('rejected-project diagnostics return field messages without mutating input', () => {
  const input = copyDefaultProject();
  input.tempoBpm = 0;
  input.seed = '9223372036854775808';
  assert.equal(decodeProject(input, DEFAULT_SECTION_TYPE_CHANCES, () => 0.5), undefined);
  const issues = projectLoadIssues(freeze(input), DEFAULT_SECTION_TYPE_CHANCES, () => 0.5);
  assert.ok(issues.some(issue => issue.startsWith('project.tempoBpm:')));
  assert.ok(issues.some(issue => issue.startsWith('project.seed:')));
});

test('arrangement candidates preserve immutable ownership and can be validated before committing', () => {
  const input = copyDefaultProject();
  input.arrangement[0].trackPhrases = {
    'track-bass-1': [{ id: 'manual', midi: 48, startBeat: 0, durationBeats: 1, velocity: 90 }],
  };
  const duplicated = commands.duplicateSection(freeze(input), 0);
  assert.ok(duplicated);
  assert.equal(isProject(duplicated, DEFAULT_SECTION_TYPE_CHANCES, () => 0.5), true);
  assert.equal(duplicated.arrangement.length, input.arrangement.length + 1);
  assert.notEqual(duplicated.arrangement[1].id, input.arrangement[0].id);
  duplicated.arrangement[1].trackPhrases['track-bass-1'][0].midi = 60;
  assert.equal(input.arrangement[0].trackPhrases['track-bass-1'][0].midi, 48);

  const invalid = commands.updateSection(input, 0, { measures: 33 });
  assert.ok(invalid);
  assert.equal(isProject(invalid, DEFAULT_SECTION_TYPE_CHANCES, () => 0.5), false);
  assert.equal(commands.removeSection(input, -1), undefined);
});

test('energy-aware forms are seeded, bounded, resolve anticipation and retain layers on rises', () => {
  const { generateArrangementPlan } = loadMusic('arrangement-plan.ts');
  const { resolveArrangementIntent } = loadMusic('arrangement-intent.ts');
  const forms = new Set();
  for (let seed = 0n; seed < 80n; seed++) {
    const project = copyDefaultProject();
    project.seed = String(9223372036854775807n - seed);
    const result = commands.randomizeArrangement(project, DEFAULT_SECTION_TYPE_CHANCES);
    assert.deepEqual(result, commands.randomizeArrangement(project, DEFAULT_SECTION_TYPE_CHANCES));
    assert.ok(['INTRO', 'HALF_CHORUS', 'CHORUS2'].includes(result.arrangement[0].type));
    assert.equal(result.arrangement.at(-1).type, 'OUTRO');
    assert.ok(result.arrangement.length <= 32);
    assert.ok(result.arrangement.reduce((n, section) => n + section.measures, 0) <= 128);
    assert.ok(result.arrangement.some(section => section.type === 'CLIMAX'));
    forms.add(result.arrangement.map(section => section.type).join(','));
    for (let index = 0; index < result.arrangement.length; index++) {
      const section = result.arrangement[index];
      const intent = resolveArrangementIntent(result.arrangement, index);
      assert.ok(Object.values(section.trackPresence).some(Boolean));
      if (section.type === 'BUILDUP2') {
        assert.ok(intent.tension > intent.energy);
        assert.equal(resolveArrangementIntent(result.arrangement, index + 1).motion, 'release');
      }
      if (intent.energy >= .65) {
        for (const role of ['bass', 'drums']) {
          assert.ok(project.tracks.some(track => track.role === role && section.trackPresence[track.id]));
        }
      }
      if (index && intent.motion === 'rise') {
        const previous = result.arrangement[index - 1];
        for (const track of project.tracks) {
          if (previous.trackPresence[track.id]) assert.ok(section.trackPresence[track.id]);
        }
      }
    }
    assert.ok(decodeProject(JSON.parse(formatProjectJson(result)), DEFAULT_SECTION_TYPE_CHANCES, () => .5));
    assert.deepEqual(generateArrangementPlan(BigInt(project.seed)), generateArrangementPlan(BigInt(project.seed)));
  }
  assert.ok(forms.size > 10);
});

test('context orchestration handles exclusions, empty projects, and independent tracks', () => {
  const { generateContextualPresence } = loadMusic('arrangement-intent.ts');
  const project = copyDefaultProject();
  const sections = ['INTRO', 'BUILDUP1', 'BUILDUP2', 'CLIMAX', 'OUTRO'].map(type => ({ type }));
  assert.deepEqual(generateContextualPresence([], sections, DEFAULT_SECTION_TYPE_CHANCES, () => .5), sections.map(() => ({})));
  const excluded = Object.fromEntries(Object.entries(DEFAULT_SECTION_TYPE_CHANCES).map(([type, weights]) =>
    [type, Object.fromEntries(Object.keys(weights).map(role => [role, 0]))]));
  assert.ok(generateContextualPresence(project.tracks, sections, excluded, () => .5)
    .every(presence => Object.values(presence).every(value => !value)));
  const tracks = Array.from({ length: 30 }, (_, i) => ({ ...project.tracks[i % 5], id: `independent-${i}` }));
  const presence = generateContextualPresence(tracks, sections, DEFAULT_SECTION_TYPE_CHANCES, () => .5);
  assert.ok(Object.values(presence[0]).filter(Boolean).length < Object.values(presence[3]).filter(Boolean).length);
  assert.equal(Object.values(presence[3]).filter(Boolean).length, 30);
  assert.ok(Object.values(presence[4]).filter(Boolean).length < Object.values(presence[3]).filter(Boolean).length);
});

test('arrangement trials value complementary bands and respect local note length and velocity', () => {
  const { arrangementTexture } = loadMusic('arrangement-texture.ts');
  const project = copyDefaultProject();
  const chord = project.tracks.find(track => track.role === 'chords');
  const tracks = ['anchor', 'double', 'upper', 'short', 'quiet'].map(id => ({ ...chord, id }));
  const note = { id: 'note', midi: 43, startBeat: 0, durationBeats: 4, velocity: 100 };
  const section = {
    id: 'trial', type: 'CHORUS2', measures: 1, trackPresence: {},
    trackPhrases: {
      anchor: [note], double: [note], upper: [{ ...note, midi: 84 }],
      short: [{ ...note, durationBeats: .125 }], quiet: [{ ...note, velocity: 25 }],
    },
  };
  const trial = { ...project, tracks, arrangement: [section] };
  const texture = arrangementTexture(trial)(0, { energy: .8, tension: .3, motion: 'release' }, tracks);
  const [anchor, double, upper, short, quiet] = tracks;
  assert.ok(texture.benefit(double) > texture.benefit(short));
  assert.ok(texture.benefit(double) > texture.benefit(quiet));
  texture.add(anchor);
  assert.ok(texture.energy > 0);
  assert.ok(texture.benefit(upper) > texture.benefit(double));
  assert.deepEqual(section.trackPresence, {});
});

test('local orchestration follows actual preceding presence and leaves other sections untouched', () => {
  const { generateContextualPresence } = loadMusic('arrangement-intent.ts');
  const project = copyDefaultProject();
  const prior = Object.fromEntries(project.tracks.map(track => [track.id, track.role === 'arpeggio']));
  const untouched = Object.fromEntries(project.tracks.map(track => [track.id, false]));
  const sections = [
    { type: 'VERSE1', trackPresence: prior },
    { type: 'BUILDUP1', trackPresence: untouched },
    { type: 'CLIMAX', trackPresence: untouched },
  ];
  const presence = generateContextualPresence(project.tracks, sections, DEFAULT_SECTION_TYPE_CHANCES, () => .5, 1);
  assert.strictEqual(presence[0], prior);
  assert.strictEqual(presence[2], untouched);
  assert.equal(presence[1]['track-arpeggio-1'], true);
});


test('seeded openings include quiet introductions and high-energy hooks', () => {
  const { generateArrangementPlan } = loadMusic('arrangement-plan.ts');
  const openings = new Set();
  for (let seed = 0n; seed < 200n; seed++) {
    const plan = generateArrangementPlan(seed);
    openings.add(plan[0].type);
    assert.equal(plan[1].type, 'VERSE1', 'opening settles into the first cycle');
    assert.deepEqual(plan, generateArrangementPlan(seed));
  }
  assert.deepEqual([...openings].sort(), ['CHORUS2', 'HALF_CHORUS', 'INTRO']);
});

test('arrangement lengths span 8–20 with shorter forms more common', () => {
  const { generateArrangementPlan } = loadMusic('arrangement-plan.ts');
  const histogram = Array(21).fill(0);
  for (let index = 0; index < 10000; index++) {
    const plan = generateArrangementPlan(BigInt.asIntN(64, BigInt(index) * 0x9e3779b97f4a7c15n));
    assert.ok(plan.length >= 8 && plan.length <= 20);
    histogram[plan.length]++;
    assert.equal(plan.at(-1).type, 'OUTRO');
    assert.ok(plan.some(section => section.type === 'CLIMAX'));
    for (let i = 0; i < plan.length; i++) {
      if (plan[i].type === 'BUILDUP2') assert.ok(['CHORUS2', 'CHORUS3', 'CLIMAX'].includes(plan[i + 1].type));
    }
  }
  assert.ok(histogram.slice(8).every(count => count > 0));
  const count = (from, to) => histogram.slice(from, to + 1).reduce((a, b) => a + b, 0);
  assert.ok(count(8, 11) > count(12, 15));
  assert.ok(count(12, 15) > count(16, 19));
  assert.ok(count(18, 20) < 800);
  assert.ok(count(8, 14) > 7000);
});
