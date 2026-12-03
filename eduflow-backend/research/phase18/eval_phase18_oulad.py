import json
import os
import time
import tracemalloc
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

RAW_DIR = '/tmp/phase18_external_raw/oulad/extracted'
OUT_DIR = os.path.dirname(os.path.abspath(__file__))


def compute_ece(y_true, y_prob, n_bins=10):
    bins = np.linspace(0.0, 1.0, n_bins + 1)
    ece = 0.0
    for i in range(n_bins):
        lo, hi = bins[i], bins[i + 1]
        if i == n_bins - 1:
            mask = (y_prob >= lo) & (y_prob <= hi)
        else:
            mask = (y_prob >= lo) & (y_prob < hi)
        if mask.sum() > 0:
            ece += (mask.sum() / len(y_true)) * abs(y_true[mask].mean() - y_prob[mask].mean())
    return float(ece)


def build_features(info, reg, vle, sa, assess, cutoff_day):
    df = info.merge(
        reg[['code_module', 'code_presentation', 'id_student', 'date_registration']],
        on=['code_module', 'code_presentation', 'id_student'],
        how='left',
    )
    if cutoff_day is not None:
        vle_c = vle[vle['date'] <= cutoff_day]
        sa_joined = sa.merge(
            assess[['id_assessment', 'code_module', 'code_presentation', 'assessment_type', 'weight']],
            on='id_assessment',
            how='left',
        )
        sa_c = sa_joined[sa_joined['date_submitted'] <= cutoff_day]
    else:
        vle_c = vle
        sa_c = sa.merge(
            assess[['id_assessment', 'code_module', 'code_presentation', 'assessment_type', 'weight']],
            on='id_assessment',
            how='left',
        )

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
    df['at_risk'] = df['final_result'].isin(['Withdrawn', 'Fail']).astype(int)
    return df


def main():
    t0 = time.perf_counter()
    info = pd.read_csv(f'{RAW_DIR}/studentInfo.csv')
    reg = pd.read_csv(f'{RAW_DIR}/studentRegistration.csv')
    vle = pd.read_csv(f'{RAW_DIR}/studentVle.csv')
    sa = pd.read_csv(f'{RAW_DIR}/studentAssessment.csv')
    assess = pd.read_csv(f'{RAW_DIR}/assessments.csv')

    # Chronological cohort split + zero student_id leakage
    train_mask = info['code_presentation'].isin(['2013B', '2013J'])
    train_ids = set(info.loc[train_mask, 'id_student'].unique())
    test_raw_mask = info['code_presentation'].isin(['2014B', '2014J'])
    overlap_count = int(info.loc[test_raw_mask & info['id_student'].isin(train_ids), 'id_student'].nunique())

    num_cols = [
        'num_of_prev_attempts',
        'studied_credits',
        'date_registration',
        'total_clicks',
        'active_days',
        'vle_events',
        'last_click_day',
        'first_click_day',
        'clicks_per_active_day',
        'submitted_count',
        'mean_score',
        'min_score',
        'max_score',
        'last_submit_day',
    ]
    cat_cols = ['code_module', 'gender', 'highest_education', 'imd_band', 'age_band', 'disability']

    summary_rows = []
    fairness_rows = []

    for horizon_label, cutoff_day in [('week4_day28', 28), ('week8_day56', 56), ('full_term', None)]:
        df = build_features(info, reg, vle, sa, assess, cutoff_day)
        tr_df = df[df['code_presentation'].isin(['2013B', '2013J'])].copy()
        te_df = df[df['code_presentation'].isin(['2014B', '2014J']) & (~df['id_student'].isin(train_ids))].copy()

        # Validation slice inside 2013 (deterministic 20% student-grouped split for threshold selection)
        rng = np.random.default_rng(20261203)
        tr_students = np.array(sorted(tr_df['id_student'].unique()))
        rng.shuffle(tr_students)
        val_set = set(tr_students[: int(0.2 * len(tr_students))])
        val_df = tr_df[tr_df['id_student'].isin(val_set)]
        fit_df = tr_df[~tr_df['id_student'].isin(val_set)]

        X_tr, y_tr = tr_df[num_cols + cat_cols], tr_df['at_risk'].to_numpy()
        X_fit, y_fit = fit_df[num_cols + cat_cols], fit_df['at_risk'].to_numpy()
        X_val, y_val = val_df[num_cols + cat_cols], val_df['at_risk'].to_numpy()
        X_te, y_te = te_df[num_cols + cat_cols], te_df['at_risk'].to_numpy()

        # Rule baseline calibrated on fit/val click quantile
        click_thresh = float(np.nanpercentile(fit_df['total_clicks'], 35))
        score_thresh = 50.0
        rule_prob = np.clip(
            0.75 * (te_df['total_clicks'].to_numpy() <= click_thresh).astype(float)
            + 0.25 * (te_df['mean_score'].fillna(0.0).to_numpy() < score_thresh).astype(float),
            0.05,
            0.95,
        )
        rule_pred = (rule_prob >= 0.5).astype(int)
        summary_rows.append({
            'horizon': horizon_label,
            'model': 'Rule-EngagementThreshold',
            'n_train': len(tr_df),
            'n_test': len(te_df),
            'overlap_students_removed': overlap_count,
            'pos_rate_test_pct': round(100.0 * y_te.mean(), 2),
            'accuracy_pct': round(100.0 * accuracy_score(y_te, rule_pred), 2),
            'balanced_acc_pct': round(100.0 * balanced_accuracy_score(y_te, rule_pred), 2),
            'f1_pct': round(100.0 * f1_score(y_te, rule_pred), 2),
            'roc_auc': round(float(roc_auc_score(y_te, rule_prob)), 4),
            'pr_auc': round(float(average_precision_score(y_te, rule_prob)), 4),
            'brier_score': round(float(brier_score_loss(y_te, rule_prob)), 4),
            'ece': round(compute_ece(y_te, rule_prob), 4),
            'fit_ms': 1.0,
        })

        pre_lr = ColumnTransformer([
            ('num', Pipeline([('imp', SimpleImputer(strategy='median')), ('sc', StandardScaler())]), num_cols),
            ('cat', Pipeline([('imp', SimpleImputer(strategy='constant', fill_value='Missing')), ('oh', OneHotEncoder(handle_unknown='ignore', sparse_output=False))]), cat_cols),
        ])
        models = {
            'LogisticRegression': Pipeline([('pre', pre_lr), ('clf', LogisticRegression(max_iter=600, C=1.0, random_state=42))]),
            'RandomForest': Pipeline([('pre', pre_lr), ('clf', RandomForestClassifier(n_estimators=180, max_depth=12, min_samples_leaf=8, n_jobs=-1, random_state=42))]),
            'HistGradientBoosting': Pipeline([('pre', pre_lr), ('clf', HistGradientBoostingClassifier(max_iter=200, learning_rate=0.06, max_leaf_nodes=31, min_samples_leaf=25, random_state=42))]),
        }

        for mname, pipe in models.items():
            # Select threshold on validation split (maximizing F1), then refit on full 2013 train split
            pipe.fit(X_fit, y_fit)
            val_prob = pipe.predict_proba(X_val)[:, 1]
            best_t, best_f1 = 0.5, -1.0
            for t in np.linspace(0.30, 0.70, 17):
                f1_v = f1_score(y_val, (val_prob >= t).astype(int))
                if f1_v > best_f1:
                    best_f1, best_t = f1_v, float(t)

            t_fit0 = time.perf_counter()
            pipe.fit(X_tr, y_tr)
            fit_ms = (time.perf_counter() - t_fit0) * 1000.0
            prob = pipe.predict_proba(X_te)[:, 1]
            pred = (prob >= best_t).astype(int)

            summary_rows.append({
                'horizon': horizon_label,
                'model': mname,
                'n_train': len(tr_df),
                'n_test': len(te_df),
                'overlap_students_removed': overlap_count,
                'pos_rate_test_pct': round(100.0 * y_te.mean(), 2),
                'accuracy_pct': round(100.0 * accuracy_score(y_te, pred), 2),
                'balanced_acc_pct': round(100.0 * balanced_accuracy_score(y_te, pred), 2),
                'f1_pct': round(100.0 * f1_score(y_te, pred), 2),
                'roc_auc': round(float(roc_auc_score(y_te, prob)), 4),
                'pr_auc': round(float(average_precision_score(y_te, prob)), 4),
                'brier_score': round(float(brier_score_loss(y_te, prob)), 4),
                'ece': round(compute_ece(y_te, prob), 4),
                'fit_ms': round(fit_ms, 1),
            })

            if horizon_label == 'week8_day56' and mname == 'HistGradientBoosting':
                te_eval = te_df[['disability', 'gender', 'age_band']].copy()
                te_eval['y'] = y_te
                te_eval['p'] = prob
                te_eval['pred'] = pred
                for slice_col in ['disability', 'gender', 'age_band']:
                    for grp, sub in te_eval.groupby(slice_col):
                        if len(sub) < 50:
                            continue
                        fairness_rows.append({
                            'slice_col': slice_col,
                            'group': grp,
                            'n': len(sub),
                            'actual_risk_pct': round(100.0 * sub['y'].mean(), 2),
                            'pred_risk_pct': round(100.0 * sub['pred'].mean(), 2),
                            'roc_auc': round(float(roc_auc_score(sub['y'], sub['p'])), 4),
                            'ece': round(compute_ece(sub['y'].to_numpy(), sub['p'].to_numpy()), 4),
                        })

    pd.DataFrame(summary_rows).to_csv(f'{OUT_DIR}/Phase18_OULAD_Results.csv', index=False)
    pd.DataFrame(fairness_rows).to_csv(f'{OUT_DIR}/Phase18_OULAD_SubgroupAudit.csv', index=False)
    print(pd.DataFrame(summary_rows).to_string(index=False))
    print(f'Completed OULAD evaluation in {time.perf_counter() - t0:.2f}s')


if __name__ == '__main__':
    main()
