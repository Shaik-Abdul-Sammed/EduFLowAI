#!/usr/bin/env python3
"""
EduFlowAI Phase 19 — Priority A: Independent Multilingual & Transliteration Generalization
Datasets: AmazonScience/MASSIVE v1.1 (CC BY 4.0) [en-US, te-IN, hi-IN] + deterministic Romanized/Code-Mixed Institutional Stress Suite.
All hyperparameters & ensemble weights selected strictly on dev split; zero test leakage.
"""
import argparse
import json
import os
import re
import time
import warnings
import numpy as np
import pandas as pd
import torch
from scipy.sparse import hstack
from sentence_transformers import SentenceTransformer
from sklearn.calibration import CalibratedClassifierCV
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, f1_score, log_loss, classification_report, confusion_matrix
from sklearn.preprocessing import LabelEncoder
from sklearn.svm import LinearSVC

warnings.filterwarnings('ignore')

RAW_DIR = '/tmp/phase19_raw/massive/1.1/data'
EMB_CACHE = '/var/tmp/massive_emb_cache'
OUT_DIR = os.path.dirname(os.path.abspath(__file__))
SEED = 1901

MODEL_IDS = {
    'en': 'sentence-transformers/all-MiniLM-L6-v2',
    'pm': 'sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2',
    'e5': 'intfloat/multilingual-e5-small',
}


def encode_and_cache(enc_key, lang):
    os.makedirs(EMB_CACHE, exist_ok=True)
    out_npz = os.path.join(EMB_CACHE, f'{lang}_{enc_key}.npz')
    if os.path.exists(out_npz):
        d = np.load(out_npz)
        return d['tr'], d['va'], d['te'], float(d['inf_ms'])
    tr, va, te, _ = load_massive_lang(lang)
    x_tr = tr['text'].tolist()
    x_va = va['text'].tolist()
    x_te = te['text'].tolist()
    if enc_key == 'e5':
        x_tr = [f'query: {t}' for t in x_tr]
        x_va = [f'query: {t}' for t in x_va]
        x_te = [f'query: {t}' for t in x_te]
    torch.set_num_threads(min(8, os.cpu_count() or 4))
    enc = SentenceTransformer(MODEL_IDS[enc_key], device='cpu', local_files_only=True)
    enc.max_seq_length = 64
    t0 = time.perf_counter()

    def encode_chunked(split_name, texts):
        parts = []
        n_tot = len(texts)
        step = 2048
        for i in range(0, n_tot, step):
            ckpt = os.path.join(EMB_CACHE, f'{lang}_{enc_key}_{split_name}_{i}.npy')
            if os.path.exists(ckpt):
                parts.append(np.load(ckpt))
            else:
                chunk = texts[i:i + step]
                arr = enc.encode(chunk, normalize_embeddings=True, batch_size=128, show_progress_bar=False).astype(np.float32)
                np.save(ckpt + '.tmp.npy', arr)
                os.replace(ckpt + '.tmp.npy', ckpt)
                parts.append(arr)
            done = min(i + step, n_tot)
            print(f'[ENCODE] {lang} {enc_key} {split_name}: {done}/{n_tot} ({100.0*done/n_tot:.0f}%) elapsed={time.perf_counter()-t0:.1f}s', flush=True)
        return np.vstack(parts) if parts else np.zeros((0, enc.get_sentence_embedding_dimension()), dtype=np.float32)

    with torch.inference_mode():
        emb_tr = encode_chunked('tr', x_tr)
        emb_va = encode_chunked('va', x_va)
        ti = time.perf_counter()
        emb_te = encode_chunked('te', x_te)
        inf_ms = (time.perf_counter() - ti) * 1000.0 / len(x_te)
    np.savez(out_npz, tr=emb_tr.astype(np.float32), va=emb_va.astype(np.float32), te=emb_te.astype(np.float32), inf_ms=np.array([inf_ms]))
    print(f'[CACHE] {lang} {enc_key} saved in {time.perf_counter()-t0:.1f}s (inf={inf_ms:.3f} ms/q)', flush=True)
    return emb_tr, emb_va, emb_te, inf_ms


def compute_ece_multiclass(y_true, probs, n_bins=10):
    conf = probs.max(axis=1)
    pred = probs.argmax(axis=1)
    acc = (pred == y_true).astype(float)
    bins = np.linspace(0.0, 1.0, n_bins + 1)
    ece = 0.0
    for i in range(n_bins):
        lo, hi = bins[i], bins[i + 1]
        mask = (conf >= lo) & (conf <= hi if i == n_bins - 1 else conf < hi)
        if mask.sum() > 0:
            ece += (mask.sum() / len(y_true)) * abs(acc[mask].mean() - conf[mask].mean())
    return float(ece)


def multiclass_brier(y_true, probs):
    n_classes = probs.shape[1]
    y_oh = np.eye(n_classes)[y_true]
    return float(np.mean(np.sum((probs - y_oh) ** 2, axis=1)))


def bootstrap_ci(correct_arr, n_boot=1000, seed=SEED):
    rng = np.random.default_rng(seed)
    n = len(correct_arr)
    idx = rng.integers(0, n, size=(n_boot, n))
    means = correct_arr[idx].mean(axis=1) * 100.0
    return float(np.percentile(means, 2.5)), float(np.percentile(means, 97.5))


def load_massive_lang(lang):
    path = f'{RAW_DIR}/{lang}.jsonl'
    if not os.path.exists(path):
        alt = f'/tmp/phase19_raw/massive/extracted/1.1/data/{lang}.jsonl'
        path = alt if os.path.exists(alt) else path
    rows = [json.loads(line) for line in open(path)]
    df = pd.DataFrame(rows)
    df['text'] = df['utt'].astype(str).str.strip()
    df['norm'] = df['text'].str.lower().str.replace(r'\s+', ' ', regex=True)
    tr = df[df['partition'] == 'train'].copy()
    va = df[df['partition'] == 'dev'].copy()
    te = df[df['partition'] == 'test'].copy()

    tr_norms = set(tr['norm'])
    va_removed = int(va['norm'].isin(tr_norms).sum())
    te_removed = int(te['norm'].isin(tr_norms).sum())
    va = va[~va['norm'].isin(tr_norms)].reset_index(drop=True)
    te = te[~te['norm'].isin(tr_norms)].reset_index(drop=True)
    return tr.reset_index(drop=True), va, te, {'val_dups_removed': va_removed, 'test_dups_removed': te_removed}


def tokenizer_diagnostics(texts, tok, enc_name, lang):
    unk_id = tok.unk_token_id
    unk_tokens = 0
    total_tokens = 0
    total_words = 0
    zero_signal_utts = 0
    for txt in texts:
        words = max(1, len(txt.split()))
        total_words += words
        ids = tok.encode(txt, add_special_tokens=False)
        total_tokens += len(ids)
        u = sum(1 for i in ids if i == unk_id) if unk_id is not None else 0
        unk_tokens += u
        if len(ids) == 0 or u == len(ids):
            zero_signal_utts += 1
    return {
        'language': lang,
        'encoder': enc_name,
        'n_utts': len(texts),
        'unk_token_rate_pct': round(100.0 * unk_tokens / max(1, total_tokens), 3),
        'zero_signal_utt_pct': round(100.0 * zero_signal_utts / max(1, len(texts)), 3),
        'fertility_tokens_per_word': round(total_tokens / max(1, total_words), 3),
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--stage', choices=['all', 'encode', 'eval'], default='all')
    parser.add_argument('--lang', default='all')
    parser.add_argument('--enc', default='all')
    args = parser.parse_args()

    t0 = time.perf_counter()
    np.random.seed(SEED)
    torch.manual_seed(SEED)
    torch.set_num_threads(min(8, os.cpu_count() or 4))

    langs_to_run = ['en-US', 'te-IN', 'hi-IN'] if args.lang == 'all' else [args.lang]
    encs_to_run = ['en', 'pm', 'e5'] if args.enc == 'all' else [args.enc]

    if args.stage in ('encode', 'all'):
        for l in langs_to_run:
            for e in encs_to_run:
                encode_and_cache(e, l)
        if args.stage == 'encode':
            return

    print('[Phase20 MASSIVE] Loading cached encoders for tokenizer diagnostics...', flush=True)
    enc_en = SentenceTransformer(MODEL_IDS['en'], device='cpu', local_files_only=True)
    enc_pm = SentenceTransformer(MODEL_IDS['pm'], device='cpu', local_files_only=True)
    enc_e5 = SentenceTransformer(MODEL_IDS['e5'], device='cpu', local_files_only=True)

    summary_rows = []
    diag_rows = []
    sel_rows = []
    per_class_rows = []
    confusion_rows = []
    per_query_store = {}

    for lang in ['en-US', 'te-IN', 'hi-IN']:
        print(f'\n[MASSIVE] Evaluating language={lang}...', flush=True)
        tr, va, te, audit = load_massive_lang(lang)
        le = LabelEncoder()
        y_tr = le.fit_transform(tr['intent'])
        y_va = le.transform(va['intent'])
        y_te = le.transform(te['intent'])
        classes = le.classes_

        x_tr_txt = tr['text'].tolist()
        x_va_txt = va['text'].tolist()
        x_te_txt = te['text'].tolist()

        diag_rows.append(tokenizer_diagnostics(x_te_txt, enc_en.tokenizer, 'all-MiniLM-L6-v2', lang))
        diag_rows.append(tokenizer_diagnostics(x_te_txt, enc_pm.tokenizer, 'paraphrase-multilingual-MiniLM-L12-v2', lang))
        diag_rows.append(tokenizer_diagnostics(x_te_txt, enc_e5.tokenizer, 'multilingual-e5-small', lang))

        # 1. Word TF-IDF (dev C-tuned)
        w_vec = TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True, max_features=16000)
        Xw_tr = w_vec.fit_transform(x_tr_txt)
        Xw_va = w_vec.transform(x_va_txt)
        Xw_te = w_vec.transform(x_te_txt)
        best_c_w, best_f1_w = 2.0, -1.0
        for c in [2.0, 5.0]:
            clf = LogisticRegression(C=c, max_iter=80, tol=5e-3, n_jobs=1).fit(Xw_tr, y_tr)
            f1v = f1_score(y_va, clf.predict(Xw_va), average='macro')
            if f1v > best_f1_w:
                best_f1_w, best_c_w = f1v, c
        tf = time.perf_counter()
        clf_w = LogisticRegression(C=best_c_w, max_iter=80, tol=5e-3, n_jobs=1).fit(Xw_tr, y_tr)
        fit_w = (time.perf_counter() - tf) * 1000.0
        ti = time.perf_counter()
        probs_w = clf_w.predict_proba(Xw_te)
        inf_w = (time.perf_counter() - ti) * 1000.0 / len(x_te_txt)

        # 2. Char TF-IDF (3-5)
        c_vec = TfidfVectorizer(analyzer='char_wb', ngram_range=(3, 5), sublinear_tf=True, min_df=2, max_features=20000)
        Xc_tr = c_vec.fit_transform(x_tr_txt)
        Xc_va = c_vec.transform(x_va_txt)
        Xc_te = c_vec.transform(x_te_txt)
        tf = time.perf_counter()
        clf_c = LogisticRegression(C=3.0, max_iter=80, tol=5e-3, n_jobs=1).fit(Xc_tr, y_tr)
        fit_c = (time.perf_counter() - tf) * 1000.0
        ti = time.perf_counter()
        probs_c = clf_c.predict_proba(Xc_te)
        inf_c = (time.perf_counter() - ti) * 1000.0 / len(x_te_txt)

        # 3. Hybrid Word + Char + LogReg
        Xh_tr = hstack([Xw_tr, Xc_tr])
        Xh_va = hstack([Xw_va, Xc_va])
        Xh_te = hstack([Xw_te, Xc_te])
        tf = time.perf_counter()
        clf_h = LogisticRegression(C=3.0, max_iter=80, tol=5e-3, n_jobs=1).fit(Xh_tr, y_tr)
        fit_h = (time.perf_counter() - tf) * 1000.0
        ti = time.perf_counter()
        probs_h = clf_h.predict_proba(Xh_te)
        inf_h = (time.perf_counter() - ti) * 1000.0 / len(x_te_txt)
        pva_h = clf_h.predict_proba(Xh_va)

        # 4. Hybrid Word + Char + Calibrated LinearSVC
        tf = time.perf_counter()
        clf_svm = CalibratedClassifierCV(LinearSVC(C=1.2, random_state=SEED), cv=3, method='sigmoid').fit(Xh_tr, y_tr)
        fit_svm = (time.perf_counter() - tf) * 1000.0
        ti = time.perf_counter()
        probs_svm = clf_svm.predict_proba(Xh_te)
        inf_svm = (time.perf_counter() - ti) * 1000.0 / len(x_te_txt)

        # 5. English-only all-MiniLM-L6-v2 + LogReg
        En_tr, En_va, En_te, inf_en = encode_and_cache('en', lang)
        tf = time.perf_counter()
        clf_en = LogisticRegression(C=4.0, max_iter=80, tol=5e-3, n_jobs=1).fit(En_tr, y_tr)
        fit_en = (time.perf_counter() - tf) * 1000.0
        probs_en = clf_en.predict_proba(En_te)

        # 6. paraphrase-multilingual-MiniLM-L12-v2 + LogReg
        Pm_tr, Pm_va, Pm_te, inf_pm = encode_and_cache('pm', lang)
        best_c_pm, best_f1_pm = 5.0, -1.0
        for c in [3.0, 8.0]:
            clf = LogisticRegression(C=c, max_iter=80, tol=5e-3, n_jobs=1).fit(Pm_tr, y_tr)
            f1v = f1_score(y_va, clf.predict(Pm_va), average='macro')
            if f1v > best_f1_pm:
                best_f1_pm, best_c_pm = f1v, c
        tf = time.perf_counter()
        clf_pm = LogisticRegression(C=best_c_pm, max_iter=80, tol=5e-3, n_jobs=1).fit(Pm_tr, y_tr)
        fit_pm = (time.perf_counter() - tf) * 1000.0
        probs_pm = clf_pm.predict_proba(Pm_te)
        pva_pm = clf_pm.predict_proba(Pm_va)

        # 7. multilingual-e5-small + LogReg
        E5_tr, E5_va, E5_te, inf_e5 = encode_and_cache('e5', lang)
        best_c_e5, best_f1_e5 = 5.0, -1.0
        for c in [3.0, 8.0]:
            clf = LogisticRegression(C=c, max_iter=80, tol=5e-3, n_jobs=1).fit(E5_tr, y_tr)
            f1v = f1_score(y_va, clf.predict(E5_va), average='macro')
            if f1v > best_f1_e5:
                best_f1_e5, best_c_e5 = f1v, c
        tf = time.perf_counter()
        clf_e5 = LogisticRegression(C=best_c_e5, max_iter=80, tol=5e-3, n_jobs=1).fit(E5_tr, y_tr)
        fit_e5 = (time.perf_counter() - tf) * 1000.0
        probs_e5 = clf_e5.predict_proba(E5_te)
        pva_e5 = clf_e5.predict_proba(E5_va)

        # 8. Language-Aware Calibrated Fusion (HybridLex + mMiniLM + mE5, dev-tuned convex simplex weights)
        best_w = (0.3, 0.35, 0.35)
        best_f1_ens = -1.0
        for wl in [0.1, 0.25, 0.35, 0.5]:
            for wp in [0.2, 0.35, 0.5]:
                we = round(1.0 - wl - wp, 4)
                if we < 0:
                    continue
                pva_ens = wl * pva_h + wp * pva_pm + we * pva_e5
                f1v = f1_score(y_va, pva_ens.argmax(axis=1), average='macro')
                if f1v > best_f1_ens:
                    best_f1_ens = f1v
                    best_w = (wl, wp, we)
        probs_ens = best_w[0] * probs_h + best_w[1] * probs_pm + best_w[2] * probs_e5

        models_eval = [
            (f'Word-TFIDF+LogReg(C={best_c_w})', probs_w, fit_w, inf_w),
            ('Char3-5-TFIDF+LogReg', probs_c, fit_c, inf_c),
            ('Hybrid-Word+Char+LogReg', probs_h, fit_h, inf_h),
            ('Hybrid-Word+Char+CalibSVM', probs_svm, fit_svm, inf_svm),
            ('all-MiniLM-L6-v2+LogReg', probs_en, fit_en, inf_en),
            (f'paraphrase-mMiniLM-L12+LogReg(C={best_c_pm})', probs_pm, fit_pm, inf_pm),
            (f'multilingual-e5-small+LogReg(C={best_c_e5})', probs_e5, fit_e5, inf_e5),
            (f'LangAware-CalibEnsemble(w={best_w[0]}/{best_w[1]}/{best_w[2]})', probs_ens, fit_h + fit_pm + fit_e5, inf_h + inf_pm + inf_e5),
        ]

        per_query_store[lang] = {'n_test': len(y_te), 'dups_removed': audit, 'models': {}, 'best_weights': best_w}
        for mname, probs, fms, ims in models_eval:
            pred = probs.argmax(axis=1)
            correct = (pred == y_te).astype(int)
            acc = accuracy_score(y_te, pred) * 100.0
            ci_lo, ci_hi = bootstrap_ci(correct)
            mf1 = f1_score(y_te, pred, average='macro') * 100.0
            wf1 = f1_score(y_te, pred, average='weighted') * 100.0
            brier = multiclass_brier(y_te, probs)
            ece = compute_ece_multiclass(y_te, probs)
            nll = float(log_loss(y_te, np.clip(probs, 1e-7, 1.0), labels=list(range(len(classes)))))
            conf = probs.max(axis=1)
            cov_mask = conf >= 0.40
            sel_acc = accuracy_score(y_te[cov_mask], pred[cov_mask]) * 100.0 if cov_mask.sum() > 0 else 0.0
            cov_pct = 100.0 * cov_mask.mean()

            summary_rows.append({
                'language': lang,
                'model': mname,
                'n_train': len(y_tr),
                'n_val': len(y_va),
                'n_test': len(y_te),
                'test_dups_removed': audit['test_dups_removed'],
                'accuracy_pct': round(acc, 2),
                'acc_ci95_lo': round(ci_lo, 2),
                'acc_ci95_hi': round(ci_hi, 2),
                'macro_f1_pct': round(mf1, 2),
                'weighted_f1_pct': round(wf1, 2),
                'brier_score': round(brier, 4),
                'ece': round(ece, 4),
                'nll': round(nll, 4),
                'sel_acc_0.40_pct': round(sel_acc, 2),
                'cov_0.40_pct': round(cov_pct, 2),
                'fit_ms': round(fms, 1),
                'latency_ms_per_q': round(ims, 3),
            })
            per_query_store[lang]['models'][mname] = correct.tolist()

            # Selective prediction sweeps on top 4 key models
            if mname.startswith(('Hybrid-Word+Char+LogReg', 'all-MiniLM', 'paraphrase-mMiniLM', 'multilingual-e5', 'LangAware')):
                for thr in [0.30, 0.40, 0.50, 0.60, 0.70]:
                    m_thr = conf >= thr
                    s_acc = accuracy_score(y_te[m_thr], pred[m_thr]) * 100.0 if m_thr.sum() > 0 else 0.0
                    sel_rows.append({
                        'language': lang,
                        'model': mname,
                        'threshold': thr,
                        'coverage_pct': round(100.0 * m_thr.mean(), 2),
                        'selective_acc_pct': round(s_acc, 2),
                        'abstained_pct': round(100.0 * (1.0 - m_thr.mean()), 2),
                    })

        # Confusion + per-class breakdown for best ensemble
        pred_best = probs_ens.argmax(axis=1)
        all_labels = list(range(len(classes)))
        rep = classification_report(y_te, pred_best, labels=all_labels, target_names=classes, output_dict=True, zero_division=0)
        for cls_name in classes:
            per_class_rows.append({
                'language': lang,
                'intent': cls_name,
                'precision_pct': round(rep[cls_name]['precision'] * 100.0, 2),
                'recall_pct': round(rep[cls_name]['recall'] * 100.0, 2),
                'f1_pct': round(rep[cls_name]['f1-score'] * 100.0, 2),
                'support': int(rep[cls_name]['support']),
            })
        cm = confusion_matrix(y_te, pred_best, labels=all_labels)
        np.fill_diagonal(cm, 0)
        flat_idx = np.argsort(cm.ravel())[::-1][:10]
        for idx in flat_idx:
            r, c = divmod(idx, len(classes))
            if cm[r, c] > 0:
                confusion_rows.append({
                    'language': lang,
                    'true_intent': classes[r],
                    'pred_intent': classes[c],
                    'count': int(cm[r, c]),
                })
        # Flush checkpoints after every language
        pd.DataFrame(summary_rows).to_csv(f'{OUT_DIR}/Phase20_MASSIVE_Results.csv', index=False)
        pd.DataFrame(diag_rows).to_csv(f'{OUT_DIR}/Phase20_Multilingual_Diagnostics.csv', index=False)
        print(f'[MASSIVE] Saved checkpoint after {lang} ({time.perf_counter()-t0:.1f}s)', flush=True)

    pd.DataFrame(summary_rows).to_csv(f'{OUT_DIR}/Phase20_MASSIVE_Results.csv', index=False)
    pd.DataFrame(diag_rows).to_csv(f'{OUT_DIR}/Phase20_Multilingual_Diagnostics.csv', index=False)
    pd.DataFrame(sel_rows).to_csv(f'{OUT_DIR}/Phase20_SelectivePrediction.csv', index=False)
    pd.DataFrame(per_class_rows).to_csv(f'{OUT_DIR}/Phase20_MASSIVE_PerClass.csv', index=False)
    pd.DataFrame(confusion_rows).to_csv(f'{OUT_DIR}/Phase20_MASSIVE_Confusions.csv', index=False)
    with open(f'{OUT_DIR}/Phase20_MASSIVE_PerQuery.json', 'w') as f:
        json.dump(per_query_store, f)

    print('\n=== PHASE 19 MASSIVE SUMMARY ===')
    print(pd.DataFrame(summary_rows)[['language', 'model', 'accuracy_pct', 'macro_f1_pct', 'ece', 'sel_acc_0.40_pct']].to_string(index=False))
    print('\n=== TOKENIZER DIAGNOSTICS ===')
    print(pd.DataFrame(diag_rows).to_string(index=False))
    print(f'\nCompleted MASSIVE Phase 19 evaluation in {time.perf_counter() - t0:.1f}s')


if __name__ == '__main__':
    main()
