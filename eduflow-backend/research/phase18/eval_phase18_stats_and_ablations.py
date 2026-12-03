import json
import math
import os
import numpy as np
import pandas as pd
from scipy import stats

OUT_DIR = os.path.dirname(os.path.abspath(__file__))


def wilson_ci(k, n, z=1.95996398454):
    if n == 0:
        return (0.0, 0.0)
    p = k / n
    denom = 1.0 + z * z / n
    center = (p + z * z / (2 * n)) / denom
    half = (z * math.sqrt((p * (1 - p) + z * z / (4 * n)) / n)) / denom
    return (round(max(0.0, center - half) * 100.0, 2), round(min(1.0, center + half) * 100.0, 2))


def mcnemar_exact(a_vec, b_vec):
    a = np.asarray(a_vec, dtype=int)
    b = np.asarray(b_vec, dtype=int)
    n01 = int(np.sum((a == 1) & (b == 0)))
    n10 = int(np.sum((a == 0) & (b == 1)))
    discordant = n01 + n10
    if discordant == 0:
        return n01, n10, 1.0
    p_val = float(stats.binomtest(min(n01, n10), discordant, 0.5, alternative='two-sided').pvalue)
    return n01, n10, p_val


def cohens_h(p1, p2):
    return round(2.0 * math.asin(math.sqrt(max(0.0, min(1.0, p1)))) - 2.0 * math.asin(math.sqrt(max(0.0, min(1.0, p2)))), 4)


def bootstrap_delta_ci(vec_a, vec_b, n_boot=2000, seed=20261203):
    rng = np.random.default_rng(seed)
    diff = np.asarray(vec_a, dtype=float) - np.asarray(vec_b, dtype=float)
    n = len(diff)
    idx = rng.integers(0, n, size=(n_boot, n))
    means = diff[idx].mean(axis=1)
    lo, hi = np.percentile(means, [2.5, 97.5])
    return round(float(diff.mean()), 4), [round(float(lo), 4), round(float(hi), 4)]


def holm_bonferroni(p_vals):
    m = len(p_vals)
    indexed = sorted(enumerate(p_vals), key=lambda x: x[1])
    adjusted = [1.0] * m
    prev = 0.0
    for rank, (orig_idx, p) in enumerate(indexed):
        val = min(1.0, max(prev, p * (m - rank)))
        adjusted[orig_idx] = val
        prev = val
    return adjusted


def main():
    rows = []

    # 1. SciQ Public RAG paired statistical tests
    sciq_path = os.path.join(OUT_DIR, 'Phase18_SciQ_PerQuery.json')
    if os.path.exists(sciq_path):
        sciq = json.load(open(sciq_path))['methods']
        pairs = [
            ('SciQ RAG (N=884)', 'Hybrid-Dense+BM25 vs Lexical-Hash-1536', 'hybrid_dense_bm25', 'lexical_hash_1536'),
            ('SciQ RAG (N=884)', 'Hybrid-Dense+BM25 vs BM25', 'hybrid_dense_bm25', 'bm25'),
            ('SciQ RAG (N=884)', 'Hybrid-Dense+BM25 vs TF-IDF', 'hybrid_dense_bm25', 'tfidf'),
            ('SciQ RAG (N=884)', 'Hybrid-Dense+BM25 vs Dense-MiniLM-384', 'hybrid_dense_bm25', 'dense_minilm'),
            ('SciQ RAG (N=884)', 'Hybrid+CE-Top10 vs Hybrid-Dense+BM25', 'hybrid_ce_top10', 'hybrid_dense_bm25'),
            ('SciQ RAG (N=884)', 'MarginGated-CE vs Hybrid-Dense+BM25', 'margin_gated_ce_top5', 'hybrid_dense_bm25'),
            ('SciQ RAG (N=884)', 'MarginGated-CE vs Full Hybrid+CE-Top10', 'margin_gated_ce_top5', 'hybrid_ce_top10'),
        ]
        for dom, label, kA, kB in pairs:
            if kA in sciq and kB in sciq:
                rA = [x['r1'] for x in sciq[kA]]
                rB = [x['r1'] for x in sciq[kB]]
                mrrA = [x['rr'] for x in sciq[kA]]
                mrrB = [x['rr'] for x in sciq[kB]]
                wA, wB, p_mc = mcnemar_exact(rA, rB)
                d_r1, ci_r1 = bootstrap_delta_ci([100.0 * x for x in rA], [100.0 * x for x in rB])
                d_mrr, ci_mrr = bootstrap_delta_ci(mrrA, mrrB)
                diff_mrr = np.array(mrrA) - np.array(mrrB)
                nz = diff_mrr[diff_mrr != 0]
                p_wil = float(stats.wilcoxon(nz).pvalue) if len(nz) > 0 else 1.0
                sd_d = float(np.std(diff_mrr, ddof=1))
                cohen_d = round(float(np.mean(diff_mrr) / sd_d), 4) if sd_d > 0 else 0.0
                rows.append({
                    'domain': dom,
                    'comparison': label,
                    'wins_A': wA,
                    'wins_B': wB,
                    'delta_acc_or_r1_pct': round(d_r1, 2),
                    'ci95_delta': str(ci_r1),
                    'cohens_h': cohens_h(np.mean(rA), np.mean(rB)),
                    'p_mcnemar_raw': p_mc,
                    'p_wilcoxon_raw': p_wil,
                    'delta_mrr': d_mrr,
                    'mrr_ci95': str(ci_mrr),
                    'cohens_d': cohen_d,
                })

    # 2. Institutional RAG paired tests
    inst_rag_path = os.path.join(OUT_DIR, 'Phase18_InstRAG_PerQuery.json')
    if os.path.exists(inst_rag_path):
        irag = json.load(open(inst_rag_path))
        pairs = [
            ('Inst RAG', 'VersionAware-Hybrid+PreRBAC vs Hybrid (NoVersionAuth)', 'VersionAware-Hybrid+PreRBAC', 'Hybrid-Dense+BM25 (NoVersionAuth)'),
            ('Inst RAG', 'VersionAware-Hybrid+PreRBAC vs Dense-MiniLM-384', 'VersionAware-Hybrid+PreRBAC', 'Dense-MiniLM-384 (NoAuth)'),
            ('Inst RAG', 'VersionAware-Hybrid+PreRBAC vs Lexical-Hash-1536', 'VersionAware-Hybrid+PreRBAC', 'Lexical-Hash-1536'),
            ('Inst RAG', 'VersionAware-Hybrid+MarginGatedCE vs VersionAware-Hybrid+PreRBAC', 'VersionAware-Hybrid+MarginGatedCE', 'VersionAware-Hybrid+PreRBAC'),
        ]
        for dom, label, kA, kB in pairs:
            if kA in irag and kB in irag:
                rA = [x['r1'] for x in irag[kA]]
                rB = [x['r1'] for x in irag[kB]]
                mrrA = [x['rr'] for x in irag[kA]]
                mrrB = [x['rr'] for x in irag[kB]]
                wA, wB, p_mc = mcnemar_exact(rA, rB)
                d_r1, ci_r1 = bootstrap_delta_ci([100.0 * x for x in rA], [100.0 * x for x in rB])
                d_mrr, ci_mrr = bootstrap_delta_ci(mrrA, mrrB)
                diff_mrr = np.array(mrrA) - np.array(mrrB)
                nz = diff_mrr[diff_mrr != 0]
                p_wil = float(stats.wilcoxon(nz).pvalue) if len(nz) > 0 else 1.0
                sd_d = float(np.std(diff_mrr, ddof=1))
                cohen_d = round(float(np.mean(diff_mrr) / sd_d), 4) if sd_d > 0 else 0.0
                rows.append({
                    'domain': f'{dom} (N={len(rA)})',
                    'comparison': label,
                    'wins_A': wA,
                    'wins_B': wB,
                    'delta_acc_or_r1_pct': round(d_r1, 2),
                    'ci95_delta': str(ci_r1),
                    'cohens_h': cohens_h(np.mean(rA), np.mean(rB)),
                    'p_mcnemar_raw': p_mc,
                    'p_wilcoxon_raw': p_wil,
                    'delta_mrr': d_mrr,
                    'mrr_ci95': str(ci_mrr),
                    'cohens_d': cohen_d,
                })

    # 3. MASSIVE Multilingual paired McNemar tests
    massive_path = os.path.join(OUT_DIR, 'Phase18_MASSIVE_PerQuery.json')
    if os.path.exists(massive_path):
        msv = json.load(open(massive_path))
        for lang, ldata in msv.items():
            models = ldata['models']
            keys = list(models.keys())
            hyb_k = next((k for k in keys if 'Ensemble' in k), None)
            chr_k = next((k for k in keys if 'Char3-5' in k), None)
            wrd_k = next((k for k in keys if 'Word-TFIDF' in k), None)
            min_k = next((k for k in keys if 'MiniLM' in k and 'Ensemble' not in k), None)
            for label, kA, kB in [
                (f'MASSIVE {lang}: Ensemble vs Word-TFIDF', hyb_k, wrd_k),
                (f'MASSIVE {lang}: Char3-5 vs MiniLM-384 (Cross-Script Contrast)', chr_k, min_k),
            ]:
                if kA and kB:
                    rA, rB = models[kA], models[kB]
                    wA, wB, p_mc = mcnemar_exact(rA, rB)
                    d_acc, ci_acc = bootstrap_delta_ci([100.0 * x for x in rA], [100.0 * x for x in rB])
                    rows.append({
                        'domain': f'MASSIVE {lang} (N={len(rA)})',
                        'comparison': label,
                        'wins_A': wA,
                        'wins_B': wB,
                        'delta_acc_or_r1_pct': round(d_acc, 2),
                        'ci95_delta': str(ci_acc),
                        'cohens_h': cohens_h(np.mean(rA), np.mean(rB)),
                        'p_mcnemar_raw': p_mc,
                        'p_wilcoxon_raw': None,
                        'delta_mrr': None,
                        'mrr_ci95': 'N/A',
                        'cohens_d': None,
                    })

    # 4. Institutional Classifier paired McNemar tests
    iclf_path = os.path.join(OUT_DIR, 'Phase18_InstCLF_PerQuery.json')
    if os.path.exists(iclf_path):
        ic = json.load(open(iclf_path))
        ens_k = next((k for k in ic if 'Hybrid-CharWord+MiniLM' in k), None)
        rule_k = next((k for k in ic if 'IntentClassifier' in k), None)
        wrd_k = next((k for k in ic if 'Word-TFIDF' in k), None)
        for label, kA, kB in [
            ('Inst CLF: Hybrid-CharWord+MiniLM vs Rule IntentClassifier', ens_k, rule_k),
            ('Inst CLF: Hybrid-CharWord+MiniLM vs Word-TFIDF', ens_k, wrd_k),
        ]:
            if kA and kB:
                rA, rB = ic[kA], ic[kB]
                wA, wB, p_mc = mcnemar_exact(rA, rB)
                d_acc, ci_acc = bootstrap_delta_ci([100.0 * x for x in rA], [100.0 * x for x in rB])
                rows.append({
                    'domain': f'Inst CLF (N={len(rA)})',
                    'comparison': label,
                    'wins_A': wA,
                    'wins_B': wB,
                    'delta_acc_or_r1_pct': round(d_acc, 2),
                    'ci95_delta': str(ci_acc),
                    'cohens_h': cohens_h(np.mean(rA), np.mean(rB)),
                    'p_mcnemar_raw': p_mc,
                    'p_wilcoxon_raw': None,
                    'delta_mrr': None,
                    'mrr_ci95': 'N/A',
                    'cohens_d': None,
                })

    if rows:
        df = pd.DataFrame(rows)
        df['p_mcnemar_holm'] = holm_bonferroni(df['p_mcnemar_raw'].tolist())
        df.to_csv(os.path.join(OUT_DIR, 'Phase18_Statistical_Tests.csv'), index=False)
        print(df.to_string(index=False))


if __name__ == '__main__':
    main()
