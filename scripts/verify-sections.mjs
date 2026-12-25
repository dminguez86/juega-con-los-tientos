
import fs from "node:fs";
import { detectBeatMap, detectBeatMapWithSections } from "../src/audio/beatTracker.ts";

function loadWav(path) {
  const buf = fs.readFileSync(path);
  let off = 12;
  while (off < buf.length - 8) {
    const id = buf.toString("ascii", off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === "data") { off += 8; break; }
    off += 8 + size;
  }
  const sr = buf.readUInt32LE(24);
  const ch = buf.readUInt16LE(22);
  const total = Math.floor((buf.length - off) / (ch * 2));
  const ch0 = new Float32Array(total);
  const ch1 = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const o = off + i * ch * 2;
    ch0[i] = buf.readInt16LE(o) / 32768;
    ch1[i] = ch > 1 ? buf.readInt16LE(o + 2) / 32768 : ch0[i];
  }
  return { sampleRate: sr, length: total, numberOfChannels: ch, duration: total / sr, getChannelData: (c) => (c === 0 ? ch0 : ch1) };
}

function fmt(t) {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return m + ":" + s.toFixed(2).padStart(5, "0");
}

function jitter(beats, a, b) {
  const xs = beats.filter((t) => t >= a && t <= b);
  const dts = [];
  for (let i = 1; i < xs.length; i++) dts.push(xs[i] - xs[i - 1]);
  const bp = dts.map((d) => 60 / d).sort((x, y) => x - y);
  const jit = [];
  for (let i = 1; i < dts.length; i++) jit.push(Math.abs(dts[i] - dts[i - 1]) * 1000);
  jit.sort((x, y) => x - y);
  return {
    n: xs.length,
    medianBpm: bp.length ? +bp[Math.floor(bp.length / 2)].toFixed(1) : 0,
    jitMed: jit.length ? +jit[Math.floor(jit.length / 2)].toFixed(1) : 0,
    jitP90: jit.length ? +jit[Math.floor(jit.length * 0.9)].toFixed(1) : 0,
  };
}

const audio = loadWav("/tmp/g-mp3.wav");
const base = detectBeatMap(audio);
const map = detectBeatMapWithSections(audio);
console.log("duration", audio.duration.toFixed(3));
for (const s of map.sections ?? []) {
  console.log(
    "section", s.index,
    fmt(s.startSec), "-", fmt(s.endSec),
    "startSec", s.startSec.toFixed(2),
    "bpm", s.medianBpm,
    "beats", s.beatStartIndex, "-", s.beatEndIndex,
    "downbeat", s.downbeatIndex
  );
}
const label = (i) => (((i - 1) % 4) + 4) % 4 + 1;
console.log("Tientos beats 4.4-10 s");
for (let i = 0; i < map.beats.length; i++) {
  if (map.beats[i] >= 4.3 && map.beats[i] <= 10.2) {
    console.log(map.beats[i].toFixed(3), "beat", label(i));
  }
}
console.log("Transition beats 4:20-4:40");
for (let i = 0; i < map.beats.length; i++) {
  if (map.beats[i] >= 260 && map.beats[i] <= 280) {
    const dt = i ? map.beats[i] - map.beats[i - 1] : 0;
    console.log(fmt(map.beats[i]), map.beats[i].toFixed(3), dt ? (60 / dt).toFixed(1) + " BPM" : "");
  }
}
console.log("Tientos 4.4-250", jitter(map.beats, 4.4, 250));
console.log("Tangos 4:30-6:30", jitter(map.beats, 270, 390));
const prefix = map.beats.filter((t) => t < (map.sections?.[1]?.startSec ?? Infinity) - 0.04);
let identical = prefix.length === base.beats.filter((t) => t < (map.sections?.[1]?.startSec ?? Infinity) - 0.04).length;
for (let i = 0; i < prefix.length && identical; i++) {
  if (Math.abs(prefix[i] - base.beats[i]) > 1e-9) identical = false;
}
console.log("tientos prefix identical to previous tracker", identical, "prefix", prefix.length);
