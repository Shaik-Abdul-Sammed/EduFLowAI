#!/usr/bin/env python3
"""
Local Open-Source Dense Embedding & Cross-Encoder Worker (Phase 17)
Uses sentence-transformers/all-MiniLM-L6-v2 (Apache-2.0, 384-d) and
cross-encoder/ms-marco-MiniLM-L-6-v2 (Apache-2.0) over JSON-lines stdio.
"""
import json
import os
import sys
import time

os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")


def get_rss_mb():
    try:
        with open("/proc/self/status", "r", encoding="utf-8") as f:
            for line in f:
                if line.startswith("VmRSS:"):
                    kb = int(line.split()[1])
                    return round(kb / 1024.0, 2)
    except Exception:
        pass
    return 0.0


def main():
    t0 = time.perf_counter()
    from sentence_transformers import SentenceTransformer, CrossEncoder

    bi_name = os.environ.get("EDUFLOW_DENSE_MODEL", "sentence-transformers/all-MiniLM-L6-v2")
    ce_name = os.environ.get("EDUFLOW_RERANK_MODEL", "cross-encoder/ms-marco-MiniLM-L-6-v2")
    local_only = os.environ.get("HF_LOCAL_ONLY", "true").lower() == "true"

    bi_model = SentenceTransformer(bi_name, device="cpu", local_files_only=local_only)
    t_bi = time.perf_counter()

    ce_model = None
    if os.environ.get("ENABLE_CROSS_ENCODER", "true").lower() == "true":
        ce_model = CrossEncoder(ce_name, device="cpu", local_files_only=local_only)
    t_ce = time.perf_counter()

    meta = {
        "ready": True,
        "biModel": bi_name,
        "biLicense": "Apache-2.0",
        "dimensions": int(bi_model.get_sentence_embedding_dimension()),
        "maxSeqLength": int(bi_model.max_seq_length),
        "tokenizer": type(bi_model.tokenizer).__name__,
        "vocabSize": int(getattr(bi_model.tokenizer, "vocab_size", 30522)),
        "normalization": "L2",
        "ceModel": ce_name if ce_model is not None else None,
        "ceLicense": "Apache-2.0" if ce_model is not None else None,
        "biLoadMs": round((t_bi - t0) * 1000.0, 2),
        "ceLoadMs": round((t_ce - t_bi) * 1000.0, 2),
        "rssMb": get_rss_mb(),
    }
    sys.stdout.write(json.dumps(meta) + "\n")
    sys.stdout.flush()

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
            op = req.get("op", "embed")
            if op == "embed":
                texts = req.get("texts", [])
                s0 = time.perf_counter()
                vecs = bi_model.encode(
                    texts,
                    batch_size=int(req.get("batchSize", 32)),
                    normalize_embeddings=True,
                    show_progress_bar=False,
                )
                dt = round((time.perf_counter() - s0) * 1000.0, 3)
                sys.stdout.write(
                    json.dumps(
                        {
                            "ok": True,
                            "embeddings": [v.tolist() for v in vecs],
                            "latencyMs": dt,
                            "rssMb": get_rss_mb(),
                        }
                    )
                    + "\n"
                )
            elif op == "rerank" and ce_model is not None:
                query = req.get("query", "")
                docs = req.get("docs", [])
                s0 = time.perf_counter()
                pairs = [(query, d) for d in docs]
                scores = ce_model.predict(pairs, show_progress_bar=False) if pairs else []
                dt = round((time.perf_counter() - s0) * 1000.0, 3)
                sys.stdout.write(
                    json.dumps(
                        {
                            "ok": True,
                            "scores": [float(x) for x in scores],
                            "latencyMs": dt,
                            "rssMb": get_rss_mb(),
                        }
                    )
                    + "\n"
                )
            elif op == "ping":
                sys.stdout.write(json.dumps({"ok": True, "meta": meta}) + "\n")
            else:
                sys.stdout.write(json.dumps({"ok": False, "error": f"Unsupported op: {op}"}) + "\n")
        except Exception as exc:
            sys.stdout.write(json.dumps({"ok": False, "error": str(exc)}) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
