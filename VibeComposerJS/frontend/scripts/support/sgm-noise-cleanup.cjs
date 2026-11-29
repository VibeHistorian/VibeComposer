const { RATE, HOLD, fitMelodic, fitResonantPatch, compare } = require('./sgm-patch-fit.cjs');

const isNoise = operator => operator.w.startsWith('n');
const pluckedOrStruck = new Set([25, 26, 28, 36, 46, 47, 55, 107, 116, 117]);
const bowedOrBreathy = new Set([40, 43, 77, 110, 123]);

function noisePolicy(program) {
  if (program >= 119 && ![123, 124].includes(program)) return { label: 'Noise is part of the effect', keep: true };
  if (pluckedOrStruck.has(program)) return { label: 'Quiet attack only', attack: .16, body: .012, transient: true };
  if (bowedOrBreathy.has(program)) return { label: 'Quiet bow, breath, or chirp', attack: .12, body: .045 };
  return { label: 'Tonal carriers only' };
}

function noiseLevels(noise, tone, hold = HOLD) {
  const rms = (pcm, begin, end) => {
    const window = pcm.subarray(Math.round(begin * RATE), Math.round(end * RATE));
    return Math.sqrt(window.reduce((sum, sample) => sum + sample * sample, 0) / window.length);
  };
  const bodyEnd = Math.min(hold - .02, 1);
  const floor = Math.max(1e-8, rms(tone, 0, bodyEnd) * .05);
  return {
    attack: rms(noise, 0, .12) / Math.max(floor, rms(tone, 0, .12)),
    body: rms(noise, .16, bodyEnd) / Math.max(floor, rms(tone, .16, bodyEnd)),
  };
}

async function cleanMelodicNoise({ program, name, probes, reference, before, waves, render }) {
  const policy = noisePolicy(program);
  if (policy.keep || !before.some(isNoise)) return { operators: before, waves: {}, policy: policy.label };
  const training = probes.flatMap((probe, index) => probe.training ? [index] : []);
  const center = training[Math.floor(training.length / 2)];
  const harmonicProbes = training.map(index => ({ midi: probes[index].midi, pcm: reference[index] }));
  const candidates = [{ operators: before.filter(op => !isNoise(op)), waves }];
  const roots = program === 55 ? [1, .5, .25] : program >= 16 && program <= 23 ? [1, .5] : [1];
  for (const root of roots) {
    const harmonicWaves = {};
    const operators = fitMelodic(harmonicProbes, name + (root === 1 ? '' : 'Sub'), harmonicWaves, root);
    candidates.push({ operators, waves: harmonicWaves });
  }
  const centerProbe = probes[center];
  const resonances = fitResonantPatch(reference[center], {
    percussion: false, midi: program >= 119 ? undefined : centerProbe.midi, allowNoise: false,
  });
  candidates.push({ operators: resonances, waves: {} });
  const scale = centerProbe.preset.regions[0].scaleTuning / 100;
  if (program >= 119 && scale > 0) {
    // A sample effect can transpose by a fraction of a semitone per key.
    // Match its slope around the fit note with TinySynth's ratio and Hz offset.
    const rootHz = 440 * 2 ** ((centerProbe.midi - 69) / 12);
    for (const operators of [resonances, before.filter(op => !isNoise(op))]) {
      if (!operators.every(op => op.w === 'sine' && op.t === 0)) continue;
      candidates.push({ operators: operators.map(op => ({ ...op, t: scale * op.f / rootHz, f: (1 - scale) * op.f })), waves: {} });
    }
  }
  const evaluate = async candidate => {
    const audio = [];
    let score = 0;
    for (const index of training) {
      const pcm = await render(candidate.operators, candidate.waves, index);
      const { envelopeDb, spectralDistance, spectralDetailDistance } = compare(reference[index], pcm, false, HOLD, true);
      audio.push(pcm);
      score += .65 * spectralDetailDistance + .35 * spectralDistance + .025 * envelopeDb;
    }
    return { ...candidate, audio, score: score / training.length };
  };
  let best;
  for (const candidate of candidates.filter(candidate => candidate.operators.length)) {
    const measured = await evaluate(candidate);
    if (!best || measured.score < best.score) best = measured;
  }
  if (!best) throw Error('No tonal approximation for ' + name);

  if (policy.attack && best.operators.length < 4) {
    // The old model can use several loud noise bands. Retain at most one
    // and cap it from rendered RMS, including the effect of its filter.
    const noise = before.filter(isNoise).sort((a, b) => b.v - a.v)[0];
    const limited = policy.transient
      ? { ...noise, a: Math.min(noise.a, .018), h: 0, d: Math.min(noise.d, .032), s: 0, r: .02 }
      : { ...noise, r: Math.min(noise.r, .04) };
    let scale = 1;
    for (const [i, index] of training.entries()) {
      const pcm = await render([limited], {}, index);
      const levels = noiseLevels(pcm, best.audio[i]);
      scale = Math.min(scale, policy.attack / Math.max(1e-8, levels.attack), policy.body / Math.max(1e-8, levels.body));
    }
    // Leave headroom for held-out pitches/velocities.
    limited.v = Number((limited.v * scale * .8).toFixed(6));
    if (limited.v > 1e-5) {
      const candidate = await evaluate({ operators: [...best.operators, limited], waves: best.waves });
      if (candidate.score < best.score - .001) best = candidate;
    }
  }
  return { operators: best.operators, waves: best.waves, policy: policy.label };
}

module.exports = { cleanMelodicNoise, isNoise, noiseLevels, noisePolicy };
