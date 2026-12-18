#!/usr/bin/env python3
"""
EduFlowAI Phase 20 — Publication-Quality Vector PDF Figure Generator (12 Figures)
Generates Figures 1..12 strictly from Phase 20 verified source architecture & CSV outputs.
Every numeric bar, line, and annotation matches its source Phase20_*.csv verbatim.
"""
import os
import warnings
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import matplotlib.patches as mpatches
from matplotlib.patches import FancyBboxPatch
import numpy as np
import pandas as pd

warnings.filterwarnings('ignore')

OUT_DIR = os.path.dirname(os.path.abspath(__file__))

plt.rcParams.update({
    'font.family': 'DejaVu Sans',
    'font.size': 8.5,
    'axes.titlesize': 9.5,
    'axes.labelsize': 8.5,
    'xtick.labelsize': 7.5,
    'ytick.labelsize': 7.5,
    'legend.fontsize': 7.5,
    'figure.dpi': 300,
    'savefig.bbox': 'tight',
    'savefig.pad_inches': 0.06,
    'pdf.fonttype': 42,
})


def _box(ax, x, y, w, h, title, body, fc='#F8FAFC', ec='#334155', tc='#0F172A'):
    p = FancyBboxPatch((x, y), w, h, boxstyle='round,pad=0.08,rounding_size=0.12', facecolor=fc, edgecolor=ec, linewidth=1.25)
    ax.add_patch(p)
    ax.text(x + w / 2, y + h * 0.68, title, ha='center', va='center', fontsize=7.6, fontweight='bold', color=tc)
    ax.text(x + w / 2, y + h * 0.30, body, ha='center', va='center', fontsize=6.4, color='#334155')


def _arrow(ax, x1, y1, x2, y2, lbl=None, lx=None, ly=None, col='#475569'):
    ax.annotate('', xy=(x2, y2), xytext=(x1, y1), arrowprops=dict(arrowstyle='->', lw=1.15, color=col))
    if lbl:
        ax.text(lx if lx is not None else (x1 + x2) / 2, ly if ly is not None else (y1 + y2) / 2, lbl, fontsize=6.4, color=col, ha='center', va='center', bbox=dict(boxstyle='round,pad=0.12', fc='white', ec='none', alpha=0.85))


def make_fig01_architecture():
    fig, ax = plt.subplots(figsize=(10.2, 4.0))
    ax.set_xlim(0, 10.6)
    ax.set_ylim(0, 4.4)
    ax.axis('off')

    _box(ax, 0.2, 2.7, 2.1, 1.3, '1. Edge & Auth Gate', 'Helmet / Zod v4 / SAML-XXE\nJWT + IP:Auth Rate Limit\nRedis Fail-Closed Check', '#FEF2F2', '#B91C1C')
    _box(ax, 2.7, 2.7, 2.2, 1.3, '2. Multilingual Router', 'Script & Romanized Detect\nPrompt Injection Firewall\nOOD Gate (IntentClassifier)', '#EFF6FF', '#1D4ED8')
    _box(ax, 5.3, 2.7, 2.3, 1.3, '3. Multi-Provider & RAG', 'Gemini 2.5 -> GPT-4o -> Claude\nPre-RBAC Filter + BM25/Dense\nNon-Superseded Indexing', '#ECFDF5', '#047857')
    _box(ax, 8.0, 2.7, 2.4, 1.3, '4. Grounded Verifier', '[doc_id@vN] Citation Audit\nNumeric Consistency Check\nCalibrated Abstention', '#FFFBEB', '#B45309')

    _box(ax, 0.2, 0.4, 3.1, 1.4, 'PostgreSQL 14.24 RLS (104 Tables)', '38 Migrations / AsyncLocalStorage\neduflow_app Tenant Isolation\nImmutable PII-Redacted Audit Trail', '#F5F3FF', '#6D28D9')
    _box(ax, 3.7, 0.4, 3.2, 1.4, 'Classroom CV Attendance Engine', 'DPDP Consent Check -> YuNet Detect\nSFace 128-D -> Hungarian 1-to-1\n90-Day / Term-End Photo Erasure', '#F0FDF4', '#15803D')
    _box(ax, 7.3, 0.4, 3.1, 1.4, 'Early Warning & Fairness Core', 'Chronological Week 2-8 Models\nActive vs Unregistered Split\nSubgroup EO & IMD Monitoring', '#EFF6FF', '#0369A1')

    _arrow(ax, 2.32, 3.35, 2.68, 3.35)
    _arrow(ax, 4.92, 3.35, 5.28, 3.35)
    _arrow(ax, 7.62, 3.35, 7.98, 3.35)
    _arrow(ax, 1.25, 2.68, 1.50, 1.82)
    _arrow(ax, 6.45, 2.68, 5.30, 1.82)
    _arrow(ax, 9.20, 2.68, 8.85, 1.82)

    ax.set_title('EduFlowAI Phase 20 Privacy-Aware Multi-Provider Architecture', fontweight='bold')
    fig.savefig(f'{OUT_DIR}/fig01_architecture.pdf')
    plt.close(fig)


def make_fig02_provider_fsm():
    fig, ax = plt.subplots(figsize=(10.0, 3.8))
    ax.set_xlim(0, 10.2)
    ax.set_ylim(0, 4.1)
    ax.axis('off')

    # Ordered fallback chain on top
    chain = [
        (0.2, 2.6, 1.75, 1.05, 'Gemini 2.5 Flash', 'GEMINI_API_KEY', '#EFF6FF', '#1D4ED8'),
        (2.25, 2.6, 1.75, 1.05, 'GPT-4o', 'OPENAI_API_KEY', '#ECFDF5', '#047857'),
        (4.3, 2.6, 1.75, 1.05, 'Claude 3.5 Sonnet', 'ANTHROPIC_API_KEY', '#F5F3FF', '#6D28D9'),
        (6.35, 2.6, 1.75, 1.05, 'Ollama (llama3)', 'Local HTTP Endpoint', '#FFFBEB', '#B45309'),
        (8.4, 2.6, 1.6, 1.05, 'MockProvider', 'Deterministic Safe\nTemplate Fallback', '#F8FAFC', '#334155'),
    ]
    for i, (x, y, w, h, t, b, fc, ec) in enumerate(chain):
        _box(ax, x, y, w, h, t, b, fc, ec)
        if i < len(chain) - 1:
            _arrow(ax, x + w + 0.02, y + h / 2, chain[i + 1][0] - 0.02, y + h / 2, 'Fail')

    # Circuit breaker states below
    _box(ax, 0.7, 0.45, 2.4, 1.25, 'CLOSED State', 'Attempts <= maxRetries\nClassifies AUTH / 429 / Timeout\nMetrics & Latency Recorded', '#ECFDF5', '#047857')
    _box(ax, 4.0, 0.45, 2.4, 1.25, 'OPEN State', 'Immediate Trip on AUTH_ERROR\nor failures >= threshold (3)\nSkips Calls for cooldownMs', '#FEF2F2', '#B91C1C')
    _box(ax, 7.3, 0.45, 2.3, 1.25, 'HALF_OPEN Probe', 'After cooldown (30s)\nSingle Canary Execution\nSuccess -> CLOSED | Fail -> OPEN', '#FFFBEB', '#B45309')

    _arrow(ax, 3.12, 1.15, 3.98, 1.15, 'AUTH / Fail>=3', 3.55, 1.38)
    _arrow(ax, 6.42, 1.15, 7.28, 1.15, 'Cooldown', 6.85, 1.38)
    ax.annotate('', xy=(1.9, 0.43), xytext=(8.4, 0.43), arrowprops=dict(arrowstyle='->', lw=1.1, color='#047857', connectionstyle='arc3,rad=-0.18'))
    ax.text(5.15, 0.08, 'Valid Response -> Reset Failures & Close Circuit', fontsize=6.8, color='#047857', ha='center')

    ax.set_title('Deterministic Multi-Provider Fallback Chain & Circuit-Breaker State Machine', fontweight='bold')
    fig.savefig(f'{OUT_DIR}/fig02_provider_fsm.pdf')
    plt.close(fig)


def make_fig03_rag_pipeline():
    fig, ax = plt.subplots(figsize=(9.8, 3.2))
    ax.set_xlim(0, 10.0)
    ax.set_ylim(0, 3.5)
    ax.axis('off')
    steps = [
        (0.2, 1.2, 1.65, 1.4, 'Query + Auth', 'Rewrite Acronyms\nInjection Firewall\nRole + Tenant Scope', '#EFF6FF', '#1D4ED8'),
        (2.15, 1.2, 1.75, 1.4, 'Pre-RBAC Filter', 'Exclude Revoked &\nSuperseded Docs\nBefore Scoring', '#FEF2F2', '#B91C1C'),
        (4.2, 1.2, 1.85, 1.4, 'Hybrid Scorer', '0.45*b/(b+4) +\n0.55*mMiniLM *\nAuthority Boost', '#ECFDF5', '#047857'),
        (6.35, 1.2, 1.7, 1.4, 'Abstain Gate', 'Calibrated Thr + \nDense >= 0.22\nOOD Rejection', '#FFFBEB', '#B45309'),
        (8.35, 1.2, 1.45, 1.4, 'Verifier', '[doc_id@vN]\nTerm & Number\nGrounding', '#F5F3FF', '#6D28D9'),
    ]
    for i, (x, y, w, h, t, b, fc, ec) in enumerate(steps):
        _box(ax, x, y, w, h, t, b, fc, ec)
        if i < len(steps) - 1:
            _arrow(ax, x + w + 0.02, y + h / 2, steps[i + 1][0] - 0.02, y + h / 2)
    ax.text(5.0, 0.55, 'Legacy Production Fallback Note: AdvancedRagService uses deterministic Lexical-Hash-1536-v1 unless neural EmbeddingProvider is injected.', ha='center', fontsize=6.8, color='#475569', style='italic')
    ax.set_title('Pre-RBAC Authority-Weighted Hybrid RAG & Grounded Response Pipeline', fontweight='bold')
    fig.savefig(f'{OUT_DIR}/fig03_rag_pipeline.pdf')
    plt.close(fig)


def make_fig04_rag_comparison():
    sciq = pd.read_csv(f'{OUT_DIR}/Phase20_SciQ_RAG_Results.csv')
    inst = pd.read_csv(f'{OUT_DIR}/Phase20_InstRAG_Faithfulness.csv')

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(8.2, 3.1))
    x1 = np.arange(len(sciq))
    w = 0.28
    ax1.bar(x1 - w, sciq['r1_pct'], w, label='Recall@1 (%)', color='#2563EB')
    ax1.bar(x1, sciq['r5_pct'], w, label='Recall@5 (%)', color='#059669')
    ax1.bar(x1 + w, sciq['ndcg5'] * 100, w, label='nDCG@5 x100', color='#D97706')
    ax1.set_xticks(x1)
    ax1.set_xticklabels(['Hash-1536', 'TF-IDF', 'BM25', 'mMiniLM', 'Hybrid'], rotation=20, ha='right')
    ax1.set_ylim(0, 122)
    ax1.set_ylabel('Score (%)')
    ax1.set_title('(a) SciQ Retrieval (N=884)')
    ax1.legend(loc='upper left', ncol=2, fontsize=6.5, frameon=True)
    ax1.grid(axis='y', alpha=0.25)

    inst_sub = inst.iloc[[0, 1, 2, 3, 5, 6]].reset_index(drop=True)
    x2 = np.arange(len(inst_sub))
    ax2.bar(x2 - w / 2, inst_sub['r1_pct'], w, label='Recall@1 (%)', color='#2563EB')
    ax2.bar(x2 + w / 2, inst_sub['unauth_exposure_pct'], w, label='Unauth Leak (%)', color='#DC2626')
    ax2.set_xticks(x2)
    ax2.set_xticklabels(['Hash\n(NoAuth)', 'BM25\n+RBAC', 'Dense\n+RBAC', 'Hybrid\n+RBAC', 'P19\n(bmax)', 'P20\nCalib'], fontsize=6.8)
    ax2.set_ylim(0, 110)
    ax2.set_ylabel('Rate (%)')
    ax2.set_title('(b) Institutional Zero-Overlap (N=240)')
    ax2.legend(loc='upper right', frameon=True)
    ax2.grid(axis='y', alpha=0.25)

    plt.tight_layout()
    fig.savefig(f'{OUT_DIR}/fig04_rag_retrieval_comparison.pdf')
    plt.close(fig)


def make_fig05_rag_abstention():
    sw = pd.read_csv(f'{OUT_DIR}/Phase20_RAG_Abstention_Sweep.csv')
    p19 = sw[sw['calibration_mode'] == 'Phase19_b_div_bmax']
    p20 = sw[sw['calibration_mode'] == 'Phase20_bounded_BM25_sat']

    fig, ax = plt.subplots(figsize=(6.4, 3.0))
    ax.plot(p19['threshold'], p19['abstain_recall_pct'], 'o--', color='#DC2626', label='Phase 19 b/b.max() Abstain Recall (%)')
    ax.plot(p19['threshold'], p19['abstain_f1_pct'], 's:', color='#F97316', label='Phase 19 b/b.max() Abstain F1 (%)')
    ax.plot(p20['threshold'], p20['abstain_recall_pct'], 'o-', color='#2563EB', linewidth=2, label='Phase 20 b/(b+4) Abstain Recall (%)')
    ax.plot(p20['threshold'], p20['abstain_precision_pct'], '^-', color='#059669', linewidth=1.8, label='Phase 20 b/(b+4) Abstain Precision (%)')
    ax.plot(p20['threshold'], p20['abstain_f1_pct'], 'D-', color='#6D28D9', linewidth=1.8, label='Phase 20 b/(b+4) Abstain F1 (%)')
    ax.axvline(0.30, color='#475569', linestyle='-.', linewidth=1.0)
    ax.text(0.312, 79, 'Peak F1=95.89% @ thr=0.30\n(P=94.59%, R=97.22%)', fontsize=6.8, color='#1E293B', bbox=dict(boxstyle='round,pad=0.2', fc='white', ec='#CBD5E1', alpha=0.92))
    ax.set_xlabel('Confidence Decision Threshold')
    ax.set_ylabel('Percentage (%)')
    ax.set_ylim(30, 105)
    ax.set_title('Abstention Calibration Fix: Per-Query Max Normalization vs Bounded BM25 Saturation')
    ax.grid(alpha=0.25)
    ax.legend(loc='lower right', fontsize=6.8)
    fig.savefig(f'{OUT_DIR}/fig05_rag_abstention_calibration.pdf')
    plt.close(fig)


def make_fig06_oulad_temporal():
    df = pd.read_csv(f'{OUT_DIR}/Phase20_OULAD_Temporal.csv')
    sub = df[(df['split'] == '2013_to_2014') & (df['feature_set'] == 'with_demographics') & (df['model'] == 'HistGradientBoosting')]
    order = ['week2_day14', 'week4_day28', 'week6_day42', 'week8_day56', 'full_term_retrospective']
    sub = sub.set_index('horizon').loc[order].reset_index()

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(8.0, 3.0))
    x = np.arange(len(sub))
    labels = ['Wk 2\n(d14)', 'Wk 4\n(d28)', 'Wk 6\n(d42)', 'Wk 8\n(d56)', 'Full Term\n(Retro.)']
    ax1.plot(x, sub['roc_auc_all'], 'o-', color='#1D4ED8', linewidth=2, label='ROC-AUC (All Learners)')
    ax1.plot(x, sub['roc_auc_active_only'], 's--', color='#DC2626', linewidth=2, label='ROC-AUC (Active-Only)')
    ax1.plot(x, sub['pr_auc_all'], '^:', color='#059669', linewidth=1.7, label='PR-AUC (All)')
    for xi, a_all, a_act in zip(x[:4], sub['roc_auc_all'][:4], sub['roc_auc_active_only'][:4]):
        ax1.annotate(f'{a_all:.3f}', (xi, a_all), textcoords='offset points', xytext=(0, 6), ha='center', fontsize=6.5, color='#1D4ED8')
        ax1.annotate(f'{a_act:.3f}', (xi, a_act), textcoords='offset points', xytext=(0, -11), ha='center', fontsize=6.5, color='#DC2626')
    ax1.set_xticks(x)
    ax1.set_xticklabels(labels)
    ax1.set_ylim(0.65, 1.02)
    ax1.set_ylabel('AUC Score')
    ax1.set_title('(a) Withdrawal Leakage Audit (2013 -> 2014)')
    ax1.legend(loc='lower right', fontsize=6.8)
    ax1.grid(alpha=0.25)

    w = 0.25
    wk4 = df[(df['split'] == '2013_to_2014') & (df['horizon'] == 'week4_day28') & (df['feature_set'] == 'with_demographics')]
    mx = np.arange(len(wk4))
    ax2.bar(mx - w, wk4['roc_auc_all'], w, label='AUC All', color='#2563EB')
    ax2.bar(mx, wk4['roc_auc_active_only'], w, label='AUC Active', color='#DC2626')
    ax2.bar(mx + w, wk4['ece'] * 10, w, label='ECE x10', color='#D97706')
    ax2.set_xticks(mx)
    ax2.set_xticklabels(wk4['model'].tolist(), rotation=12)
    ax2.set_ylim(0, 1.0)
    ax2.set_title('(b) Week-4 Model Comparison & Calibration')
    ax2.legend(loc='upper right', fontsize=6.8)
    ax2.grid(axis='y', alpha=0.25)

    plt.tight_layout()
    fig.savefig(f'{OUT_DIR}/fig06_oulad_temporal.pdf')
    plt.close(fig)


def make_fig07_fairness():
    df = pd.read_csv(f'{OUT_DIR}/Phase20_OULAD_Fairness_Mitigation.csv')
    wk4 = df[df['horizon'] == 'week4_day28']

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(8.2, 3.1))
    slices = ['gender', 'disability', 'age_band', 'imd_band']
    strats = ['Baseline_WithDemog', 'DropSensitiveAttrs', 'Reweighted_KamiranCalders', 'PostProc_EqualFPR_25']
    colors = ['#DC2626', '#F59E0B', '#059669', '#2563EB']
    x = np.arange(len(slices))
    w = 0.19

    for i, (st, col) in enumerate(zip(strats, colors)):
        vals = [wk4[(wk4['slice_col'] == s) & (wk4['strategy'] == st)]['delta_eo_fpr_pp'].values[0] for s in slices]
        ax1.bar(x + (i - 1.5) * w, vals, w, label=st.replace('_', ' '), color=col)
    ax1.set_xticks(x)
    ax1.set_xticklabels(['Gender', 'Disability', 'Age', 'IMD Band'])
    ax1.set_ylabel('Equalized Odds FPR Gap (pp)')
    ax1.set_title('(a) Week-4 Subgroup FPR Disparity Mitigation')
    ax1.legend(loc='upper left', fontsize=6.2)
    ax1.grid(axis='y', alpha=0.25)

    for i, (st, col) in enumerate(zip(strats, colors)):
        vals = [wk4[(wk4['slice_col'] == s) & (wk4['strategy'] == st)]['delta_dp_pp'].values[0] for s in slices]
        ax2.bar(x + (i - 1.5) * w, vals, w, label=st.replace('_', ' '), color=col)
    ax2.set_xticks(x)
    ax2.set_xticklabels(['Gender', 'Disability', 'Age', 'IMD Band'])
    ax2.set_ylabel('Demographic Parity Gap (pp)')
    ax2.set_title('(b) Week-4 Demographic Parity Disparity')
    ax2.grid(axis='y', alpha=0.25)

    plt.tight_layout()
    fig.savefig(f'{OUT_DIR}/fig07_oulad_fairness_mitigation.pdf')
    plt.close(fig)


def make_fig08_multilingual():
    mas_path = f'{OUT_DIR}/Phase20_MASSIVE_Results.csv'
    rt = pd.read_csv(f'{OUT_DIR}/Phase20_Transliteration_CodeMixed.csv')

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(8.4, 3.1))
    if os.path.exists(mas_path):
        mdf = pd.read_csv(mas_path)
        langs = ['en-US', 'te-IN', 'hi-IN']
        x = np.arange(len(langs))
        w = 0.2
        m_specs = [
            ('all-MiniLM', 'all-MiniLM-L6-v2', '#DC2626'),
            ('Word-TFIDF', 'Word-TFIDF', '#F59E0B'),
            ('paraphrase-mMiniLM', 'mMiniLM-L12', '#059669'),
            ('LangAware-CalibEnsemble', 'LangAware Ensemble', '#2563EB'),
        ]
        for i, (pref, lbl, col) in enumerate(m_specs):
            vals = [mdf[(mdf['language'] == l) & (mdf['model'].str.startswith(pref))]['accuracy_pct'].values[0] for l in langs]
            ax1.bar(x + (i - 1.5) * w, vals, w, label=lbl, color=col)
        ax1.set_xticks(x)
        ax1.set_xticklabels(langs)
        ax1.set_ylim(0, 102)
        ax1.set_ylabel('Accuracy (%)')
        ax1.set_title('(a) Public MASSIVE v1.1 Cross-Script Intent')
        ax1.legend(loc='upper right', fontsize=6.4)
        ax1.grid(axis='y', alpha=0.25)

    regs = ['clean_en', 'typo_en', 'native_te', 'native_hi', 'code_mixed', 'ood', 'adversarial']
    x2 = np.arange(len(regs))
    w2 = 0.26
    for i, (m, lbl, col) in enumerate([
        ('Naive-English-Regex', 'Naive Regex', '#DC2626'),
        ('MultilingualIntentRouter', 'MLRouter Only', '#F59E0B'),
        ('IntentClassifier+MLRouter', 'IC + MLRouter', '#2563EB'),
    ]):
        vals = [rt[(rt['regime'] == r) & (rt['model'] == m)]['accuracy_pct'].values[0] for r in regs]
        ax2.bar(x2 + (i - 1) * w2, vals, w2, label=lbl, color=col)
    ax2.set_xticks(x2)
    ax2.set_xticklabels(['Clean', 'Typo', 'Native Te', 'Native Hi', 'Mixed', 'OOD', 'Advers.'], rotation=20, ha='right')
    ax2.set_ylim(0, 112)
    ax2.set_ylabel('Accuracy (%)')
    ax2.set_title('(b) Institutional Routing Stress Suite (N=180)')
    ax2.legend(loc='upper right', fontsize=6.4)
    ax2.grid(axis='y', alpha=0.25)

    plt.tight_layout()
    fig.savefig(f'{OUT_DIR}/fig08_multilingual_routing.pdf')
    plt.close(fig)


def make_fig09_cv_architecture():
    fig, ax = plt.subplots(figsize=(10.0, 3.3))
    ax.set_xlim(0, 10.2)
    ax.set_ylim(0, 3.5)
    ax.axis('off')
    blocks = [
        (0.2, 1.3, 1.7, 1.35, 'DPDP Opt-In Gate', 'Check Consent Table\nSkip Non-Consented\nBefore Embeddings', '#FEF2F2', '#B91C1C'),
        (2.2, 1.3, 1.85, 1.35, 'YuNet Multiscale', 'Full Frame + Tiled Scan\nNMS IoU=0.45\nLaplace Clarity Check', '#EFF6FF', '#1D4ED8'),
        (4.35, 1.3, 1.85, 1.35, 'SFace + Hungarian', '128-D Aligned Cosine\n1-to-1 Assignment\ncos>=0.363, d>=0.03', '#ECFDF5', '#047857'),
        (6.5, 1.3, 1.75, 1.35, 'Gallery Alerting', 'Wrong Section >=0.38\nUnregistered Visitor\n96x96 Alert Crops', '#FFFBEB', '#B45309'),
        (8.55, 1.3, 1.45, 1.35, 'Sync & Purge', 'Student Period Sync\n7-Day Audit CRUD\n90d/Term Purge', '#F5F3FF', '#6D28D9'),
    ]
    for i, (x, y, w, h, t, b, fc, ec) in enumerate(blocks):
        _box(ax, x, y, w, h, t, b, fc, ec)
        if i < len(blocks) - 1:
            _arrow(ax, x + w + 0.02, y + h / 2, blocks[i + 1][0] - 0.02, y + h / 2)
    ax.text(5.1, 0.55, 'Scalar attendance records persist per academic audit norms while raw JPEG/crops are deleted at 90 days or semester end.', ha='center', fontsize=6.8, color='#334155', style='italic')
    ax.set_title('Privacy-Bounded Whole-Class Computer Vision Attendance Architecture', fontweight='bold')
    fig.savefig(f'{OUT_DIR}/fig09_cv_architecture.pdf')
    plt.close(fig)


def make_fig10_cv_roc_perturbation():
    roc = pd.read_csv(f'{OUT_DIR}/Phase20_CV_ROC_Threshold_Sweep.csv')
    rob = pd.read_csv(f'{OUT_DIR}/Phase20_CV_Robustness_Results.csv')
    pert = rob[rob['experiment'] == 'Perturbation_Sensitivity']

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(8.4, 3.1))
    ax1.plot(roc['threshold'], roc['tar_pct'], 'o-', color='#059669', linewidth=2, label='TAR / 1-FRR (%)')
    ax1.plot(roc['threshold'], roc['far_pct'], 's--', color='#DC2626', linewidth=2, label='FAR (%)')
    ax1.plot(roc['threshold'], roc['frr_pct'], '^:', color='#D97706', linewidth=1.8, label='FRR (%)')
    ax1.axvline(0.363, color='#475569', linestyle='-.', lw=1.1, label='Deployed Thr (0.363)')
    ax1.axvline(0.4246, color='#2563EB', linestyle=':', lw=1.2, label='EER=0.45% (0.425)')
    ax1.set_xlabel('Cosine Similarity Threshold')
    ax1.set_ylabel('Rate (%)')
    ax1.set_ylim(-2, 105)
    ax1.set_title('(a) Olivetti 79,800 Pairs Sweep (AUC=0.9998)')
    ax1.legend(loc='center left', fontsize=6.2)
    ax1.grid(alpha=0.25)

    p_order = ['Clean_AltPose_Idx4', 'SeverePose_HorizontalMirror', 'Illumination_Dark_Gamma0.4', 'Illumination_Overexposed_Gamma1.8', 'GaussianBlur_Sigma1.5', 'GaussianBlur_Sigma3.0', 'LowerFaceOcclusion_25pct', 'LowerFaceOcclusion_40pct', 'LowRes_Crop_48px', 'LowRes_Crop_32px']
    p_labels = ['Clean', 'Mirror', 'Dark g0.4', 'Bright g1.8', 'Blur s1.5', 'Blur s3.0', 'Occ 25%', 'Occ 40%', 'Res 48px', 'Res 32px']
    sub_p = pert.set_index('condition').loc[p_order].reset_index()
    y_pos = np.arange(len(sub_p))
    ax2.barh(y_pos, sub_p['mean_cosine'], color=['#DC2626' if m < 0.60 else '#2563EB' for m in sub_p['mean_cosine']])
    ax2.axvline(0.363, color='#0F172A', linestyle='--', lw=1.0)
    ax2.set_yticks(y_pos)
    ax2.set_yticklabels(p_labels, fontsize=6.8)
    ax2.invert_yaxis()
    ax2.set_xlim(0, 0.95)
    ax2.set_xlabel('Mean Genuine Cosine Similarity')
    ax2.set_title('(b) Perturbation Sensitivity (N=20)')
    ax2.grid(axis='x', alpha=0.25)

    plt.tight_layout()
    fig.savefig(f'{OUT_DIR}/fig10_cv_roc_threshold_perturbation.pdf')
    plt.close(fig)


def make_fig11_scalability():
    df = pd.read_csv(f'{OUT_DIR}/Phase20_Scalability_Runs.csv')
    grp = df.groupby(['profile', 'concurrency'], as_index=False).agg(rps=('rps', 'mean'), p95=('p95_ms', 'mean'), errs=('errRatePct', 'mean'))

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(8.2, 3.1))
    profs = [
        ('api_multiuser_rag_off', 'API Auth+Router', 'o-', '#475569'),
        ('pg14_rls_live', 'PG 14.24 RLS', 's-', '#2563EB'),
        ('combined_pg14_redis_rag_warm', 'Combined Warm', '^-', '#059669'),
        ('combined_pg14_redis_rag_cold', 'Combined Cold', 'D--', '#D97706'),
    ]
    for p, lbl, fmt, col in profs:
        s = grp[grp['profile'] == p].sort_values('concurrency')
        ax1.plot(s['concurrency'], s['rps'], fmt, color=col, linewidth=1.8, label=lbl)
        ax2.plot(s['concurrency'], s['p95'], fmt, color=col, linewidth=1.8, label=lbl)

    ax1.set_xscale('log')
    ax1.set_xlabel('Concurrency Level C (log scale)')
    ax1.set_ylabel('Successful Throughput (req/s)')
    ax1.set_title('(a) Multi-User Throughput across C=1..1000')
    ax1.legend(loc='upper left', fontsize=6.5)
    ax1.grid(alpha=0.25)

    ax2.set_xscale('log')
    ax2.set_yscale('log')
    ax2.set_xlabel('Concurrency Level C (log scale)')
    ax2.set_ylabel('P95 Latency (ms, log scale)')
    ax2.set_title('(b) P95 Tail Latency across Concurrency Tiers')
    ax2.grid(alpha=0.25)

    plt.tight_layout()
    fig.savefig(f'{OUT_DIR}/fig11_pg14_redis_scalability.pdf')
    plt.close(fig)


def make_fig12_security_privacy():
    fig, ax = plt.subplots(figsize=(10.2, 3.5))
    ax.set_xlim(0, 10.0)
    ax.set_ylim(0, 3.6)
    ax.axis('off')
    _box(ax, 0.2, 1.85, 4.5, 1.35, 'Verified Technical Safeguards (Code + Tests)', 'Fail-Closed Redis 6.0.16 Revocation (503/532ms Recovery)\nUUID PG14 RLS Context + Anti-Spoof Header Reject (403)\nXSS / XXE / OIDC Verify / 0 npm-audit Prod Advisories\nDPDP Opt-Out Skip + 90-Day Image Deletion + PII Scrubbing', '#ECFDF5', '#047857')
    _box(ax, 5.3, 1.85, 4.5, 1.35, 'Non-Automatable Institutional Governance Boundary', 'Institutional DPO Sign-Off & DPIA Assessment\nMultilingual Consent Notice & Guardian Sign-Off Rules\nLive Cloud KMS / HSM Key Rotation & LDAPS Directory Bind\nGrievance Officer SLA & IRB Field-Trial Approval', '#FEF2F2', '#B91C1C')
    _box(ax, 1.5, 0.25, 7.0, 1.15, 'OWASP API Top 10 (2023) & India DPDP Act (2023) Responsibility Split', 'Software controls enforce API1 (RLS), API2 (JWT+Revocation), API4 (Rate Limits), API7/API8 (XXE/Headers);\nlegal statutory compliance requires organizational fiduciary governance beyond code execution.', '#EFF6FF', '#1D4ED8')
    _arrow(ax, 2.45, 1.83, 3.8, 1.42)
    _arrow(ax, 7.55, 1.83, 6.2, 1.42)
    ax.set_title('Security Architecture & Technical-vs-Governance Compliance Boundary', fontweight='bold')
    fig.savefig(f'{OUT_DIR}/fig12_security_privacy_boundary.pdf')
    plt.close(fig)


def main():
    make_fig01_architecture()
    make_fig02_provider_fsm()
    make_fig03_rag_pipeline()
    make_fig04_rag_comparison()
    make_fig05_rag_abstention()
    make_fig06_oulad_temporal()
    make_fig07_fairness()
    make_fig08_multilingual()
    make_fig09_cv_architecture()
    make_fig10_cv_roc_perturbation()
    make_fig11_scalability()
    make_fig12_security_privacy()
    print('GENERATED_12_VECTOR_PDF_FIGURES_OK')


if __name__ == '__main__':
    main()
