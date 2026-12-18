# EduFlowAI Phase 20 Research Reproduction Package

Canonical repository branch: `research/phase20-publication`  
Protected Phase 18 baseline: `research/phase18-external-generalization` (`aa48d70`)

## 1. Environment & Dependency Stack
- **OS:** Ubuntu Linux (`x86_64`)
- **Node.js / npm:** Node `v22.23.4`, npm `10.9.9`
- **Python:** Python `3.10.12` (`numpy`, `pandas`, `scikit-learn`, `scipy`, `sentence-transformers`, `torch`, `opencv-python`, `matplotlib`)
- **Database / Cache:** PostgreSQL `14.24`, Redis `6.0.16` (`/tmp/redis_root` userspace binary)
- **LaTeX:** `tectonic 0.15.0`
- **Security Audit:** `npm audit --omit=dev` on `eduflow-backend` (`0` reported advisories across verified Phase 20 dependency graph)

## 2. Public Dataset Provenance & SHA-256 Checksums
No student records, API keys, passwords, or private institutional data are packaged. All quantitative benchmarks run against publicly licensed benchmarks and deterministic institutional fixtures:

1. **OULAD (Open University Learning Analytics Dataset)** — CC BY 4.0  
   - Source: `https://archive.ics.uci.edu/static/public/349/open+university+learning+analytics+dataset.zip`  
   - Verified Archive SHA-256: `f2ed1902616c1fe8d2824d872c0b7d2d72be435bf0124d077044fe4be2c6d3e4`
2. **SciQ Test Split (`allenai/sciq`)** — CC BY-NC 3.0 (non-commercial research only)  
   - Source: `https://huggingface.co/datasets/allenai/sciq/resolve/main/data/test-00000-of-00001.parquet`  
   - Verified Parquet SHA-256: `3a719356a29b127fc54ef3c7f51a034db4bd105d5717215e8c85d2aa58d60667`
3. **AmazonScience/MASSIVE v1.1 (`en-US`, `te-IN`, `hi-IN`)** — CC BY 4.0  
   - Source: `https://amazon-massive-nlu-dataset.s3.amazonaws.com/amazon-massive-dataset-1.1.tar.gz`  
   - Verified Tarball SHA-256: `4cba5faa11c71437928e17cb1b9b3d8b8e727e7ea363a3a9a8045e19c0491577`
4. **AT&T / Olivetti Faces Benchmark** (`40` subjects x `10` poses = `400` images, `79,800` pairs)  
   - Loaded via `sklearn.datasets.fetch_olivetti_faces` paired with OpenCV Zoo `face_detection_yunet_2023mar.onnx` and `face_recognition_sface_2021dec.onnx`.

## 3. Random Seeds & Deterministic Execution
- `eval_phase20_multilingual.py`: `SEED = 1901`
- `eval_phase20_oulad_fairness.py`: `SEED = 1902`
- `eval_phase20_rag_and_grounded.py`: `SEED = 2001`
- `eval_phase20_cv_attendance.py`: `SEED = 2004`
- `eval_phase20_statistics.py`: `SEED = 2009`

## 4. Exact Reproduction Execution Order
```bash
# 1. Backend tests & security audit
cd eduflow-backend
npm ci --no-audit
npm audit --omit=dev
NODE_ENV=test DB_MODE=memory node --test --test-force-exit tests/*.test.js tests/ai/*.test.js tests/db/*.test.js tests/middleware/*.test.js tests/unit/*.test.js tests/utils/*.test.js
NODE_ENV=test DB_MODE=memory node --test --test-force-exit tests/integration/*.test.js

# 2. Local PostgreSQL 14.24 + Redis 6.0.16 setup
bash research/phase19/setup_pg14_phase19.sh

# 3. Core Benchmarks
python3 research/phase20/eval_phase20_rag_and_grounded.py
node research/phase20/eval_phase20_scalability_and_redis.mjs
python3 research/phase20/eval_phase20_oulad_fairness.py
python3 research/phase20/eval_phase20_cv_attendance.py
node research/phase20/eval_phase20_transliteration.mjs
node research/phase20/eval_phase20_multiagent_ablation.mjs
python3 research/phase20/eval_phase20_multilingual.py

# 4. Paired Statistical Tests, Vector Figures & Evidence Ledger
python3 research/phase20/eval_phase20_statistics.py
python3 research/phase20/generate_phase20_figures.py
python3 research/phase20/generate_phase20_evidence_ledger.py

# 5. Compile IEEE Manuscript PDF
cd research/phase20
tectonic -X compile EduFlowAI_Latest_Research_Paper.tex --keep-logs
```

## 5. Known Scope Boundaries & Limitations
1. Default production `AdvancedRagService.generateFastEmbedding` uses deterministic `lexical-hash-1536-v1` hashing unless an external neural `embeddingProvider` is injected; Python retrieval benchmarks quantify neural `mMiniLM-L12` + calibrated BM25 performance separately.
2. Institutional RAG grounding uses deterministic span/numeric citation verification (`GroundedResponseVerifier`), not commercial LLM prose synthesis.
3. CV classroom benchmarks evaluate public Olivetti studio faces and synthetic multi-face canvases (`12–36` faces); live multi-lighting/crowded campus CCTV field trials require institutional DPO DPIA approval and IRB ethics sign-off.
4. Software implementations of consent opt-out, PII log redaction, and 90-day photo erasure establish technical safeguards under India's DPDP Act, 2023, rather than self-executing legal certification.
