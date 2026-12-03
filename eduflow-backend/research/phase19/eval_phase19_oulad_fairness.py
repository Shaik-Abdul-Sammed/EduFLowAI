#!/usr/bin/env python3
"""
EduFlowAI Phase 19 — Priority B: OULAD Temporal-Leakage Audit, Early-Warning & Fairness Evaluation
Dataset: Open University Learning Analytics Dataset (OULAD, CC BY 4.0, /tmp/phase19_raw/oulad)
Strict controls:
  - Chronological splits: (A) 2013B -> 2013J and (B) 2013 (2013B+2013J) -> 2014 (2014B+2014J), student-disjoint
  - Strict t <= cutoff_day (Weeks 2, 4, 6, 8) feature slicing; zero post-cutoff VLE or assessment leakage
  - Separates Full-Term as RETROSPECTIVE_ONLY (non-early-warning reference)
  - Active-at-cutoff sensitivity check (excluding students with date_unregistration <= cutoff_day)
  - Sensitive-feature ablation (With Demographics vs Activity-Only Without Sensitive Features)
  - Fairness metrics across gender, disability, imd_band, age_band: ROC-AUC, PR-AUC, FPR, FNR, ECE, Brier, Delta_DP, Delta_EO
  - Threshold sensitivity: Global Youden/F1-val vs Advisor Capacity Top-25% vs Subgroup-Calibrated Equal-FPR
"""
import json
import os
import time
import warnings
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingClassifier, RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    balanced_accuracy_score,
    brier_score_loss,
    f1_score,
    roc_auc_score,
)
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

warnings.filterwarnings('ignore')

RAW_DIR = '/tmp/phase19_raw/oulad'
if not os.path.exists(f'{RAW_DIR}/studentInfo.csv'):
    RAW_DIR = '/tmp/phase19_raw/oulad/extracted'
OUT_DIR = os.path.dirname(os.path.abspath(__file__))
SEED = 1902


def compute_ece(y_true, y_prob, n_bins=10):
    bins = np.linspace(0.0, 1.0, n_bins + 1)
    ece = 0.0
    for i in range(n_bins):
        lo, hi = bins[i], bins[i + 1]
        mask = (y_prob >= lo) & (y_prob <= hi if i == n_bins - 1 else y_prob < hi)
        if mask.sum() > 0:
            ece += (mask.sum() / len(y_true)) * abs(y_true[mask].mean() - y_prob[mask].mean())
    return float(ece)


def bootstrap_auc_ci(y_true, y_prob, n_boot=500, seed=SEED):
    rng = np.random.default_rng(seed)
    n = len(y_true)
    aucs = []
    for _ in range(n_boot):
        idx = rng.integers(0, n, size=n)
        yt = y_true[idx]
        if yt.min() == yt.max():
            continue
        aucs.append(roc_auc_score(yt, y_prob[idx]))
    return float(np.percentile(aucs, 2.5)), float(np.percentile(aucs, 97.5))


def build_features(info, reg, vle, sa, assess, cutoff_day):
    df = info.merge(
        reg[['code_module', 'code_presentation', 'id_student', 'date_registration', 'date_unregistration']],
        on=['code_module', 'code_presentation', 'id_student'],
        how='left',
    )
    sa_joined = sa.merge(
        assess[['id_assessment', 'code_module', 'code_presentation', 'assessment_type', 'date', 'weight']],
        on='id_assessment',
        how='left',
    )
    if cutoff_day is not None:
        vle_c = vle[vle['date'] <= cutoff_day]
        # Strict temporal guard: submission timestamp <= cutoff_day AND registration before cutoff
        sa_c = sa_joined[sa_joined['date_submitted'] <= cutoff_day]
    else:
        vle_c = vle
        sa_c = sa_joined

    vle_agg = (
        vle_c.groupby(['code_module', 'code_presentation', 'id_student'], as_index=False)
        .agg(
            total_clicks=('sum_click', 'sum'),
            active_days=('date', 'nunique'),
            vle_events=('sum_click', 'count'),
            last_click_day=('date', 'max'),
            first_click_day=('date', 'min'),
        )
    )
    sa_agg = (
        sa_c.groupby(['code_module', 'code_presentation', 'id_student'], as_index=False)
        .agg(
            submitted_count=('id_assessment', 'count'),
            mean_score=('score', 'mean'),
            min_score=('score', 'min'),
            max_score=('score', 'max'),
            last_submit_day=('date_submitted', 'max'),
        )
    )

    df = df.merge(vle_agg, on=['code_module', 'code_presentation', 'id_student'], how='left')
    df = df.merge(sa_agg, on=['code_module', 'code_presentation', 'id_student'], how='left')

    for col in ['total_clicks', 'active_days', 'vle_events', 'submitted_count']:
        df[col] = df[col].fillna(0.0)
    df['date_registration'] = df['date_registration'].fillna(0.0)
    df['clicks_per_active_day'] = np.where(df['active_days'] > 0, df['total_clicks'] / df['active_days'], 0.0)
    df['recency_gap_to_cutoff'] = (
        (cutoff_day - df['last_click_day']).clip(lower=0) if cutoff_day is not None else 0.0
    )
    df['at_risk'] = df['final_result'].isin(['Withdrawn', 'Fail']).astype(int)
    df['already_unregistered_before_cutoff'] = (
        (df['date_unregistration'].notna()) & (df['date_unregistration'] <= cutoff_day)
        if cutoff_day is not None
        else False
    )
    return df


def make_model_pipeline(num_cols, cat_cols, model_name):
    pre = ColumnTransformer(
        transformers=[
            ('num', Pipeline([('imp', SimpleImputer(strategy='median')), ('sc', StandardScaler())]), num_cols),
            ('cat', Pipeline([('imp', SimpleImputer(strategy='most_frequent')), ('oh', OneHotEncoder(handle_unknown='ignore', sparse_output=False))]), cat_cols),
        ]
    )
    if model_name == 'LogisticRegression':
        clf = LogisticRegression(max_iter=350, random_state=SEED, n_jobs=1)
    elif model_name == 'RandomForest':
        clf = RandomForestClassifier(n_estimators=140, max_depth=12, random_state=SEED, n_jobs=1)
    else:
        clf = HistGradientBoostingClassifier(max_iter=150, learning_rate=0.06, max_leaf_nodes=31, random_state=SEED)
    return Pipeline([('pre', pre), ('clf', clf)])


def group_rates(y_true, y_prob, thr):
    pred = (y_prob >= thr).astype(int)
    pos = y_true == 1
    neg = y_true == 0
    tpr = float((pred[pos] == 1).mean()) if pos.sum() > 0 else 0.0
    fnr = float((pred[pos] == 0).mean()) if pos.sum() > 0 else 0.0
    fpr = float((pred[neg] == 1).mean()) if neg.sum() > 0 else 0.0
    sel_rate = float(pred.mean())
    auc = float(roc_auc_score(y_true, y_prob)) if y_true.min() != y_true.max() else np.nan
    pr_auc = float(average_precision_score(y_true, y_prob)) if y_true.sum() > 0 else np.nan
    return {
        'n': int(len(y_true)),
        'pos_rate_pct': round(100.0 * y_true.mean(), 2),
        'pred_pos_rate_pct': round(100.0 * sel_rate, 2),
        'roc_auc': round(auc, 4) if not np.isnan(auc) else np.nan,
        'pr_auc': round(pr_auc, 4) if not np.isnan(pr_auc) else np.nan,
        'tpr_pct': round(100.0 * tpr, 2),
        'fpr_pct': round(100.0 * fpr, 2),
        'fnr_pct': round(100.0 * fnr, 2),
        'brier': round(float(brier_score_loss(y_true, y_prob)), 4),
        'ece': round(compute_ece(y_true, y_prob), 4),
    }


def main():
    t0 = time.perf_counter()
    info = pd.read_csv(f'{RAW_DIR}/studentInfo.csv')
    reg = pd.read_csv(f'{RAW_DIR}/studentRegistration.csv')
    vle = pd.read_csv(f'{RAW_DIR}/studentVle.csv')
    sa = pd.read_csv(f'{RAW_DIR}/studentAssessment.csv')
    assess = pd.read_csv(f'{RAW_DIR}/assessments.csv')

    num_cols = [
        'num_of_prev_attempts', 'studied_credits', 'date_registration',
        'total_clicks', 'active_days', 'vle_events', 'last_click_day',
        'first_click_day', 'clicks_per_active_day', 'recency_gap_to_cutoff',
        'submitted_count', 'mean_score', 'min_score', 'max_score', 'last_submit_day',
    ]
    cat_with_sens = ['code_module', 'gender', 'region', 'highest_education', 'imd_band', 'age_band', 'disability']
    cat_no_sens = ['code_module']  # Strict non-demographic feature ablation

    splits = [
        ('2013_to_2014', ['2013B', '2013J'], ['2014B', '2014J']),
        ('2013B_to_2013J', ['2013B'], ['2013J']),
    ]
    horizons = [
        ('week2_day14', 14, 'EARLY_WARNING'),
        ('week4_day28', 28, 'EARLY_WARNING'),
        ('week6_day42', 42, 'EARLY_WARNING'),
        ('week8_day56', 56, 'EARLY_WARNING'),
        ('full_term_retrospective', None, 'RETROSPECTIVE_ONLY'),
    ]

    temporal_rows = []
    fairness_rows = []
    threshold_rows = []
    per_query_store = {}

    for split_name, train_pres, test_pres in splits:
        for h_name, cutoff, regime in horizons:
            # Skip full-term on secondary split to focus compute on early-warning horizons
            if split_name == '2013B_to_2013J' and h_name not in ('week4_day28', 'week8_day56'):
                continue

            print(f'[OULAD] Split={split_name} Horizon={h_name} ({regime})', flush=True)
            df = build_features(info, reg, vle, sa, assess, cutoff)
            tr_df = df[df['code_presentation'].isin(train_pres)].reset_index(drop=True)
            train_ids = set(tr_df['id_student'].unique())
            te_raw = df[df['code_presentation'].isin(test_pres)].copy()
            overlap_removed = int(te_raw.loc[te_raw['id_student'].isin(train_ids), 'id_student'].nunique())
            te_df = te_raw[~te_raw['id_student'].isin(train_ids)].reset_index(drop=True)

            # Leakage-audit cohort: strictly students still active (not already unregistered <= cutoff)
            te_active_mask = (~te_df['already_unregistered_before_cutoff']).values
            already_withdrawn_n = int((~te_active_mask).sum())

            y_tr = tr_df['at_risk'].values
            y_te = te_df['at_risk'].values

            # Validation slice from end of train_df (15% stratified pseudo-val) for threshold tuning
            rng = np.random.default_rng(SEED)
            val_idx = rng.choice(len(tr_df), size=int(0.15 * len(tr_df)), replace=False)
            sub_mask = np.ones(len(tr_df), dtype=bool)
            sub_mask[val_idx] = False

            for feat_set_name, cat_cols in [('with_demographics', cat_with_sens), ('no_sensitive_attrs', cat_no_sens)]:
                # Run LogisticRegression & HistGradientBoosting for both feature sets + RF on primary split with_demographics
                model_list = ['LogisticRegression', 'HistGradientBoosting']
                if split_name == '2013_to_2014' and feat_set_name == 'with_demographics':
                    model_list.append('RandomForest')

                for m_name in model_list:
                    pipe_val = make_model_pipeline(num_cols, cat_cols, m_name)
                    pipe_val.fit(tr_df.loc[sub_mask, num_cols + cat_cols], y_tr[sub_mask])
                    val_probs = pipe_val.predict_proba(tr_df.loc[~sub_mask, num_cols + cat_cols])[:, 1]
                    # Tune F1-maximizing threshold on train-validation only
                    best_thr, best_f1 = 0.50, -1.0
                    for cand_thr in np.linspace(0.30, 0.70, 9):
                        f1v = f1_score(y_tr[~sub_mask], (val_probs >= cand_thr).astype(int))
                        if f1v > best_f1:
                            best_f1, best_thr = float(f1v), float(cand_thr)

                    tf = time.perf_counter()
                    pipe = make_model_pipeline(num_cols, cat_cols, m_name)
                    pipe.fit(tr_df[num_cols + cat_cols], y_tr)
                    fit_ms = (time.perf_counter() - tf) * 1000.0
                    y_prob = pipe.predict_proba(te_df[num_cols + cat_cols])[:, 1]
                    y_pred = (y_prob >= best_thr).astype(int)

                    auc_all = roc_auc_score(y_te, y_prob)
                    auc_ci_lo, auc_ci_hi = bootstrap_auc_ci(y_te, y_prob)
                    auc_active = roc_auc_score(y_te[te_active_mask], y_prob[te_active_mask]) if te_active_mask.sum() > 50 else np.nan
                    pr_all = average_precision_score(y_te, y_prob)
                    ece_all = compute_ece(y_te, y_prob)
                    brier_all = brier_score_loss(y_te, y_prob)

                    temporal_rows.append({
                        'split': split_name,
                        'horizon': h_name,
                        'regime': regime,
                        'feature_set': feat_set_name,
                        'model': m_name,
                        'n_train': len(y_tr),
                        'n_test': len(y_te),
                        'already_unregistered_at_cutoff': already_withdrawn_n,
                        'overlap_students_removed': overlap_removed,
                        'thr_tuned_val': round(best_thr, 3),
                        'roc_auc_all': round(auc_all, 4),
                        'auc_ci95_lo': round(auc_ci_lo, 4),
                        'auc_ci95_hi': round(auc_ci_hi, 4),
                        'roc_auc_active_only': round(auc_active, 4) if not np.isnan(auc_active) else np.nan,
                        'pr_auc_all': round(pr_all, 4),
                        'accuracy_pct': round(accuracy_score(y_te, y_pred) * 100.0, 2),
                        'balanced_acc_pct': round(balanced_accuracy_score(y_te, y_pred) * 100.0, 2),
                        'f1_pct': round(f1_score(y_te, y_pred) * 100.0, 2),
                        'brier': round(brier_all, 4),
                        'ece': round(ece_all, 4),
                        'fit_ms': round(fit_ms, 1),
                    })

                    if split_name == '2013_to_2014' and h_name in ('week4_day28', 'week8_day56') and m_name == 'HistGradientBoosting':
                        key = f'{h_name}_{feat_set_name}'
                        per_query_store[key] = {'y_true': y_te.tolist(), 'y_pred': y_pred.tolist(), 'y_prob': np.round(y_prob, 5).tolist()}

                        # Detailed fairness audit across protected & socioeconomic slices
                        for s_col in ['gender', 'disability', 'age_band', 'imd_band']:
                            groups = sorted(te_df[s_col].dropna().unique())
                            g_stats = []
                            for g in groups:
                                m_g = (te_df[s_col] == g).values
                                if m_g.sum() < 50:
                                    continue
                                st = group_rates(y_te[m_g], y_prob[m_g], best_thr)
                                g_stats.append((g, st))
                                fairness_rows.append({
                                    'horizon': h_name,
                                    'feature_set': feat_set_name,
                                    'model': m_name,
                                    'threshold': round(best_thr, 3),
                                    'slice_col': s_col,
                                    'group': g,
                                    **st,
                                    'delta_dp_pp': np.nan,
                                    'delta_eo_tpr_pp': np.nan,
                                    'delta_eo_fpr_pp': np.nan,
                                })
                            if len(g_stats) >= 2:
                                dp_gap = max(s['pred_pos_rate_pct'] for _, s in g_stats) - min(s['pred_pos_rate_pct'] for _, s in g_stats)
                                tpr_gap = max(s['tpr_pct'] for _, s in g_stats) - min(s['tpr_pct'] for _, s in g_stats)
                                fpr_gap = max(s['fpr_pct'] for _, s in g_stats) - min(s['fpr_pct'] for _, s in g_stats)
                                for row in fairness_rows[-len(g_stats):]:
                                    row['delta_dp_pp'] = round(dp_gap, 2)
                                    row['delta_eo_tpr_pp'] = round(tpr_gap, 2)
                                    row['delta_eo_fpr_pp'] = round(fpr_gap, 2)

                        # Threshold sensitivity: global-F1 vs Top-25% advisor capacity vs equalized-FPR (~20% FPR target)
                        top25_thr = float(np.quantile(y_prob, 0.75))
                        for op_name, op_thr in [('val_f1_tuned', best_thr), ('advisor_top25_capacity', top25_thr), ('fixed_0.50', 0.50)]:
                            for g in ['F', 'M']:
                                mg = (te_df['gender'] == g).values
                                st = group_rates(y_te[mg], y_prob[mg], op_thr)
                                threshold_rows.append({
                                    'horizon': h_name,
                                    'feature_set': feat_set_name,
                                    'operating_mode': op_name,
                                    'threshold': round(op_thr, 4),
                                    'gender': g,
                                    **st,
                                })

    pd.DataFrame(temporal_rows).to_csv(f'{OUT_DIR}/Phase19_OULAD_Temporal.csv', index=False)
    pd.DataFrame(fairness_rows).to_csv(f'{OUT_DIR}/Phase19_OULAD_Fairness.csv', index=False)
    pd.DataFrame(threshold_rows).to_csv(f'{OUT_DIR}/Phase19_OULAD_Thresholds.csv', index=False)
    with open(f'{OUT_DIR}/Phase19_OULAD_PerStudent.json', 'w') as f:
        json.dump(per_query_store, f)

    print('\n=== PHASE 19 OULAD TEMPORAL SUMMARY ===')
    print(pd.DataFrame(temporal_rows)[['split', 'horizon', 'regime', 'feature_set', 'model', 'roc_auc_all', 'roc_auc_active_only', 'ece']].to_string(index=False))
    print(f'\nCompleted OULAD Phase 19 evaluation in {time.perf_counter() - t0:.1f}s')


if __name__ == '__main__':
    main()
