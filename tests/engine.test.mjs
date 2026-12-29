// 本地引擎回归测试：node --test tests/engine.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const engine = require(path.join(root, 'assets', 'engine.js'));
const model = require(path.join(root, 'assets', 'model-data.js'));
const samples = JSON.parse(fs.readFileSync(path.join(root, 'tools', 'calibrate', 'manual_samples.json'), 'utf8'));
const byId = Object.fromEntries(samples.map(s => [s.id, s]));

test('空文本返回明确错误而不是崩溃', () => {
  const r = engine.analyze('   \n\t  ');
  assert.equal(r.ok, false);
  assert.equal(r.error, 'EMPTY_TEXT');
  assert.match(r.message, /请先/);
});

test('模型已校准：特征数量、系数符号约束、token 表完整', () => {
  const d = Array.isArray(model.features) ? model.features.length : 0;
  assert.equal(d, 13);
  assert.deepEqual(model.features, engine.FEATURE_NAMES);
  for (const lang of ['zh', 'en']) {
    const m = model.models[lang];
    assert.equal(m.coef.length, d);
    assert.equal(m.mean.length, d);
    assert.equal(m.scale.length, d);
    assert.ok(Number.isFinite(m.intercept));
    const expected = [1, 1, 1, 1, -1, -1, -1, 1, 1, 1, -1, -1, -1];
    m.coef.forEach((c, i) => {
      assert.ok(Number.isFinite(c), `${lang} coef[${i}] 不是数字`);
      assert.ok(c * expected[i] >= -1e-9, `${lang} coef[${i}] 符号不符合先验方向`);
    });
  }
  assert.ok(Object.keys(model.tokenWeights.zh).length > 100);
  assert.ok(Object.keys(model.tokenWeights.en).length > 200);
  for (const v of [...Object.values(model.tokenWeights.zh), ...Object.values(model.tokenWeights.en)]) {
    assert.ok(typeof v === 'number' && Number.isFinite(v));
  }
  assert.ok(model.thresholds.zh.high > model.thresholds.zh.medium);
  assert.ok(model.thresholds.en.high > model.thresholds.en.medium);
});

test('中文 AI 腔调样本：高分、高疑似、六维与句子理由齐全', () => {
  const s = byId.ai_zh_01_wechat_commentary;
  const r = engine.analyze(s.text);
  assert.equal(r.ok, true);
  assert.equal(r.engine, 'local');
  assert.equal(r.language, 'zh');
  assert.equal(r.level, 'high');
  assert.ok(r.score >= 75, `score=${r.score}`);
  assert.equal(r.dimensions.length, 6);
  assert.ok(r.evidence.length >= 2);
  assert.ok(r.evidence.some(e => e.type === 'ai'));
  assert.ok(r.segments.length >= 5);
  assert.ok(r.segments.some(seg => seg.level === 'high' && seg.reasons.length > 0));
  assert.ok(r.band.low <= r.score && r.score <= r.band.high);
  assert.ok(r.band.low < r.score || r.band.high > r.score);
  assert.ok(r.stats.chars > 300);
  for (const seg of r.segments) {
    assert.ok(Number.isFinite(seg.score) && seg.score >= 0 && seg.score <= 100);
    assert.ok(['low', 'medium', 'high'].includes(seg.level));
  }
});

test('中文真人写作样本：低疑似', () => {
  const s = byId.human_zh_01_county_consumption;
  const r = engine.analyze(s.text);
  assert.equal(r.ok, true);
  assert.equal(r.level, 'low');
  assert.ok(r.score < 50, `score=${r.score}`);
  assert.ok(r.evidence.some(e => e.type === 'human'));
});

test('中文口播稿 AI 样本（口语化但模板明显）：不会因为“口语词”被压到低分', () => {
  const s = byId.ai_zh_03_video_script;
  const r = engine.analyze(s.text);
  assert.equal(r.ok, true);
  assert.ok(r.score >= model.thresholds.zh.medium, `score=${r.score}`);
  assert.ok(r.modelInfo.ruleStrength > 0.5);
});

test('英文 AI 与真人样本：方向正确', () => {
  const ai = engine.analyze(byId.ai_en_01_essay.text);
  const human = engine.analyze(byId.human_en_01_personal_essay.text);
  assert.equal(ai.ok, true);
  assert.equal(ai.language, 'en');
  assert.equal(ai.level, 'high');
  assert.ok(ai.score >= 80, `ai score=${ai.score}`);
  assert.equal(human.ok, true);
  assert.equal(human.language, 'en');
  assert.equal(human.level, 'low');
  assert.ok(human.score < 52, `human score=${human.score}`);
});

test('英文 AI 邮件 / 社媒体（口语化、含数字）：仍能被规则与统计特征识别', () => {
  for (const id of ['ai_en_02_email', 'ai_en_03_linkedin', 'ai_en_04_product']) {
    const r = engine.analyze(byId[id].text);
    assert.equal(r.ok, true, id);
    assert.ok(r.score >= model.thresholds.en.medium, `${id} score=${r.score}`);
  }
});

test('中英混排：语言识别为 mixed，结果有限且可解释', () => {
  const text = 'Recently our team ran an experiment on AI writing detection. First, we collected 120 articles and asked three editors to blind-review them. 然后我们把本地引擎的分数和编辑们的人工判断做了对比。总体来说，这个工具更适合做初筛，而不是最终判决。';
  const r = engine.analyze(text);
  assert.equal(r.ok, true);
  assert.equal(r.language, 'mixed');
  assert.equal(r.languageLabel, '中英混合');
  assert.ok(r.score >= 1 && r.score <= 99);
  assert.ok(Number.isFinite(r.features.sentenceCv));
  assert.ok(Number.isFinite(r.features.templateDensity));
  assert.ok(r.segments.length >= 3);
});

test('短文本会触发可靠性收缩并给出更宽区间与提示', () => {
  const short = engine.analyze('在当今时代，AI 很重要。综上所述，我们要拥抱变化。');
  const long = engine.analyze(byId.ai_zh_01_wechat_commentary.text);
  assert.equal(short.ok, true);
  assert.ok(short.note && short.note.includes('文本'), 'short note=' + short.note);
  assert.ok(short.reliability < 50);
  assert.ok(short.band.high - short.band.low > long.band.high - long.band.low);
  assert.ok(short.score >= 1 && short.score <= 99);
});

test('极短 / 纯符号 / 表情文本不会产生 NaN', () => {
  for (const text of ['好', '？？？', '🙂🙂🙂', '1234567890', 'a', '......', '——']) {
    const r = engine.analyze(text);
    assert.equal(r.ok, true, JSON.stringify(text));
    assert.ok(Number.isFinite(r.score), text);
    assert.ok(r.score >= 1 && r.score <= 99, text);
    assert.ok(Number.isFinite(r.features.sentenceCv), text);
    assert.ok(Number.isFinite(r.features.templateDensity), text);
  }
});

test('Markdown 标题 / 列表 / 加粗不会破坏分句，且不会把列表符号当成内容', () => {
  const md = '# 标题\n\n- **第一点**：这是列表项一。\n- **第二点**：这是列表项二。\n\n> 引用段落。\n\n```js\nconst a = 1;\n```\n\n最后一段正文。';
  const r = engine.analyze(md);
  assert.equal(r.ok, true);
  assert.ok(r.stats.sentences >= 3);
  assert.ok(r.features.listDensity > 0);
  assert.ok(r.segments.every(s => !s.text.includes('```')));
});

test('英文缩写、小数、网址不会被错误切句', () => {
  const { splitParagraphs, splitSentences } = engine._internals;
  const text = 'Dr. Smith paid $3.50 for the U.S. edition. It was published in 2021. See https://example.com/a.b for details.';
  const sents = splitSentences(splitParagraphs(text));
  assert.equal(sents.length, 3, JSON.stringify(sents.map(s => s.text)));
  assert.match(sents[0].text, /U\.S\. edition\.$/);
  assert.match(sents[2].text, /details\.$/);
});

test('token 查询对 constructor / toString 等原型属性安全', () => {
  const text = 'The constructor and toString methods are inherited from Object.prototype. We should not get NaN when counting tokens for this sentence.';
  const r = engine.analyze(text);
  assert.equal(r.ok, true);
  assert.ok(Number.isFinite(r.features.tokenScore), 'tokenScore=' + r.features.tokenScore);
  assert.ok(Number.isFinite(r.score));
});

test('所有人工评测样本：无 NaN、最终分数与等级一致', () => {
  for (const s of samples) {
    const r = engine.analyze(s.text);
    assert.equal(r.ok, true, s.id);
    assert.ok(Number.isFinite(r.score), s.id);
    const t = r.language === 'en' ? model.thresholds.en : model.thresholds.zh;
    const expectLevel = r.score >= t.high ? 'high' : r.score >= t.medium ? 'medium' : 'low';
    assert.equal(r.level, expectLevel, s.id);
    assert.ok(r.dimensions.every(d => Number.isFinite(d.value) && d.value >= 0 && d.value <= 100), s.id);
  }
});
