import fs from 'node:fs';
import { DEFAULT_TIENTOS_BEAT_MAP } from '../src/audio/defaultTientosBeatMap.ts';

const beats = DEFAULT_TIENTOS_BEAT_MAP.beats;
const sections = DEFAULT_TIENTOS_BEAT_MAP.sections;
const bass = fs.readFileSync('/tmp/bass_on.npy');
// npy header
const headerLen = bass.readUInt16LE(8);
const data = bass.subarray(10 + headerLen);
const env = new Float64Array(data.length / 8);
for (let i = 0; i < env.length; i++) env[i] = data.readDoubleLE(i * 8);
const sr = env.length / 396.683667;

function energy(t) {
  const i = Math.round(t * sr);
  let best = 0;
  for (let k = Math.max(0, i - 4); k < Math.min(env.length, i + 5); k++) best = Math.max(best, env[k]);
  return best;
}

const fmt = (t) => {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
};

console.log('sample-rate independent map: times are seconds, used at both 44100 and 48000');
console.log('sections', JSON.stringify(sections));
console.log('early tientos', beats.slice(0, 4).map((t) => t.toFixed(3)).join(' '));
console.log('transition beats');
for (let i = 406; i <= 430; i++) {
  const section = i >= sections[1].beatStartIndex ? 1 : 0;
  const down = sections[section].downbeatIndex;
  const label = ((i - down) % 4 + 4) % 4 + 1;
  console.log(i, beats[i].toFixed(3), fmt(beats[i]), 'section', section, 'label', label, 'bass', energy(beats[i]).toFixed(3));
}
console.log('return 265.112 energy', energy(265.112).toFixed(3));
console.log('skipped tracker click 265.309 energy', energy(265.309).toFixed(3));
console.log('golpe 275.248 energy', energy(275.248).toFixed(3));

const tangos = beats.map((t, i) => ({ t, i })).filter((x) => x.t >= 275.2 && x.t <= 396);
const offsets = [];
for (const x of tangos) {
  let bestT = x.t;
  let best = -1;
  for (let k = -8; k <= 8; k++) {
    const t = x.t + k * 0.01;
    const e = energy(t);
    if (e > best) { best = e; bestT = t; }
  }
  offsets.push((bestT - x.t) * 1000);
}
const abs = offsets.map(Math.abs).sort((a, b) => a - b);
const median = abs[Math.floor(abs.length / 2)];
const p90 = abs[Math.floor(abs.length * 0.9)];
console.log('tangos beats', tangos.length, 'median abs offset ms', median.toFixed(1), 'p90 ms', p90.toFixed(1));

for (const mark of [265.112, 275.248, 300, 330, 360, 380]) {
  let best = tangos[0];
  for (const x of tangos) if (Math.abs(x.t - mark) < Math.abs(best.t - mark)) best = x;
  const section = best.i >= sections[1].beatStartIndex ? 1 : 0;
  const down = sections[section].downbeatIndex;
  const label = ((best.i - down) % 4 + 4) % 4 + 1;
  console.log('near', fmt(mark), 'beat', best.t.toFixed(3), 'label', label);
}

const local = [];
for (let i = 1; i < beats.length; i++) {
  if (beats[i] >= 275.2 && beats[i - 1] >= 274.6) {
    const dt = beats[i] - beats[i - 1];
    if (dt > 0.2 && dt < 1.2) local.push({ t: beats[i], bpm: 60 / dt });
  }
}
for (const start of [275.2, 280, 300, 320, 340, 360, 380]) {
  const win = local.filter((x) => x.t >= start && x.t < start + 16);
  if (!win.length) continue;
  const bpms = win.map((x) => x.bpm).sort((a, b) => a - b);
  console.log('bpm', fmt(start), bpms[Math.floor(bpms.length / 2)].toFixed(1));
}
