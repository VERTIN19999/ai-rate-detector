// 用当前引擎（assets/engine.js + assets/model-data.js）给人工评测集打分。
// 用法：node tools/calibrate/eval_manual.mjs [manual_samples.json]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..', '..');
const engine = require(path.join(root, 'assets', 'engine.js'));
const samplesPath = process.argv[2] || path.join(__dirname, 'manual_samples.json');
const samples = JSON.parse(fs.readFileSync(samplesPath, 'utf8'));

const rows = [];
for (const s of samples) {
  const r = engine.analyze(s.text);
  rows.push({
    id: s.id, lang: s.lang, label: s.label, genre: s.genre,
    score: r.score, rawScore: r.rawScore, level: r.level, reliability: r.reliability,
    units: r.stats.units, topDims: r.dimensions.slice().sort((a, b) => b.value - a.value).map(d => `${d.label}:${d.value}`).slice(0, 3),
    clues: r.evidence.map(e => (e.type === 'ai' ? '+' : '-') + e.text).slice(0, 3),
    feat: {
      cv: +r.features.sentenceCv.toFixed(2), tpl: +r.features.templateDensity.toFixed(2),
      coll: +r.features.colloquialDensity.toFixed(2), spec: +r.features.specificityDensity.toFixed(2),
      tok: +r.features.tokenScore.toFixed(2), list: +r.features.listDensity.toFixed(2),
      paraCv: +r.features.paragraphCv.toFixed(2)
    }
  });
}
for (const r of rows) {
  console.log(`${String(r.score).padStart(3)} (${String(r.rawScore).padStart(3)}) ${r.level.padEnd(6)} ${r.label ? 'AI ' : 'HUM'} ${r.lang} ${r.id} | ${r.topDims.join(' ')} | ${r.clues[0] || ''}`);
}
const by = (lang, label) => rows.filter(r => r.lang === lang && r.label === label);
function stat(arr) {
  if (!arr.length) return 'n=0';
  const s = arr.map(r => r.score).sort((a, b) => a - b);
  return `n=${arr.length} mean=${(s.reduce((a, b) => a + b, 0) / s.length).toFixed(1)} med=${s[Math.floor(s.length / 2)]} range=${s[0]}-${s[s.length - 1]}`;
}
console.log('\nSUMMARY');
for (const lang of ['zh', 'en']) {
  for (const label of [1, 0]) {
    console.log(lang, label ? 'AI ' : 'HUM', stat(by(lang, label)));
  }
}
