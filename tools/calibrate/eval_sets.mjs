// 用最终引擎（含规则融合与分语言阈值）在 JSONL 数据集上做端到端评测。
// 用法：node tools/calibrate/eval_sets.mjs <workDir>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..', '..');
const engine = require(path.join(root, 'assets', 'engine.js'));

const workDir = process.argv[2];
if (!workDir) { console.error('usage: node eval_sets.mjs <workDir>'); process.exit(1); }
const dataDir = path.join(workDir, 'data');
const files = ['val_modern', 'test_hc3', 'test_nlpcc', 'test_human_ood', 'test_synth']
  .filter(n => fs.existsSync(path.join(dataDir, n + '.jsonl')));

function auc(y, s) {
  const pos = [], neg = [];
  for (let i = 0; i < y.length; i++) (y[i] === 1 ? pos : neg).push(s[i]);
  if (!pos.length || !neg.length) return NaN;
  let wins = 0;
  for (const p of pos) for (const n of neg) wins += p > n ? 1 : p === n ? 0.5 : 0;
  return wins / (pos.length * neg.length);
}
function quantile(q, arr) {
  const a = arr.slice().sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.max(0, Math.floor(q * a.length)))];
}
function summarize(rows) {
  const y = rows.map(r => r.label), s = rows.map(r => r.score);
  const out = {
    n: rows.length,
    pos: y.filter(v => v === 1).length,
    neg: y.filter(v => v === 0).length,
    mean: +(s.reduce((a, b) => a + b, 0) / s.length).toFixed(1),
    median: quantile(0.5, s)
  };
  if (out.pos && out.neg) {
    const pos = rows.filter(r => r.label === 1), neg = rows.filter(r => r.label === 0);
    const posS = pos.map(r => r.score), negS = neg.map(r => r.score);
    out.auc = +auc(y, s).toFixed(4);
    out.acc50 = +(rows.filter(r => (r.score >= 50 ? 1 : 0) === r.label).length / rows.length).toFixed(4);
    out.tprHigh = +(pos.filter(r => r.level === 'high').length / pos.length).toFixed(4);
    out.fprHigh = +(neg.filter(r => r.level === 'high').length / neg.length).toFixed(4);
    out.fprMedPlus = +(neg.filter(r => r.level !== 'low').length / neg.length).toFixed(4);
    out.posMed = quantile(0.5, posS); out.negMed = quantile(0.5, negS);
    out.posP10 = quantile(0.1, posS); out.negP90 = quantile(0.9, negS);
    const ns = negS.slice().sort((a, b) => b - a); const k = Math.floor(0.05 * ns.length);
    const thr = k < ns.length ? ns[k] : -1;
    out.tprAtFpr5 = +(posS.filter(v => v > thr).length / posS.length).toFixed(4);
  } else {
    out.high = +(rows.filter(r => r.level === 'high').length / rows.length).toFixed(4);
    out.medPlus = +(rows.filter(r => r.level !== 'low').length / rows.length).toFixed(4);
    out.p90 = quantile(0.9, s); out.p95 = quantile(0.95, s);
  }
  return out;
}

for (const name of files) {
  const rows = fs.readFileSync(path.join(dataDir, name + '.jsonl'), 'utf8').split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l));
  const results = [];
  for (const r of rows) {
    const a = engine.analyze(r.text);
    results.push({
      id: r.id, lang: r.lang, label: Number(r.label), score: a.score, level: a.level,
      genre: r.genre || '', units: a.stats.units, rule: +a.modelInfo.ruleStrength.toFixed(2)
    });
  }
  console.log(`\n=== ${name}`);
  for (const lang of ['zh', 'en']) {
    const sub = results.filter(r => r.lang === lang);
    if (!sub.length) continue;
    console.log(lang, JSON.stringify(summarize(sub)));
  }
  if (name === 'test_synth') {
    for (const r of results) console.log(`${String(r.score).padStart(3)} ${r.level.padEnd(6)} ${r.label ? 'AI ' : 'HUM'} ${r.lang} ${r.id}`);
  } else {
    const errors = results.filter(r => (r.label === 0 && r.level === 'high') || (r.label === 1 && r.level === 'low'));
    if (errors.length) {
      console.log(`  high-confidence FP / low-confidence FN count=${errors.length}; sample:`);
      for (const e of errors.slice(0, 3)) console.log(`   ${e.score} ${e.level} ${e.label ? 'AI' : 'HUM'} ${e.lang} ${e.id} ${e.genre || ''} units=${e.units} rule=${e.rule}`);
    }
  }
}
