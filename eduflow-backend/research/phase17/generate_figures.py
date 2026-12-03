#!/usr/bin/env python3
"""
Generate publication-grade vector PDF figures for the Phase 17 IEEE manuscript
directly from verified Phase 17 CSV artifacts.
"""
import csv
import os
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.patches as mpatches
import numpy as np

OUT_DIR = os.path.dirname(os.path.abspath(__file__))

plt.rcParams.update({
    "font.family": "serif",
    "font.serif": ["DejaVu Serif", "Times New Roman", "Times"],
    "font.size": 8.5,
    "axes.titlesize": 9.5,
    "axes.labelsize": 8.5,
    "xtick.labelsize": 7.5,
    "ytick.labelsize": 7.5,
    "legend.fontsize": 7.5,
    "axes.spines.top": False,
    "axes.spines.right": False,
})


def make_architecture_figure():
    fig, ax = plt.subplots(figsize=(8.6, 2.95))
    ax.set_xlim(0, 12.6)
    ax.set_ylim(0, 4.4)
    ax.axis("off")

    def box(x, y, w, h, title, sub, fc="#F4F6F9", ec="#2B4C7E"):
        rect = mpatches.FancyBboxPatch(
            (x, y), w, h,
            boxstyle="round,pad=0.06,rounding_size=0.10",
            linewidth=1.1, edgecolor=ec, facecolor=fc,
        )
        ax.add_patch(rect)
        ax.text(x + w / 2, y + h * 0.70, title, ha="center", va="center", fontsize=7.6, fontweight="bold", color="#111111")
        ax.text(x + w / 2, y + h * 0.28, sub, ha="center", va="center", fontsize=6.4, color="#222222")

    def arrow(x1, y1, x2, y2, label="", lx=None, ly=None):
        ax.annotate(
            "", xy=(x2, y2), xytext=(x1, y1),
            arrowprops=dict(arrowstyle="-|>,head_width=0.20,head_length=0.30", lw=1.0, color="#333333"),
        )
        if label:
            mx = (x1 + x2) / 2 if lx is None else lx
            my = ((y1 + y2) / 2 + 0.22) if ly is None else ly
            ax.text(mx, my, label, ha="center", va="center", fontsize=6.2, color="#111111",
                    bbox=dict(boxstyle="round,pad=0.10", fc="white", ec="none", alpha=0.95))

    # Top Row
    box(0.15, 2.65, 2.35, 1.38, "React 18 Client", "REST / SSE + Multer\nCSV BOM / Lakh / Formula", "#EAF1FB", "#1F4E79")
    box(3.30, 2.65, 2.75, 1.38, "Security & Tenant Gateway", "Helmet + CORS + ProtoGuard\nJWT Revocation + RateLimit", "#FDEEE9", "#9C3D1E")
    box(6.85, 2.65, 2.55, 1.38, "IntentClassifier Router", "AutoCorrect + InjectionGuard\nAbstention (conf < 0.70)", "#EEF7EE", "#2D6A4F")
    box(10.15, 2.65, 2.30, 1.38, "FallbackProvider", "Gemini->GPT->Claude\n->Ollama->MockProvider\n(CLOSED/OPEN/HALF)", "#FFF7E6", "#9A6700")

    # Bottom Row
    box(0.15, 0.28, 3.15, 1.38, "EmbeddingProvider", "Local MiniLM-L6-v2 (384-d)\nExternal API -> LexicalHash\nBatch + 4000-entry Cache", "#F2EEF9", "#5B3A82")
    box(4.15, 0.28, 3.85, 1.38, "Version- & Auth-Aware RAG", "Pre-Retrieval RBAC + Tenant + Revoked\n0.40*cos + Lex +0.10*Auth -0.35*Sup\nChat-Token & Injection Sanitizer", "#EEF7EE", "#2D6A4F")
    box(8.85, 0.28, 3.60, 1.38, "Dual-Mode Persistence", "PostgreSQL 14.24 (SCRAM + RLS)\nAsyncLocalStorage Pool RESET\nor DB_MODE=memory Adapter", "#EAF1FB", "#1F4E79")

    arrow(2.58, 3.34, 3.22, 3.34, "HTTPS")
    arrow(6.13, 3.34, 6.77, 3.34, "JWT+Ctx")
    arrow(9.48, 3.34, 10.07, 3.34, "Route")
    arrow(7.70, 2.57, 6.45, 1.74, "Query", lx=6.60, ly=2.16)
    arrow(3.38, 0.97, 4.07, 0.97, "Vec")
    arrow(8.08, 0.97, 8.77, 0.97, "RLS SQL")
    arrow(7.10, 1.74, 10.90, 2.57, "Grounded Ctx", lx=9.55, ly=2.10)

    plt.tight_layout(pad=0.15)
    fig.savefig(os.path.join(OUT_DIR, "fig1_architecture.pdf"), bbox_inches="tight")
    plt.close(fig)


def make_rag_figure():
    bench = []
    with open(os.path.join(OUT_DIR, "Phase17_RAG_Benchmark.csv")) as f:
        for row in csv.DictReader(f):
            bench.append(row)

    label_map = {
        "lexical-hash-1536": "LexHash\n(1536-d)",
        "tfidf": "TF-IDF",
        "bm25": "BM25",
        "dense-minilm-384": "MiniLM\n(384-d)",
        "hybrid-dense-lex-no-auth": "Hybrid\n(NoAuth)",
        "version-aware-hybrid": "Version\nHybrid",
        "version-aware-hybrid+cross-encoder": "VerHyb\n+CE",
    }
    order = [
        "lexical-hash-1536",
        "tfidf",
        "bm25",
        "dense-minilm-384",
        "hybrid-dense-lex-no-auth",
        "version-aware-hybrid",
        "version-aware-hybrid+cross-encoder",
    ]
    by_mode = {r["mode"]: r for r in bench}

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(7.2, 2.65))

    x = np.arange(len(order))
    r1 = [float(by_mode[m]["recall_at_1_pct"]) for m in order]
    lo = [float(by_mode[m]["recall_at_1_pct"]) - float(by_mode[m]["r1_ci_low"]) for m in order]
    hi = [float(by_mode[m]["r1_ci_high"]) - float(by_mode[m]["recall_at_1_pct"]) for m in order]
    colors_bar = ["#8C9BA5", "#7B8D93", "#64748B", "#3B82F6", "#6366F1", "#15803D", "#0F766E"]

    bars = ax1.bar(x, r1, yerr=[lo, hi], capsize=2.8, color=colors_bar, edgecolor="#222222", linewidth=0.5)
    ax1.set_xticks(x)
    ax1.set_xticklabels([label_map[m] for m in order], fontsize=6.4)
    ax1.set_ylabel("Recall@1 (%) [95% CI]")
    ax1.set_ylim(0, 118)
    ax1.set_title("(a) Overall Held-Out RAG Recall@1 (N=108)")
    ax1.grid(axis="y", linestyle="--", alpha=0.35)
    for b, v, h_err in zip(bars, r1, hi):
        ax1.text(b.get_x() + b.get_width() / 2, v + h_err + 2.2, f"{v:.1f}", ha="center", va="bottom", fontsize=6.2, fontweight="bold")

    buckets = ["paraphrase", "typo", "multilingual", "version_conflict"]
    bucket_labels = ["Paraphrase\n(n=48)", "Typo\n(n=24)", "Code-Mixed\n(n=24)", "Version\n(n=12)"]
    b_data = {}
    with open(os.path.join(OUT_DIR, "Phase17_RAG_ByBucket.csv")) as f:
        for row in csv.DictReader(f):
            b_data[(row["mode"], row["bucket"])] = float(row["recall_at_1_pct"])

    sel_modes = [
        ("lexical-hash-1536", "LexHash", "#94A3B8"),
        ("bm25", "BM25", "#64748B"),
        ("dense-minilm-384", "MiniLM-384", "#3B82F6"),
        ("version-aware-hybrid", "VersionHybrid", "#15803D"),
    ]
    xb = np.arange(len(buckets))
    w = 0.19
    for idx, (m, lbl, col) in enumerate(sel_modes):
        vals = [b_data[(m, bk)] for bk in buckets]
        ax2.bar(xb + (idx - 1.5) * w, vals, width=w, label=lbl, color=col, edgecolor="#222222", linewidth=0.4)

    ax2.set_xticks(xb)
    ax2.set_xticklabels(bucket_labels, fontsize=6.8)
    ax2.set_ylabel("Recall@1 (%)")
    ax2.set_ylim(0, 122)
    ax2.set_title("(b) Recall@1 by Query Difficulty Slice")
    ax2.legend(loc="upper left", frameon=False, ncol=2, fontsize=6.2)
    ax2.grid(axis="y", linestyle="--", alpha=0.35)

    plt.tight_layout(pad=0.6)
    fig.savefig(os.path.join(OUT_DIR, "fig2_rag_ablation.pdf"), bbox_inches="tight")
    plt.close(fig)


def make_scalability_figure():
    rows = []
    with open(os.path.join(OUT_DIR, "Phase17_Scalability_Results.csv")) as f:
        for row in csv.DictReader(f):
            rows.append(row)

    def series(profile):
        pts = [(int(r["concurrency"]), float(r["req_per_sec"]), float(r["p95_ms"]), float(r["error_rate_pct"]))
               for r in rows if r["profile"] == profile]
        pts.sort(key=lambda t: t[0])
        return [p[0] for p in pts], [p[1] for p in pts], [p[2] for p in pts], [p[3] for p in pts]

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(7.2, 2.55))

    handles = []
    labels = []
    for prof, lbl, col, mk in [
        ("http_memory_rag_warm", "HTTP Mem (RAG Warm)", "#15803D", "o"),
        ("http_memory_rag_off", "HTTP Mem (RAG Off)", "#2563EB", "s"),
        ("http_postgres14_live", "HTTP PG 14.24 (RLS)", "#C2410C", "^"),
    ]:
        cs, rps, p95, err = series(prof)
        ln, = ax1.plot(cs, rps, marker=mk, linewidth=1.4, markersize=4.2, color=col, label=lbl)
        ax2.plot(cs, p95, marker=mk, linewidth=1.4, markersize=4.2, color=col, label=lbl)
        handles.append(ln)
        labels.append(lbl)

    ax1.set_xscale("log")
    ax1.set_xlabel("Concurrency (C, log scale)")
    ax1.set_ylabel("Completed Req/s")
    ax1.set_ylim(0, 180)
    ax1.set_title("(a) HTTP Express Completed Throughput")
    ax1.grid(True, which="both", linestyle="--", alpha=0.3)

    ax2.set_xscale("log")
    ax2.set_yscale("log")
    ax2.set_xlabel("Concurrency (C, log scale)")
    ax2.set_ylabel("p95 Latency (ms, log scale)")
    ax2.set_title("(b) HTTP Tail Latency (p95 ms)")
    ax2.grid(True, which="both", linestyle="--", alpha=0.3)

    fig.legend(handles, labels, loc="upper center", ncol=3, frameon=False, fontsize=7.2, bbox_to_anchor=(0.5, 1.03))
    plt.tight_layout(rect=[0, 0, 1, 0.91], pad=0.5)
    fig.savefig(os.path.join(OUT_DIR, "fig3_scalability.pdf"), bbox_inches="tight")
    plt.close(fig)


if __name__ == "__main__":
    make_architecture_figure()
    make_rag_figure()
    make_scalability_figure()
    print("Generated updated clean figures.")
