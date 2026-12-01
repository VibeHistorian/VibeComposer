const assert = require('node:assert/strict');
const test = require('node:test');
const { loadMusic } = require('./music-loader.cjs');

test('audio export caps the requested tempo-mapped span before allocating PCM', async () => {
  const { prepareProjectAudio, renderProjectAudio } = loadMusic('../audio/audio-export.ts');
  const { DEFAULT_PROJECT } = loadMusic('../project/project-defaults.ts');
  const track = DEFAULT_PROJECT.tracks.find(track => track.role === 'melody');
  const project = {
    ...DEFAULT_PROJECT, tracks: [track],
    arrangement: [[60, 20], [30, 10]].map(([tempoBpm, beats], index) => ({
      ...DEFAULT_PROJECT.arrangement[0], id: `section-${index}`, measures: 30,
      customDurations: [beats], context: { tempoBpm }, trackPresence: { [track.id]: true },
      trackPhrases: { [track.id]: [{ id: 'note', startBeat: 0, durationBeats: 1, midi: 60, velocity: 100 }] },
    })),
  };
  const longProject = { ...project, arrangement: [project.arrangement[0], { ...project.arrangement[1], measures: 31 }] };
  const withPickup = {
    ...project,
    arrangement: [{ ...project.arrangement[0], trackPhrases: {
      [track.id]: [{ id: 'pickup', startBeat: -1, durationBeats: 2, midi: 60, velocity: 100 }],
    } }, project.arrangement[1]],
  };
  const OriginalContext = globalThis.OfflineAudioContext;
  const allocations = [];
  const allocation = new Error('Offline context requested');
  globalThis.OfflineAudioContext = class {
    constructor(...args) {
      allocations.push(args);
      throw allocation;
    }
  };
  try {
    await assert.rejects(renderProjectAudio(longProject), /20 minutes.*Export Audio \(region\)/);
    await assert.rejects(renderProjectAudio(withPickup), /20 minutes/);
    await assert.rejects(renderProjectAudio(longProject, undefined, 'synth', undefined, { startBeat: 19, endBeat: 910 }),
      /20 minutes.*Select a shorter region/);
    assert.deepEqual(allocations, []);

    assert.equal(prepareProjectAudio(project).durationSeconds, 1200);
    const region = { startBeat: 20, endBeat: 910 };
    assert.equal(prepareProjectAudio(longProject, region).durationSeconds, 1200);
    await assert.rejects(renderProjectAudio(longProject, undefined, 'synth', undefined, region), error => error === allocation);
    assert.deepEqual(allocations, [[2, 1200 * 48000, 48000]]);
  } finally {
    if (OriginalContext) globalThis.OfflineAudioContext = OriginalContext;
    else delete globalThis.OfflineAudioContext;
  }
});
