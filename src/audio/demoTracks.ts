/**
 * Synthesizes two 48-second synchronized flamenco-inspired tientos demo tracks
 * (Cante / Voz + Toque / Guitarra + Original mix) so David can test the game immediately.
 *
 * Structure (48 s):
 *  - 0..8 s:   Instrumental guitar falseta (voice silent -> guitar stays 100% ON)
 *  - 8..36 s:  Continuous sung vocal phrases (28 s of singing -> guitar fluctuates in/out!)
 *  - 36..42 s: Instrumental guitar break (voice silent -> guitar stays 100% ON)
 *  - 42..48 s: Final vocal remate
 */
export function createDemoTracks(ctx: AudioContext): {
  voice: AudioBuffer;
  guitar: AudioBuffer;
  original: AudioBuffer;
} {
  const sr = ctx.sampleRate;
  const duration = 48;
  const length = Math.floor(sr * duration);

  const voice = ctx.createBuffer(2, length, sr);
  const guitar = ctx.createBuffer(2, length, sr);
  const original = ctx.createBuffer(2, length, sr);

  const vL = voice.getChannelData(0);
  const vR = voice.getChannelData(1);
  const gL = guitar.getChannelData(0);
  const gR = guitar.getChannelData(1);
  const oL = original.getChannelData(0);
  const oR = original.getChannelData(1);

  // Phrygian Andalusian progression (A Phrygian / Por Medio feel for Tientos):
  // A (E-A-C#-E), Bb (F-Bb-D-F), C, Bb, A
  const chords = [
    [110.0, 164.81, 220.0, 277.18, 329.63], // A major (por medio)
    [116.54, 174.61, 233.08, 293.66, 349.23], // Bb major
    [130.81, 196.0, 261.63, 329.63, 392.0], // C major
    [116.54, 174.61, 233.08, 293.66, 349.23], // Bb major
  ];

  // Slow Tientos compás (~75 BPM -> 0.8s per beat, 3.2s per bar)
  const beatSec = 0.8;
  const barSec = beatSec * 4;

  // Render warm plucked flamenco guitar arpeggio/rasgueado
  const totalBeats = Math.floor(duration / beatSec);
  for (let beat = 0; beat < totalBeats; beat++) {
    const barIdx = Math.floor((beat * beatSec) / barSec);
    const chord = chords[barIdx % chords.length];
    const beatInBar = beat % 4;
    const baseTime = beat * beatSec;

    // Accent beats 0 and 2 like tientos compás
    const notes =
      beatInBar === 0 || beatInBar === 2
        ? [chord[0], chord[1], chord[2], chord[3], chord[4]]
        : [chord[2], chord[3], chord[4]];

    notes.forEach((freq, nIdx) => {
      const onset = baseTime + nIdx * 0.022;
      const startSample = Math.floor(onset * sr);
      const decaySamples = Math.floor(1.35 * sr);
      const amp = (beatInBar === 0 ? 0.16 : 0.11) / Math.sqrt(notes.length);

      for (let i = 0; i < decaySamples && startSample + i < length; i++) {
        const t = i / sr;
        const env = Math.min(1, t / 0.008) * Math.exp(-t * 3.2);
        const s =
          Math.sin(2 * Math.PI * freq * t) * 0.65 +
          Math.sin(2 * Math.PI * freq * 2 * t) * 0.25 * Math.exp(-t * 4) +
          Math.sin(2 * Math.PI * freq * 3 * t) * 0.1 * Math.exp(-t * 6);
        const val = s * env * amp;
        gL[startSample + i] += val * (nIdx % 2 === 0 ? 1.05 : 0.92);
        gR[startSample + i] += val * (nIdx % 2 === 0 ? 0.92 : 1.05);
      }
    });
  }

  // Render expressive Phrygian vocal melody phrases (8..36 s and 42..48 s)
  const vocalNotes: Array<{ start: number; dur: number; freq: number }> = [
    // Phrase 1 (8..21 s)
    { start: 8.2, dur: 2.2, freq: 329.63 },  // E4
    { start: 10.4, dur: 1.8, freq: 349.23 }, // F4
    { start: 12.2, dur: 2.4, freq: 329.63 }, // E4
    { start: 14.6, dur: 2.0, freq: 293.66 }, // D4
    { start: 16.6, dur: 2.6, freq: 277.18 }, // C#4
    { start: 19.2, dur: 2.2, freq: 220.0 },  // A3
    // Small breath (0.2s — merged into continuous singing) -> Phrase continues (21.6..35.8 s)
    { start: 21.6, dur: 2.0, freq: 293.66 }, // D4
    { start: 23.6, dur: 2.4, freq: 349.23 }, // F4
    { start: 26.0, dur: 2.6, freq: 392.0 },  // G4
    { start: 28.6, dur: 2.2, freq: 349.23 }, // F4
    { start: 30.8, dur: 2.4, freq: 329.63 }, // E4
    { start: 33.2, dur: 2.6, freq: 220.0 },  // A3
    // Instrumental falseta 35.8..42.0 s (voice completely silent!)
    // Final remate (42.2..47.4 s)
    { start: 42.2, dur: 1.8, freq: 349.23 },
    { start: 44.0, dur: 1.6, freq: 329.63 },
    { start: 45.6, dur: 2.0, freq: 220.0 },
  ];

  for (const note of vocalNotes) {
    const startSample = Math.floor(note.start * sr);
    const durSamples = Math.floor(note.dur * sr);
    for (let i = 0; i < durSamples && startSample + i < length; i++) {
      const t = i / sr;
      const att = Math.min(1, t / 0.08);
      const rel = Math.min(1, (note.dur - t) / 0.14);
      const env = att * rel;
      // Gentle flamenco vibrato (5.5 Hz)
      const vib = 1 + 0.012 * Math.sin(2 * Math.PI * 5.5 * t) * Math.min(1, t / 0.35);
      const f = note.freq * vib;
      // Warm formant-like vocal timbre
      const s =
        Math.sin(2 * Math.PI * f * t) * 0.55 +
        Math.sin(2 * Math.PI * f * 2 * t) * 0.28 +
        Math.sin(2 * Math.PI * f * 3 * t) * 0.12 +
        Math.sin(2 * Math.PI * f * 4 * t) * 0.05;
      const val = s * env * 0.28;
      vL[startSample + i] += val;
      vR[startSample + i] += val;
    }
  }

  // Combine into original reference mix
  for (let i = 0; i < length; i++) {
    oL[i] = Math.max(-1, Math.min(1, vL[i] + gL[i]));
    oR[i] = Math.max(-1, Math.min(1, vR[i] + gR[i]));
  }

  return { voice, guitar, original };
}
