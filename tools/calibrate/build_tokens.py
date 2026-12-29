# -*- coding: utf-8 -*-
"""
从 HC3 同题对照回答中提取文体 token 权重表（训练集中 source 以 hc3_ 开头的样本）。

设计目标：只捕捉“文体差异”，不把话题词（医疗/金融/餐厅）当成 AI 特征。
  - 中文：2-4 gram；要求至少覆盖 4/6 个 HC3 中文来源；按来源加权计算 log-odds。
  - 英文：仅允许功能词 / 话语标记 / 常见评价词及由其组成的 bigram（白名单），
          避免 healthcare、medications 这类话题名词混入。

输出：%AIRATE_WORK%/data/tokens.json
用法：
    python tools/calibrate/build_tokens.py
"""
import json
import math
import os
import re
from collections import Counter, defaultdict
from pathlib import Path

WORK = Path(os.environ.get("AIRATE_WORK", Path(os.environ.get("TEMP", ".")) / "airate-work"))
DATA = WORK / "data"
OUT = DATA / "tokens.json"

CJK_RUN = re.compile(r"[\u4e00-\u9fff]+")
EN_WORD = re.compile(r"[a-z]+(?:'[a-z]+)?")

EN_ALLOW = set("""
a an the this that these those it its it's i me my mine you your yours we us our ours they them their
he him his she her one ones someone something anything everything nothing everyone people person thing things
way ways time times day days year years lot lots bit kind sort more most less least many much few several
some any all both each every other another same different various certain important essential crucial vital
key significant common possible likely potential specific general overall effective useful helpful clear
simple complex difficult easy necessary available based related compared due able better best good great bad
worse new old first second third finally lastly next also too only even still already always never often
sometimes usually generally typically probably maybe perhaps actually basically literally simply clearly
obviously importantly notably interestingly however therefore thus hence moreover furthermore additionally
consequently nevertheless nonetheless instead rather although though while whereas because since as if unless
whether or and but yet for nor than then when where why how what which who whom whose about into through
during before after between among against without within according regarding including such not no yes so
very really just get got make makes made take takes give gives provide provides help helps keep use using
used try trying seem seems feel feels think know want mean means say says tell ask look looking find work
works need needs let can could will would shall should may might must do does did have has had be been being
am is are was were don't doesn't didn't isn't aren't wasn't weren't won't wouldn't can't couldn't shouldn't
haven't hasn't hadn't i'm i've i'd i'll you're you've you'd you'll we're we've we'd we'll they're they've
they'd they'll that's there's let's he's she's ain't gonna wanna gotta okay ok
""".split())


# 中文只保留“话语标记 / 功能词 / 泛化动词”的子串，避免把医生、金融、手机等话题词当成 AI 特征。
ZH_ALLOW_PHRASES = """
此外 另外 同时 与此同时 首先 其次 再次 最后 总之 总的来说 综上 综上所述 由此可见 因此 然而 但是 不过
而且 并且 或者 以及 包括 例如 比如 其他 其中 一些 这些 这种 这个 那些 许多 很多 各种 不同 相关 有关
方面 问题 情况 过程 方式 方法 影响 作用 意义 重要 关键 必要 需要 应该 应当 必须 能够 可以 可能 可能会
可以考虑 可以尝试 建议 建议您 建议你 如果 如果您 如果你 如果您的 帮助 可以帮助 有助于 帮助您 更好地
寻求 寻求帮助 寻求专业 专业 通常 一般 一般来说 往往 大多 多数 主要 重要的是 值得注意的是 需要注意的是
提供 提供帮助 提供支持 保持 进行 具有 存在 出现 发展 提高 提升 改善 促进 推动 加强 确保 避免 减少
增加 选择 考虑 尝试 根据 通过 关于 对于 由于 为了 以便 从而 进而 及其 您 你 我们 我的 我 大家 自己
就是 其实 现在 目前 平时 怎么 什么 那个 还是 只是 当然 确实 真的 感觉 觉得 知道 看到 发现 结果 出来
起来 下来 一下 一点 有点 比较 挺好 太好 很好 不好 不错 好吃 喜欢 推荐 试试 没有 不会 不能 不要 不是
希望 感谢 请问 当然可以 以下是 希望这些 对您有所帮助 对你有所帮助 随时 告诉 还有其他 疑问 回答 咨询
"""


def _build_zh_allow():
    allow = set()
    for phrase in ZH_ALLOW_PHRASES.split():
        for n in (2, 3, 4):
            for i in range(0, len(phrase) - n + 1):
                allow.add(phrase[i:i + n])
    return allow


ZH_ALLOW = _build_zh_allow()


def zh_tokens(text):
    toks = set()
    for run in CJK_RUN.findall(text):
        L = len(run)
        for n in (2, 3, 4):
            for i in range(0, L - n + 1):
                tok = run[i:i + n]
                if tok in ZH_ALLOW:
                    toks.add(tok)
    return toks


def en_tokens(text):
    words = EN_WORD.findall(text.lower())
    toks = set(w for w in words if w in EN_ALLOW)
    for i in range(len(words) - 1):
        if words[i] in EN_ALLOW and words[i + 1] in EN_ALLOW:
            toks.add(words[i] + " " + words[i + 1])
    return toks


def build_zh(rows, top_k=550, alpha=10.0):
    hc3 = [r for r in rows if r["lang"] == "zh" and r["source"].startswith("hc3_")]
    srcs = sorted(set(r["source"] for r in hc3))
    df = {0: defaultdict(Counter), 1: defaultdict(Counter)}
    nd = {0: Counter(), 1: Counter()}
    for r in hc3:
        y = int(r["label"]); s = r["source"]; nd[y][s] += 1
        for t in zh_tokens(r["text"]):
            df[y][s][t] += 1
    vocab = set().union(*[set(df[y][s]) for y in (0, 1) for s in srcs])
    out = []
    for t in vocab:
        cov = sum(1 for s in srcs if df[1][s][t] + df[0][s][t] >= 2)
        if cov < 3:
            continue
        a_tot = sum(df[1][s][t] for s in srcs)
        h_tot = sum(df[0][s][t] for s in srcs)
        if a_tot + h_tot < 24:
            continue
        los, ws = [], []
        for s in srcs:
            a, h = df[1][s][t], df[0][s][t]
            pa = (a + alpha) / (nd[1][s] + 2 * alpha)
            ph = (h + alpha) / (nd[0][s] + 2 * alpha)
            los.append(math.log(pa / (1 - pa)) - math.log(ph / (1 - ph)))
            ws.append((a + h) ** 0.5)
        lo = sum(l * w for l, w in zip(los, ws)) / sum(ws)
        lo *= min(1.0, (a_tot + h_tot) / 40.0)
        if abs(lo) < 0.08:
            continue
        out.append((t, lo, a_tot, h_tot, cov))
    out.sort(key=lambda x: -abs(x[1]))
    pos = [x for x in out if x[1] > 0][: int(top_k * 0.72)]
    neg = [x for x in out if x[1] < 0][: int(top_k * 0.4)]
    chosen = sorted(pos + neg, key=lambda x: -abs(x[1]))[:top_k]
    return chosen, srcs, len(out)


def build_en(rows, top_k=600, alpha=10.0):
    hc3 = [r for r in rows if r["lang"] == "en" and r["source"].startswith("hc3_")]
    srcs = sorted(set(r["source"] for r in hc3))
    df = {0: defaultdict(Counter), 1: defaultdict(Counter)}
    nd = {0: Counter(), 1: Counter()}
    for r in hc3:
        y = int(r["label"]); s = r["source"]; nd[y][s] += 1
        for t in en_tokens(r["text"]):
            df[y][s][t] += 1
    vocab = set().union(*[set(df[y][s]) for y in (0, 1) for s in srcs])
    out = []
    for t in vocab:
        a_tot = sum(df[1][s][t] for s in srcs)
        h_tot = sum(df[0][s][t] for s in srcs)
        if a_tot + h_tot < 20:
            continue
        # 至少 2 个来源出现
        cov = sum(1 for s in srcs if df[1][s][t] + df[0][s][t] >= 2)
        if cov < 2:
            continue
        los, ws = [], []
        for s in srcs:
            a, h = df[1][s][t], df[0][s][t]
            pa = (a + alpha) / (nd[1][s] + 2 * alpha)
            ph = (h + alpha) / (nd[0][s] + 2 * alpha)
            los.append(math.log(pa / (1 - pa)) - math.log(ph / (1 - ph)))
            ws.append((a + h) ** 0.5)
        lo = sum(l * w for l, w in zip(los, ws)) / sum(ws)
        lo *= min(1.0, (a_tot + h_tot) / 30.0)
        if abs(lo) < 0.06:
            continue
        out.append((t, lo, a_tot, h_tot, cov))
    out.sort(key=lambda x: -abs(x[1]))
    pos = [x for x in out if x[1] > 0][: int(top_k * 0.7)]
    neg = [x for x in out if x[1] < 0][: int(top_k * 0.4)]
    chosen = sorted(pos + neg, key=lambda x: -abs(x[1]))[:top_k]
    return chosen, srcs, len(out)


def main():
    rows = [json.loads(l) for l in open(DATA / "train.jsonl", encoding="utf-8") if l.strip()]
    out, report = {}, {}
    for lang, fn in (("zh", build_zh), ("en", build_en)):
        chosen, srcs, n_cand = fn(rows)
        table = {t: round(lo, 3) for t, lo, a, h, cov in chosen}
        out[lang] = table
        report[lang] = {
            "sources": srcs, "candidates": n_cand, "chosen": len(table),
            "pos": sum(1 for v in table.values() if v > 0), "neg": sum(1 for v in table.values() if v < 0),
            "top_pos": [(t, round(lo, 2), a, h) for t, lo, a, h, _ in [x for x in chosen if x[1] > 0][:50]],
            "top_neg": [(t, round(lo, 2), a, h) for t, lo, a, h, _ in [x for x in chosen if x[1] < 0][:35]],
        }
        print(f"== {lang}: chosen={len(table)} pos={report[lang]['pos']} neg={report[lang]['neg']} candidates={n_cand}")
        print("  +", report[lang]["top_pos"][:14])
        print("  -", report[lang]["top_neg"][:10])
    json.dump(out, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    json.dump(report, open(DATA / "tokens_report.json", "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    print("written", OUT, OUT.stat().st_size)


if __name__ == "__main__":
    main()
