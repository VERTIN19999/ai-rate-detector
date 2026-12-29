# -*- coding: utf-8 -*-
"""
构建校准 / 评测数据集。

用法（在 ai-rate-detector 目录下）：
    set AIRATE_WORK=...\airate-work
    python tools/calibrate/build_dataset.py

输入（需自行下载，默认放在 %AIRATE_WORK%/datasets）：
  - HC3-Chinese: Hello-SimpleAI/HC3-Chinese all.jsonl
  - HC3:         Hello-SimpleAI/HC3 all.jsonl
  - NLPCC-2025 Task 1 (DetectRL-ZH): train.json / dev.json / test_with_label.json
  - 本地真人语料: <workspace>/data/zhihu-archive、<workspace>/data/zhihu

输出：%AIRATE_WORK%/data/*.jsonl
  train.jsonl / val_modern.jsonl / test_nlpcc.jsonl / test_hc3.jsonl / test_human_ood.jsonl
"""
import glob
import hashlib
import json
import os
import random
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
PROJECT = HERE.parents[1]
WORKSPACE = PROJECT.parent
WORK = Path(os.environ.get("AIRATE_WORK", Path(os.environ.get("TEMP", ".")) / "airate-work"))
DATASETS = Path(os.environ.get("AIRATE_DATASETS", WORK / "datasets"))
OUT = WORK / "data"
OUT.mkdir(parents=True, exist_ok=True)
SEED = 42


def sha_id(*parts):
    return hashlib.sha1("||".join(map(str, parts)).encode("utf-8")).hexdigest()[:16]


def clean_markdown(text):
    text = re.sub(r"\r\n?", "\n", text or "")
    text = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"```[\s\S]*?```", " ", text)
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"^\s{0,3}#{1,6}\s*", "", text, flags=re.M)
    text = re.sub(r"^\s*>\s?", "", text, flags=re.M)
    text = re.sub(r"[*_`~]+", "", text)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def strip_frontmatter(md):
    if md.startswith("---"):
        m = re.match(r"^---\s*\n.*?\n---\s*\n", md, flags=re.S)
        if m:
            return md[m.end():]
    return md


def readable_zh(text):
    return len(re.findall(r"[\u4e00-\u9fff]", text or ""))


def chunk_text(text, min_len=350, max_len=900, max_chunks=2):
    """把长文按段落/句子边界切成近似等长的块。"""
    text = text.strip()
    if len(text) <= max_len:
        return [text] if len(text) >= min_len else []
    parts = []
    buf = ""
    for para in re.split(r"\n{2,}|\n", text):
        para = para.strip()
        if not para:
            continue
        if buf and len(buf) + len(para) + 1 > max_len:
            parts.append(buf.strip())
            buf = para
        else:
            buf = (buf + "\n" + para).strip()
        if len(parts) >= max_chunks:
            break
    if buf and len(parts) < max_chunks:
        parts.append(buf.strip())
    return [p for p in parts if len(p) >= min_len][:max_chunks]


# ---------------------------------------------------------------------------
# 1. HC3
# ---------------------------------------------------------------------------
def load_hc3_pairs(path, is_zh):
    pairs = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            d = json.loads(line)
            q = d.get("question") or ""
            src = d.get("source") or "unknown"
            for hi, h in enumerate(d.get("human_answers") or []):
                for ai, a in enumerate(d.get("chatgpt_answers") or []):
                    if not h or not a:
                        continue
                    h = clean_markdown(h)
                    a = clean_markdown(a)
                    if is_zh:
                        if readable_zh(h) < 90 or readable_zh(a) < 120:
                            continue
                    else:
                        if len(h.split()) < 45 or len(a.split()) < 80:
                            continue
                    pairs.append({"question": q[:120], "source": src, "human": h, "ai": a,
                                  "pair_id": sha_id("hc3", d.get("id", ""), src, q, hi, ai)})
    return pairs


def sample_hc3(pairs, n_train, n_test, seed):
    rng = random.Random(seed)
    by_src = defaultdict(list)
    for p in pairs:
        by_src[p["source"]].append(p)
    for v in by_src.values():
        rng.shuffle(v)
    # 按来源轮询抽样，保证来源多样
    srcs = sorted(by_src.keys())
    train, test = [], []
    # 先从最大来源补足，同时每个来源至少抽取一些
    test_target = n_test
    idx = 0
    while len(test) < test_target and any(by_src[s] for s in srcs):
        s = srcs[idx % len(srcs)]
        if by_src[s]:
            test.append(by_src[s].pop())
        idx += 1
    idx = 0
    while len(train) < n_train and any(by_src[s] for s in srcs):
        s = srcs[idx % len(srcs)]
        if by_src[s]:
            train.append(by_src[s].pop())
        idx += 1
    return train, test


def hc3_docs(pairs, lang, tag):
    docs = []
    for p in pairs:
        docs.append({"id": sha_id("hc3doc", p["pair_id"], "human"), "lang": lang, "label": 0,
                     "source": f"hc3_{tag}_{p['source']}", "group": p["pair_id"], "text": p["human"]})
        docs.append({"id": sha_id("hc3doc", p["pair_id"], "ai"), "lang": lang, "label": 1,
                     "source": f"hc3_{tag}_{p['source']}", "group": p["pair_id"], "text": p["ai"]})
    return docs


# ---------------------------------------------------------------------------
# 2. NLPCC-2025 Task 1 (DetectRL-ZH)
# ---------------------------------------------------------------------------
def load_nlpcc_train(path):
    data = json.load(open(path, encoding="utf-8"))
    rng = random.Random(SEED + 1)
    buckets = defaultdict(list)
    for x in data:
        text = (x.get("text") or "").strip()
        if len(text) < 50:
            continue
        buckets[(x.get("source"), x.get("model"))].append(x)
    out = []
    # human: 每个 source 抽样 1,200；AI: 每个 source × model 抽样 400
    for (src, model), arr in sorted(buckets.items()):
        rng.shuffle(arr)
        n = 1200 if model == "human" else 400
        for x in arr[:n]:
            out.append({"id": sha_id("nlpcc_tr", x.get("source"), x.get("model"), x.get("text")),
                        "lang": "zh", "label": 0 if model == "human" else 1,
                        "source": f"nlpcc_{src}_{model}", "group": "", "text": x["text"].strip()})
    return out


def load_nlpcc_eval(path, source_name):
    data = json.load(open(path, encoding="utf-8"))
    out = []
    for i, x in enumerate(data):
        text = (x.get("text") or "").strip()
        if not text:
            continue
        out.append({"id": sha_id(source_name, x.get("id", i), text), "lang": "zh",
                    "label": int(x["label"]), "source": source_name,
                    "group": str(x.get("id", i)), "text": text})
    return out


# ---------------------------------------------------------------------------
# 3. 本地真人语料
# ---------------------------------------------------------------------------
def load_archive_docs(limit_pool=2700):
    files = sorted(glob.glob(str(WORKSPACE / "data" / "zhihu-archive" / "text" / "*" / "*.md")))
    rng = random.Random(SEED + 2)
    rng.shuffle(files)
    docs = []
    for f in files:
        if len(docs) >= limit_pool:
            break
        raw = open(f, encoding="utf-8", errors="ignore").read()
        body = clean_markdown(strip_frontmatter(raw))
        if readable_zh(body) < 150:
            continue
        chunks = chunk_text(body, 350, 900, 1)
        if chunks:
            docs.append({"group": "archive:" + Path(f).stem, "text": chunks[0], "author": "zhihu-archive"})
    return docs


def load_creator_docs(limit_pool=1900):
    rng = random.Random(SEED + 3)
    docs = []
    for d in sorted(glob.glob(str(WORKSPACE / "data" / "zhihu" / "*"))):
        if not os.path.isdir(d):
            continue
        author = os.path.basename(d)
        arr = []
        for fn in ("answers.json", "articles.json"):
            p = os.path.join(d, fn)
            if not os.path.exists(p):
                continue
            try:
                data = json.load(open(p, encoding="utf-8"))
            except Exception:
                continue
            if isinstance(data, dict):
                data = [data]
            if isinstance(data, list):
                for x in data:
                    if isinstance(x, dict) and x.get("content_text"):
                        arr.append(x["content_text"])
        rng.shuffle(arr)
        per = 520 if author in ("maqianzu", "zhangbeihai", "xuerunban") else 80
        for t in arr[:per]:
            t = clean_markdown(t)
            if readable_zh(t) < 45:
                continue
            for ch in chunk_text(t, 50, 850, 1):
                docs.append({"group": f"creator:{author}", "text": ch, "author": author})
    rng.shuffle(docs)
    return docs[:limit_pool]


def split_human_docs(docs, n_train, n_test, seed, source_prefix):
    rng = random.Random(seed)
    rng.shuffle(docs)
    train, test = [], []
    for d in docs[:n_train]:
        train.append({"id": sha_id(source_prefix, "tr", d["text"], d["group"]), "lang": "zh", "label": 0,
                      "source": f"{source_prefix}_train", "group": d["group"], "text": d["text"]})
    for d in docs[n_train:n_train + n_test]:
        test.append({"id": sha_id(source_prefix, "te", d["text"], d["group"]), "lang": "zh", "label": 0,
                     "source": f"{source_prefix}_holdout", "group": d["group"], "text": d["text"]})
    return train, test


def main():
    all_train, val_modern, test_hc3, test_human = [], [], [], []
    counts = Counter()

    # ---- HC3 Chinese ----
    p_zh = DATASETS / "hc3" / "zh.jsonl"
    if p_zh.exists():
        pairs = load_hc3_pairs(p_zh, is_zh=True)
        tr, te = sample_hc3(pairs, 1400, 500, SEED)
        all_train += hc3_docs(tr, "zh", "hc3zh")
        test_hc3 += hc3_docs(te, "zh", "hc3zh")
        counts["hc3_zh_pairs"] = (len(tr), len(te), len(pairs))
    else:
        print("MISSING", p_zh)

    # ---- HC3 English ----
    p_en = DATASETS / "hc3" / "all.jsonl"
    if p_en.exists():
        pairs = load_hc3_pairs(p_en, is_zh=False)
        tr, te = sample_hc3(pairs, 2000, 600, SEED + 5)
        all_train += hc3_docs(tr, "en", "hc3en")
        test_hc3 += hc3_docs(te, "en", "hc3en")
        counts["hc3_en_pairs"] = (len(tr), len(te), len(pairs))
    else:
        print("MISSING", p_en)

    # ---- NLPCC-2025 ----
    p_tr = DATASETS / "nlpcc_train.json"
    if p_tr.exists():
        d = load_nlpcc_train(p_tr)
        all_train += d
        counts["nlpcc_train"] = len(d)
    else:
        print("MISSING", p_tr)
    p_dev = DATASETS / "nlpcc_dev.json"
    if p_dev.exists():
        d = load_nlpcc_eval(p_dev, "nlpcc_dev")
        val_modern += d
        counts["nlpcc_dev"] = len(d)
    p_te = DATASETS / "nlpcc_test_labeled.json"
    if p_te.exists():
        d = load_nlpcc_eval(p_te, "nlpcc_test")
        counts["nlpcc_test"] = len(d)
        with open(OUT / "test_nlpcc.jsonl", "w", encoding="utf-8") as f:
            for x in d:
                f.write(json.dumps(x, ensure_ascii=False) + "\n")
    else:
        print("NOTE: nlpcc_test_labeled.json not found, skip test_nlpcc")

    # ---- 本地真人语料 ----
    archive = load_archive_docs()
    creators = load_creator_docs()
    tr_a, te_a = split_human_docs(archive, 1100, 550, SEED + 10, "zhihu_archive")
    tr_c, te_c = split_human_docs(creators, 430, 217, SEED + 11, "zhihu_creators")
    all_train += tr_a + tr_c
    test_human += te_a + te_c
    counts["human_archive_docs"] = (len(tr_a), len(te_a))
    counts["human_creators_docs"] = (len(tr_c), len(te_c))

    # ---- 写出 ----
    def dump(name, rows):
        with open(OUT / name, "w", encoding="utf-8") as f:
            for x in rows:
                f.write(json.dumps(x, ensure_ascii=False) + "\n")

    # 追加现代风格补充训练样本（extra_train_samples.json，与 manual_samples.json 评测集互不重叠）
    extra_train = HERE / "extra_train_samples.json"
    if extra_train.exists():
        for x in json.loads(extra_train.read_text(encoding="utf-8")):
            all_train.append({
                "id": x["id"], "lang": x["lang"], "label": int(x["label"]),
                "source": x.get("source", "extra"), "group": x.get("genre", ""), "text": x["text"]
            })

    dump("train.jsonl", all_train)
    dump("val_modern.jsonl", val_modern)
    dump("test_hc3.jsonl", test_hc3)
    dump("test_human_ood.jsonl", test_human)

    stats = Counter()
    for split, rows in [("train", all_train), ("val_modern", val_modern), ("test_hc3", test_hc3), ("test_human_ood", test_human)]:
        c = Counter((r["lang"], r["label"]) for r in rows)
        print(f"{split}: total={len(rows)} " + ", ".join(f"{k[0]}/{'AI' if k[1] else 'human'}={v}" for k, v in sorted(c.items())))
    print("source counts:", dict(counts))


if __name__ == "__main__":
    main()
