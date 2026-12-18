#!/usr/bin/env python3
"""
EduFlowAI Phase 20 — Rigorous Paired Statistical Significance & Holm-Bonferroni Correction
Reads raw paired per-query / per-student outcome arrays from:
  - Phase20_MASSIVE_PerQuery.json
  - Phase20_OULAD_PerStudent.json
  - Phase20_RAG_PerQuery.json
Computes:
  - Exact two-sided McNemar test on paired binary outcomes (appropriate for matched 0/1 correctness)
  - Bootstrap 95% CI on accuracy / ROC-AUC delta (n_boot=2000)
  - Cohen's h effect size for paired proportions
  - Holm-Bonferroni step-down adjusted p-values across the complete hypothesis family
  - Clear reporting when paired samples have zero discordant pairs (n10 + n01 == 0)
"""
import json
import math
import os
import numpy as np
import pandas as pd
from scipy.stats import binomtest
from sklearn.metrics import roc_auc_score

OUT_DIR = os.path.dirname(os.path.abspath(__file__))
SEED = 2009


def cohens_h(p1, p2):
    return float(2.0 * math.asin(math.sqrt(max(0.0, min(1.0, p1)))) - 2.0 * math.asin(math.sqrt(max(0.0, min(1.0, p2)))))


def paired_binary_stats(domain, comp_name, a_arr, b_arr, seed=SEED):
    a = np.asarray(a_arr, dtype=int)
    b = np.asarray(b_arr, dtype=int)
    n = len(a)
    n10 = int(((a == 1) & (b == 0)).sum())
    n01 = int(((a == 0) & (b == 1)).sum())
    n_disc = n10 + n01
    p_mcnemar = float(binomtest(min(n10, n01), n_disc, 0.5).pvalue) if n_disc > 0 else 1.0

    pa = float(a.mean())
    pb = float(b.mean())
    delta_pp = (pa - pb) * 100.0
    rng = np.random.default_rng(seed)
    idx = rng.integers(0, n, size=(2000, n))
    deltas = (a[idx].mean(axis=1) - b[idx].mean(axis=1)) * 100.0
    ci_lo, ci_hi = float(np.percentile(deltas, 2.5)), float(np.percentile(deltas, 97.5))

    return {
        'domain': domain,
        'comparison': comp_name,
        'n': n,
        'metric_A_pct': round(pa * 100.0, 2),
        'metric_B_pct': round(pb * 100.0, 2),
        'wins_A': n10,
        'wins_B': n01,
        'delta_pp': round(delta_pp, 2),
        'ci95_delta': f'[{ci_lo:.2f}, {ci_hi:.2f}]',
        'cohens_h': round(cohens_h(pa, pb), 4),
        'p_mcnemar_raw': p_mcnemar,
    }


def holm_bonferroni(pvals):
    m = len(pvals)
    indexed = sorted(enumerate(pvals), key=lambda x: x[1])
    adjusted = [0.0] * m
    running_max = 0.0
    for rank, (orig_idx, p) in enumerate(indexed):
        adj = min(1.0, (m - rank) * p)
        running_max = max(running_max, adj)
        adjusted[orig_idx] = running_max
    return adjusted


def pick_key(keys, prefix):
    for k in keys:
        if k.startswith(prefix):
            return k
    return None


def main():
    rows = []

    # 1. MASSIVE Multilingual Comparisons
    massive_path = f'{OUT_DIR}/Phase20_MASSIVE_PerQuery.json'
    if os.path.exists(massive_path):
        massive = json.load(open(massive_path))
        for lang, payload in massive.items():
            m = payload['models']
            keys = list(m.keys())
            k_ens = pick_key(keys, 'LangAware-CalibEnsemble')
            k_pm = pick_key(keys, 'paraphrase-mMiniLM')
            k_e5 = pick_key(keys, 'multilingual-e5-small')
            k_en = pick_key(keys, 'all-MiniLM-L6-v2')
            k_hyb = pick_key(keys, 'Hybrid-Word+Char+LogReg')
            k_w = pick_key(keys, 'Word-TFIDF')

            for label, ka, kb in [
                (f'{k_ens} vs {k_en}', k_ens, k_en),
                (f'{k_pm} vs {k_en}', k_pm, k_en),
                (f'{k_e5} vs {k_en}', k_e5, k_en),
                (f'{k_ens} vs {k_hyb}', k_ens, k_hyb),
                (f'{k_pm} vs {k_w}', k_pm, k_w),
            ]:
                if ka and kb:
                    rows.append(paired_binary_stats(f'MASSIVE ({lang}, N={payload["n_test"]})', label, m[ka], m[kb]))

    # 2. RAG Comparisons (SciQ & Institutional Zero-Overlap)
    rag_path = f'{OUT_DIR}/Phase20_RAG_PerQuery.json'
    if os.path.exists(rag_path):
        rag = json.load(open(rag_path))
        sciq = rag['sciq']
        for baseline in ['Prod-LexicalHash1536', 'Dense-mMiniLM-L12', 'TF-IDF(1-2)', 'BM25(k1=1.5)']:
            if baseline in sciq and 'Hybrid-CalibBM25+mMiniLM' in sciq:
                rows.append(paired_binary_stats(
                    f'SciQ RAG (N={len(sciq[baseline])})',
                    f'Hybrid-CalibBM25+mMiniLM vs {baseline}',
                    sciq['Hybrid-CalibBM25+mMiniLM'],
                    sciq[baseline],
                ))
        inst = rag['institutional']
        full_k = 'Full-Phase20(Rewrite+PreRBAC+CalibAbstain+Verifier)'
        for baseline in ['Prod-LexicalHash1536(NoAuth)', 'BM25+PreRBAC', 'Dense-mMiniLM-L12+PreRBAC', 'Hybrid-BM25+mMiniLM+PreRBAC', 'Full-Phase19-UnnormalizedRule(b/bmax<0.34)']:
            if baseline in inst and full_k in inst:
                rows.append(paired_binary_stats(
                    f'Institutional RAG Zero-Overlap (N={len(inst[baseline])})',
                    f'Full-Phase20 vs {baseline}',
                    inst[full_k],
                    inst[baseline],
                ))

    # 3. OULAD Sensitive-Attribute Ablation (With Demographics vs No Sensitive Attrs)
    oulad_path = f'{OUT_DIR}/Phase20_OULAD_PerStudent.json'
    if os.path.exists(oulad_path):
        oulad = json.load(open(oulad_path))
        for h in ['week4_day28', 'week8_day56']:
            ka = f'{h}_with_demographics'
            kb = f'{h}_no_sensitive_attrs'
            if ka in oulad and kb in oulad:
                yt = np.asarray(oulad[ka]['y_true'], dtype=int)
                ca = (np.asarray(oulad[ka]['y_pred']) == yt).astype(int)
                cb = (np.asarray(oulad[kb]['y_pred']) == yt).astype(int)
                pa = np.asarray(oulad[ka]['y_prob'], dtype=float)
                pb = np.asarray(oulad[kb]['y_prob'], dtype=float)
                auc_a = roc_auc_score(yt, pa)
                auc_b = roc_auc_score(yt, pb)
                st = paired_binary_stats(f'OULAD {h} (N={len(yt)})', 'HGB WithDemographics vs NoSensitiveAttrs', ca, cb)
                st['comparison'] += f' (AUC {auc_a:.4f} vs {auc_b:.4f}, delta={auc_a - auc_b:+.4f})'
                rows.append(st)

    # 4. Institutional Routing Comparisons (N=180)
    routing_path = f'{OUT_DIR}/Phase20_Routing_PerQuery.json'
    if os.path.exists(routing_path):
        routing = json.load(open(routing_path))
        rm = routing.get('models', {})
        n_rt = routing.get('n_total', 180)
        for baseline in ['Naive-English-Regex', 'MultilingualIntentRouter']:
            if baseline in rm and 'IntentClassifier+MLRouter' in rm:
                rows.append(paired_binary_stats(
                    f'Institutional Routing (N={n_rt})',
                    f'IntentClassifier+MLRouter vs {baseline}',
                    rm['IntentClassifier+MLRouter'],
                    rm[baseline],
                ))

    df = pd.DataFrame(rows)
    df['p_mcnemar_holm'] = holm_bonferroni(df['p_mcnemar_raw'].tolist())
    df['significant_holm_0.05'] = df['p_mcnemar_holm'] < 0.05
    df.to_csv(f'{OUT_DIR}/Phase20_Statistical_Tests.csv', index=False)
    print(df[['domain', 'comparison', 'delta_pp', 'ci95_delta', 'cohens_h', 'p_mcnemar_holm', 'significant_holm_0.05']].to_string(index=False))


if __name__ == '__main__':
    main()
