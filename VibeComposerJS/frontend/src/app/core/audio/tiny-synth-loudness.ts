import type { LoudnessProfile } from './normalized-instrument-engine';

/** TinySynth 1.1.3, quality 1. Editable offsets in dB; programs are ZERO-BASED.
 * Positive values boost, negative values attenuate. Drums use MIDI note numbers.
 * Measured with @audio/loudness-lufs: -24 LUFS, +/-12 dB, -3 dBFS sample-peak ceiling.
 * Probe details live in instrument-calibration.ts. Noise RNG seed: 0x51f15e.
 * Regenerate: pnpm run calibrate:tinysynth (OVERWRITES manual edits).
 * Runtime always uses this file; old browser calibration caches are ignored. */
export const TINY_SYNTH_MELODIC_OFFSETS_DB: Readonly<Record<number, number>> = {
  0: -4.181712, // Acoustic Grand Piano
  1: -3.066290, // Bright Acoustic Piano
  2: -5.949568, // Electric Grand Piano
  3: 0.940953, // Honky-tonk Piano
  4: -3.919967, // Electric Piano 1
  5: -5.187884, // Electric Piano 2
  6: -4.877242, // Harpsichord
  7: -5.734786, // Clavinet
  8: -4.843224, // Celesta
  9: -7.176770, // Glockenspiel
  10: 0.973728, // Music Box
  11: 0.904747, // Vibraphone
  12: 0.099663, // Marimba
  13: 0.188071, // Xylophone
  14: -1.814303, // Tubular Bells
  15: 3.188536, // Dulcimer
  16: -4.469658, // Drawbar Organ
  17: -4.658304, // Percussive Organ
  18: -2.710410, // Rock Organ
  19: -5.732448, // Church Organ
  20: -5.725611, // Reed Organ
  21: -3.619064, // Accordion
  22: -1.385555, // Harmonica
  23: -2.905654, // Tango Accordion
  24: -2.307449, // Nylon Guitar
  25: -6.456711, // Steel Guitar
  26: -2.490890, // Jazz Guitar
  27: -5.196181, // Clean Guitar
  28: -1.149774, // Muted Guitar
  29: -5.816823, // Overdriven Guitar
  30: -5.332149, // Distortion Guitar
  31: -3.108015, // Guitar Harmonics
  32: -4.268896, // Acoustic Bass
  33: -4.268896, // Fingered Bass
  34: -6.169787, // Picked Bass
  35: -4.268896, // Fretless Bass
  36: -1.632649, // Slap Bass 1
  37: -1.632649, // Slap Bass 2
  38: -4.019252, // Synth Bass 1
  39: -4.019252, // Synth Bass 2
  40: -8.091459, // Violin
  41: -8.091459, // Viola
  42: -7.778837, // Cello
  43: -6.593023, // Contrabass
  44: -11.540411, // Tremolo Strings
  45: 0.240523, // Pizzicato Strings
  46: -3.184300, // Harp
  47: -4.629644, // Timpani
  48: -6.073117, // Strings
  49: -6.086828, // String Ensemble 2
  50: -3.358083, // Synth Strings 1
  51: -4.352552, // Synth Strings 2
  52: -6.174460, // Choir Aahs
  53: -9.112457, // Voice Oohs
  54: -5.819799, // Synth Voice
  55: -0.640116, // Orchestra Hit
  56: -5.191356, // Trumpet
  57: -4.806910, // Trombone
  58: -3.276890, // Tuba
  59: -3.666071, // Muted Trumpet
  60: -4.806910, // French Horn
  61: -4.988885, // Brass Section
  62: -4.726861, // Synth Brass 1
  63: -4.497992, // Synth Brass 2
  64: -4.358529, // Soprano Sax
  65: -4.358529, // Alto Sax
  66: -3.675350, // Tenor Sax
  67: -3.675350, // Baritone Sax
  68: -8.358367, // Oboe
  69: -5.472304, // English Horn
  70: -3.255520, // Bassoon
  71: -5.491519, // Clarinet
  72: -9.620667, // Piccolo
  73: -11.517987, // Flute
  74: -12.000000, // Recorder
  75: -5.158641, // Pan Flute
  76: -6.899184, // Blown Bottle
  77: -8.339134, // Shakuhachi
  78: -10.335104, // Whistle
  79: -12.000000, // Ocarina
  80: -7.243038, // Square Lead
  81: -4.570203, // Sawtooth Lead
  82: -9.514743, // Calliope Lead
  83: -5.847738, // Chiff Lead
  84: -3.373089, // Charang Lead
  85: -7.347658, // Voice Lead
  86: -3.794666, // Fifths Lead
  87: -4.398583, // Bass and Lead
  88: -0.454627, // New Age Pad
  89: -4.560771, // Warm Pad
  90: -4.845455, // Polysynth Pad
  91: -3.105748, // Choir Pad
  92: -5.114945, // Bowed Pad
  93: -5.529058, // Metallic Pad
  94: -5.518157, // Halo Pad
  95: -5.185073, // Sweep Pad
  96: -4.583158, // Rain FX
  97: -5.964913, // Soundtrack FX
  98: -6.798452, // Crystal FX
  99: -4.355633, // Atmosphere FX
  100: -5.382680, // Brightness FX
  101: -6.820841, // Goblins FX
  102: -9.319615, // Echoes FX
  103: -2.982072, // Sci-Fi FX
  104: 1.222411, // Sitar
  105: -2.497060, // Banjo
  106: -4.588777, // Shamisen
  107: -5.075731, // Koto
  108: -2.896439, // Kalimba
  109: -7.784861, // Bagpipe
  110: -9.131264, // Fiddle
  111: -9.013343, // Shanai
  112: -3.173547, // Tinkle Bell
  113: -8.923301, // Agogo
  114: -8.072266, // Steel Drums
  115: -7.526736, // Woodblock
  116: -4.986270, // Taiko Drum
  117: -6.663865, // Melodic Tom
  118: -5.540098, // Synth Drum
  119: -1.866124, // Reverse Cymbal
  120: -7.446182, // Guitar Fret Noise
  121: 5.627229, // Breath Noise
  122: -4.472088, // Seashore
  123: -6.726220, // Bird Tweet
  124: -10.181495, // Telephone Ring
  125: -4.958801, // Helicopter
  126: -12.000000, // Applause
  127: -12.000000, // Gunshot
};

export const TINY_SYNTH_DRUM_OFFSETS_DB: Readonly<Record<number, number>> = {
  35: -5.477194, // Bass kick
  36: -5.777711, // Kick
  37: 3.092439, // Side stick
  38: -0.797016, // Snare
  39: -2.855581, // Clap
  40: -5.983401, // Electric snare
  41: -7.115573, // Floor tom
  42: 0.883174, // Closed hi-hat
  43: -7.179226, // Low floor tom
  44: 0.371756, // Pedal hi-hat
  45: -7.581548, // Low tom
  46: -1.428434, // Open hi-hat
  47: -7.618382, // Low-mid tom
  48: -7.672580, // High-mid tom
  49: -12.889628, // Crash cymbal
  50: -7.847337, // High tom
  51: 0.726113, // Ride cymbal
  52: -1.533718, // Chinese cymbal
  53: 1.653501, // Ride
  54: -1.149664, // Tambourine
  55: -13.154643, // Splash cymbal
  56: -0.316625, // Cowbell
  57: -11.469274, // Crash cymbal 2
  58: 0.908421, // Vibraslap
  59: -1.959977, // Ride cymbal 2
  60: -1.650462, // High bongo
  61: -1.399723, // Low bongo
  62: 1.351751, // Muted conga
  63: -1.838521, // High conga
  64: -1.770391, // Low conga
  65: 0.627469, // High timbale
  66: 0.721839, // Low timbale
  67: -2.858978, // High agogo
  68: -2.769184, // Low agogo
  69: 7.999035, // Cabasa
  70: 8.067184, // Maracas
  71: -1.278074, // Short whistle
  72: 0.983713, // Long whistle
  73: 4.379799, // Short guiro
  74: 4.285373, // Long guiro
  75: 3.960927, // Claves
  76: 0.913869, // High wood block
  77: 1.037894, // Low wood block
  78: 3.539168, // Muted cuica
  79: 2.335908, // Open cuica
  80: 1.783039, // Muted triangle
  81: -5.010875, // Open triangle
  82: 8.201424, // Shaker
};

const gains = (offsets: Readonly<Record<number, number>>) => Array.from({ length: 128 },
  (_, key) => 10 ** ((offsets[key] ?? 0) / 20));

export const TINY_SYNTH_LOUDNESS_PROFILE: LoudnessProfile = {
  melodic: gains(TINY_SYNTH_MELODIC_OFFSETS_DB),
  drums: gains(TINY_SYNTH_DRUM_OFFSETS_DB),
};
