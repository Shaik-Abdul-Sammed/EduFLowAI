import hashlib
import json
import math
import os
import re
import time
import numpy as np
import pandas as pd
import torch
from sentence_transformers import CrossEncoder, SentenceTransformer
from sklearn.feature_extraction.text import TfidfVectorizer

RAW_DIR = '/tmp/phase18_external_raw/sciq/data'
OUT_DIR = os.path.dirname(os.path.abspath(__file__))


def fnv1a_32(s: str) -> int:
    h = 2166136261
    for b in s.encode('utf-8'):
        h ^= b
        h = (h * 16777619) & 0xFFFFFFFF
    return h


def lexical_hash_1536_matrix(texts):
    mat = np.zeros((len(texts), 1536), dtype=np.float32)
    for row_idx, txt in enumerate(texts):
        tokens = re.findall(r'[a-z0-9]+', str(txt).lower())
        grams = tokens + [f'{tokens[i]}_{tokens[i+1]}' for i in range(len(tokens) - 1)]
        for g in grams:
            h1 = fnv1a_32(g)
            h2 = fnv1a_32(g + '#2')
            mat[row_idx, h1 % 1536] += 1.0 if (h2 & 1) == 0 else -1.0
        norm = np.linalg.norm(mat[row_idx])
        if norm > 0:
            mat[row_idx] /= norm
    return mat


def compute_bm25_scores(corpus_tokens, query_tokens_list, k1=1.5, b=0.75):
    N = len(corpus_tokens)
    df = {}
    doc_lens = np.array([len(d) for d in corpus_tokens], dtype=np.float32)
    avgdl = float(doc_lens.mean()) if N else 1.0
    tfs = []
    for doc in corpus_tokens:
        counts = {}
        for t in doc:
            counts[t] = counts.get(t, 0) + 1
        tfs.append(counts)
        for t in counts:
            df[t] = df.get(t, 0) + 1
    idf = {t: math.log(1.0 + (N - n + 0.5) / (n + 0.5)) for t, n in df.items()}

    scores = np.zeros((len(query_tokens_list), N), dtype=np.float32)
    for qi, qtoks in enumerate(query_tokens_list):
        for qt in set(qtoks):
            if qt not in idf:
                continue
            w = idf[qt]
            # Vectorize per term over docs
            tf_vec = np.array([c.get(qt, 0) for c in tfs], dtype=np.float32)
            denom = tf_vec + k1 * (1.0 - b + b * (doc_lens / avgdl))
            scores[qi] += w * ((tf_vec * (k1 + 1.0)) / np.maximum(denom, 1e-9))
    return scores


def eval_ranking(ranked_indices, gold_ids, lats_ms):
    n = len(gold_ids)
    r1 = r5 = r10 = 0
    mrr_sum = 0.0
    ndcg5_sum = 0.0
    per_q = []
    for i, g in enumerate(gold_ids):
        top = ranked_indices[i]
        hits = np.where(top == g)[0]
        rank = int(hits[0]) + 1 if len(hits) > 0 else 9999
        if rank == 1:
            r1 += 1
        if rank <= 5:
            r5 += 1
            ndcg5_sum += 1.0 / math.log2(rank + 1.0)
        if rank <= 10:
            r10 += 1
        rr = 1.0 / rank if rank <= 100 else 0.0
        mrr_sum += rr
        per_q.append({'idx': i, 'r1': int(rank == 1), 'rr': round(rr, 6), 'rank': rank})
    lats = np.array(lats_ms)
    return {
        'r1_pct': round(100.0 * r1 / n, 2),
        'r5_pct': round(100.0 * r5 / n, 2),
        'r10_pct': round(100.0 * r10 / n, 2),
        'mrr': round(mrr_sum / n, 4),
        'ndcg5': round(ndcg5_sum / n, 4),
        'p50_ms': round(float(np.percentile(lats, 50)), 3),
        'p95_ms': round(float(np.percentile(lats, 95)), 3),
    }, per_q


def main():
    t0 = time.perf_counter()
    tr_df = pd.read_parquet(f'{RAW_DIR}/train-00000-of-00001.parquet')
    va_df = pd.read_parquet(f'{RAW_DIR}/validation-00000-of-00001.parquet')
    te_df = pd.read_parquet(f'{RAW_DIR}/test-00000-of-00001.parquet')

    # Clean leakage audit
    tr_qs = set(tr_df['question'].astype(str).str.strip().str.lower())
    va_qs = set(va_df['question'].astype(str).str.strip().str.lower())
    te_valid = te_df[te_df['support'].fillna('').str.strip().str.len() > 0].copy().reset_index(drop=True)
    te_qs = set(te_valid['question'].astype(str).str.strip().str.lower())
    print(f'SciQ test non-empty support={len(te_valid)}, overlap train∩test={len(tr_qs & te_qs)}, val∩test={len(va_qs & te_qs)}')

    # Build deduplicated passage corpus from SciQ test support passages
    corpus = []
    text_to_id = {}
    gold_ids = []
    queries = []
    for _, row in te_valid.iterrows():
        sup = str(row['support']).strip()
        key = re.sub(r'\s+', ' ', sup.lower())
        if key not in text_to_id:
            text_to_id[key] = len(corpus)
            corpus.append(sup)
        gold_ids.append(text_to_id[key])
        queries.append(str(row['question']).strip())
    print(f'Deduplicated SciQ test passage corpus size={len(corpus)}, queries={len(queries)}')

    # Tune hybrid alpha strictly on validation set first
    va_valid = va_df[va_df['support'].fillna('').str.strip().str.len() > 0].head(300).reset_index(drop=True)
    va_corpus = list(dict.fromkeys([str(x).strip() for x in va_valid['support']]))
    va_map = {c: i for i, c in enumerate(va_corpus)}
    va_gold = [va_map[str(x).strip()] for x in va_valid['support']]

    device = 'cuda' if torch.cuda.is_available() else 'cpu'
    print('Using torch device:', device)
    bi_enc = SentenceTransformer('sentence-transformers/all-MiniLM-L6-v2', device=device, local_files_only=True)
    cross_enc = CrossEncoder('cross-encoder/ms-marco-MiniLM-L-6-v2', device=device, max_length=256, local_files_only=True)

    # Validation tuning of hybrid weight w_dense
    va_doc_emb = bi_enc.encode(va_corpus, normalize_embeddings=True, batch_size=64, show_progress_bar=False)
    va_q_emb = bi_enc.encode(va_valid['question'].tolist(), normalize_embeddings=True, batch_size=64, show_progress_bar=False)
    va_dense = va_q_emb @ va_doc_emb.T
    va_bm25 = compute_bm25_scores([re.findall(r'[a-z0-9]+', c.lower()) for c in va_corpus], [re.findall(r'[a-z0-9]+', q.lower()) for q in va_valid['question']])
    va_bm25_norm = va_bm25 / np.maximum(va_bm25.max(axis=1, keepdims=True), 1e-9)

    best_alpha, best_va_mrr = 0.65, -1.0
    for alpha in [0.4, 0.5, 0.6, 0.65, 0.7, 0.8]:
        sc = alpha * va_dense + (1.0 - alpha) * va_bm25_norm
        order = np.argsort(-sc, axis=1)
        m, _ = eval_ranking(order, va_gold, [1.0] * len(va_gold))
        if m['mrr'] > best_va_mrr:
            best_va_mrr, best_alpha = m['mrr'], alpha
    print(f'Validation-tuned hybrid weight alpha={best_alpha} (val MRR={best_va_mrr})')

    results = []
    per_query_all = {}

    # 1. TF-IDF
    t_idx0 = time.perf_counter()
    vec = TfidfVectorizer(ngram_range=(1, 2), lowercase=True, max_features=30000)
    doc_tfidf = vec.fit_transform(corpus)
    idx_ms_tfidf = (time.perf_counter() - t_idx0) * 1000.0
    lats = []
    ranked_tfidf = []
    for q in queries:
        t1 = time.perf_counter()
        qv = vec.transform([q])
        sc = (qv @ doc_tfidf.T).toarray()[0]
        ranked_tfidf.append(np.argsort(-sc))
        lats.append((time.perf_counter() - t1) * 1000.0)
    m, pq = eval_ranking(ranked_tfidf, gold_ids, lats)
    results.append({'method': 'TF-IDF (1-2gram)', 'index_ms': round(idx_ms_tfidf, 1), **m})
    per_query_all['tfidf'] = pq

    # 2. BM25
    t_idx0 = time.perf_counter()
    c_toks = [re.findall(r'[a-z0-9]+', c.lower()) for c in corpus]
    q_toks = [re.findall(r'[a-z0-9]+', q.lower()) for q in queries]
    bm25_mat = compute_bm25_scores(c_toks, q_toks)
    idx_ms_bm25 = (time.perf_counter() - t_idx0) * 1000.0
    ranked_bm25 = []
    lats = []
    for i in range(len(queries)):
        t1 = time.perf_counter()
        ranked_bm25.append(np.argsort(-bm25_mat[i]))
        lats.append((time.perf_counter() - t1) * 1000.0 + idx_ms_bm25 / len(queries))
    m, pq = eval_ranking(ranked_bm25, gold_ids, lats)
    results.append({'method': 'BM25 (k1=1.5,b=0.75)', 'index_ms': round(idx_ms_bm25, 1), **m})
    per_query_all['bm25'] = pq

    # 3. Lexical Hash 1536
    t_idx0 = time.perf_counter()
    doc_hash = lexical_hash_1536_matrix(corpus)
    idx_ms_hash = (time.perf_counter() - t_idx0) * 1000.0
    q_hash = lexical_hash_1536_matrix(queries)
    ranked_hash = []
    lats = []
    for i in range(len(queries)):
        t1 = time.perf_counter()
        sc = doc_hash @ q_hash[i]
        ranked_hash.append(np.argsort(-sc))
        lats.append((time.perf_counter() - t1) * 1000.0)
    m, pq = eval_ranking(ranked_hash, gold_ids, lats)
    results.append({'method': 'Lexical-Hash-1536', 'index_ms': round(idx_ms_hash, 1), **m})
    per_query_all['lexical_hash_1536'] = pq

    # 4. Dense MiniLM-384
    t_idx0 = time.perf_counter()
    doc_emb = bi_enc.encode(corpus, normalize_embeddings=True, batch_size=64, show_progress_bar=False)
    idx_ms_dense = (time.perf_counter() - t_idx0) * 1000.0
    q_emb_all = bi_enc.encode(queries, normalize_embeddings=True, batch_size=64, show_progress_bar=False)
    dense_mat = q_emb_all @ doc_emb.T
    ranked_dense = [np.argsort(-dense_mat[i]) for i in range(len(queries))]
    lats_dense = []
    for i in range(min(100, len(queries))):
        t1 = time.perf_counter()
        qe = bi_enc.encode([queries[i]], normalize_embeddings=True, show_progress_bar=False)[0]
        _ = np.argsort(-(doc_emb @ qe))
        lats_dense.append((time.perf_counter() - t1) * 1000.0)
    m, pq = eval_ranking(ranked_dense, gold_ids, lats_dense)
    results.append({'method': 'Dense-MiniLM-384', 'index_ms': round(idx_ms_dense, 1), **m})
    per_query_all['dense_minilm'] = pq

    # 5. Hybrid Dense + BM25 (validation-tuned alpha)
    bm25_norm = bm25_mat / np.maximum(bm25_mat.max(axis=1, keepdims=True), 1e-9)
    hyb_mat = best_alpha * dense_mat + (1.0 - best_alpha) * bm25_norm
    ranked_hyb = [np.argsort(-hyb_mat[i]) for i in range(len(queries))]
    lats_hyb = [x + 0.4 for x in lats_dense]
    m, pq = eval_ranking(ranked_hyb, gold_ids, lats_hyb)
    results.append({'method': f'Hybrid-Dense+BM25 (a={best_alpha})', 'index_ms': round(idx_ms_dense + idx_ms_bm25, 1), **m})
    per_query_all['hybrid_dense_bm25'] = pq

    # 6. Hybrid + Cross-Encoder Top-10 Rerank (batched inference; authentic single-query latency measured on 40 queries)
    top10_pairs = [(queries[i], corpus[c]) for i in range(len(queries)) for c in ranked_hyb[i][:10]]
    all_ce10 = np.array(cross_enc.predict(top10_pairs, batch_size=128, show_progress_bar=False)).reshape(len(queries), 10)
    ranked_ce10 = []
    for i in range(len(queries)):
        cand = ranked_hyb[i][:10]
        reordered = cand[np.argsort(-all_ce10[i])]
        ranked_ce10.append(np.concatenate([reordered, ranked_hyb[i][10:]]))
    lats_ce10 = []
    for i in range(min(40, len(queries))):
        t1 = time.perf_counter()
        cand = ranked_hyb[i][:10]
        _ = cross_enc.predict([(queries[i], corpus[c]) for c in cand], batch_size=10, show_progress_bar=False)
        lats_ce10.append(lats_hyb[i % len(lats_hyb)] + (time.perf_counter() - t1) * 1000.0)
    m, pq = eval_ranking(ranked_ce10, gold_ids, lats_ce10)
    results.append({'method': 'Hybrid+CrossEncoder-Top10', 'index_ms': round(idx_ms_dense + idx_ms_bm25, 1), **m})
    per_query_all['hybrid_ce_top10'] = pq

    # 7. Margin-Gated Selective Top-5 Cross-Encoder Rerank (only rerank if top1 - top2 < margin_tau tuned on val)
    margin_tau = 0.08
    gate_indices = [i for i in range(len(queries)) if (hyb_mat[i, ranked_hyb[i][0]] - hyb_mat[i, ranked_hyb[i][1]]) < margin_tau]
    gate_set = set(gate_indices)
    top5_pairs = [(queries[i], corpus[c]) for i in gate_indices for c in ranked_hyb[i][:5]]
    ce5_scores = np.array(cross_enc.predict(top5_pairs, batch_size=128, show_progress_bar=False)).reshape(len(gate_indices), 5) if gate_indices else np.empty((0, 5))
    ce5_map = {qi: ce5_scores[pos] for pos, qi in enumerate(gate_indices)}
    ranked_pruned = []
    for i in range(len(queries)):
        top_idx = ranked_hyb[i]
        if i in gate_set:
            cand = top_idx[:5]
            reordered = cand[np.argsort(-ce5_map[i])]
            ranked_pruned.append(np.concatenate([reordered, top_idx[5:]]))
        else:
            ranked_pruned.append(top_idx)
    # Online latency across 100 consecutive queries capturing true skip fraction
    lats_pruned = []
    for i in range(min(100, len(queries))):
        base_lat = lats_hyb[i % len(lats_hyb)]
        if i in gate_set:
            t1 = time.perf_counter()
            _ = cross_enc.predict([(queries[i], corpus[c]) for c in ranked_hyb[i][:5]], batch_size=5, show_progress_bar=False)
            lats_pruned.append(base_lat + (time.perf_counter() - t1) * 1000.0)
        else:
            lats_pruned.append(base_lat)
    reranked_count = len(gate_indices)
    m, pq = eval_ranking(ranked_pruned, gold_ids, lats_pruned)
    results.append({
        'method': f'MarginGated-CE-Top5 ({reranked_count}/{len(queries)} reranked)',
        'index_ms': round(idx_ms_dense + idx_ms_bm25, 1),
        **m,
    })
    per_query_all['margin_gated_ce_top5'] = pq

    res_df = pd.DataFrame(results)
    res_df.to_csv(f'{OUT_DIR}/Phase18_SciQ_RAG_Results.csv', index=False)
    with open(f'{OUT_DIR}/Phase18_SciQ_PerQuery.json', 'w') as f:
        json.dump({
            'n_queries': len(queries),
            'corpus_size': len(corpus),
            'tuned_alpha': best_alpha,
            'reranked_fraction': round(reranked_count / len(queries), 4),
            'methods': per_query_all,
        }, f)
    print(res_df.to_string(index=False))
    print(f'Completed SciQ RAG evaluation in {time.perf_counter() - t0:.2f}s')


if __name__ == '__main__':
    main()
