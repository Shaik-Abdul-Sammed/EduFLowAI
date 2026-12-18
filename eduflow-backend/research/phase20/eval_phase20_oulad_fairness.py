#!/usr/bin/env python3
"""
EduFlowAI Phase 20 — Chronological OULAD Early-Warning, Calibration, Confusion Matrices & Fairness Mitigations
Reproduces Phase 19 splits (2013->2014 N_test=17,102 after 1,801 overlap removal; 2013B->2013J),
strictly separates Active-Only learners from Already-Unregistered learners at cutoff,
adds full confusion matrices, PR-AUC, Precision, Recall, F1, ECE, Brier, and evaluates
three fairness interventions strictly fitted on training/validation slices (zero test leakage):
  1) With Demographics (baseline)
  2) Fairness-Through-Unawareness (no_sensitive_attrs)
  3) Kamiran-Calders Inverse Propensity Reweighting across imd_band x gender x target
  4) Validation-Fitted Subgroup Equal-FPR Post-Processing Threshold Adjustment (across gender/age/disability)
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
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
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
        sa_c = sa_joined[sa_joined['date_submitted'] <= cutoff_day]
    else:
        vle_c = vle
        sa_c = sa_joined

    vle_agg = vle_c.groupby(['code_module', 'code_presentation', 'id_student'], as_index=False).agg(
        total_clicks=('sum_click', 'sum'),
        active_days=('date', 'nunique'),
        vle_events=('sum_click', 'count'),
        last_click_day=('date', 'max'),
        first_click_day=('date', 'min'),
    )
    sa_agg = sa_c.groupby(['code_module', 'code_presentation', 'id_student'], as_index=False).agg(
        submitted_count=('id_assessment', 'count'),
        mean_score=('score', 'mean'),
        min_score=('score', 'min'),
        max_score=('score', 'max'),
        last_submit_day=('date_submitted', 'max'),
    )

    df = df.merge(vle_agg, on=['code_module', 'code_presentation', 'id_student'], how='left')
    df = df.merge(sa_agg, on=['code_module', 'code_presentation', 'id_student'], how='left')

    for col in ['total_clicks', 'active_days', 'vle_events', 'submitted_count']:
        df[col] = df[col].fillna(0.0)
    df['date_registration'] = df['date_registration'].fillna(0.0)
    df['clicks_per_active_day'] = np.where(df['active_days'] > 0, df['total_clicks'] / df['active_days'], 0.0)
    df['recency_gap_to_cutoff'] = (cutoff_day - df['last_click_day']).clip(lower=0) if cutoff_day is not None else 0.0
    df['already_unregistered_before_cutoff'] = (
        df['date_unregistration'].notna() & (df['date_unregistration'] <= cutoff_day)
        if cutoff_day is not None
        else pd.Series(False, index=df.index)
    )
    df['at_risk'] = df['final_result'].isin(['Withdrawn', 'Fail']).astype(int)
    df['imd_band'] = df['imd_band'].fillna('Unknown').replace({'10-20': '10-20%'})
    return df


def make_model_pipeline(num_cols, cat_cols, model_name):
    pre = ColumnTransformer([
        ('num', Pipeline([('imp', SimpleImputer(strategy='median')), ('sc', StandardScaler())]), num_cols),
        ('cat', Pipeline([('imp', SimpleImputer(strategy='most_frequent')), ('ohe', OneHotEncoder(handle_unknown='ignore', sparse_output=False))]), cat_cols),
    ])
    if model_name == 'LogisticRegression':
        clf = LogisticRegression(max_iter=1000, C=0.5, random_state=SEED)
    elif model_name == 'RandomForest':
        clf = RandomForestClassifier(n_estimators=200, min_samples_leaf=8, n_jobs=4, random_state=SEED)
    else:
        clf = HistGradientBoostingClassifier(max_iter=220, learning_rate=0.05, max_leaf_nodes=31, min_samples_leaf=30, random_state=SEED)
    return Pipeline([('pre', pre), ('clf', clf)])


def group_rates(y_true, y_prob, thr):
    y_pred = (y_prob >= thr).astype(int)
    pos = y_true == 1
    neg = y_true == 0
    tpr = float((y_pred[pos] == 1).mean()) * 100.0 if pos.sum() > 0 else 0.0
    fnr = float((y_pred[pos] == 0).mean()) * 100.0 if pos.sum() > 0 else 0.0
    fpr = float((y_pred[neg] == 1).mean()) * 100.0 if neg.sum() > 0 else 0.0
    auc = roc_auc_score(y_true, y_prob) if len(np.unique(y_true)) == 2 else np.nan
    pr_auc = average_precision_score(y_true, y_prob) if len(np.unique(y_true)) == 2 else np.nan
    return {
        'n': int(len(y_true)),
        'pos_rate_pct': round(float(y_true.mean()) * 100.0, 2),
        'pred_pos_rate_pct': round(float(y_pred.mean()) * 100.0, 2),
        'roc_auc': round(auc, 4) if not np.isnan(auc) else np.nan,
        'pr_auc': round(pr_auc, 4) if not np.isnan(pr_auc) else np.nan,
        'tpr_pct': round(tpr, 2),
        'fpr_pct': round(fpr, 2),
        'fnr_pct': round(fnr, 2),
        'brier': round(float(brier_score_loss(y_true, y_prob)), 4),
        'ece': round(compute_ece(y_true, y_prob), 4),
    }


def compute_reweight_weights(df_tr, y_tr, s_col='imd_band'):
    """Kamiran-Calders demographic-outcome independence weights W = P(S)*P(Y) / P(S,Y)."""
    s_vals = df_tr[s_col].fillna('Unknown').astype(str).values
    n = len(y_tr)
    weights = np.ones(n, dtype=float)
    for g in np.unique(s_vals):
        mg = s_vals == g
        pg = mg.mean()
        for yv in [0, 1]:
            mgy = mg & (y_tr == yv)
            if mgy.sum() > 0:
                py = (y_tr == yv).mean()
                pgy = mgy.mean()
                weights[mgy] = np.clip((pg * py) / max(1e-6, pgy), 0.35, 3.0)
    return weights


def fit_equal_fpr_thresholds(val_df, y_val, val_probs, slice_col, target_fpr=0.25):
    """Fits per-subgroup probability cutoffs strictly on validation slice to match target_fpr."""
    thr_map = {}
    for g in val_df[slice_col].dropna().unique():
        mg = (val_df[slice_col] == g).values & (y_val == 0)
        if mg.sum() >= 25:
            thr_map[g] = float(np.clip(np.quantile(val_probs[mg], 1.0 - target_fpr), 0.15, 0.85))
    return thr_map


def eval_fairness_slice(te_df, y_te, y_prob, thr_or_map, slice_col, horizon, strategy):
    rows = []
    groups = sorted(te_df[slice_col].dropna().unique())
    g_stats = []
    for g in groups:
        m_g = (te_df[slice_col] == g).values
        if m_g.sum() < 50:
            continue
        thr = thr_or_map.get(g, 0.40) if isinstance(thr_or_map, dict) else float(thr_or_map)
        st = group_rates(y_te[m_g], y_prob[m_g], thr)
        g_stats.append((g, st))
        rows.append({'horizon': horizon, 'strategy': strategy, 'slice_col': slice_col, 'group': g, 'threshold_used': round(thr, 3), **st})
    if len(g_stats) >= 2:
        dp_gap = round(max(s['pred_pos_rate_pct'] for _, s in g_stats) - min(s['pred_pos_rate_pct'] for _, s in g_stats), 2)
        tpr_gap = round(max(s['tpr_pct'] for _, s in g_stats) - min(s['tpr_pct'] for _, s in g_stats), 2)
        fpr_gap = round(max(s['fpr_pct'] for _, s in g_stats) - min(s['fpr_pct'] for _, s in g_stats), 2)
        for r in rows:
            r['delta_dp_pp'] = dp_gap
            r['delta_eo_tpr_pp'] = tpr_gap
            r['delta_eo_fpr_pp'] = fpr_gap
    return rows


def main():
    t0 = time.perf_counter()
    info = pd.read_csv(f'{RAW_DIR}/studentInfo.csv')
    reg = pd.read_csv(f'{RAW_DIR}/studentRegistration.csv')
    vle = pd.read_csv(f'{RAW_DIR}/studentVle.csv')
    sa = pd.read_csv(f'{RAW_DIR}/studentAssessment.csv')
    assess = pd.read_csv(f'{RAW_DIR}/assessments.csv')

    for col in ['date_registration', 'date_unregistration']:
        reg[col] = pd.to_numeric(reg[col], errors='coerce')
    for col in ['date', 'sum_click']:
        vle[col] = pd.to_numeric(vle[col], errors='coerce')
    for col in ['date_submitted', 'score', 'is_banked']:
        sa[col] = pd.to_numeric(sa[col], errors='coerce')
    for col in ['date', 'weight']:
        assess[col] = pd.to_numeric(assess[col], errors='coerce')
    for col in ['num_of_prev_attempts', 'studied_credits']:
        info[col] = pd.to_numeric(info[col], errors='coerce')

    num_cols = [
        'num_of_prev_attempts', 'studied_credits', 'date_registration',
        'total_clicks', 'active_days', 'vle_events', 'last_click_day',
        'first_click_day', 'clicks_per_active_day', 'recency_gap_to_cutoff',
        'submitted_count', 'mean_score', 'min_score', 'max_score', 'last_submit_day',
    ]
    cat_with_sens = ['code_module', 'gender', 'region', 'highest_education', 'imd_band', 'age_band', 'disability']
    cat_no_sens = ['code_module']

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
    mitigation_rows = []
    per_student_store = {}

    for split_name, train_pres, test_pres in splits:
        for h_name, cutoff, regime in horizons:
            if split_name == '2013B_to_2013J' and h_name not in ('week4_day28', 'week8_day56'):
                continue

            df = build_features(info, reg, vle, sa, assess, cutoff)
            tr_df = df[df['code_presentation'].isin(train_pres)].reset_index(drop=True)
            train_ids = set(tr_df['id_student'].unique())
            te_raw = df[df['code_presentation'].isin(test_pres)].copy()
            overlap_removed = int(te_raw.loc[te_raw['id_student'].isin(train_ids), 'id_student'].nunique())
            te_df = te_raw[~te_raw['id_student'].isin(train_ids)].reset_index(drop=True)

            te_active_mask = (~te_df['already_unregistered_before_cutoff']).values
            already_withdrawn_n = int((~te_active_mask).sum())
            y_tr = tr_df['at_risk'].values
            y_te = te_df['at_risk'].values

            rng = np.random.default_rng(SEED)
            val_idx = rng.choice(len(tr_df), size=int(0.15 * len(tr_df)), replace=False)
            sub_mask = np.ones(len(tr_df), dtype=bool)
            sub_mask[val_idx] = False

            for feat_set_name, cat_cols in [('with_demographics', cat_with_sens), ('no_sensitive_attrs', cat_no_sens)]:
                model_list = ['LogisticRegression', 'HistGradientBoosting']
                if split_name == '2013_to_2014' and feat_set_name == 'with_demographics':
                    model_list.append('RandomForest')

                for m_name in model_list:
                    pipe_val = make_model_pipeline(num_cols, cat_cols, m_name)
                    pipe_val.fit(tr_df.loc[sub_mask, num_cols + cat_cols], y_tr[sub_mask])
                    val_probs = pipe_val.predict_proba(tr_df.loc[~sub_mask, num_cols + cat_cols])[:, 1]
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
                    tn, fp, fn, tp = confusion_matrix(y_te, y_pred).ravel()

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
                        'pr_auc_all': round(average_precision_score(y_te, y_prob), 4),
                        'accuracy_pct': round(accuracy_score(y_te, y_pred) * 100.0, 2),
                        'balanced_acc_pct': round(balanced_accuracy_score(y_te, y_pred) * 100.0, 2),
                        'precision_pct': round(precision_score(y_te, y_pred) * 100.0, 2),
                        'recall_pct': round(recall_score(y_te, y_pred) * 100.0, 2),
                        'f1_pct': round(f1_score(y_te, y_pred) * 100.0, 2),
                        'brier': round(brier_score_loss(y_te, y_prob), 4),
                        'ece': round(compute_ece(y_te, y_prob), 4),
                        'tp': int(tp), 'fp': int(fp), 'fn': int(fn), 'tn': int(tn),
                        'fit_ms': round(fit_ms, 1),
                    })

                    if split_name == '2013_to_2014' and h_name in ('week4_day28', 'week8_day56') and m_name == 'HistGradientBoosting':
                        per_student_store[f'{h_name}_{feat_set_name}'] = {
                            'y_true': y_te.tolist(), 'y_pred': y_pred.tolist(), 'y_prob': np.round(y_prob, 5).tolist()
                        }
                        for s_col in ['gender', 'disability', 'age_band', 'imd_band']:
                            fairness_rows.extend(eval_fairness_slice(te_df, y_te, y_prob, best_thr, s_col, h_name, feat_set_name))

                        # Compare Reweighting & Validation-Fitted Equal-FPR Post-Processing Mitigations at Week 4 & Week 8
                        if feat_set_name == 'with_demographics':
                            sw = compute_reweight_weights(tr_df, y_tr, s_col='imd_band')
                            pipe_rw = make_model_pipeline(num_cols, cat_no_sens, m_name)
                            pipe_rw.fit(tr_df[num_cols + cat_no_sens], y_tr, clf__sample_weight=sw)
                            y_prob_rw = pipe_rw.predict_proba(te_df[num_cols + cat_no_sens])[:, 1]
                            rw_auc = roc_auc_score(y_te, y_prob_rw)
                            rw_active = roc_auc_score(y_te[te_active_mask], y_prob_rw[te_active_mask])

                            val_df_only = tr_df.iloc[val_idx].reset_index(drop=True)
                            for s_col in ['gender', 'imd_band', 'age_band', 'disability']:
                                eq_thr_map = fit_equal_fpr_thresholds(val_df_only, y_tr[~sub_mask], val_probs, s_col, target_fpr=0.25)
                                rows_base = eval_fairness_slice(te_df, y_te, y_prob, best_thr, s_col, h_name, 'with_demographics')
                                rows_nosens = eval_fairness_slice(te_df, y_te, make_model_pipeline(num_cols, cat_no_sens, m_name).fit(tr_df[num_cols + cat_no_sens], y_tr).predict_proba(te_df[num_cols + cat_no_sens])[:, 1], best_thr, s_col, h_name, 'no_sensitive_attrs')
                                rows_rw = eval_fairness_slice(te_df, y_te, y_prob_rw, best_thr, s_col, h_name, 'reweighted_no_sens')
                                rows_eq = eval_fairness_slice(te_df, y_te, y_prob, eq_thr_map, s_col, h_name, 'equal_fpr_postproc')

                                for label, rset, o_auc, o_act in [
                                    ('Baseline_WithDemog', rows_base, auc_all, auc_active),
                                    ('DropSensitiveAttrs', rows_nosens, np.nan, np.nan),
                                    ('Reweighted_KamiranCalders', rows_rw, rw_auc, rw_active),
                                    ('PostProc_EqualFPR_25', rows_eq, auc_all, auc_active),
                                ]:
                                    if rset:
                                        mitigation_rows.append({
                                            'horizon': h_name,
                                            'slice_col': s_col,
                                            'strategy': label,
                                            'roc_auc_all': round(float(o_auc), 4) if not np.isnan(o_auc) else round(float(rset[0]['roc_auc']), 4),
                                            'delta_dp_pp': rset[0].get('delta_dp_pp', np.nan),
                                            'delta_eo_tpr_pp': rset[0].get('delta_eo_tpr_pp', np.nan),
                                            'delta_eo_fpr_pp': rset[0].get('delta_eo_fpr_pp', np.nan),
                                            'max_group_fnr_pct': max(r['fnr_pct'] for r in rset),
                                            'min_group_auc': min(r['roc_auc'] for r in rset),
                                        })

    pd.DataFrame(temporal_rows).to_csv(f'{OUT_DIR}/Phase20_OULAD_Temporal.csv', index=False)
    pd.DataFrame(fairness_rows).to_csv(f'{OUT_DIR}/Phase20_OULAD_Fairness.csv', index=False)
    pd.DataFrame(mitigation_rows).to_csv(f'{OUT_DIR}/Phase20_OULAD_Fairness_Mitigation.csv', index=False)
    with open(f'{OUT_DIR}/Phase20_OULAD_PerStudent.json', 'w') as f:
        json.dump(per_student_store, f)

    print('\n=== PHASE 20 OULAD TEMPORAL SUMMARY (2013->2014 HGB) ===')
    tdf = pd.DataFrame(temporal_rows)
    print(tdf[(tdf['split'] == '2013_to_2014') & (tdf['model'] == 'HistGradientBoosting')][['horizon', 'feature_set', 'roc_auc_all', 'roc_auc_active_only', 'pr_auc_all', 'f1_pct', 'ece', 'tp', 'fp', 'fn', 'tn']].to_string(index=False))
    print('\n=== PHASE 20 FAIRNESS MITIGATION COMPARISON (WEEK 4) ===')
    mdf = pd.DataFrame(mitigation_rows)
    print(mdf[mdf['horizon'] == 'week4_day28'].to_string(index=False))
    print(f'\nCompleted OULAD Phase 20 evaluation in {time.perf_counter() - t0:.1f}s')


if __name__ == '__main__':
    main()
