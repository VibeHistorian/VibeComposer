// Fit TinySynth's carrier envelopes to measured harmonics in short windows.
const RATE = 24000;
const VELOCITY = 100;
const HOLD = 1.15;
const SECONDS = 1.9;
const frames = [.009, .02, .035, .06, .09, .14, .21, .31, .46, .65, .87, 1.07];
const releaseFrames = [.025, .055, .1, .18, .29, .46];
const midiHz = midi => 440 * 2 ** ((midi - 69) / 12);
const limit = (value, min, max) => Math.min(max, Math.max(min, value));
const average = values => values.reduce((sum, value) => sum + value, 0) / values.length;
const power = values => average(values.map(value => value * value));
const round = value => Number(value.toFixed(6));
const times = count => Array.from({ length: count }, (_, i) => i);

function windowAt(pcm, center, seconds) {
  const length = Math.round(seconds * RATE);
  const start = Math.round(center * RATE - length / 2);
  return Array.from({ length }, (_, i) => pcm[start + i] ?? 0);
}

function hann(values) {
  return values.map((value, i) => value * (1 - Math.cos(2 * Math.PI * i / values.length)) / 2);
}

function amplitude(samples, hz) {
  const x = Math.cos(2 * Math.PI * hz / RATE);
  let prev = 0, prev2 = 0;
  for (const sample of samples) {
    const next = sample + 2 * x * prev - prev2;
    prev2 = prev;
    prev = next;
  }
  return 4 * Math.sqrt(Math.max(0, prev * prev + prev2 * prev2 - 2 * x * prev * prev2)) / samples.length;
}

function strongestFrequency(samples, candidates, harmonicCount = 1) {
  let best = -1, hz = candidates[0];
  for (const candidate of candidates) {
    let score = 0;
    for (let n = 1; n <= harmonicCount; n++) score += amplitude(samples, n * candidate) ** 2;
    if (score > best) { best = score; hz = candidate; }
  }
  return hz;
}

function envelope(time, { a, d, s }) {
  return time < a ? time / a : s + (1 - s) * Math.exp(-(time - a) / d);
}

function envelopeCandidates(attacks, decays, sustains) {
  return attacks.flatMap(a => decays.flatMap(d => sustains.map(s => ({ a, d, s }))));
}

function fitEnvelope(amplitudes, centers, weights, candidates) {
  let best;
  for (const shape of candidates) {
    const curve = centers.map(time => envelope(time, shape));
    const norm = curve.reduce((sum, value, i) => sum + value * value * weights[i], 0);
    const numerators = amplitudes[0].map((_, harmonic) => amplitudes.reduce((sum, row, i) =>
      sum + row[harmonic] * curve[i] * weights[i], 0));
    const gains = numerators.map(value => Math.max(0, value / norm));
    const score = gains.reduce((sum, value, i) => sum + value * numerators[i], 0);
    if (!best || score > best.score) best = { shape, curve, gains, score };
  }
  return best;
}

function fitRelease(pcm, hold = HOLD) {
  const before = Math.sqrt(power(windowAt(pcm, hold - .04, .045)));
  const levels = releaseFrames.map(t => Math.sqrt(power(windowAt(pcm, hold + t, .035))) / Math.max(before, 1e-6));
  const times = [.012, .02, .032, .05, .075, .11, .16, .24, .35];
  const error = tau => average(levels.map((level, i) => (level - Math.exp(-releaseFrames[i] / tau)) ** 2));
  return times.reduce((best, candidate) => error(candidate) < error(best) ? candidate : best);
}

function fitMelodic(probes, name, waves, rootRatio = 1) {
  const harmonicCount = 36;
  const harmonics = times(harmonicCount).map(i => i + 1);
  const analyses = probes.map(({ pcm, midi }) => {
    const nominal = midiHz(midi);
    const search = times(25).map(i => nominal * rootRatio * 2 ** ((i - 12) * 4 / 1200));
    const measured = strongestFrequency(hann(windowAt(pcm, .19, .19)), search, 3);
    const rows = frames.map(time => {
      const segment = hann(windowAt(pcm, time, Math.max(.028, 2.4 / measured)));
      return harmonics.map(n => n * measured < RATE / 2 ? amplitude(segment, n * measured) : 0);
    });
    const peak = Math.max(...rows.map(row => Math.sqrt(power(row))));
    return { rows, peak, midi, tune: measured / nominal, release: fitRelease(pcm) };
  });
  // Relative spectral shape is averaged over pitches. Key scaling restores
  // the measured change in level without letting one sample dominate the fit.
  const center = analyses[1];
  const amplitudes = frames.map((_, i) => harmonics.map((_, j) =>
    center.peak * average(analyses.map(probe => probe.rows[i][j] / Math.max(1e-6, probe.peak)))));
  const peak = Math.max(...amplitudes.map(row => Math.sqrt(power(row))));
  if (peak < 1e-7) return [];
  const weights = amplitudes.map(row => 1 / Math.max(peak * .24, Math.sqrt(power(row))));
  const candidates = envelopeCandidates([.001, .004, .009, .015, .026, .045, .075, .12],
    [.018, .035, .06, .09, .14, .21, .32, .48, .72, 1.1, 1.8, 3], [0, .2, .45, .7, .9, 1]);
  const residual = fit => amplitudes.map((row, i) => row.map((value, j) => value - fit.curve[i] * fit.gains[j]));
  let body = fitEnvelope(amplitudes, frames, weights, candidates);
  let detail = fitEnvelope(residual(body), frames, weights, candidates);
  for (let pass = 0; pass < 2; pass++) {
    body = fitEnvelope(residual(detail), frames, weights, candidates);
    detail = fitEnvelope(residual(body), frames, weights, candidates);
  }
  const left = analyses[0], right = analyses[2];
  const k = left.midi === right.midi ? 0
    : limit(12 * Math.log2(Math.max(1e-6, right.peak) / Math.max(1e-6, left.peak)) / (right.midi - left.midi), -.55, .55);
  const release = average(analyses.map(probe => probe.release));
  const tuning = analyses.map(probe => probe.tune).sort((a, b) => a - b)[1];
  return [body, detail].flatMap(({ gains, shape }, component) => {
    const strongest = Math.max(...gains);
    if (strongest < Math.max(1e-7, .002 * Math.max(...body.gains))) return [];
    const w = 'wSgm' + name + component;
    // Relative phases stay fixed across both carriers and are synthesized.
    // Only magnitude/envelope estimates from the reference are retained.
    const phases = harmonics.map(n => Math.PI * n * (n - 1) / harmonicCount);
    waves[w] = {
      real: [0, ...gains.map((gain, i) => round(gain / strongest * Math.sin(phases[i])))],
      imag: [0, ...gains.map((gain, i) => round(gain / strongest * Math.cos(phases[i])))],
    };
    return [{ w, v: round(strongest * 16384 / VELOCITY ** 2 / 2 ** ((center.midi - 60) / 12 * k)),
      ...shape, h: 0, r: round(release), t: round(tuning), k: round(k) }];
  });
}

function fftPower(values, bins = 2048) {
  const real = new Float64Array(bins), imag = new Float64Array(bins);
  const windowed = hann(values);
  for (let i = 0, j = 0; i < bins; i++) {
    real[j] = windowed[i] ?? 0;
    let bit = bins >> 1;
    while (bit && (j & bit)) { j ^= bit; bit >>= 1; }
    j ^= bit;
  }
  for (let size = 2; size <= bins; size *= 2) {
    for (let k = 0; k < size / 2; k++) {
      const cos = Math.cos(2 * Math.PI * k / size), sin = -Math.sin(2 * Math.PI * k / size);
      for (let i = k; i < bins; i += size) {
        const j = i + size / 2;
        const r = cos * real[j] - sin * imag[j], m = sin * real[j] + cos * imag[j];
        real[j] = real[i] - r; imag[j] = imag[i] - m;
        real[i] += r; imag[i] += m;
      }
    }
  }
  const scale = 2 / (bins * values.length * .375);
  return real.subarray(0, bins / 2).map((value, i) => scale * (value ** 2 + imag[i] ** 2));
}

function bandPower(spectrum, low, high) {
  const begin = Math.ceil(low * spectrum.length * 2 / RATE), end = Math.ceil(high * spectrum.length * 2 / RATE);
  return spectrum.subarray(begin, end).reduce((sum, value) => sum + value, 0);
}

function fitDrum(pcm, kick) {
  const dominant = (center, seconds, low, high) =>
    strongestFrequency(hann(windowAt(pcm, center, seconds)), times(high - low + 1).map(i => low + i));
  const fundamental = kick ? dominant(.069, .065, 35, 115) : dominant(.034, .048, 105, 290);
  const early = kick ? dominant(.022, .026, fundamental, 190) : fundamental;
  const centers = [.005, .01, .018, .028, .042, .064, .09, .13, .18, .24, .32];
  const spectra = centers.map(time => fftPower(windowAt(pcm, time, .018)));
  const bodyWindow = kick ? [0, 250] : [fundamental * .78, fundamental * 1.22];
  const noiseWindow = kick ? [600, RATE / 2] : [500, RATE / 2];
  const shapes = envelopeCandidates([0, .003, .008, .015], [.008, .014, .023, .035, .052, .075, .1, .14], [0]);
  const fitBand = (range, amplitudeScale) => {
    const levels = spectra.map(spectrum => [Math.sqrt(bandPower(spectrum, ...range))]);
    const { shape, gains } = fitEnvelope(levels, centers, centers.map(() => 1), shapes);
    return { ...shape, h: 0, v: round(gains[0] * amplitudeScale * 16384 / VELOCITY ** 2) };
  };
  const body = fitBand(bodyWindow, Math.SQRT2);
  const noise = fitBand(noiseWindow, Math.sqrt(3));
  // The adapter stops drums after 3.5 times the first carrier time constant.
  const partials = [{ w: 'sine', t: 0, f: fundamental, p: round(early / fundamental), q: .025, ...body },
    { w: 'n0', t: 0, f: kick ? 440 : 370, ...noise }];
  if (!kick) {
    const ring = dominant(.035, .035, 320, 490);
    partials.push({ w: 'sine', t: 0, f: ring, ...fitBand([ring - 26, ring + 26], Math.SQRT2) });
  }
  return partials.sort((a, b) => b.d - a.d);
}

// Fit distinct resonances and broadband energy separately. The source PCM is
// used only for measurements. Runtime carriers are sine and filtered white noise.
function fitResonantPatch(pcm, { percussion, midi, hold = HOLD, allowNoise = true }) {
  const centers = percussion
    ? [.005, .012, .023, .04, .067, .105, .17, .26, .39, .57, .81, 1.15, 1.55]
    : frames.map(time => time * hold / HOLD);
  const spectra = centers.map(time => fftPower(windowAt(pcm, time, time < .025 ? .021 : .048)));
  const spacing = RATE / (spectra[0].length * 2);
  const combined = spectra[0].map((_, i) => spectra.reduce((sum, spectrum) => sum + spectrum[i], 0));
  const total = combined.reduce((sum, value) => sum + value, 0);
  const attacks = percussion ? [0, .003, .008, .018, .045, .09, .18, .32] : [0, .004, .018, .045, .09, .18, .35, .65, .95];
  if (hold > HOLD) attacks.push(1.4, 1.9, 2.4, 2.8, 3.2);
  const decays = [.008, .015, .025, .04, .065, .1, .15, .23, .35, .55, .8, 1.2, 2];
  const shapes = envelopeCandidates(attacks, decays, percussion ? [0] : [0, .18, .42, .7, 1]);
  const fit = (low, high, scale) => {
    const levels = spectra.map(spectrum => [Math.sqrt(bandPower(spectrum, low, high))]);
    const peak = Math.max(...levels.map(([value]) => value));
    const { shape, gains } = fitEnvelope(levels, centers, levels.map(([value]) => 1 / Math.max(peak * .24, value, 1e-8)), shapes);
    return { ...shape, h: 0, r: percussion ? .05 : fitRelease(pcm, hold), v: round(gains[0] * scale * 16384 / VELOCITY ** 2) };
  };
  const modes = [];
  for (let bin = 4; bin < Math.floor(6200 / spacing); bin++) {
    if (combined[bin] <= combined[bin - 1] || combined[bin] < combined[bin + 1]) continue;
    const hz = bin * spacing;
    const energy = bandPower(combined, hz - 2 * spacing, hz + 3 * spacing);
    const nearby = bandPower(combined, hz - 8 * spacing, hz + 9 * spacing);
    if (energy > total * (allowNoise ? .07 : .018) && energy > nearby * (allowNoise ? .6 : .45)) {
      const [left, middle, right] = [...combined.subarray(bin - 1, bin + 2)].map(value => Math.log(value + 1e-15));
      const offset = allowNoise ? 0 : limit(.5 * (left - right) / Math.min(-1e-9, left - 2 * middle + right), -.5, .5);
      modes.push({ hz: hz + offset * spacing, energy });
    }
  }
  modes.sort((a, b) => b.energy - a.energy);
  const operators = [];
  for (const { hz } of modes) {
    if (operators.length === (allowNoise ? 2 : 4)) break;
    if (operators.some(op => Math.abs(op.f - hz) < (allowNoise ? 8 : 5) * spacing)) continue;
    operators.push({ w: 'sine', t: 0, f: round(hz), ...fit(hz - 2 * spacing, hz + 3 * spacing, Math.SQRT2) });
    const bin = Math.round(hz / spacing);
    for (const spectrum of spectra) spectrum.fill(0, bin - 2, bin + 3);
  }
  const noiseBands = allowNoise ? [[0, 420], [420, 1550], [1550, 4500], [4500, RATE / 2]] : [];
  const noise = noiseBands.map(([low, high]) => {
    const energy = spectra.reduce((sum, spectrum) => sum + bandPower(spectrum, low, high), 0);
    const frequency = Math.sqrt(Math.max(low, 60) * high);
    const q = frequency / (high - low);
    const scale = Math.sqrt(3 * (RATE / 2) / (high - low));
    return { energy, low, high, scale, bandpass: { frequency: round(frequency), q: round(q) } };
  }).sort((a, b) => b.energy - a.energy);
  for (const { energy, low, high, scale, bandpass } of noise.slice(0, 4 - operators.length)) {
    if (energy < total * .014) continue;
    operators.push({ w: 'n0', t: 0, f: 440, bandpass, ...fit(low, high, scale) });
  }
  const audible = operators.filter(op => op.v > 0);
  if (percussion) {
    // The first TinySynth drum operator sets the stop time for every carrier.
    audible.sort((a, b) => b.d - a.d);
    if (audible.length) {
      const tail = Math.max(...audible.map(op => op.a + 3.5 * op.d));
      audible[0].d = round(Math.max(audible[0].d, tail / 3.5));
    }
  } else if (midi !== undefined) {
    for (const op of audible) {
      if (op.w !== 'sine') continue;
      op.t = round(op.f / midiHz(midi));
      op.f = 0;
    }
  }
  return audible;
}

// Lower scores indicate closer level-matched envelope and spectral balance.
// These diagnostics do not judge pitch, phase, or perceived realism.
function compare(reference, candidate, percussion, hold = HOLD, detailed = false) {
  const centers = percussion ? [.008, .018, .035, .06, .1, .16, .25, .39, .57, .81, 1.15, 1.55]
    : [...frames.map(time => time * hold / HOLD), ...releaseFrames.map(t => hold + t)];
  const edges = [0, 65, 100, 150, 225, 340, 500, 750, 1100, 1700, 2500, 3800, 5700, 8500, RATE / 2];
  const fineEdges = [0];
  if (detailed) while (fineEdges.at(-1) < RATE / 2) {
    const low = fineEdges.at(-1);
    fineEdges.push(Math.min(RATE / 2, low + Math.max(35, low * .035)));
  }
  const spectra = pcm => centers.map(time => {
    const spectrum = fftPower(windowAt(pcm, time, percussion ? .024 : .048));
    const bands = edges.slice(1).map((high, i) => bandPower(spectrum, edges[i], high));
    // Narrow bands reveal noise used as a stand-in for harmonics. Average
    // offset partitions so nearby pitches on a bin boundary are penalized less.
    const fine = detailed ? [fineEdges, fineEdges.map((edge, i) =>
      i === 0 || i === fineEdges.length - 1 ? edge : (edge + fineEdges[i + 1]) / 2)]
      .map(partition => partition.slice(1).map((high, i) => bandPower(spectrum, partition[i], high))) : undefined;
    return { bands, fine, energy: bands.reduce((sum, band) => sum + band, 0) };
  });
  const ref = spectra(reference), other = spectra(candidate);
  const total = rows => rows.reduce((sum, row) => sum + row.energy, 0);
  const scale = total(ref) / total(other);
  const weights = ref.map(row => Math.sqrt(row.energy / total(ref)));
  const envelopeDb = ref.map(({ energy }, i) =>
    Math.abs(limit(10 * Math.log10((other[i].energy * scale + 1e-9) / (energy + 1e-9)), -36, 36)));
  const distance = (bands, otherBands, energy, otherEnergy) => Math.sqrt(bands.reduce((sum, value, j) =>
    sum + (Math.sqrt(value / (energy || 1)) - Math.sqrt(otherBands[j] / (otherEnergy || 1))) ** 2, 0) / 2);
  const weighted = values => round(values.reduce((sum, value, i) => sum + value * weights[i], 0)
    / weights.reduce((sum, weight) => sum + weight, 0));
  return { envelopeDb: weighted(envelopeDb), spectralDistance: weighted(ref.map(({ bands, energy }, i) =>
    distance(bands, other[i].bands, energy, other[i].energy))),
  ...(detailed ? { spectralDetailDistance: weighted(ref.map(({ fine, energy }, i) => average(fine.map((bands, j) =>
    distance(bands, other[i].fine[j], energy, other[i].energy))))) } : {}) };
}

module.exports = { RATE, VELOCITY, HOLD, SECONDS, fitMelodic, fitDrum, fitResonantPatch, compare };
