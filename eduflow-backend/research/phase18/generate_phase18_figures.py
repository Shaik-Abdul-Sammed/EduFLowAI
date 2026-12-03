import os
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import matplotlib.patches as patches
import numpy as np
import pandas as pd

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
})


def make_fig1_architecture():
    fig, ax = plt.subplots(figsize=(7.4, 3.6))
    ax.set_xlim(0, 100)
    ax.set_ylim(0, 52)
    ax.axis('off')

    def box(x, y, w, h, title, sub, fc='#F4F6F9', ec='#2C3E50', title_color='#1A252F'):
        rect = patches.FancyBboxPatch((x, y), w, h, boxstyle='round,pad=0.6,rounding_size=1.2',
                                      facecolor=fc, edgecolor=ec, linewidth=1.1)
        ax.add_patch(rect)
        ax.text(x + w / 2, y + h * 0.66, title, ha='center', va='center', fontsize=7.6, fontweight='bold', color=title_color)
        ax.text(x + w / 2, y + h * 0.28, sub, ha='center', va='center', fontsize=6.4, color='#34495E')

    def arrow(x1, y1, x2, y2, label='', color='#2C3E50'):
        ax.annotate('', xy=(x2, y2), xytext=(x1, y1),
                    arrowprops=dict(arrowstyle='->', lw=1.05, color=color, shrinkA=1, shrinkB=1))
        if label:
            ax.text((x1 + x2) / 2, (y1 + y2) / 2 + 1.3, label, ha='center', va='bottom', fontsize=6.2, color=color)

    # Row 1: Ingress + Security + Routing + LLM
    box(1.5, 34, 15.5, 13, 'React 18 / Client', 'BOM CSV / OCR / UI\nREST + SSE Stream', fc='#EBF5FB', ec='#2980B9')
    box(21, 34, 20, 13, 'Express Gateway', 'Helmet + ProtoGuard\nJWT + ZeroTrust', fc='#FDEDEC', ec='#C0392B')
    box(46, 34, 21.5, 13, 'Multilingual Router', 'AutoCorrect LRU\nChar/Word+MiniLM', fc='#FEF9E7', ec='#D4AC0D')
    box(76, 34, 22, 13, '5-Tier LLM Fallback', 'Circuit Breaker + Abort\nOllama / Mock Safe', fc='#EAFAF1', ec='#27AE60')

    # Row 2: Redis Security Store, Pre-RBAC RAG, PostgreSQL 14 RLS
    box(21, 7, 20, 15, 'Redis 6.0.16 Store', 'SHA-256 Token TTL\nLua Atomic RateLimit\nFail-Closed (503/429)', fc='#F9EBEA', ec='#A93226')
    box(46, 7, 21.5, 15, 'Pre-RBAC Hybrid RAG', 'Tenant/Role/Revoke\nMiniLM+BM25+Ver\nMargin-Gated CE-5', fc='#F4ECF7', ec='#8E44AD')
    box(76, 7, 22, 15, 'PostgreSQL 14.24', 'UUID Schema + RLS\neduflow_app (No DDL)\n37 Tracked Migrations', fc='#E8F8F5', ec='#16A085')

    arrow(17.6, 40.5, 20.4, 40.5)
    arrow(41.6, 40.5, 45.4, 40.5)
    arrow(68.1, 40.5, 75.4, 40.5, 'Routed')
    arrow(31.0, 33.4, 31.0, 22.6, 'Atomic Check', '#A93226')
    arrow(56.7, 33.4, 56.7, 22.6, 'Pre-Filter Query', '#8E44AD')
    arrow(68.1, 14.5, 75.4, 14.5, 'RLS GUC', '#16A085')
    ax.annotate('', xy=(75.4, 35.5), xytext=(67.8, 21.5),
                arrowprops=dict(arrowstyle='->', lw=1.05, color='#27AE60', shrinkA=1, shrinkB=1))
    ax.text(72.6, 26.8, 'Sanitized\nCtx', ha='center', va='center', fontsize=6.0, color='#1E8449')

    ax.text(50, 50.2, 'EduFlowAI Phase 18 Distributed Security, Pre-RBAC RAG & Multi-Tenant Architecture',
            ha='center', va='center', fontsize=9.2, fontweight='bold', color='#1A252F')
    plt.savefig(os.path.join(OUT_DIR, 'fig1_architecture.pdf'))
    plt.close(fig)


def make_fig2_rag_and_oulad():
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(7.6, 3.2))

    # Panel A: SciQ Public Benchmark Recall@1 & nDCG@5
    sciq_csv = os.path.join(OUT_DIR, 'Phase18_SciQ_RAG_Results.csv')
    if os.path.exists(sciq_csv):
        df = pd.read_csv(sciq_csv)
        labels = [m.replace('MarginGated-CE-Top5', 'Margin-CE').split(' (')[0] for m in df['method']]
        x = np.arange(len(labels))
        w = 0.36
        ax1.bar(x - w / 2, df['r1_pct'], width=w, label='Recall@1 (%)', color='#2980B9')
        ax1.bar(x + w / 2, df['ndcg5'] * 100.0, width=w, label='nDCG@5 (x100)', color='#8E44AD')
        ax1.set_xticks(x)
        ax1.set_xticklabels(labels, rotation=28, ha='right', fontsize=6.6)
        ax1.set_ylim(0, 118)
        ax1.set_ylabel('Score (%)')
        ax1.set_title('(a) Public allenai/sciq Retrieval (N=884)')
        ax1.legend(loc='upper center', ncol=2, frameon=True, fontsize=6.8)
        ax1.grid(axis='y', linestyle='--', alpha=0.35)

    # Panel B: OULAD Chronological At-Risk Generalization across Horizons
    oulad_csv = os.path.join(OUT_DIR, 'Phase18_OULAD_Results.csv')
    if os.path.exists(oulad_csv):
        odf = pd.read_csv(oulad_csv)
        horizons = ['week4_day28', 'week8_day56', 'full_term']
        h_labels = ['Week 4 (d<=28)', 'Week 8 (d<=56)', 'Full Term']
        x = np.arange(len(horizons))
        for m, col, mk in [
            ('Rule-EngagementThreshold', '#C0392B', 's--'),
            ('LogisticRegression', '#D4AC0D', '^-.'),
            ('RandomForest', '#27AE60', 'o-'),
            ('HistGradientBoosting', '#2980B9', 'D-'),
        ]:
            sub = odf[odf['model'] == m].set_index('horizon').reindex(horizons)
            ax2.plot(x, sub['roc_auc'], mk, label=m, color=col, linewidth=1.6, markersize=5)
        ax2.set_xticks(x)
        ax2.set_xticklabels(h_labels)
        ax2.set_ylim(0.65, 1.02)
        ax2.set_ylabel('Held-Out Test ROC-AUC')
        ax2.set_title('(b) OULAD Chronological Generalization (N=17,102)')
        ax2.legend(loc='lower right', frameon=True, fontsize=6.6)
        ax2.grid(True, linestyle='--', alpha=0.35)

    plt.tight_layout()
    plt.savefig(os.path.join(OUT_DIR, 'fig2_external_rag_oulad.pdf'))
    plt.close(fig)


def make_fig3_multilingual_clf():
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(7.6, 3.1))

    msv_csv = os.path.join(OUT_DIR, 'Phase18_MASSIVE_Results.csv')
    if os.path.exists(msv_csv):
        mdf = pd.read_csv(msv_csv)
        langs = ['en-US', 'te-IN', 'hi-IN']
        x = np.arange(len(langs))
        w = 0.2
        models_pick = [
            ('Word-TFIDF', '#7F8C8D'),
            ('Char3-5-TFIDF', '#27AE60'),
            ('MiniLM-384+LogReg', '#C0392B'),
            ('Ensemble(', '#2980B9'),
        ]
        for idx, (prefix, col) in enumerate(models_pick):
            vals = []
            for lg in langs:
                row = mdf[(mdf['language'] == lg) & (mdf['model'].str.startswith(prefix))]
                vals.append(float(row['accuracy_pct'].iloc[0]) if len(row) else 0.0)
            lbl = 'Ensemble (Lex+MiniLM)' if prefix == 'Ensemble(' else prefix
            ax1.bar(x + (idx - 1.5) * w, vals, width=w, label=lbl, color=col)
        ax1.set_xticks(x)
        ax1.set_xticklabels(['English (en-US)', 'Telugu (te-IN)', 'Hindi (hi-IN)'])
        ax1.set_ylim(0, 100)
        ax1.set_ylabel('Accuracy (%)')
        ax1.set_title('(a) MASSIVE v1.1 60-Class NLU (N=2,974/lang)')
        ax1.legend(loc='upper right', frameon=True, fontsize=6.4)
        ax1.grid(axis='y', linestyle='--', alpha=0.35)

    iclf_csv = os.path.join(OUT_DIR, 'Phase18_InstCLF_Summary.csv')
    if os.path.exists(iclf_csv):
        idf = pd.read_csv(iclf_csv)
        labels = [
            m.replace('IntentClassifier+AutoCorrect (Rule)', 'Rule Engine')
             .replace('Hybrid-CharWord+MiniLM (Dev-Tuned)', 'Hyb-Char+MiniLM')
             .replace('-TFIDF+LogReg', '+LR')
             .replace('+LogReg', '+LR')
            for m in idf['model']
        ]
        x2 = np.arange(len(labels))
        w2 = 0.34
        ax2.bar(x2 - w2 / 2, idf['accuracy_pct'], yerr=idf.get('accuracy_pct_std', 0), width=w2, label='Accuracy (%)', color='#2980B9', capsize=3)
        ax2.bar(x2 + w2 / 2, idf['macro_f1_pct'], yerr=idf.get('macro_f1_pct_std', 0), width=w2, label='Macro-F1 (%)', color='#16A085', capsize=3)
        ax2.set_xticks(x2)
        ax2.set_xticklabels(labels, rotation=22, ha='right', fontsize=6.6)
        ax2.set_ylim(0, 114)
        ax2.set_ylabel('Score (%)')
        ax2.set_title('(b) Institutional Multilingual Intent (3 Seeds)')
        ax2.legend(loc='upper center', ncol=2, frameon=True, fontsize=6.8)
        ax2.grid(axis='y', linestyle='--', alpha=0.35)

    plt.tight_layout()
    plt.savefig(os.path.join(OUT_DIR, 'fig3_multilingual_classifiers.pdf'))
    plt.close(fig)


def make_fig4_scalability():
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(7.6, 3.1))
    sc_csv = os.path.join(OUT_DIR, 'Phase18_Scalability_Results.csv')
    if os.path.exists(sc_csv):
        sdf = pd.read_csv(sc_csv)
        for prof, lbl, col, mk in [
            ('http_memory_opt_rag_off', 'Memory Opt (RAG Off)', '#2980B9', 'o-'),
            ('http_memory_opt_rag_warm', 'Memory Opt (RAG Warm)', '#27AE60', 's-'),
            ('http_redis_security', 'Redis 6.0.16 Cluster Sec', '#8E44AD', 'D--'),
            ('http_postgres14_live', 'PostgreSQL 14.24 RLS', '#D35400', '^-'),
        ]:
            sub = sdf[sdf['profile'] == prof].sort_values('concurrency')
            ax1.plot(sub['concurrency'], sub['req_per_sec'], mk, label=lbl, color=col, linewidth=1.5, markersize=4.5)
            ax2.plot(sub['concurrency'], sub['p95_ms'], mk, label=lbl, color=col, linewidth=1.5, markersize=4.5)

        ax1.set_xscale('log')
        ax1.set_xlabel('Concurrency C (log scale)')
        ax1.set_ylabel('Throughput (req/s)')
        ax1.set_title('(a) Throughput Scaling (0% Error up to C=1000)')
        ax1.legend(loc='upper left', frameon=True, fontsize=6.4)
        ax1.grid(True, which='both', linestyle='--', alpha=0.35)

        ax2.set_xscale('log')
        ax2.set_xlabel('Concurrency C (log scale)')
        ax2.set_ylabel('p95 Latency (ms)')
        ax2.set_title('(b) Tail Latency Across Concurrency Tiers')
        ax2.legend(loc='upper left', frameon=True, fontsize=6.4)
        ax2.grid(True, which='both', linestyle='--', alpha=0.35)

    plt.tight_layout()
    plt.savefig(os.path.join(OUT_DIR, 'fig4_scalability_profiles.pdf'))
    plt.close(fig)


if __name__ == '__main__':
    make_fig1_architecture()
    make_fig2_rag_and_oulad()
    make_fig3_multilingual_clf()
    make_fig4_scalability()
    print('Generated all 4 Phase 18 vector figures.')
