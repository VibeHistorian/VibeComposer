import type { LoudnessProfile } from './normalized-instrument-engine';

/** Chiptune (TinySynth 1.1.3). Editable offsets in dB; programs are ZERO-BASED.
 * Positive values boost, negative values attenuate. Drums use MIDI note numbers.
 * Measured with @audio/loudness-lufs: -24 LUFS, +/-12 dB, -3 dBFS sample-peak ceiling.
 * Probe details live in instrument-calibration.ts. Noise RNG seed: 0x51f15e.
 * Regenerate: pnpm run calibrate:chiptune (OVERWRITES manual edits).
 * Runtime always uses this file; old browser calibration caches are ignored. */
export const CHIPTUNE_MELODIC_OFFSETS_DB: Readonly<Record<number, number>> = {
  0: 2.933516, // Acoustic Grand Piano
  1: 2.933516, // Bright Acoustic Piano
  2: 2.933516, // Electric Grand Piano
  3: 2.933516, // Honky-tonk Piano
  4: 2.933516, // Electric Piano 1
  5: -0.727780, // Electric Piano 2
  6: -3.547616, // Harpsichord
  7: -3.643711, // Clavinet
  8: -5.071202, // Celesta
  9: -5.078592, // Glockenspiel
  10: -5.074413, // Music Box
  11: 0.983671, // Vibraphone
  12: -5.076444, // Marimba
  13: -2.850172, // Xylophone
  14: 0.832571, // Tubular Bells
  15: -4.360622, // Dulcimer
  16: -4.282243, // Drawbar Organ
  17: -2.956551, // Percussive Organ
  18: -2.950553, // Rock Organ
  19: -4.280785, // Church Organ
  20: -3.984576, // Reed Organ
  21: -7.183938, // Accordion
  22: -7.392378, // Harmonica
  23: -7.187562, // Tango Accordion
  24: 3.995992, // Nylon Guitar
  25: 3.995992, // Steel Guitar
  26: -4.671377, // Jazz Guitar
  27: -4.019763, // Clean Guitar
  28: -2.616226, // Muted Guitar
  29: -4.959667, // Overdriven Guitar
  30: -4.972737, // Distortion Guitar
  31: -3.612593, // Guitar Harmonics
  32: -1.960320, // Acoustic Bass
  33: -1.136319, // Fingered Bass
  34: -1.124907, // Picked Bass
  35: -3.201426, // Fretless Bass
  36: -1.440590, // Slap Bass 1
  37: -1.437365, // Slap Bass 2
  38: 6.886709, // Synth Bass 1
  39: 0.701330, // Synth Bass 2
  40: -5.891820, // Violin
  41: -6.445173, // Viola
  42: -5.127748, // Cello
  43: -3.719757, // Contrabass
  44: -2.408242, // Tremolo Strings
  45: 3.995992, // Pizzicato Strings
  46: -0.954424, // Harp
  47: 2.303952, // Timpani
  48: -5.262599, // Strings
  49: -4.091098, // String Ensemble 2
  50: -2.600221, // Synth Strings 1
  51: -2.606907, // Synth Strings 2
  52: -5.188468, // Choir Aahs
  53: -5.077629, // Voice Oohs
  54: -5.132424, // Synth Voice
  55: 5.938061, // Orchestra Hit
  56: 1.595799, // Trumpet
  57: -5.156156, // Trombone
  58: -3.665743, // Tuba
  59: -5.166729, // Muted Trumpet
  60: -5.615793, // French Horn
  61: -4.388517, // Brass Section
  62: -5.725063, // Synth Brass 1
  63: -0.677531, // Synth Brass 2
  64: -6.879803, // Soprano Sax
  65: -6.883528, // Alto Sax
  66: -6.877876, // Tenor Sax
  67: -6.885439, // Baritone Sax
  68: -3.661785, // Oboe
  69: -3.658994, // English Horn
  70: -3.059177, // Bassoon
  71: -2.853748, // Clarinet
  72: -3.667636, // Piccolo
  73: -4.696311, // Flute
  74: -5.689722, // Recorder
  75: -5.691356, // Pan Flute
  76: -5.688440, // Blown Bottle
  77: -3.665733, // Shakuhachi
  78: -5.183705, // Whistle
  79: -5.689346, // Ocarina
  80: -7.948516, // Square Lead
  81: -5.902772, // Sawtooth Lead
  82: -7.941900, // Calliope Lead
  83: -6.048112, // Chiff Lead
  84: -2.048405, // Charang Lead
  85: -5.614702, // Voice Lead
  86: -4.869572, // Fifths Lead
  87: -5.000725, // Bass and Lead
  88: -2.313342, // New Age Pad
  89: -3.019919, // Warm Pad
  90: -3.740350, // Polysynth Pad
  91: -3.021015, // Choir Pad
  92: -0.848929, // Bowed Pad
  93: -3.668716, // Metallic Pad
  94: -3.664924, // Halo Pad
  95: -2.300174, // Sweep Pad
  96: 5.135525, // Rain FX
  97: -3.106310, // Soundtrack FX
  98: -3.783662, // Crystal FX
  99: -4.018581, // Atmosphere FX
  100: -4.191856, // Brightness FX
  101: 0.154874, // Goblins FX
  102: -2.909461, // Echoes FX
  103: -3.084768, // Sci-Fi FX
  104: -4.368832, // Sitar
  105: -4.362206, // Banjo
  106: -5.072280, // Shamisen
  107: -3.644620, // Koto
  108: -3.663566, // Kalimba
  109: -7.947331, // Bagpipe
  110: -5.126980, // Fiddle
  111: -4.818725, // Shanai
  112: -1.167362, // Tinkle Bell
  113: -0.094734, // Agogo
  114: 0.983671, // Steel Drums
  115: 9.861213, // Woodblock
  116: 2.303213, // Taiko Drum
  117: 2.295818, // Melodic Tom
  118: 2.294462, // Synth Drum
  119: 4.186784, // Reverse Cymbal
  120: 11.286079, // Guitar Fret Noise
  121: 11.498750, // Breath Noise
  122: 1.904424, // Seashore
  123: -1.804450, // Bird Tweet
  124: -12.000000, // Telephone Ring
  125: -12.000000, // Helicopter
  126: 1.896695, // Applause
  127: 5.163040, // Gunshot
};

export const CHIPTUNE_DRUM_OFFSETS_DB: Readonly<Record<number, number>> = {
  35: -0.501710, // Bass kick
  36: -0.412613, // Kick
  37: 3.421948, // Side stick
  38: 6.175651, // Snare
  39: 6.345893, // Clap
  40: -0.913790, // Electric snare
  41: 6.344347, // Floor tom
  42: 1.874576, // Closed hi-hat
  43: 5.444462, // Low floor tom
  44: -0.293974, // Pedal hi-hat
  45: 4.862952, // Low tom
  46: 0.165112, // Open hi-hat
  47: 4.465748, // Low-mid tom
  48: 4.318805, // High-mid tom
  49: 2.883775, // Crash cymbal
  50: 4.080146, // High tom
  51: 0.746839, // Ride cymbal
  52: 2.854053, // Chinese cymbal
  53: -1.585968, // Ride
  54: -1.149664, // Tambourine
  55: -1.182443, // Splash cymbal
  56: 7.266282, // Cowbell
  57: 2.066734, // Crash cymbal 2
  58: -0.035580, // Vibraslap
  59: 2.590885, // Ride cymbal 2
  60: 3.660561, // High bongo
  61: 3.596404, // Low bongo
  62: 3.547281, // Muted conga
  63: 3.512188, // High conga
  64: 3.422020, // Low conga
  65: 3.401856, // High timbale
  66: 3.382752, // Low timbale
  67: 7.155992, // High agogo
  68: 7.101842, // Low agogo
  69: 5.855318, // Cabasa
  70: -2.852104, // Maracas
  71: 1.259144, // Short whistle
  72: 1.259144, // Long whistle
  73: 7.451590, // Short guiro
  74: 1.851626, // Long guiro
  75: 6.536370, // Claves
  76: 6.447960, // High wood block
  77: 6.350063, // Low wood block
  78: 3.539168, // Muted cuica
  79: 3.099054, // Open cuica
  80: 4.903968, // Muted triangle
  81: -4.598341, // Open triangle
  82: 7.770039, // Shaker
};

const gains = (offsets: Readonly<Record<number, number>>) => Array.from({ length: 128 },
  (_, key) => 10 ** ((offsets[key] ?? 0) / 20));

export const CHIPTUNE_LOUDNESS_PROFILE: LoudnessProfile = {
  melodic: gains(CHIPTUNE_MELODIC_OFFSETS_DB),
  drums: gains(CHIPTUNE_DRUM_OFFSETS_DB),
};
