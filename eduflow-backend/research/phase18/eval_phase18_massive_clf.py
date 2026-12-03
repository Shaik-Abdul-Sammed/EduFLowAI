import json
import os
import time
import numpy as np
import pandas as pd
import torch
from scipy.sparse import hstack
from sentence_transformers import SentenceTransformer
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, brier_score_loss, f1_score, log_loss
from sklearn.neural_network import MLPClassifier
from sklearn.preprocessing import LabelEncoder

RAW_DIR = '/tmp/phase18_external_raw/massive/extracted/1.1/data'
OUT_DIR = os.path.dirname(os.path.abspath(__file__))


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


def load_massive_lang(lang):
    rows = [json.loads(line) for line in open(f'{RAW_DIR}/{lang}.jsonl')]
    df = pd.DataFrame(rows)
    df['text'] = df['utt'].astype(str).str.strip()
    df['norm'] = df['text'].str.lower().str.replace(r'\s+', ' ', regex=True)
    tr = df[df['partition'] == 'train'].copy()
    va = df[df['partition'] == 'dev'].copy()
    te = df[df['partition'] == 'test'].copy()

    # Strict cross-split duplicate check: remove any test/val utterance seen verbatim in train
    tr_norms = set(tr['norm'])
    va_removed = int(va['norm'].isin(tr_norms).sum())
    te_removed = int(te['norm'].isin(tr_norms).sum())
    va = va[~va['norm'].isin(tr_norms)].reset_index(drop=True)
    te = te[~te['norm'].isin(tr_norms)].reset_index(drop=True)
    return tr.reset_index(drop=True), va, te, {'val_dups_removed': va_removed, 'test_dups_removed': te_removed}


def main():
    t0 = time.perf_counter()
    device = 'cuda' if torch.cuda.is_available() else 'cpu'
    enc = SentenceTransformer('sentence-transformers/all-MiniLM-L6-v2', device=device, local_files_only=True)

    summary_rows = []
    per_query_store = {}

    for lang in ['en-US', 'te-IN', 'hi-IN']:
        print(f'[MASSIVE] Starting language {lang}...', flush=True)
        tr, va, te, audit = load_massive_lang(lang)
        le = LabelEncoder()
        y_tr = le.fit_transform(tr['intent'])
        y_va = le.transform(va['intent'])
        y_te = le.transform(te['intent'])

        x_tr_txt = tr['text'].tolist()
        x_va_txt = va['text'].tolist()
        x_te_txt = te['text'].tolist()

        # 1. Word TF-IDF + LogReg (C tuned on dev/validation)
        w_vec = TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True, max_features=30000)
        Xw_tr = w_vec.fit_transform(x_tr_txt)
        Xw_va = w_vec.transform(x_va_txt)
        Xw_te = w_vec.transform(x_te_txt)
        best_c_w, best_f1_w = 2.0, -1.0
        for c in [1.0, 2.0, 5.0]:
            clf = LogisticRegression(C=c, max_iter=150, tol=1e-3, n_jobs=1)
            clf.fit(Xw_tr, y_tr)
            f1v = f1_score(y_va, clf.predict(Xw_va), average='macro')
            if f1v > best_f1_w:
                best_f1_w, best_c_w = f1v, c
        t_fit = time.perf_counter()
        clf_w = LogisticRegression(C=best_c_w, max_iter=150, tol=1e-3, n_jobs=1).fit(Xw_tr, y_tr)
        fit_ms_w = (time.perf_counter() - t_fit) * 1000.0
        t_inf = time.perf_counter()
        probs_w = clf_w.predict_proba(Xw_te)
        inf_ms_w = (time.perf_counter() - t_inf) * 1000.0 / len(x_te_txt)

        # 2. Char N-gram (3-5) + LogReg
        c_vec = TfidfVectorizer(analyzer='char_wb', ngram_range=(3, 5), sublinear_tf=True, min_df=2, max_features=35000)
        Xc_tr = c_vec.fit_transform(x_tr_txt)
        Xc_va = c_vec.transform(x_va_txt)
        Xc_te = c_vec.transform(x_te_txt)
        t_fit = time.perf_counter()
        clf_c = LogisticRegression(C=3.0, max_iter=150, tol=1e-3, n_jobs=1).fit(Xc_tr, y_tr)
        fit_ms_c = (time.perf_counter() - t_fit) * 1000.0
        t_inf = time.perf_counter()
        probs_c = clf_c.predict_proba(Xc_te)
        inf_ms_c = (time.perf_counter() - t_inf) * 1000.0 / len(x_te_txt)

        # 3. Hybrid Word + Char (3-5) + LogReg
        Xh_tr = hstack([Xw_tr, Xc_tr])
        Xh_te = hstack([Xw_te, Xc_te])
        t_fit = time.perf_counter()
        clf_h = LogisticRegression(C=3.0, max_iter=150, tol=1e-3, n_jobs=1).fit(Xh_tr, y_tr)
        fit_ms_h = (time.perf_counter() - t_fit) * 1000.0
        t_inf = time.perf_counter()
        probs_h = clf_h.predict_proba(Xh_te)
        inf_ms_h = (time.perf_counter() - t_inf) * 1000.0 / len(x_te_txt)

        # 4. MiniLM-384 + LogisticRegression
        Em_tr = enc.encode(x_tr_txt, normalize_embeddings=True, batch_size=256, show_progress_bar=False)
        t_inf = time.perf_counter()
        Em_te = enc.encode(x_te_txt, normalize_embeddings=True, batch_size=256, show_progress_bar=False)
        enc_ms = (time.perf_counter() - t_inf) * 1000.0 / len(x_te_txt)
        t_fit = time.perf_counter()
        clf_m = LogisticRegression(C=4.0, max_iter=150, tol=1e-3, n_jobs=1).fit(Em_tr, y_tr)
        fit_ms_m = (time.perf_counter() - t_fit) * 1000.0
        probs_m = clf_m.predict_proba(Em_te)

        # 5. Hybrid Ensemble (Word+Char + MiniLM prob fusion, weight tuned on dev)
        Em_va = enc.encode(x_va_txt, normalize_embeddings=True, batch_size=128, show_progress_bar=False)
        pva_h = clf_h.predict_proba(hstack([Xw_va, Xc_va]))
        pva_m = clf_m.predict_proba(Em_va)
        best_w, best_ens_f1 = 0.7, -1.0
        for w in [0.5, 0.7, 0.85, 0.95]:
            pva_ens = w * pva_h + (1.0 - w) * pva_m
            f1v = f1_score(y_va, pva_ens.argmax(axis=1), average='macro')
            if f1v > best_ens_f1:
                best_ens_f1, best_w = f1v, w
        probs_ens = best_w * probs_h + (1.0 - best_w) * probs_m

        models_eval = [
            (f'Word-TFIDF+LogReg (C={best_c_w})', probs_w, fit_ms_w, inf_ms_w),
            ('Char3-5-TFIDF+LogReg', probs_c, fit_ms_c, inf_ms_c),
            ('Hybrid-Word+Char+LogReg', probs_h, fit_ms_h, inf_ms_h),
            ('MiniLM-384+LogReg', probs_m, fit_ms_m, enc_ms),
            (f'Ensemble(Lex+MiniLM w={best_w})', probs_ens, fit_ms_h + fit_ms_m, inf_ms_h + enc_ms),
        ]
        per_query_store[lang] = {'n_test': len(y_te), 'dups_removed': audit, 'models': {}}
        for mname, probs, fms, ims in models_eval:
            pred = probs.argmax(axis=1)
            acc = accuracy_score(y_te, pred) * 100.0
            mf1 = f1_score(y_te, pred, average='macro') * 100.0
            brier = multiclass_brier(y_te, probs)
            ece = compute_ece_multiclass(y_te, probs)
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
                'macro_f1_pct': round(mf1, 2),
                'brier_score': round(brier, 4),
                'ece': round(ece, 4),
                'sel_acc_at_0.40_pct': round(sel_acc, 2),
                'coverage_at_0.40_pct': round(cov_pct, 2),
                'fit_ms': round(fms, 1),
                'latency_ms_per_q': round(ims, 3),
            })
            per_query_store[lang]['models'][mname] = (pred == y_te).astype(int).tolist()
        print(f'[MASSIVE] Finished language {lang} in {time.perf_counter()-t0:.1f}s cumulative', flush=True)

    df_out = pd.DataFrame(summary_rows)
    df_out.to_csv(f'{OUT_DIR}/Phase18_MASSIVE_Results.csv', index=False)
    with open(f'{OUT_DIR}/Phase18_MASSIVE_PerQuery.json', 'w') as f:
        json.dump(per_query_store, f)
    print(df_out.to_string(index=False))
    print(f'Completed MASSIVE multilingual evaluation in {time.perf_counter() - t0:.2f}s')


if __name__ == '__main__':
    main()
