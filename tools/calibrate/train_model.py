# -*- coding: utf-8 -*-
"""
训练文镜本地引擎的逻辑回归模型，并导出 assets/model-data.js。

用法（在 ai-rate-detector 目录下）：
    set AIRATE_WORK=...\airate-work
    python tools/calibrate/train_model.py

输入：%AIRATE_WORK%/data/features_*.json（由 extract_all.mjs 生成）、tokens.json
输出：assets/model-data.js、%AIRATE_WORK%/data/model_report.json
"""
import json
import math
import os
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
PROJECT = HERE.parents[1]
WORK = Path(os.environ.get("AIRATE_WORK", Path(os.environ.get("TEMP", ".")) / "airate-work"))
DATA = WORK / "data"

FEATURE_NAMES = [
    'templateDensity', 'templateDistinct', 'connectorDensity', 'symmetryDensity',
    'sentenceCv', 'shortSentenceShare', 'paragraphCv', 'openerRepeat', 'listDensity',
    'endingFormula', 'colloquialDensity', 'specificityDensity', 'questionDensity'
]
# 先验方向：+1 表示越高越像 AI，-1 表示越高越像人类。训练时做符号约束，
# 保证模型单调、可解释，也降低在分布外数据上“符号反转”的风险。
EXPECTED_SIGNS = [+1, +1, +1, +1, -1, -1, -1, +1, +1, +1, -1, -1, -1]
LAMBDAS = [2.0, 6.0, 12.0, 24.0, 48.0, 96.0]
REL_CFG = {"fullUnits": 220.0, "min": 0.2, "floor": 0.3}
# 分语言阈值：综合验证集 TPR 与 OOD 真人语料误报率后确定
THRESHOLDS = {"zh": {"high": 75, "medium": 50}, "en": {"high": 80, "medium": 52}}
THRESHOLDS_DEFAULT = {"high": 72, "medium": 50}


# ---------------------------------------------------------------------------
# 评测工具
# ---------------------------------------------------------------------------
def sigmoid(x):
    return 1.0 / (1.0 + np.exp(-np.clip(x, -50, 50)))


def auc_score(y, s):
    y = np.asarray(y)
    s = np.asarray(s, dtype=float)
    pos = s[y == 1]
    neg = s[y == 0]
    if len(pos) == 0 or len(neg) == 0:
        return float('nan')
    # rank-based AUC（处理并列）
    order = np.argsort(s, kind='mergesort')
    ranks = np.empty(len(s), dtype=float)
    sorted_s = s[order]
    i = 0
    while i < len(s):
        j = i
        while j + 1 < len(s) and sorted_s[j + 1] == sorted_s[i]:
            j += 1
        avg_rank = (i + j) / 2.0 + 1.0
        ranks[order[i:j + 1]] = avg_rank
        i = j + 1
    sum_pos = ranks[y == 1].sum()
    return float((sum_pos - len(pos) * (len(pos) + 1) / 2.0) / (len(pos) * len(neg)))


def metrics(y, p, units=None, label="", thr=None):
    thr = thr or THRESHOLDS_DEFAULT
    y = np.asarray(y)
    p = np.asarray(p, dtype=float)
    if units is not None and len(units) == len(p):
        rel = np.clip(np.asarray(units) / REL_CFG["fullUnits"], REL_CFG["min"], 1.0)
        padj = 0.5 + (p - 0.5) * (REL_CFG["floor"] + (1 - REL_CFG["floor"]) * rel)
    else:
        padj = p
    score = np.clip(padj * 100.0, 1, 99)
    out = {
        "label": label, "n": int(len(y)), "pos": int((y == 1).sum()), "neg": int((y == 0).sum()),
        "auc": round(auc_score(y, padj), 4),
        "acc@50": round(float(((padj >= 0.5) == y).mean()), 4),
        "high_rate_pos": round(float((score[y == 1] >= thr["high"]).mean()), 4) if (y == 1).any() else None,
        "high_rate_neg": round(float((score[y == 0] >= thr["high"]).mean()), 4) if (y == 0).any() else None,
        "med_or_high_neg": round(float((score[y == 0] >= thr["medium"]).mean()), 4) if (y == 0).any() else None,
        "mean_pos": round(float(score[y == 1].mean()), 1) if (y == 1).any() else None,
        "mean_neg": round(float(score[y == 0].mean()), 1) if (y == 0).any() else None,
        "median_pos": round(float(np.median(score[y == 1])), 1) if (y == 1).any() else None,
        "median_neg": round(float(np.median(score[y == 0])), 1) if (y == 0).any() else None,
    }
    if (y == 1).any() and (y == 0).any():
        # TPR at FPR<=5% （用 padj 连续分数）
        neg_scores = np.sort(padj[y == 0])[::-1]
        k = int(math.floor(0.05 * len(neg_scores)))
        thr = neg_scores[k] if k < len(neg_scores) else -1.0
        out["tpr@fpr<=5%"] = round(float((padj[y == 1] > thr).mean()), 4)
        # FPR at TPR>=90%
        pos_scores = np.sort(padj[y == 1])
        need = int(math.ceil(0.90 * len(pos_scores))) - 1
        thr90 = pos_scores[min(max(need, 0), len(pos_scores) - 1)]
        out["fpr@tpr>=90%"] = round(float((padj[y == 0] >= thr90).mean()), 4)
        # 分位数
        out["neg_p50_p90_p95"] = [round(float(x), 1) for x in np.percentile(score[y == 0], [50, 90, 95])]
        out["pos_p10_p50_p90"] = [round(float(x), 1) for x in np.percentile(score[y == 1], [10, 50, 90])]
    return out


def load_features(name):
    p = DATA / f"features_{name}.json"
    if not p.exists():
        return None
    rows = json.loads(p.read_text(encoding="utf-8"))
    return rows


def rows_to_arrays(rows, lang=None):
    if lang:
        rows = [r for r in rows if r["lang"] == lang]
    X = np.array([r["vector"] for r in rows], dtype=float)
    y = np.array([r["label"] for r in rows], dtype=float)
    units = np.array([r["units"] for r in rows], dtype=float)
    return X, y, units, rows


# ---------------------------------------------------------------------------
# 逻辑回归
# ---------------------------------------------------------------------------
def _fit_irls(Xb, y, sample_weight, lam, active):
    """在给定 active 特征列上做带 L2 的 Newton-Raphson（bias 列不惩罚）。"""
    idx = [0] + [i + 1 for i in active]
    Xa = Xb[:, idx]
    th = np.zeros(len(idx))
    reg = np.eye(len(idx)) * lam
    reg[0, 0] = 0.0
    for _ in range(40):
        p = sigmoid(Xa @ th)
        w = sample_weight * p * (1 - p) + 1e-9
        grad = Xa.T @ (sample_weight * (p - y)) + reg @ th
        H = (Xa * w[:, None]).T @ Xa + reg + np.eye(len(idx)) * 1e-7
        step = np.linalg.solve(H, grad)
        th -= step
        if np.max(np.abs(step)) < 1e-8:
            break
    full = np.zeros(Xb.shape[1])
    full[idx] = th
    return full


def fit_logreg(X, y, sample_weight, lam, signs=None):
    """带可选符号约束的逻辑回归：先无约束拟合，把符号相反的系数置零后重拟合，直至稳定。"""
    n, d = X.shape
    Xb = np.hstack([np.ones((n, 1)), X])
    if signs is None:
        return _fit_irls(Xb, y, sample_weight, lam, list(range(d)))
    active = set(range(d))
    while True:
        theta = _fit_irls(Xb, y, sample_weight, lam, sorted(active))
        bad = [i for i in active if signs[i] * theta[i + 1] < -1e-7]
        if not bad:
            return theta
        active -= set(bad)


def standardize(X, mean=None, scale=None):
    if mean is None:
        mean = X.mean(axis=0)
    if scale is None:
        scale = X.std(axis=0)
        scale = np.where(scale < 1e-8, 1.0, scale)
    return (X - mean) / scale, mean, scale


def class_balance_weights(y):
    n = len(y)
    n1 = max((y == 1).sum(), 1)
    n0 = max((y == 0).sum(), 1)
    w = np.where(y == 1, n / (2.0 * n1), n / (2.0 * n0))
    return w


def split_internal(rows, frac=0.1):
    # 用 id 的稳定 hash 划分内部验证集（不依赖随机状态）
    import hashlib
    tr, va = [], []
    for r in rows:
        h = int(hashlib.md5(str(r["id"]).encode()).hexdigest()[:8], 16) / 0xFFFFFFFF
        (va if h < frac else tr).append(r)
    return tr, va


def train_language(lang, splits, lam_grid=LAMBDAS, verbose=True):
    rows = splits["train"]
    tr_rows, va_rows = split_internal(rows, 0.1)
    Xtr_raw, ytr, utr, _ = rows_to_arrays(tr_rows)
    Xva_raw, yva, uva, _ = rows_to_arrays(va_rows)
    mean = Xtr_raw.mean(axis=0)
    scale = Xtr_raw.std(axis=0)
    scale = np.where(scale < 1e-8, 1.0, scale)
    Xtr = (Xtr_raw - mean) / scale
    Xva = (Xva_raw - mean) / scale
    wtr = class_balance_weights(ytr)
    best = None
    table = []
    for lam in lam_grid:
        theta = fit_logreg(Xtr, ytr, wtr, lam, EXPECTED_SIGNS)
        pva = sigmoid(np.hstack([np.ones((len(Xva), 1)), Xva]) @ theta)
        a = auc_score(yva, pva)
        # 也看外部验证集（不用于选择 lambda 的主依据，只记录）
        table.append((lam, a))
        if best is None or a > best[1]:
            best = (lam, a, theta.copy())
    lam = best[0]
    if verbose:
        print(f"  [{lang}] internal val AUC by lambda:", ", ".join(f"{l}:{a:.4f}" for l, a in table), "-> choose", lam)

    # 用全部训练数据重训
    Xall_raw, yall, uall, _ = rows_to_arrays(rows)
    mean = Xall_raw.mean(axis=0)
    scale = Xall_raw.std(axis=0)
    scale = np.where(scale < 1e-8, 1.0, scale)
    Xall = (Xall_raw - mean) / scale
    wall = class_balance_weights(yall)
    theta = fit_logreg(Xall, yall, wall, lam, EXPECTED_SIGNS)
    model = {
        "mean": [round(float(v), 6) for v in mean],
        "scale": [round(float(v), 6) for v in scale],
        "coef": [round(float(v), 6) for v in theta[1:]],
        "intercept": round(float(theta[0]), 6),
        "temperature": 1.0,
        "lambda": lam,
    }
    return model


def predict(model, X):
    mean = np.array(model["mean"]); scale = np.array(model["scale"])
    z = ((X - mean) / scale) @ np.array(model["coef"]) + model["intercept"]
    return sigmoid(z / model.get("temperature", 1.0))


def evaluate_all(models, splits, verbose=True):
    report = {}
    for lang in ("zh", "en"):
        model = models[lang]
        thr = THRESHOLDS[lang]
        report[lang] = {}
        for name, rows in splits.items():
            if name == "train" or not rows:
                continue
            sub = [r for r in rows if r["lang"] == lang]
            if len(sub) < 20:
                continue
            X, y, units, _ = rows_to_arrays(sub)
            if len(set(y.tolist())) < 2:
                # 纯人类或纯 AI 集
                p = predict(model, X)
                rel = np.clip(units / REL_CFG["fullUnits"], REL_CFG["min"], 1.0)
                padj = 0.5 + (p - 0.5) * (REL_CFG["floor"] + (1 - REL_CFG["floor"]) * rel)
                score = np.clip(padj * 100, 1, 99)
                m = {"label": name, "n": int(len(sub)), "mean": round(float(score.mean()), 1),
                     "median": round(float(np.median(score)), 1),
                     "p90": round(float(np.percentile(score, 90)), 1),
                     "p95": round(float(np.percentile(score, 95)), 1),
                     "ge_high": round(float((score >= thr["high"]).mean()), 4),
                     "ge_medium": round(float((score >= thr["medium"]).mean()), 4)}
            else:
                p = predict(model, X)
                m = metrics(y, p, units, name, thr)
            report[lang][name] = m
            if verbose:
                print(f"  [{lang}] {name}: " + json.dumps(m, ensure_ascii=False))
    return report


def export_js(models, tokens, report, out_path, meta=None):
    meta = meta or {}
    data = {
        "version": meta.get("version", "1.0.0"),
        "trainedAt": meta.get("trainedAt"),
        "features": FEATURE_NAMES,
        "models": {
            "zh": {k: models["zh"][k] for k in ("mean", "scale", "coef", "intercept", "temperature", "lambda")},
            "en": {k: models["en"][k] for k in ("mean", "scale", "coef", "intercept", "temperature", "lambda")},
        },
        "thresholds": THRESHOLDS,
        "reliability": REL_CFG,
        "tokenWeights": tokens,
        "tokenNorm": {"const": 6},
        "tokenSegmentNorm": {"const": 4},
        "dimensionCalibration": meta.get("dimensionCalibration", {"tokenScale": 0.95, "tokenShift": -0.65}),
        "ruleFusion": {"weight": 0.85},
    }
    js = (
        "/*\n"
        " * 文镜 · 模型参数（自动生成，请勿手改）\n"
        " * 生成脚本：tools/calibrate/train_model.py\n"
        " * 模型：18 维可解释特征 + L2 逻辑回归；token 权重来自 HC3 同题对照的文体 log-odds。\n"
        " * 数据来源：HC3（Hello-SimpleAI）、HC3-Chinese、NLPCC-2025 Task 1 / DetectRL-ZH、本地真人语料。\n"
        " */\n"
        "(function (root, factory) {\n"
        "  const data = factory();\n"
        "  if (typeof module === 'object' && module.exports) module.exports = data;\n"
        "  else root.WenJingModelData = data;\n"
        "})(typeof globalThis !== 'undefined' ? globalThis : this, function () {\n"
        "  'use strict';\n"
        "  return " + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n"
        "});\n"
    )
    Path(out_path).write_text(js, encoding="utf-8")
    return data


def main():
    names = ["train", "val_modern", "test_hc3", "test_nlpcc", "test_human_ood", "test_synth"]
    splits = {}
    for n in names:
        r = load_features(n)
        if r is not None:
            splits[n] = r
    tokens = json.loads((DATA / "tokens.json").read_text(encoding="utf-8"))

    print("== training")
    models = {}
    for lang in ("zh", "en"):
        rows = [r for r in splits["train"] if r["lang"] == lang]
        print(f"[{lang}] train rows={len(rows)} (human={sum(1 for r in rows if r['label']==0)}, ai={sum(1 for r in rows if r['label']==1)})")
        models[lang] = train_language(lang, {"train": rows})

    for lang in ("zh", "en"):
        print(f"[{lang}] coefficients:")
        for name, m, s, c in zip(FEATURE_NAMES, models[lang]["mean"], models[lang]["scale"], models[lang]["coef"]):
            print(f"    {name:22s} coef={c:+.4f}  mean={m:.4f}  scale={s:.4f}")

    print("== evaluation (reliability-adjusted scores)")
    report = evaluate_all(models, splits)

    out_js = PROJECT / "assets" / "model-data.js"
    from datetime import datetime, timezone
    meta = {"version": "1.0.0", "trainedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}
    export_js(models, tokens, report, out_js, meta)
    (DATA / "model_report.json").write_text(json.dumps({"report": report, "models": models, "meta": meta}, ensure_ascii=False, indent=2), encoding="utf-8")
    print("exported", out_js, out_js.stat().st_size)


if __name__ == "__main__":
    main()
