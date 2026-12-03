#!/usr/bin/env python3
"""
EduFlowAI Phase 19 — Publication-Quality Vector Figures Generator
Generates clean 300+ DPI PDF vector figures strictly from verified Phase 19 CSV outputs:
  fig1_architecture.pdf             : Hardened EduFlowAI System & Data/Security Governance Architecture
  fig2_multilingual_generalization.pdf : MASSIVE v1.1 Accuracy, ECE Calibration & Tokenizer UNK/Fertility Diagnostics
  fig3_oulad_temporal_fairness.pdf  : OULAD Multi-Horizon AUC (Strict Early Warning vs Retrospective) & Subgroup Fairness Ablation
  fig4_rag_faithfulness_ablation.pdf: RAG Trustworthiness (SciQ + Zero-Overlap Inst + Grounded Verifier) & Multi-Agent Ablation
  fig5_scalability_resilience.pdf   : Repeated-Run PG14+Redis+RAG HTTP Throughput & P95 Latency Scaling (C=100..1000)
"""
import os
import numpy as np
import pandas as pd
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import matplotlib.patches as patches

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
    'axes.spines.top': False,
    'axes.spines.right': False,
})


def make_fig1_architecture():
    fig, ax = plt.subplots(figsize=(7.2, 3.2))
    ax.set_xlim(0, 10)
    ax.set_ylim(0, 4.4)
    ax.axis('off')

    def box(x, y, w, h, title, sub, fc='#EFF6FF', ec='#1D4ED8'):
        r = patches.FancyBboxPatch((x, y), w, h, boxstyle='round,pad=0.08,rounding_size=0.12', fc=fc, ec=ec, lw=1.2)
        ax.add_patch(r)
        ax.text(x + w / 2, y + h * 0.64, title, ha='center', va='center', fontweight='bold', fontsize=8.0, color='#0F172A')
        ax.text(x + w / 2, y + h * 0.28, sub, ha='center', va='center', fontsize=6.7, color='#334155')

    def arrow(x1, y1, x2, y2):
        ax.annotate('', xy=(x2, y2), xytext=(x1, y1), arrowprops=dict(arrowstyle='->', lw=1.1, color='#475569'))

    box(0.2, 2.7, 2.0, 1.2, 'Client & Auth Edge', 'Helmet / Zod v4 / SAML-XXE\nFail-Closed Redis 6.0.16', '#FEF2F2', '#B91C1C')
    box(2.7, 2.7, 2.2, 1.2, 'Multilingual Router', 'Script Detect + Translit Norm\nCalibrated Abstention Gate', '#EFF6FF', '#1D4ED8')
    box(5.4, 2.7, 2.1, 1.2, 'Officer & RAG Core', 'Pre-RBAC + Non-Superseded\nBM25 + Dense Retrieval', '#ECFDF5', '#047857')
    box(7.9, 2.7, 1.9, 1.2, 'Grounded Verifier', '[doc_id@vN] Citation Audit\nNumeric Check & Abstain', '#FFFBEB', '#B45309')

    box(0.2, 0.5, 3.0, 1.2, 'PostgreSQL 14.24 RLS', '101 Tables / 37 Migrations\neduflow_app Tenant Isolation', '#F5F3FF', '#6D28D9')
    box(3.7, 0.5, 3.0, 1.2, 'PII Redacted Audit Trail', 'Pino Log Scrub + Sanitized URI\nyazl Compliance Export ZIP', '#F0FDF4', '#15803D')
    box(7.2, 0.5, 2.6, 1.2, 'Early-Warning & Analytics', 'Time-Aware Week 2-8 Models\nDemographic & EO Fairness Audit', '#EFF6FF', '#0369A1')

    arrow(2.25, 3.3, 2.65, 3.3)
    arrow(4.95, 3.3, 5.35, 3.3)
    arrow(7.55, 3.3, 7.85, 3.3)
    arrow(1.2, 2.65, 1.4, 1.75)
    arrow(6.4, 2.65, 5.2, 1.75)
    arrow(8.8, 2.65, 8.5, 1.75)

    ax.set_title('EduFlowAI Phase 19 Hardened Multi-Agent, Grounding & Tenant-Isolated Architecture', pad=6, fontweight='bold')
    fig.savefig(f'{OUT_DIR}/fig1_architecture.pdf')
    plt.close(fig)


def make_fig2_multilingual():
    df = pd.read_csv(f'{OUT_DIR}/Phase19_MASSIVE_Results.csv')
    diag = pd.read_csv(f'{OUT_DIR}/Phase19_Multilingual_Diagnostics.csv')

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(7.4, 2.9))
    langs = ['en-US', 'te-IN', 'hi-IN']
    x = np.arange(len(langs))
    w = 0.19

    def pick(prefix):
        vals = []
        for l in langs:
            sub = df[(df['language'] == l) & (df['model'].str.startswith(prefix))]
            vals.append(float(sub['accuracy_pct'].iloc[0]) if len(sub) else 0.0)
        return vals

    series = [
        ('Word-TFIDF+LR', pick('Word-TFIDF'), '#94A3B8'),
        ('all-MiniLM-L6 (EN)', pick('all-MiniLM-L6'), '#EF4444'),
        ('mMiniLM-L12', pick('paraphrase-mMiniLM'), '#3B82F6'),
        ('mE5-small', pick('multilingual-e5'), '#10B981'),
        ('LangAware Ensemble', pick('LangAware-CalibEnsemble'), '#1E3A8A'),
    ]
    offsets = np.linspace(-2 * w, 2 * w, len(series))
    for (lbl, vals, col), off in zip(series, offsets):
        b = ax1.bar(x + off, vals, width=w * 0.92, label=lbl, color=col)
    ax1.set_xticks(x)
    ax1.set_xticklabels(langs)
    ax1.set_ylim(0, 102)
    ax1.set_ylabel('Held-Out Test Accuracy (%)')
    ax1.set_title('(a) MASSIVE v1.1 Cross-Script Accuracy (60 Intents)')
    ax1.legend(frameon=False, loc='lower left', ncol=2, fontsize=6.5)
    ax1.grid(axis='y', ls=':', alpha=0.5)

    # Panel b: UNK token rate vs fertility diagnostic
    encs = ['all-MiniLM-L6-v2', 'paraphrase-multilingual-MiniLM-L12-v2', 'multilingual-e5-small']
    short_enc = ['MiniLM-EN', 'mMiniLM-L12', 'mE5-small']
    colors_d = ['#EF4444', '#3B82F6', '#10B981']
    w2 = 0.25
    for idx_e, (e, se, col) in enumerate(zip(encs, short_enc, colors_d)):
        unks = [float(diag[(diag['language'] == l) & (diag['encoder'] == e)]['unk_token_rate_pct'].iloc[0]) for l in langs]
        ax2.bar(x + (idx_e - 1) * w2, unks, width=w2 * 0.92, label=f'{se} [UNK] %', color=col)
    ax2.set_xticks(x)
    ax2.set_xticklabels(langs)
    ax2.set_ylim(0, 105)
    ax2.set_ylabel('Tokenizer [UNK] Rate (%)')
    ax2.set_title('(b) Tokenizer [UNK] Blindness Across Scripts')
    ax2.legend(frameon=False, loc='upper left', fontsize=7.0)
    ax2.grid(axis='y', ls=':', alpha=0.5)

    plt.tight_layout()
    fig.savefig(f'{OUT_DIR}/fig2_multilingual_generalization.pdf')
    plt.close(fig)


def make_fig3_oulad():
    df_t = pd.read_csv(f'{OUT_DIR}/Phase19_OULAD_Temporal.csv')
    df_f = pd.read_csv(f'{OUT_DIR}/Phase19_OULAD_Fairness.csv')

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(7.4, 2.9))
    sub = df_t[(df_t['split'] == '2013_to_2014') & (df_t['model'] == 'HistGradientBoosting')]
    horizons = ['week2_day14', 'week4_day28', 'week6_day42', 'week8_day56', 'full_term_retrospective']
    h_lbls = ['W2\n(d14)', 'W4\n(d28)', 'W6\n(d42)', 'W8\n(d56)', 'Full-Term*\n(Retro.)']
    x = np.arange(len(horizons))

    auc_demo = [float(sub[(sub['horizon'] == h) & (sub['feature_set'] == 'with_demographics')]['roc_auc_all'].iloc[0]) for h in horizons]
    auc_nosens = [float(sub[(sub['horizon'] == h) & (sub['feature_set'] == 'no_sensitive_attrs')]['roc_auc_all'].iloc[0]) for h in horizons]
    auc_active = [float(sub[(sub['horizon'] == h) & (sub['feature_set'] == 'with_demographics')]['roc_auc_active_only'].iloc[0]) for h in horizons]

    ax1.plot(x, auc_demo, marker='o', lw=1.8, color='#1D4ED8', label='With Demographics (All Test)')
    ax1.plot(x, auc_nosens, marker='s', ls='--', lw=1.6, color='#10B981', label='Activity-Only (No Sensitive)')
    ax1.plot(x, auc_active, marker='^', ls=':', lw=1.6, color='#F59E0B', label='Still-Active Subset (Non-Withdrawn)')
    ax1.axvline(3.5, color='#64748B', ls='--', lw=0.9)
    ax1.set_xticks(x)
    ax1.set_xticklabels(h_lbls)
    ax1.set_ylim(0.65, 1.0)
    ax1.set_ylabel('ROC-AUC (2013 -> 2014)')
    ax1.set_title('(a) Time-Aware Early Warning vs *Retrospective')
    ax1.legend(frameon=False, loc='lower right', fontsize=6.5)
    ax1.grid(True, ls=':', alpha=0.5)

    # Panel b: Fairness gap (Week 8: With Demographics vs No Sensitive Attrs)
    f8 = df_f[df_f['horizon'] == 'week8_day56']
    slices = ['gender', 'disability', 'age_band', 'imd_band']
    s_lbls = ['Gender', 'Disability', 'Age Band', 'IMD Band']
    xs = np.arange(len(slices))
    w = 0.34
    eo_demo = [float(f8[(f8['slice_col'] == sc) & (f8['feature_set'] == 'with_demographics')]['delta_eo_tpr_pp'].iloc[0]) for sc in slices]
    eo_no = [float(f8[(f8['slice_col'] == sc) & (f8['feature_set'] == 'no_sensitive_attrs')]['delta_eo_tpr_pp'].iloc[0]) for sc in slices]

    ax2.bar(xs - w / 2, eo_demo, width=w, color='#EF4444', label='With Demographics')
    ax2.bar(xs + w / 2, eo_no, width=w, color='#10B981', label='No Sensitive Attrs')
    ax2.set_xticks(xs)
    ax2.set_xticklabels(s_lbls)
    ax2.set_ylabel('TPR Disparity Gap Δ_EO (pp)')
    ax2.set_title('(b) Week 8 Subgroup Equal-Opportunity Gap')
    ax2.legend(frameon=False, loc='upper right', fontsize=7.0)
    ax2.grid(axis='y', ls=':', alpha=0.5)

    plt.tight_layout()
    fig.savefig(f'{OUT_DIR}/fig3_oulad_temporal_fairness.pdf')
    plt.close(fig)


def make_fig4_rag_ablation():
    df_r = pd.read_csv(f'{OUT_DIR}/Phase19_InstRAG_Faithfulness.csv')
    df_a = pd.read_csv(f'{OUT_DIR}/Phase19_Agent_Ablation.csv')

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(7.4, 2.9))
    methods = ['Lexical-Hash', 'TF-IDF', 'BM25', 'Dense-mMiniLM', 'Hybrid', 'Full-Phase19']
    x = np.arange(len(methods))
    w = 0.27
    ax1.bar(x - w, df_r['recall_at_1_pct'] if 'recall_at_1_pct' in df_r else df_r['r1_pct'], width=w, label='Recall@1 (%)', color='#3B82F6')
    ax1.bar(x, df_r['answer_faithfulness_pct'], width=w, label='Faithfulness (%)', color='#10B981')
    ax1.bar(x + w, df_r['unsupported_claim_rate_pct'], width=w, label='Unsupported (%)', color='#EF4444')
    ax1.set_xticks(x)
    ax1.set_xticklabels(methods, rotation=22, ha='right', fontsize=6.8)
    ax1.set_ylim(0, 108)
    ax1.set_ylabel('Percentage (%)')
    ax1.set_title('(a) Institutional Zero-Overlap RAG Faithfulness')
    ax1.legend(frameon=False, loc='upper left', ncol=2, fontsize=6.4)
    ax1.grid(axis='y', ls=':', alpha=0.5)

    xa = np.arange(len(df_a))
    lbls_a = ['M1\nSingle', 'M2\nRouter', 'M3\nSingleRAG', 'M4\nUnvalidMA', 'M5\nPhase18', 'M6\nPhase19']
    ax2.bar(xa - 0.18, df_a['end_to_end_acc_pct'], width=0.36, label='Task Acc (%)', color='#1D4ED8')
    ax2.bar(xa + 0.18, df_a['security_block_pct'], width=0.36, label='Security Block (%)', color='#059669')
    ax2.set_xticks(xa)
    ax2.set_xticklabels(lbls_a, fontsize=7.0)
    ax2.set_ylim(0, 110)
    ax2.set_ylabel('Score (%)')
    ax2.set_title('(b) Single vs Multi-Agent Controlled Ablation')
    ax2.legend(frameon=False, loc='lower right', fontsize=7.0)
    ax2.grid(axis='y', ls=':', alpha=0.5)

    plt.tight_layout()
    fig.savefig(f'{OUT_DIR}/fig4_rag_faithfulness_ablation.pdf')
    plt.close(fig)


def make_fig5_scalability():
    df_s = pd.read_csv(f'{OUT_DIR}/Phase19_Scalability_Runs.csv')
    agg = df_s.groupby(['profile', 'concurrency'], as_index=False).agg(
        rps_mean=('rps', 'mean'), rps_std=('rps', 'std'),
        p95_mean=('p95', 'mean'), p95_std=('p95', 'std'),
    )
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(7.4, 2.8))
    profs = [
        ('memory_rag_off', 'Memory (No DB/RAG)', '#64748B', 'o'),
        ('redis_live', 'Live Redis 6.0.16', '#3B82F6', 's'),
        ('pg14_rls_live', 'Live PG 14.24 RLS', '#10B981', '^'),
        ('combined_pg14_redis_rag_warm', 'Combined PG14+Redis+RAG(Warm)', '#1D4ED8', 'D'),
        ('combined_pg14_redis_rag_cold', 'Combined PG14+Redis+RAG(Cold)', '#EF4444', 'x'),
    ]
    for p, lbl, col, mk in profs:
        sub = agg[agg['profile'] == p].sort_values('concurrency')
        if not len(sub):
            continue
        ax1.errorbar(sub['concurrency'], sub['rps_mean'], yerr=sub['rps_std'].fillna(0), marker=mk, lw=1.5, capsize=2, label=lbl, color=col)
        ax2.errorbar(sub['concurrency'], sub['p95_mean'], yerr=sub['p95_std'].fillna(0), marker=mk, lw=1.5, capsize=2, label=lbl, color=col)

    ax1.set_xscale('log')
    ax1.set_xticks([100, 250, 500, 1000])
    ax1.get_xaxis().set_major_formatter(matplotlib.ticker.ScalarFormatter())
    ax1.set_xlabel('Concurrency C')
    ax1.set_ylabel('Throughput (req/s)')
    ax1.set_title('(a) HTTP Throughput (Mean ± SD, 3 Runs)')
    ax1.legend(frameon=False, loc='best', fontsize=6.0)
    ax1.grid(True, ls=':', alpha=0.5)

    ax2.set_xscale('log')
    ax2.set_xticks([100, 250, 500, 1000])
    ax2.get_xaxis().set_major_formatter(matplotlib.ticker.ScalarFormatter())
    ax2.set_xlabel('Concurrency C')
    ax2.set_ylabel('p95 Latency (ms)')
    ax2.set_title('(b) Tail Latency Scaling Across Stacks')
    ax2.grid(True, ls=':', alpha=0.5)

    plt.tight_layout()
    fig.savefig(f'{OUT_DIR}/fig5_scalability_resilience.pdf')
    plt.close(fig)


def main():
    make_fig1_architecture()
    make_fig2_multilingual()
    make_fig3_oulad()
    make_fig4_rag_ablation()
    make_fig5_scalability()
    print('All 5 Phase 19 vector PDF figures generated successfully.')


if __name__ == '__main__':
    main()
