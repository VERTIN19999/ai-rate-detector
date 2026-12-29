// 批量提取 work/data/*.jsonl 的特征。
// 用法：node tools/calibrate/extract_all.mjs <workDir>
// 例：  node tools/calibrate/extract_all.mjs C:/Users/.../airate-work
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const workDir = process.argv[2];
if (!workDir) {
  console.error('usage: node extract_all.mjs <workDir>');
  process.exit(1);
}
const dataDir = path.join(workDir, 'data');
const tokensPath = path.join(dataDir, 'tokens.json');
const inputs = fs.readdirSync(dataDir).filter(f => f.endsWith('.jsonl'));
for (const f of inputs) {
  const base = f.replace(/\.jsonl$/, '');
  const out = path.join(dataDir, `features_${base}.json`);
  const res = execFileSync(process.execPath, [path.join(__dirname, 'extract_features.mjs'),
    path.join(dataDir, f), out, tokensPath], { encoding: 'utf8' });
  console.log(base, res.trim());
}
