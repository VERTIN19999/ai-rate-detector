/*
 * 文镜 · 本地 AI 率检测引擎
 * ------------------------------------------------------------
 * 纯前端 / 纯 Node 可运行，无任何网络请求、无第三方依赖。
 *
 * 分析流程：
 *   1. 文本规范化 → 段落 / 句子切分（保留句子级结果）
 *   2. 规则与统计特征：模板词典、句长节奏、结构工整度、口语人味、
 *      具体信息密度、token log-odds 等
 *   3. 18 维特征 → 逻辑回归（中文 / 英文各一套，混合文本按比例融合）
 *   4. 短文可靠性收缩、维度评分、证据线索、句子热力
 *
 * 注意：这是一个可解释的统计模型，不是“AI 检测真值”。
 * 它给出的是“文本与 AI 常见写作特征的相似程度”，仅供参考。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./lexicon.js'), require('./model-data.js'));
  } else {
    root.WenJingEngine = factory(root.WenJingLexicon, root.WenJingModelData);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (LEX, DATA) {
  'use strict';

  const ENGINE_VERSION = '1.0.0';

  // 进入逻辑回归的 13 维特征（均已在引擎内做有界变换）。
  // 方向约定：除 sentenceCv / shortSentenceShare / paragraphCv / colloquialDensity /
  // specificityDensity / questionDensity 越高越“像人”外，其余均为越高越“像 AI”。
  // 注：token log-odds 仅用于“用词可预测性”维度展示，不直接进入模型，
  //     避免模型把“正式说明文”整体误判为 AI（对知乎/公众号长文尤其重要）。
  const FEATURE_NAMES = [
    'templateDensity',
    'templateDistinct',
    'connectorDensity',
    'symmetryDensity',
    'sentenceCv',
    'shortSentenceShare',
    'paragraphCv',
    'openerRepeat',
    'listDensity',
    'endingFormula',
    'colloquialDensity',
    'specificityDensity',
    'questionDensity'
  ];

  const LEVEL_COPY = {
    low: {
      label: '低疑似',
      verdict: '更接近人类写作',
      summary: '句长节奏、用词和结构比较自然，没有明显的 AI 模板痕迹。',
      tone: 'low'
    },
    medium: {
      label: '中疑似',
      verdict: '存在 AI 参与的可能',
      summary: '部分特征符合 AI 写作习惯，但也可能是较正式、经过润色的人类文本。',
      tone: 'medium'
    },
    high: {
      label: '高疑似',
      verdict: '高度疑似 AI 生成',
      summary: '模板化表达、均匀句长或工整结构等特征较集中，建议结合原文来源判断。',
      tone: 'high'
    }
  };

  // ---------------------------------------------------------------------------
  // 基础工具
  // ---------------------------------------------------------------------------

  function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }
  function sigmoid(x) {
    if (x >= 0) { const z = Math.exp(-x); return 1 / (1 + z); }
    const z = Math.exp(x);
    return z / (1 + z);
  }
  function log1p(x) { return Math.log(1 + Math.max(0, x)); }
  function round(x, d) { const p = Math.pow(10, d || 0); return Math.round(x * p) / p; }
  function mean(arr) {
    if (!arr.length) return 0;
    let s = 0;
    for (let i = 0; i < arr.length; i++) s += arr[i];
    return s / arr.length;
  }
  function std(arr, m) {
    if (arr.length < 2) return 0;
    const mu = m === undefined ? mean(arr) : m;
    let s = 0;
    for (let i = 0; i < arr.length; i++) { const d = arr[i] - mu; s += d * d; }
    return Math.sqrt(s / arr.length);
  }
  function cv(arr) {
    const m = mean(arr);
    if (m <= 0) return 0;
    return std(arr, m) / m;
  }
  function countMatches(re, text) {
    if (!re) return 0;
    const flags = re.flags.includes('g') ? re.flags : re.flags + 'g';
    const r = new RegExp(re.source, flags);
    const m = text.match(r);
    return m ? m.length : 0;
  }
  function unique(arr) { return Array.from(new Set(arr)); }

  // ---------------------------------------------------------------------------
  // 文本规范化与切分
  // ---------------------------------------------------------------------------

  function normalizeInput(text) {
    return String(text == null ? '' : text)
      .replace(/^\uFEFF/, '')
      .replace(/\r\n?/g, '\n')
      .replace(/\u00A0/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  /** 去掉 Markdown 修饰，仅用于特征分析，不改变用于展示的原文。 */
  function cleanSegment(text) {
    let s = String(text || '');
    s = s.replace(/```[\s\S]*?```/g, ' ');
    s = s.replace(/`([^`]*)`/g, '$1');
    s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
    s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
    s = s.replace(/<https?:\/\/[^>]+>/gi, ' ');
    s = s.replace(/<\/?[a-zA-Z][^>]*>/g, ' ');
    s = s.replace(/^\s{0,3}#{1,6}\s+/gm, '');
    s = s.replace(/^\s{0,3}>\s?/gm, '');
    s = s.replace(/^\s*(?:[-*+•‣▪]|\d{1,2}[.、)]|[（(]\d{1,2}[）)]|[一二三四五六七八九十]+[、.])\s+/gm, '');
    s = s.replace(/\*\*([^*]+)\*\*/g, '$1');
    s = s.replace(/__([^_]+)__/g, '$1');
    s = s.replace(/~~([^~]+)~~/g, '$1');
    s = s.replace(/(^|[\s(（])[*_]([^*_\n]+)[*_](?=[\s)）.,，。!?！？]|$)/g, '$1$2');
    s = s.replace(/[*_`~]/g, '');
    s = s.replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
    return s;
  }

  /** 把 ``` 围栏代码块替换为等量换行，避免代码被当作正文句子 / 列表统计。 */
  function maskFencedCode(text) {
    return String(text || '').replace(/```[\s\S]*?```/g, block => block.replace(/[^\n]/g, ''));
  }

  const CJK_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/g;
  const WORD_RE = /[A-Za-z0-9]+(?:['’\-][A-Za-z0-9]+)*/g;

  function countCjk(text) {
    const m = text.match(CJK_RE);
    return m ? m.length : 0;
  }
  function countEnWords(text) {
    const m = text.match(WORD_RE);
    return m ? m.length : 0;
  }
  /** 阅读单位：1 个汉字 = 1；1 个英文单词/数字 = 1.8 */
  function unitsOf(text) {
    return countCjk(text) + countEnWords(text) * 1.8;
  }

  function splitParagraphs(rawText) {
    const text = rawText;
    const paras = [];
    let start = 0;
    for (let i = 0; i <= text.length; i++) {
      if (i === text.length || text[i] === '\n') {
        let s = start, e = i;
        while (s < e && /\s/.test(text[s])) s++;
        while (e > s && /\s/.test(text[e - 1])) e--;
        if (e > s) paras.push({ start: s, end: e, text: text.slice(s, e) });
        start = i + 1;
      }
    }
    return paras;
  }

  const CLOSERS = new Set(['”', '’', '」', '』', '）', ')', ']', '】', '》', '"', "'", '’']);
  const TERMINATORS = new Set(['。', '！', '？', '!', '?', '…']);
  const ABBREV_RE = /(?:^|[\s(（"“'‘])(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|fig|no|vol|rev|gen|sen|rep|lt|col|capt|sgt|approx|dept|est|min|max|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\.$/i;
  const DOTTED_ABBREV_RE = /(?:^|[\s(（"“'‘])(?:e\.g|i\.e|u\.s|u\.k|a\.m|p\.m|ph\.d|b\.a|m\.a|etc)\.$/i;

  function isDotBoundary(sentenceSoFar, text, i) {
    // 小数点 / 版本号 / 域名 / 省略号内部
    const prev = i > 0 ? text[i - 1] : '';
    const next = i + 1 < text.length ? text[i + 1] : '';
    if (/\d/.test(prev) && /\d/.test(next)) return false;
    if (/[A-Za-z]/.test(prev) && /[A-Za-z0-9]/.test(next)) return false; // e.g. "U.S." 中间的点由 DOTTED 处理
    if (/[A-Za-z0-9]/.test(prev) && next === '.' ) return false;
    const soFar = sentenceSoFar.trim();
    if (ABBREV_RE.test(soFar) || DOTTED_ABBREV_RE.test(soFar)) return false;
    if (/(?:^|\s)[A-Za-z]\.$/.test(soFar)) return false; // 姓名首字母 J. K.
    // 后面必须是空白、结束或收尾符号
    let j = i + 1;
    while (j < text.length && (text[j] === '.' || CLOSERS.has(text[j]))) j++;
    if (j >= text.length) return true;
    return /\s/.test(text[j]);
  }

  function splitSentencesInParagraph(pText, baseStart, paragraphIndex) {
    const out = [];
    const len = pText.length;
    let sentStart = 0;
    let i = 0;
    const push = (s, e) => {
      while (s < e && /\s/.test(pText[s])) s++;
      while (e > s && /\s/.test(pText[e - 1])) e--;
      if (e <= s) return;
      const str = pText.slice(s, e);
      out.push({
        text: str,
        start: baseStart + s,
        end: baseStart + e,
        paragraph: paragraphIndex
      });
    };
    while (i < len) {
      const ch = pText[i];
      let boundary = false;
      if (TERMINATORS.has(ch)) boundary = true;
      else if (ch === '.') boundary = isDotBoundary(pText.slice(sentStart, i + 1), pText, i);
      if (!boundary) {
        // 中文句末标点后紧跟收尾引号，即使没有空格也要切开（上面 terminators 已处理）
        i++;
        continue;
      }
      // 连续的终止符（…… / !!! / ... / 。」）
      let j = i + 1;
      while (j < len) {
        const c = pText[j];
        if (TERMINATORS.has(c) || c === '.' || c === '。') { j++; continue; }
        if (CLOSERS.has(c)) { j++; continue; }
        break;
      }
      // 英文终止符后如果直接跟字母（无空格），不切（如网址、缩写、小数）
      if (j < len && /[A-Za-z]/.test(pText[j])) {
        let k = j;
        while (k < len && CLOSERS.has(pText[k])) k++;
        if (k < len && /[A-Za-z0-9]/.test(pText[k]) && !/[。！？…]/.test(ch)) {
          i = j;
          continue;
        }
      }
      push(sentStart, j);
      sentStart = j;
      i = j;
    }
    if (sentStart < len) push(sentStart, len);
    return out;
  }

  function splitSentences(paras) {
    const out = [];
    for (let p = 0; p < paras.length; p++) {
      const list = splitSentencesInParagraph(paras[p].text, paras[p].start, p);
      for (const s of list) out.push(s);
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // 词典匹配
  // ---------------------------------------------------------------------------

  function matchLexicon(text, items) {
    const map = new Map();
    for (const item of items) {
      const flags = item.re.flags.includes('g') ? item.re.flags : item.re.flags + 'g';
      const r = new RegExp(item.re.source, flags);
      const found = text.match(r);
      if (found && found.length) {
        const key = item.label + '|' + item.cat;
        const prev = map.get(key);
        if (prev) prev.count += found.length;
        else map.set(key, { label: item.label, cat: item.cat, w: item.w, count: found.length });
      }
    }
    return Array.from(map.values());
  }

  function hitWeights(hits, cats) {
    let w = 0, n = 0;
    for (const h of hits) {
      if (cats && !cats.includes(h.cat)) continue;
      w += h.w * h.count;
      n += h.count;
    }
    return { w, n };
  }

  function topLabels(hits, k, cats) {
    return hits
      .filter(h => !cats || cats.includes(h.cat))
      .sort((a, b) => b.w * Math.min(b.count, 3) - a.w * Math.min(a.count, 3))
      .slice(0, k)
      .map(h => h.label);
  }

  // ---------------------------------------------------------------------------
  // Token log-odds 特征
  // ---------------------------------------------------------------------------

  function tokenWeightsZh() {
    return (DATA.tokenWeights && DATA.tokenWeights.zh) || {};
  }
  function tokenWeightsEn() {
    return (DATA.tokenWeights && DATA.tokenWeights.en) || {};
  }

  /**
   * 中文：对每个连续汉字片段提取 2/3/4-gram，只统计在权重表里的 token。
   * 返回 { sum, count, counts: Map(token -> count) }
   */
  function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function tokenizeZhWeighted(text, tw) {
    const weights = tw || tokenWeightsZh();
    const runs = text.match(/[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]+/g) || [];
    let sum = 0, count = 0;
    const counts = new Map();
    let hasAny = false;
    for (const k in weights) { if (hasOwn(weights, k)) { hasAny = true; break; } }
    if (!hasAny) return { sum: 0, count: 0, counts };
    for (const run of runs) {
      const L = run.length;
      for (let n = 2; n <= 4; n++) {
        if (L < n) continue;
        for (let i = 0; i + n <= L; i++) {
          const tok = run.slice(i, i + n);
          if (!hasOwn(weights, tok)) continue;
          const w = weights[tok];
          if (typeof w !== 'number' || !isFinite(w)) continue;
          sum += w;
          count++;
          counts.set(tok, (counts.get(tok) || 0) + 1);
        }
      }
    }
    return { sum, count, counts };
  }

  /** 英文 / 数字：unigram + bigram（小写），只统计权重表里的 token。 */
  function tokenizeEnWeighted(text, tw) {
    const weights = tw || tokenWeightsEn();
    const words = (String(text).toLowerCase().match(/[a-z]+(?:'[a-z]+)?/g) || []);
    let sum = 0, count = 0;
    const counts = new Map();
    let hasAny = false;
    for (const k in weights) { if (hasOwn(weights, k)) { hasAny = true; break; } }
    if (!hasAny) return { sum: 0, count: 0, counts };
    const add = (tok) => {
      if (!hasOwn(weights, tok)) return;
      const w = weights[tok];
      if (typeof w !== 'number' || !isFinite(w)) return;
      sum += w; count++;
      counts.set(tok, (counts.get(tok) || 0) + 1);
    };
    for (let i = 0; i < words.length; i++) {
      add(words[i]);
      if (i + 1 < words.length) add(words[i] + ' ' + words[i + 1]);
    }
    return { sum, count, counts };
  }

  // ---------------------------------------------------------------------------
  // 结构特征
  // ---------------------------------------------------------------------------

  const BULLET_RE = /^\s*(?:[-*+•‣▪]|\d{1,2}[.、)]|[（(]\d{1,2}[）)]|[一二三四五六七八九十]+[、.])\s+/;
  const HEADING_RE = /^\s*#{1,6}\s+\S/;
  const BOLD_LINE_RE = /^\s*\*\*[^*\n]+\*\*\s*[：:]?\s*$/;

  function structureInfo(rawText) {
    const lines = rawText.split('\n').map(s => s.trim()).filter(Boolean);
    let bullets = 0, headings = 0, boldLines = 0;
    for (const line of lines) {
      if (HEADING_RE.test(line)) headings++;
      else if (BULLET_RE.test(line)) bullets++;
      else if (BOLD_LINE_RE.test(line)) boldLines++;
    }
    const boldInline = (rawText.match(/\*\*[^*\n]+\*\*/g) || []).length
      + (rawText.match(/__[^_\n]+__/g) || []).length;
    const nonEmptyLines = Math.max(lines.length, 1);
    const rawListScore = bullets + 0.9 * headings + 0.8 * boldLines + 0.45 * Math.max(0, boldInline - boldLines);
    return {
      lineCount: lines.length,
      bulletCount: bullets,
      headingCount: headings,
      boldCount: boldInline,
      listDensity: rawListScore / nonEmptyLines
    };
  }

  // ---------------------------------------------------------------------------
  // 特征提取
  // ---------------------------------------------------------------------------

  function extractFeaturesFromClean(rawText, cleanText, sentencesRaw, paras) {
    // 语言 / 单位
    const cjkChars = countCjk(cleanText);
    let enWords = countEnWords(cleanText);
    // 英文单词数只统计含字母的词（纯数字不计入英文语言判断）
    const enOnlyWords = (cleanText.match(/[A-Za-z]+(?:['’\-][A-Za-z]+)*/g) || []).length;
    const zhUnits = cjkChars;
    const enUnits = enWords * 1.8;
    const totalLangUnits = zhUnits + enUnits;
    const zhShare = totalLangUnits > 0 ? zhUnits / totalLangUnits : 1;
    const enShare = 1 - zhShare;
    let language;
    if (totalLangUnits < 4) language = 'zh';
    else if (zhShare >= 0.72) language = 'zh';
    else if (zhShare <= 0.28) language = 'en';
    else language = 'mixed';

    // 句子 / 段落单位
    const sInfo = sentencesRaw.map(s => {
      const clean = cleanSegment(s.text);
      const u = unitsOf(clean);
      const rawTrim = s.text.trim();
      const isHeading = HEADING_RE.test(rawTrim) || BOLD_LINE_RE.test(rawTrim) ||
        (BULLET_RE.test(rawTrim) && u <= 14 && !/[。！？!?…]$/.test(rawTrim));
      return { ...s, clean, units: u, isHeading };
    });
    const contentSents = sInfo.filter(s => !s.isHeading && s.units >= 4);
    const statSents = contentSents.length >= 2 ? contentSents : sInfo.filter(s => s.units >= 2);
    const sentUnits = statSents.map(s => s.units);

    const pInfo = paras.map(p => {
      const clean = cleanSegment(p.text);
      return { ...p, clean, units: unitsOf(clean) };
    });
    const statParas = pInfo.filter(p => p.units >= 8);
    const paraUnits = (statParas.length >= 2 ? statParas : pInfo.filter(p => p.units >= 2)).map(p => p.units);

    // 词典
    const aiHits = [
      ...matchLexicon(cleanText, LEX.zh.ai).map(h => ({ ...h, lang: 'zh' })),
      ...matchLexicon(cleanText, LEX.en.ai).map(h => ({ ...h, lang: 'en' }))
    ];
    const humanHits = [
      ...matchLexicon(cleanText, LEX.zh.human).map(h => ({ ...h, lang: 'zh' })),
      ...matchLexicon(cleanText, LEX.en.human).map(h => ({ ...h, lang: 'en' }))
    ];

    const AI_CATS = ['opening', 'closing', 'connector', 'template', 'chat'];
    const zhAiW = hitWeights(aiHits.filter(h => h.lang === 'zh'), AI_CATS).w;
    const enAiW = hitWeights(aiHits.filter(h => h.lang === 'en'), AI_CATS).w;
    const zhConnW = hitWeights(aiHits.filter(h => h.lang === 'zh'), ['connector', 'closing']).w;
    const enConnW = hitWeights(aiHits.filter(h => h.lang === 'en'), ['connector', 'closing']).w;
    const zhSymW = hitWeights(aiHits.filter(h => h.lang === 'zh'), ['symmetry']).w;
    const enSymW = hitWeights(aiHits.filter(h => h.lang === 'en'), ['symmetry']).w;
    const zhHumanW = hitWeights(humanHits.filter(h => h.lang === 'zh')).w;
    const enHumanW = hitWeights(humanHits.filter(h => h.lang === 'en')).w;

    const zhDenom = Math.max(cjkChars, 25);
    const enDenom = Math.max(enOnlyWords, 10);
    const mixDensity = (zhWeight, enWeight) => (
      zhShare * (100 * zhWeight / zhDenom) + enShare * (100 * enWeight / enDenom)
    );

    const templateDensity = mixDensity(zhAiW, enAiW);
    const connectorDensity = mixDensity(zhConnW, enConnW);
    const symmetryDensity = mixDensity(zhSymW, enSymW);
    let templateDistinct = unique(aiHits.map(h => h.label)).length;

    // 高置信度 AI 规则证据（权重 ≥ 1.6 的模板/首尾/对话套话，用于与统计模型融合）
    const strongFilter = h => h.cat !== 'symmetry' && h.w >= 1.6;
    const zhStrongW = hitWeights(aiHits.filter(h => h.lang === 'zh' && strongFilter(h)), AI_CATS).w;
    const enStrongW = hitWeights(aiHits.filter(h => h.lang === 'en' && strongFilter(h)), AI_CATS).w;
    const strongTemplateDensity = mixDensity(zhStrongW, enStrongW);

    // 开头 / 结尾公式
    const sentCleans = sInfo.map(s => s.clean);
    const firstChunk = sentCleans.slice(0, 2).join(' ');
    const lastChunk = sentCleans.slice(-2).join(' ');
    const openHits = [
      ...matchLexicon(firstChunk, LEX.zh.ai.filter(i => i.cat === 'opening')),
      ...matchLexicon(firstChunk, LEX.en.ai.filter(i => i.cat === 'opening'))
    ];
    const closeHits = [
      ...matchLexicon(lastChunk, LEX.zh.ai.filter(i => i.cat === 'closing')),
      ...matchLexicon(lastChunk, LEX.en.ai.filter(i => i.cat === 'closing'))
    ];
    const openingFormula = openHits.length ? 1 : 0;
    const endingFormula = closeHits.length ? 1 : 0;

    // 句长节奏
    const sentMean = mean(sentUnits);
    const sentStd = std(sentUnits, sentMean);
    const sentenceCv = sentUnits.length >= 2 ? clamp(cv(sentUnits), 0, 2.5) : 0.55;
    const burstiness = sentUnits.length >= 2 && (sentMean + sentStd) > 0
      ? clamp((sentStd - sentMean) / (sentStd + sentMean), -1, 1)
      : 0;
    const shortCount = sentUnits.filter(u => u <= 8).length;
    const shortSentenceShare = sentUnits.length >= 3 ? shortCount / sentUnits.length : 0.18;

    // 段落节奏
    const paragraphCv = paraUnits.length >= 2 ? clamp(cv(paraUnits), 0, 2.5) : 0.55;

    // 句首重复
    let openerRepeat = 0;
    if (statSents.length >= 4) {
      const openers = statSents.map(s => {
        const c = s.clean;
        const cjk = c.match(/[\u3400-\u9FFF]/);
        if (cjk) return c.replace(/^[^\u3400-\u9FFF]+/, '').slice(0, 2);
        const w = (c.toLowerCase().match(/[a-z']+/) || [''])[0];
        return w;
      }).filter(Boolean);
      if (openers.length >= 4) {
        openerRepeat = clamp((openers.length - unique(openers).length) / (openers.length - 1), 0, 1);
      }
    }

    // 列表 / 标题 / 加粗
    const st = structureInfo(rawText);
    const listDensity = clamp(st.listDensity, 0, 3);

    // 破折号
    const emDashCount = (cleanText.match(/——|—/g) || []).length;
    const emDashDensity = 100 * emDashCount / Math.max(totalLangUnits, 30);

    // 口语人味
    const zhHumDenom = Math.max(cjkChars, 25);
    const enHumDenom = Math.max(enOnlyWords, 10);
    const colloquialDensity = zhShare * (100 * zhHumanW / zhHumDenom) + enShare * (100 * enHumanW / enHumDenom);
    let zhPersonCount = 0, enPersonCount = 0;
    {
      const r = new RegExp(LEX.zh.personRe.source, 'g');
      const m = cleanText.match(r); zhPersonCount = m ? m.length : 0;
      const r2 = new RegExp(LEX.en.personRe.source, 'gi');
      const m2 = cleanText.match(r2); enPersonCount = m2 ? m2.length : 0;
    }
    const personDensity = zhShare * (100 * zhPersonCount / zhHumDenom) + enShare * (100 * enPersonCount / enHumDenom);

    // 具体信息
    const zhSpecCount = countMatches(LEX.patterns.zh.specific, cleanText)
      + countMatches(LEX.patterns.zh.source, cleanText)
      + countMatches(LEX.patterns.zh.quote, cleanText);
    const enSpecCount = countMatches(LEX.patterns.en.specific, cleanText)
      + countMatches(LEX.patterns.en.source, cleanText)
      + countMatches(LEX.patterns.en.quote, cleanText);
    const specificityDensity = zhShare * (100 * zhSpecCount / zhHumDenom) + enShare * (100 * enSpecCount / enHumDenom);

    // 问句
    const questionCount = (cleanText.match(/[?？]/g) || []).length;
    const questionDensity = 100 * questionCount / Math.max(totalLangUnits, 30);

    // 序数词分段（首先/其次/最后；Firstly/Secondly/Finally；第一/第二/第三）
    const zhSeqCount = countMatches(/(?:首先|其次|再次|最后[，,])|第[一二三四五][，,、]|其[一二三][，,、]/g, cleanText);
    const enSeqCount = countMatches(/\b(?:firstly|secondly|thirdly|lastly|first of all|to begin with|finally)\b/gi, cleanText);
    const sequenceCount = zhSeqCount + enSeqCount;

    // 规则融合强度：只由高置信度、可解释的 AI 写作习惯构成，与统计模型概率做“证据叠加”。
    // 这样即使模型因口语化表达给出低分，明显的模板/排比/列表/破折号仍能抬高最终疑似度。
    const phraseBase = 1 - Math.exp(-strongTemplateDensity / 2.2);
    const symBase = 1 - Math.exp(-symmetryDensity / 2.2);
    const listBase = 1 - Math.exp(-clamp(st.listDensity, 0, 3) / 0.9);
    const emBase = clamp(emDashCount / 2, 0, 1);
    const seqBase = sequenceCount >= 3 ? 1 : 0;
    const uniformBase = sentUnits.length >= 4 ? clamp((0.40 - sentenceCv) / 0.18, 0, 1) : 0;
    const paraBase = pInfo.length >= 3 ? clamp((0.34 - paragraphCv) / 0.18, 0, 1) : 0;
    const openerRepBase = clamp(openerRepeat / 0.45, 0, 1);
    const rulePoints = 0.95 * phraseBase + 0.55 * symBase + 0.40 * listBase + 0.35 * emBase
      + 0.35 * seqBase + 0.30 * uniformBase + 0.22 * paraBase
      + 0.25 * endingFormula + 0.15 * openingFormula + 0.15 * openerRepBase;
    const ruleStrength = 1 - Math.exp(-1.25 * Math.max(0, rulePoints));

    // token log-odds
    const tz = tokenizeZhWeighted(cleanText);
    const te = tokenizeEnWeighted(cleanText);
    const tokenKnown = tz.count + te.count;
    const tokenSum = tz.sum + te.sum;
    const tokenConst = (DATA.tokenNorm && DATA.tokenNorm.const) || 6;
    const tokenScore = tokenSum / Math.sqrt(tokenKnown + tokenConst);

    const features = {
      templateDensity,
      templateDistinct,
      connectorDensity,
      symmetryDensity,
      sentenceCv,
      burstiness,
      shortSentenceShare,
      paragraphCv,
      openerRepeat,
      listDensity,
      emDashDensity,
      openingFormula,
      endingFormula,
      colloquialDensity,
      personDensity,
      specificityDensity,
      questionDensity,
      tokenScore
    };

    const meta = {
      cjkChars, enWords, enOnlyWords, zhUnits, enUnits, totalLangUnits, zhShare, enShare, language,
      statSents, contentSents, sInfo, pInfo, statParas,
      aiHits, humanHits, openHits, closeHits,
      zhAiW, enAiW, zhConnW, enConnW, zhSymW, enSymW, zhHumanW, enHumanW,
      strongTemplateDensity, sequenceCount, ruleStrength,
      emDashCount, zhSpecCount, enSpecCount, questionCount,
      zhPersonCount, enPersonCount, shortCount, st,
      tz, te, tokenKnown, tokenSum
    };

    return { features, meta };
  }

  /**
   * 对一段文本提取原始特征（不做模型打分）。
   * 返回的 features 可用于校准训练。
   */
  function extractFeatures(text) {
    const raw = normalizeInput(text);
    const structText = maskFencedCode(raw);
    const paras = splitParagraphs(structText);
    const sentences = splitSentences(paras);
    const cleanText = cleanSegment(raw);
    const result = extractFeaturesFromClean(structText, cleanText, sentences, paras);
    return { ...result, rawText: raw, cleanText, sentences, paragraphs: paras };
  }

  // ---------------------------------------------------------------------------
  // 模型打分
  // ---------------------------------------------------------------------------

  function featureVector(f) {
    return [
      log1p(f.templateDensity),
      log1p(Math.min(f.templateDistinct, 20)),
      log1p(f.connectorDensity),
      log1p(f.symmetryDensity),
      clamp(f.sentenceCv, 0, 2),
      clamp(f.shortSentenceShare, 0, 1),
      clamp(f.paragraphCv, 0, 2.5),
      clamp(f.openerRepeat, 0, 1),
      log1p(f.listDensity),
      f.endingFormula ? 1 : 0,
      log1p(f.colloquialDensity),
      log1p(f.specificityDensity),
      log1p(f.questionDensity)
    ];
  }

  function modelProb(model, vec) {
    if (!model || !model.coef) return 0.5;
    const mean = model.mean || [];
    const scale = model.scale || [];
    let z = (model.intercept || 0);
    for (let i = 0; i < model.coef.length; i++) {
      const sc = scale[i] || 1;
      z += model.coef[i] * ((vec[i] - (mean[i] || 0)) / sc);
    }
    // 温度缩放（可选，用于校准）
    const temp = model.temperature || 1;
    return sigmoid(z / temp);
  }

  /** 支持按语言设置阈值：DATA.thresholds = { zh:{high,medium}, en:{high,medium} } 或 { high, medium } */
  function thresholdsFor(lang) {
    const t = DATA.thresholds || {};
    if (typeof t.high === 'number') return { high: t.high, medium: t.medium === undefined ? 30 : t.medium };
    if (t.zh && t.en) {
      if (lang === 'en') return t.en;
      if (lang === 'zh') return t.zh;
      return {
        high: Math.round((t.zh.high + t.en.high) / 2),
        medium: Math.round((t.zh.medium + t.en.medium) / 2)
      };
    }
    return { high: 72, medium: 50 };
  }

  function buildDimensions(f, meta) {
    const d = {};
    // 1) 模板化表达
    d.template = 100 * (1 - Math.exp(-0.22 * f.templateDensity - 0.10 * Math.min(f.templateDistinct, 16)));
    // 2) 句长均匀度
    const nStat = meta.statSents.length;
    const baseUniform = sigmoid((0.46 - f.sentenceCv) * 7);
    const shrink = clamp((nStat - 1) / 4, 0, 1);
    d.uniformity = 100 * (0.5 + (baseUniform - 0.5) * shrink);
    // 3) 结构工整度
    const sym = 1 - Math.exp(-0.45 * f.symmetryDensity);
    const list = 1 - Math.exp(-0.35 * f.listDensity);
    const paraUniform = meta.pInfo.length >= 2 ? clamp((0.55 - f.paragraphCv) * 2.2, 0, 1) : 0.18;
    const zStruct = 1.10 * sym + 0.80 * list + 0.75 * f.endingFormula + 0.60 * f.openingFormula
      + 0.70 * paraUniform + 0.80 * f.openerRepeat;
    d.structure = 100 * (1 - Math.exp(-0.55 * zStruct));
    // 4) 用词可预测性（仅作分项参考，不进入总分模型）
    const tokenScale = (DATA.dimensionCalibration && typeof DATA.dimensionCalibration.tokenScale === 'number') ? DATA.dimensionCalibration.tokenScale : 0.95;
    const tokenShift = (DATA.dimensionCalibration && typeof DATA.dimensionCalibration.tokenShift === 'number') ? DATA.dimensionCalibration.tokenShift : -0.65;
    d.token = 100 * sigmoid(tokenScale * f.tokenScore + tokenShift);
    // 5) 人味缺乏
    const humanSignal = 0.9 * log1p(f.colloquialDensity) + 0.45 * log1p(f.personDensity) + 0.25 * log1p(f.questionDensity);
    d.humanLack = 100 * (1 - sigmoid(1.15 * (humanSignal - 0.55)));
    // 6) 空泛程度
    d.vague = 100 * (1 - sigmoid(0.55 * (f.specificityDensity - 1.2)));

    return [
      {
        key: 'template', label: '模板化表达',
        value: Math.round(clamp(d.template, 0, 100)),
        hint: '套话、过渡词、公式化开头结尾的密度',
        detail: `模板表达加权密度 ${round(f.templateDensity, 2)} / 百字，命中 ${Math.min(f.templateDistinct, 99)} 类`
      },
      {
        key: 'uniformity', label: '句长均匀度',
        value: Math.round(clamp(d.uniformity, 0, 100)),
        hint: 'AI 句子往往长短更整齐，缺少自然起伏',
        detail: `${nStat} 句有效句，长度变异系数 ${round(f.sentenceCv, 2)}`
      },
      {
        key: 'structure', label: '结构工整度',
        value: Math.round(clamp(d.structure, 0, 100)),
        hint: '序数词、排比、列表、总结段等模板结构',
        detail: `对称句式密度 ${round(f.symmetryDensity, 2)}，列表/标题密度 ${round(f.listDensity, 2)}`
      },
      {
        key: 'token', label: '用词可预测性',
        value: Math.round(clamp(d.token, 0, 100)),
        hint: '用词与 AI 高频搭配的接近程度',
        detail: `词例 log-odds 得分 ${round(f.tokenScore, 2)}（正数偏 AI，负数偏人类）`
      },
      {
        key: 'humanLack', label: '人味缺乏',
        value: Math.round(clamp(d.humanLack, 0, 100)),
        hint: '口语、人称、问句等“人味信号”越少，分数越高',
        detail: `口语密度 ${round(f.colloquialDensity, 2)}，人称密度 ${round(f.personDensity, 2)}`
      },
      {
        key: 'vague', label: '空泛程度',
        value: Math.round(clamp(d.vague, 0, 100)),
        hint: '缺少数字、时间、引用、来源等具体信息',
        detail: `具体信息密度 ${round(f.specificityDensity, 2)}（数字/引用/来源）`
      }
    ];
  }

  function fmtLabels(labels) {
    return labels.slice(0, 4).map(s => '「' + s + '」').join('');
  }

  function buildEvidence(f, meta, dims, pAdj) {
    const dim = {};
    for (const d of dims) dim[d.key] = d.value;

    const ai = [];
    const human = [];

    const aiNonSym = meta.aiHits
      .filter(h => h.cat !== 'symmetry')
      .sort((a, b) => b.w * Math.min(b.count, 3) - a.w * Math.min(a.count, 3));
    const aiCount = meta.aiHits.reduce((s, h) => s + h.count, 0);
    const aiLabels = topLabels(meta.aiHits.filter(h => h.cat !== 'symmetry'), 4);

    if (aiCount > 0) {
      ai.push({
        type: 'ai', tag: '模板化表达',
        text: `命中 ${aiCount} 处 AI 常见表达，如 ${fmtLabels(aiLabels)}`,
        strength: clamp(0.35 + dim.template / 180, 0, 1)
      });
    }

    if (meta.openHits.length || meta.closeHits.length) {
      const parts = [];
      if (meta.openHits.length) parts.push(`开头「${meta.openHits[0].label}」`);
      if (meta.closeHits.length) parts.push(`结尾「${meta.closeHits[0].label}」`);
      ai.push({
        type: 'ai', tag: '公式化首尾',
        text: `${parts.join('，')}，是典型的模板化起承转合`,
        strength: 0.62 + (meta.openHits.length && meta.closeHits.length ? 0.12 : 0)
      });
    }

    const nSent = meta.statSents.length;
    const sentenceVaried = nSent >= 4 && f.sentenceCv >= 0.58;
    if (nSent >= 4 && f.sentenceCv < 0.42) {
      ai.push({
        type: 'ai', tag: '句长节奏',
        text: `${nSent} 个有效句的长度变异系数仅 ${round(f.sentenceCv, 2)}，长短句过于均匀`,
        strength: clamp(0.52 + (0.42 - f.sentenceCv) * 1.4, 0, 0.95)
      });
    }

    if (dim.structure >= 52) {
      const details = [];
      const symCount = meta.aiHits.filter(h => h.cat === 'symmetry').reduce((s, h) => s + h.count, 0);
      if (symCount > 0) details.push(`对称/递进句式 ${symCount} 处`);
      if (meta.sequenceCount >= 3) details.push('用序数词分段（首先/其次/最后 或 Firstly/Secondly/Finally）');
      if (f.listDensity >= 0.35) details.push('列表或加粗小标题偏多');
      if (f.openingFormula || f.endingFormula) details.push('首尾公式化');
      if (meta.pInfo.length >= 3 && f.paragraphCv < 0.35) details.push('各段长度接近');
      if (f.openerRepeat >= 0.3) details.push('多句开头重复');
      if (details.length) {
        ai.push({
          type: 'ai', tag: '结构工整',
          text: `结构高度模板化：${details.join('，')}`,
          strength: clamp(dim.structure / 110, 0.45, 0.95)
        });
      }
    }

    if (meta.emDashCount >= 2 && f.emDashDensity >= 1.0) {
      ai.push({
        type: 'ai', tag: '标点习惯',
        text: `出现 ${meta.emDashCount} 处破折号（每百字 ${round(f.emDashDensity, 1)} 处），是 AI 写作的常见标点偏好`,
        strength: clamp(0.36 + f.emDashDensity / 12, 0, 0.8)
      });
    }

    if (f.tokenScore > 0.45 && aiCount === 0) {
      ai.push({
        type: 'ai', tag: '用词倾向',
        text: `措辞与 AI 高频搭配较接近（用词可预测性 ${dim.token}%）`,
        strength: clamp(0.4 + f.tokenScore / 5, 0, 0.85)
      });
    }

    if (dim.humanLack >= 66 && meta.totalLangUnits >= 100) {
      ai.push({
        type: 'ai', tag: '人味信号少',
        text: '几乎没有口语词、人称或对话感，行文过于“干净”（正式文体也可能如此）',
        strength: 0.42
      });
    }

    if (dim.vague >= 66 && meta.totalLangUnits >= 100) {
      ai.push({
        type: 'ai', tag: '信息偏抽象',
        text: '缺少具体数字、时间、引用或来源，内容偏抽象',
        strength: 0.42
      });
    }

    // ---- 人类写作线索 ----
    const humanTop = meta.humanHits.slice().sort((a, b) => b.w * Math.min(b.count, 3) - a.w * Math.min(a.count, 3));
    const humanCount = meta.humanHits.reduce((s, h) => s + h.count, 0);
    if (humanCount > 0) {
      human.push({
        type: 'human', tag: '口语与人味',
        text: `出现 ${humanCount} 处口语化/个人化表达，如 ${fmtLabels(topLabels(meta.humanHits, 3))}`,
        strength: clamp(0.45 + log1p(f.colloquialDensity) / 5, 0, 0.95)
      });
    }

    const specCount = meta.zhSpecCount + meta.enSpecCount;
    if (specCount >= 2) {
      human.push({
        type: 'human', tag: '具体信息',
        text: `包含 ${specCount} 处数字、时间、引用或来源等具体信息`,
        strength: clamp(0.4 + specCount / 25, 0, 0.9)
      });
    }

    if (sentenceVaried) {
      human.push({
        type: 'human', tag: '句长节奏',
        text: `句子长短错落（变异系数 ${round(f.sentenceCv, 2)}），节奏更接近真人写作`,
        strength: clamp(0.5 + (f.sentenceCv - 0.58), 0, 0.9)
      });
    }

    if (meta.questionCount >= 2) {
      human.push({
        type: 'human', tag: '对话感',
        text: `使用 ${meta.questionCount} 个问句/问号，带有追问或对话感`,
        strength: clamp(0.38 + meta.questionCount * 0.06, 0, 0.8)
      });
    }

    if (nSent >= 4 && f.shortSentenceShare >= 0.25) {
      human.push({
        type: 'human', tag: '节奏变化',
        text: `短句占比 ${Math.round(f.shortSentenceShare * 100)}%，更像人类随手写下的节奏`,
        strength: clamp(0.36 + f.shortSentenceShare, 0, 0.8)
      });
    }

    if (f.tokenScore < -0.25 && humanCount === 0) {
      human.push({
        type: 'human', tag: '用词自然',
        text: '用词中包含较多人类日常表达，AI 高频搭配较少',
        strength: clamp(0.4 + Math.abs(f.tokenScore) / 5, 0, 0.85)
      });
    }

    ai.sort((a, b) => b.strength - a.strength);
    human.sort((a, b) => b.strength - a.strength);

    let evidence;
    if (pAdj >= 0.65) evidence = [...ai.slice(0, 3), ...human.slice(0, 1)];
    else if (pAdj >= 0.3) evidence = [...ai.slice(0, 2), ...human.slice(0, 2)];
    else evidence = [...human.slice(0, 2), ...ai.slice(0, 2)];
    // 最少 2 条，最多 4 条
    const rest = [...ai.slice(3), ...human.slice(2)];
    for (const r of rest) { if (evidence.length >= 2) break; evidence.push(r); }
    if (!evidence.length) {
      evidence.push({
        type: 'human', tag: '信号不足',
        text: '文本过短或特征不明显，未发现稳定的 AI/人类写作线索',
        strength: 0.2
      });
    }
    return evidence.slice(0, 4);
  }

  function buildSegments(meta, pAdj) {
    const docScore = pAdj * 100;
    const docLogit = Math.log(clamp(pAdj, 0.02, 0.98) / (1 - clamp(pAdj, 0.02, 0.98)));
    const thresholds = thresholdsFor(meta.language);
    const tokenConst = (DATA.tokenSegmentNorm && DATA.tokenSegmentNorm.const) || 4;
    const out = [];
    const all = meta.sInfo;

    for (let i = 0; i < all.length; i++) {
      const s = all[i];
      if (s.isHeading || s.units < 2) {
        const sc = Math.round(clamp(docScore * 0.9 + 3, 5, 95));
        out.push({
          index: i, paragraph: s.paragraph, text: s.text, start: s.start, end: s.end,
          score: sc, level: sc >= thresholds.high ? 'high' : sc >= thresholds.medium ? 'medium' : 'low',
          reasons: ['标题/短行，按全文水平估计'], isHeading: true, units: s.units
        });
        continue;
      }

      const az = matchLexicon(s.clean, LEX.zh.ai).map(h => ({ ...h, lang: 'zh' }));
      const ae = matchLexicon(s.clean, LEX.en.ai).map(h => ({ ...h, lang: 'en' }));
      const hz = matchLexicon(s.clean, LEX.zh.human).map(h => ({ ...h, lang: 'zh' }));
      const he = matchLexicon(s.clean, LEX.en.human).map(h => ({ ...h, lang: 'en' }));
      const ai = [...az, ...ae];
      const hu = [...hz, ...he];
      const aiW = ai.reduce((sum, h) => sum + h.w * h.count, 0);
      const huW = hu.reduce((sum, h) => sum + h.w * h.count, 0);
      const tz = tokenizeZhWeighted(s.clean);
      const te = tokenizeEnWeighted(s.clean);
      const tKnown = tz.count + te.count;
      const localToken = (tz.sum + te.sum) / Math.sqrt(tKnown + tokenConst);

      const local = 0.55 * aiW + 0.60 * localToken - 0.55 * huW + 0.15;
      const segLogit = 0.55 * docLogit + 0.75 * local;
      let segScore = 100 * sigmoid(segLogit);
      // 很短的句子向全文分数收缩
      const shrink = clamp(s.units / 12, 0.35, 1);
      segScore = docScore + (segScore - docScore) * shrink;
      const sc = Math.round(clamp(segScore, 2, 98));

      const reasons = [];
      const aiTop = topLabels(ai, 2);
      if (aiTop.length) reasons.push('命中：' + aiTop.join('、'));
      else if (localToken > 0.45) reasons.push('用词偏 AI 高频搭配');
      const hTop = topLabels(hu, 1);
      if (hTop.length) reasons.push('人味：' + hTop[0]);
      else if (localToken < -0.3) reasons.push('用词偏人类日常表达');
      if (huW > 0 && localToken < -0.2 && reasons.length < 2) reasons.push('含口语/个人化表达');
      if (s.units <= 8) reasons.push('短句');

      out.push({
        index: i, paragraph: s.paragraph, text: s.text, start: s.start, end: s.end,
        score: sc, level: sc >= thresholds.high ? 'high' : sc >= thresholds.medium ? 'medium' : 'low',
        reasons: reasons.slice(0, 2), isHeading: false, units: s.units
      });
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // 主入口
  // ---------------------------------------------------------------------------

  function analyze(text, opts) {
    const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    const raw = normalizeInput(text);
    if (!raw) {
      return {
        ok: false, engine: 'local', version: ENGINE_VERSION,
        error: 'EMPTY_TEXT', message: '请先粘贴或输入一段文字。'
      };
    }
    const structText = maskFencedCode(raw);
    const paras = splitParagraphs(structText);
    const sentences = splitSentences(paras);
    const cleanText = cleanSegment(raw);
    const { features, meta } = extractFeaturesFromClean(structText, cleanText, sentences, paras);

    const vec = featureVector(features);
    const pZh = modelProb(DATA.models && DATA.models.zh, vec);
    const pEn = modelProb(DATA.models && DATA.models.en, vec);
    let pModel;
    if (meta.language === 'zh') pModel = pZh;
    else if (meta.language === 'en') pModel = pEn;
    else pModel = meta.zhShare * pZh + meta.enShare * pEn;

    // 规则证据与统计模型融合：1 - (1 - pModel)(1 - w * ruleStrength)
    // 高置信度的模板/排比/列表/破折号等线索可以独立抬高疑似度，避免被口语化表达“抵消”。
    const ruleWeight = (DATA.ruleFusion && typeof DATA.ruleFusion.weight === 'number') ? DATA.ruleFusion.weight : 0.85;
    const pRaw = 1 - (1 - clamp(pModel, 0, 1)) * (1 - clamp(ruleWeight * meta.ruleStrength, 0, 0.95));

    // 短文可靠性收缩
    const relCfg = DATA.reliability || { fullUnits: 220, min: 0.2, floor: 0.3 };
    const totalUnits = meta.totalLangUnits;
    const reliability = clamp(totalUnits / (relCfg.fullUnits || 220), relCfg.min || 0.2, 1);
    const shrinkFactor = (relCfg.floor === undefined ? 0.3 : relCfg.floor) + (1 - (relCfg.floor === undefined ? 0.3 : relCfg.floor)) * reliability;
    const pAdj = 0.5 + (pRaw - 0.5) * shrinkFactor;
    const score = Math.round(clamp(pAdj * 100, 1, 99));

    const thresholds = thresholdsFor(meta.language);
    const level = score >= thresholds.high ? 'high' : score >= thresholds.medium ? 'medium' : 'low';
    const copy = LEVEL_COPY[level];
    const margin = Math.round(clamp(5 + (1 - reliability) * 16 + pAdj * (1 - pAdj) * 12, 5, 28));
    const band = {
      low: Math.max(1, score - margin),
      high: Math.min(99, score + margin)
    };

    let note = null;
    if (totalUnits < 70) note = '文本很短，结果波动会比较大；建议输入 200 字以上再判断。';
    else if (totalUnits < 160) note = '文本偏短，结论仅供参考；补充更多内容会更稳定。';

    // 语言文案
    const langMap = { zh: '中文', en: 'English', mixed: '中英混合' };
    const dims = buildDimensions(features, meta).map(d => ({ ...d, value: Math.round(clamp(d.value, 0, 100)) }));
    const evidence = buildEvidence(features, meta, dims, pAdj);
    const segments = buildSegments(meta, pAdj);

    const nonWsChars = raw.replace(/\s/g, '').length;
    const readingMinutes = Math.max(0.1, (meta.cjkChars / 400 + meta.enWords / 220));
    const stats = {
      chars: nonWsChars,
      cjkChars: meta.cjkChars,
      enWords: meta.enWords,
      units: Math.round(totalUnits),
      sentences: meta.contentSents.length || meta.sInfo.length,
      paragraphs: paras.length,
      readingMinutes: Math.round(readingMinutes * 10) / 10
    };

    const t1 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    const elapsedMs = Math.max(0, Math.round(t1 - t0));

    return {
      ok: true,
      engine: 'local',
      engineLabel: '本地引擎',
      version: ENGINE_VERSION,
      score,
      rawScore: Math.round(pRaw * 100),
      adjustedProbability: round(pAdj, 4),
      rawProbability: round(pRaw, 4),
      band,
      level,
      levelLabel: copy.label,
      verdict: copy.verdict,
      summary: copy.summary,
      tone: copy.tone,
      language: meta.language,
      languageLabel: langMap[meta.language],
      reliability: Math.round(reliability * 100),
      isReliable: totalUnits >= 200,
      note,
      stats,
      dimensions: dims,
      evidence,
      segments,
      elapsedMs,
      features: { ...features, strongTemplateDensity: meta.strongTemplateDensity, sequenceCount: meta.sequenceCount, ruleStrength: meta.ruleStrength },
      modelInfo: {
        version: DATA.version || 'uncalibrated',
        zhProbability: round(pZh, 4),
        enProbability: round(pEn, 4),
        blendedModelProbability: round(pModel, 4),
        ruleStrength: round(meta.ruleStrength, 4),
        fusedProbability: round(pRaw, 4),
        zhShare: round(meta.zhShare, 3)
      },
      disclaimer: '本地引擎基于可解释的语言特征与统计模型，给出的是“与 AI 写作习惯的相似度”，不是权威判定，也不能作为作弊或学术不端的唯一证据。'
    };
  }

  /** 供校准脚本使用：提取特征 + 模型向量。 */
  function featureRow(text) {
    const ex = extractFeatures(text);
    return {
      features: ex.features,
      vector: featureVector(ex.features),
      language: ex.meta.language,
      units: ex.meta.totalLangUnits,
      zhShare: ex.meta.zhShare
    };
  }

  return {
    ENGINE_VERSION,
    FEATURE_NAMES,
    LEVEL_COPY,
    analyze,
    extractFeatures,
    featureRow,
    featureVector,
    modelProb,
    // 工具函数（测试 / 校准用）
    _internals: {
      normalizeInput, cleanSegment, splitParagraphs, splitSentences, unitsOf,
      matchLexicon, tokenizeZhWeighted, tokenizeEnWeighted, structureInfo,
      sigmoid, clamp, log1p
    }
  };
});
