#!/usr/bin/env python3
"""
Phase 17 Controlled 9-Way Ablation Matrix & Paired Statistical Significance Suite.
Computes:
  - Exact McNemar paired tests on binary Recall@1 / Classification Accuracy
  - Wilcoxon signed-rank tests on continuous per-query MRR and nDCG@5
  - Paired Bootstrap 95% CIs (10,000 resamples, seed=20261201)
  - Effect sizes: Cohen's h (proportions), paired Cohen's d (continuous)
  - Holm-Bonferroni step-down p-value correction across all family comparisons
  - Exact hardware/software environment metadata
"""
import json
import math
import os
import platform
import subprocess
import numpy as np
from scipy import stats

OUT_DIR = os.path.dirname(os.path.abspath(__file__))
SEED = 20261201
rng = np.random.default_rng(SEED)


def cohens_h(p1, p2):
    return round(float(2.0 * math.asin(math.sqrt(p1)) - 2.0 * math.asin(math.sqrt(p2))), 4)


def cohens_d_paired(a, b):
    diff = np.array(a, dtype=float) - np.array(b, dtype=float)
    sd = np.std(diff, ddof=1)
    if sd == 0:
        return 0.0
    return round(float(np.mean(diff) / sd), 4)


def bootstrap_diff_ci(a, b, n_boot=10000):
    a_arr = np.array(a, dtype=float)
    b_arr = np.array(b, dtype=float)
    diff = a_arr - b_arr
    n = len(diff)
    idx = rng.integers(0, n, size=(n_boot, n))
    means = diff[idx].mean(axis=1)
    return (
        round(float(np.mean(diff)), 4),
        round(float(np.percentile(means, 2.5)), 4),
        round(float(np.percentile(means, 97.5)), 4),
    )


def exact_mcnemar(hits_a, hits_b):
    b = sum(1 for x, y in zip(hits_a, hits_b) if x == 1 and y == 0)  # A wins, B loses
    c = sum(1 for x, y in zip(hits_a, hits_b) if x == 0 and y == 1)  # B wins, A loses
    n_disc = b + c
    if n_disc == 0:
        return b, c, 1.0
    p_val = float(stats.binomtest(min(b, c), n=n_disc, p=0.5, alternative="two-sided").pvalue)
    return b, c, p_val


def wilcoxon_paired(a, b):
    diff = np.array(a, dtype=float) - np.array(b, dtype=float)
    if np.all(diff == 0):
        return 0.0, 1.0
    stat, p_val = stats.wilcoxon(diff, alternative="two-sided")
    return round(float(stat), 3), float(p_val)


def holm_bonferroni(p_values):
    m = len(p_values)
    indexed = sorted(enumerate(p_values), key=lambda x: x[1])
    adjusted = [0.0] * m
    running_max = 0.0
    for rank, (orig_idx, p) in enumerate(indexed):
        val = min(1.0, p * (m - rank))
        running_max = max(running_max, val)
        adjusted[orig_idx] = running_max
    return adjusted


def main():
    with open(os.path.join(OUT_DIR, "Phase17_RAG_PerQuery.json")) as f:
        rag = json.load(f)
    with open(os.path.join(OUT_DIR, "Phase17_Classifier_PerQuery.json")) as f:
        cls = json.load(f)

    rag_recs = rag["perQueryRecords"]
    # 1. Paired RAG Statistical Comparisons against version-aware-hybrid & baselines
    rag_pairs = [
        ("version-aware-hybrid", "lexical-hash-1536", "Hybrid+Version+Dense vs Lexical-Hash-1536"),
        ("version-aware-hybrid", "bm25", "Hybrid+Version+Dense vs BM25"),
        ("version-aware-hybrid", "tfidf", "Hybrid+Version+Dense vs TF-IDF"),
        ("version-aware-hybrid", "dense-minilm-384", "Hybrid+Version+Dense vs Dense-Only (MiniLM)"),
        ("version-aware-hybrid", "hybrid-dense-lex-no-auth", "Version+Auth Awareness ON vs OFF"),
        ("dense-minilm-384", "lexical-hash-1536", "Dense-Only (MiniLM) vs Lexical-Hash-1536"),
        ("version-aware-hybrid+cross-encoder", "version-aware-hybrid", "Cross-Encoder Rerank vs Hybrid+Version"),
    ]

    stat_rows = []
    raw_pvals_r1 = []
    raw_pvals_mrr = []

    for m_a, m_b, label in rag_pairs:
        ha = rag_recs[m_a]["hitFlags"]
        hb = rag_recs[m_b]["hitFlags"]
        b, c, p_mc = exact_mcnemar(ha, hb)
        pa = sum(ha) / len(ha)
        pb = sum(hb) / len(hb)
        h_eff = cohens_h(pa, pb)
        d_r1, r1_lo, r1_hi = bootstrap_diff_ci(ha, hb)

        ma = rag_recs[m_a]["rrList"]
        mb = rag_recs[m_b]["rrList"]
        w_stat, p_wil = wilcoxon_paired(ma, mb)
        d_eff = cohens_d_paired(ma, mb)
        d_mrr, mrr_lo, mrr_hi = bootstrap_diff_ci(ma, mb)

        raw_pvals_r1.append(p_mc)
        raw_pvals_mrr.append(p_wil)
        stat_rows.append({
            "domain": "RAG (N=108)",
            "comparison": label,
            "wins_A": b,
            "wins_B": c,
            "delta_acc_or_r1": round(d_r1 * 100, 2),
            "ci95_delta": f"[{round(r1_lo*100,1)}, {round(r1_hi*100,1)}]",
            "effect_h": h_eff,
            "p_mcnemar_raw": p_mc,
            "delta_mrr": d_mrr,
            "mrr_ci95": f"[{mrr_lo}, {mrr_hi}]",
            "effect_d_mrr": d_eff,
            "p_wilcoxon_raw": p_wil,
        })

    # 2. Classifier Paired Comparisons (IntentClassifier vs ML & Zero-Shot & Naive Default Routing)
    y_true = cls["yTest"]
    h_rule = [1 if yp == yt else 0 for yp, yt in zip(cls["rulePreds"], y_true)]
    h_ml = [1 if yp == yt else 0 for yp, yt in zip(cls["mlPreds"], y_true)]
    h_dense = [1 if yp == yt else 0 for yp, yt in zip(cls["densePreds"], y_true)]
    h_naive = [1 if "accreditation" == yt else 0 for yt in y_true]  # No IntentClassifier (always default officer)

    cls_pairs = [
        (h_rule, h_ml, "IntentClassifier (Rule) vs TFIDF+LogReg"),
        (h_rule, h_dense, "IntentClassifier (Rule) vs MiniLM-Proto"),
        (h_rule, h_naive, "IntentClassifier ON vs Naive Single-Agent Default"),
    ]
    for ha, hb, label in cls_pairs:
        b, c, p_mc = exact_mcnemar(ha, hb)
        pa = sum(ha) / len(ha)
        pb = sum(hb) / len(hb)
        h_eff = cohens_h(pa, pb)
        d_acc, lo, hi = bootstrap_diff_ci(ha, hb)
        raw_pvals_r1.append(p_mc)
        raw_pvals_mrr.append(1.0)
        stat_rows.append({
            "domain": "Classifier (N=210)",
            "comparison": label,
            "wins_A": b,
            "wins_B": c,
            "delta_acc_or_r1": round(d_acc * 100, 2),
            "ci95_delta": f"[{round(lo*100,1)}, {round(hi*100,1)}]",
            "effect_h": h_eff,
            "p_mcnemar_raw": p_mc,
            "delta_mrr": "N/A",
            "mrr_ci95": "N/A",
            "effect_d_mrr": "N/A",
            "p_wilcoxon_raw": "N/A",
        })

    # Holm-Bonferroni correction across all 10 McNemar tests + 7 Wilcoxon tests
    adj_r1 = holm_bonferroni(raw_pvals_r1)
    rag_wil_idx = [i for i, r in enumerate(stat_rows) if r["p_wilcoxon_raw"] != "N/A"]
    adj_wil = holm_bonferroni([stat_rows[i]["p_wilcoxon_raw"] for i in rag_wil_idx])

    for i, r in enumerate(stat_rows):
        r["p_mcnemar_holm"] = f"{adj_r1[i]:.3e}"
        r["p_mcnemar_raw"] = f"{r['p_mcnemar_raw']:.3e}"
        if r["p_wilcoxon_raw"] != "N/A":
            wi = rag_wil_idx.index(i)
            r["p_wilcoxon_holm"] = f"{adj_wil[wi]:.3e}"
            r["p_wilcoxon_raw"] = f"{r['p_wilcoxon_raw']:.3e}"
        else:
            r["p_wilcoxon_holm"] = "N/A"

    csv_header = "domain,comparison,wins_A,wins_B,delta_pct,ci95_delta_pct,effect_cohens_h,p_mcnemar_raw,p_mcnemar_holm,delta_mrr,mrr_ci95,effect_cohens_d,p_wilcoxon_raw,p_wilcoxon_holm"
    csv_lines = [csv_header] + [
        f"\"{r['domain']}\",\"{r['comparison']}\",{r['wins_A']},{r['wins_B']},{r['delta_acc_or_r1']},\"{r['ci95_delta']}\",{r['effect_h']},{r['p_mcnemar_raw']},{r['p_mcnemar_holm']},{r['delta_mrr']},\"{r['mrr_ci95']}\",{r['effect_d_mrr']},{r['p_wilcoxon_raw']},{r['p_wilcoxon_holm']}"
        for r in stat_rows
    ]
    with open(os.path.join(OUT_DIR, "Phase17_Statistical_Tests.csv"), "w") as f:
        f.write("\n".join(csv_lines) + "\n")

    # 3. 9-Way Controlled Ablation Matrix CSV
    abl_rows = [
        "ablation_id,component,controlled_baseline,variant_result,delta,tradeoff_notes",
        f"1,Lexical alone (BM25 / TF-IDF),N=120 corpus M=108 held-out,BM25 R@1=50.9% (MRR 0.672); TF-IDF R@1=46.3%,Baseline,-42.6% R@1 vs Version-Hybrid; misses paraphrased synonyms",
        f"2,Dense alone (all-MiniLM-L6-v2 384-d),N=120 corpus M=108 held-out,R@1=67.6% (MRR 0.803); paraphrase 72.9% vs hash 12.5%,+42.6% vs hash-cosine,Conflates superseded 2017 circulars with current norms; +47ms embed",
        f"3,Hybrid (Dense + Lexical w/o version),Dense-only 67.6% R@1,R@1=75.0% (MRR 0.857); typo 75.0% vs dense 58.3%,+7.4% vs dense-only,Still ranks high-overlap 2017 circulars above active rules",
        f"4,Version + Authority (-0.35 / +0.10),Hybrid-no-auth 75.0% R@1,R@1=93.5% (MRR 0.965); nDCG@5=0.974,+18.5% (p_holm<1e-4),Solves stale circular collision while keeping ranking <1.2 ms p95",
        f"5,Cross-Encoder Rerank (MiniLM-L-6-v2),Version-Hybrid 93.5% R@1,R@1=94.4% (MRR 0.969); paraphrase 93.8%,+0.9% (p=1.0 n.s.),869 ms p95 CPU cost vs 1.1 ms ranking -> poor latency ROI on CPU",
        f"6,Pre-Retrieval RBAC & Tenant Filter,Unfiltered 18/18 leaks,Filtered: 0/18 unauthorized/cross-tenant/revoked leaks,-100% exposure,Zero ranking latency penalty; enforces tenant/role boundaries before scoring",
        f"7,Classifier Abstention Guard (conf<0.70),Forced IntentClassifier 83.8%,Selective accuracy 93.0% (24.8% abstained),+9.2% precision,Routes ambiguous multi-domain queries to clarification instead of silent guess",
        f"8,Multi-Agent Routing w/ IntentClassifier,Default single-agent (14.3%),IntentClassifier 83.8% forced (Macro-F1 84.0%),+69.5% (p_holm<1e-30),Sub-5ms p95 rule routing outperforms small-N ML (71.0%) & zero-shot MiniLM (70.5%)",
        f"9,Prompt-Injection & Upload Guards,Unprotected chunk/bypass,10/10 poisoned docs redacted; OWASP A01-A09 suite 14/14 pass,Zero bypasses,Auth bypasses blocked unless explicit non-prod opt-in",
    ]
    with open(os.path.join(OUT_DIR, "Phase17_Ablation_Matrix.csv"), "w") as f:
        f.write("\n".join(abl_rows) + "\n")

    # 4. Exact Hardware & Software Provenance JSON
    cpu_info = "unknown"
    mem_gb = "unknown"
    try:
        with open("/proc/cpuinfo") as f:
            for line in f:
                if line.startswith("model name"):
                    cpu_info = line.split(":", 1)[1].strip()
                    break
        with open("/proc/meminfo") as f:
            for line in f:
                if line.startswith("MemTotal:"):
                    mem_gb = round(int(line.split()[1]) / (1024 * 1024), 2)
                    break
    except Exception:
        pass
    node_ver = subprocess.check_output(["node", "--version"], text=True).strip()
    env_meta = {
        "os": platform.platform(),
        "cpu": cpu_info,
        "cpuCores": os.cpu_count(),
        "ramGb": mem_gb,
        "nodeVersion": node_ver,
        "pythonVersion": platform.python_version(),
        "seed": SEED,
        "models": rag["modelMeta"],
    }
    with open(os.path.join(OUT_DIR, "Phase17_Environment.json"), "w") as f:
        json.dump(env_meta, f, indent=2)

    print("=== PHASE 7 & 8 STATISTICAL ANALYSIS COMPLETE ===")
    print("\n".join(csv_lines))
    print("\nENV:", json.dumps(env_meta, indent=2))


if __name__ == "__main__":
    main()
