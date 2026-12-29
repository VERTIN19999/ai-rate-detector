// 供校准 / 评测使用：从 JSONL 中提取引擎特征（与浏览器端完全同一套代码）。
// 用法：
//   node tools/calibrate/extract_features.mjs <input.jsonl> <output.json> [tokens.json]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..', '..');
const engine = require(path.join(projectRoot, 'assets', 'engine.js'));
const modelData = require(path.join(projectRoot, 'assets', 'model-data.js'));

const [input, output, tokensPath] = process.argv.slice(2);
if (!input || !output) {
  console.error('usage: node extract_features.mjs <input.jsonl> <output.json> [tokens.json]');
  process.exit(1);
}
if (tokensPath && fs.existsSync(tokensPath)) {
  const tok = JSON.parse(fs.readFileSync(tokensPath, 'utf8'));
  modelData.tokenWeights = { zh: tok.zh || {}, en: tok.en || {} };
  console.error(`[tokens] loaded zh=${Object.keys(modelData.tokenWeights.zh).length} en=${Object.keys(modelData.tokenWeights.en).length}`);
}

const lines = fs.readFileSync(input, 'utf8').split(/\r?\n/).filter(l => l.trim());
const out = [];
let errors = 0;
for (const line of lines) {
  let row;
  try { row = JSON.parse(line); } catch (e) { errors++; continue; }
  const t0 = Date.now();
  const fr = engine.featureRow(row.text || '');
  out.push({
    id: row.id,
    lang: row.lang,
    label: Number(row.label),
    source: row.source || '',
    group: row.group || '',
    inputLang: fr.language,
    units: Math.round(fr.units * 10) / 10,
    zhShare: Math.round(fr.zhShare * 1000) / 1000,
    features: fr.features,
    vector: fr.vector
  });
}
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, JSON.stringify(out));
console.log(JSON.stringify({ input, output, rows: out.length, errors }));
