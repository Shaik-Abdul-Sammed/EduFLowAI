# Phase 15 Test & Benchmark Results (`DB_MODE=memory`)
- **Automated Regression & Hardening Tests:** `797/797` (`794` Phase 14 + `3` new tests in `tests/phase15Hardening.test.js`: circuit breaker `CLOSED -> OPEN -> HALF_OPEN -> CLOSED`, superseded document demotion + prompt-injection redaction, CSV formula-injection neutralization).
- **500-Query Stratified Classifier (`Phase15_Classifier_Benchmark.csv`):** `493/500` (`98.6%`, 95% Wilson CI `[97.1%, 99.3%]`), Macro-F1 `98.6%`, OOD Precision `100.0%`, OOD Recall `100.0%`, `p50 = 2.42 ms`, `p95 = 6.17 ms`.
- **100-Doc, 120-Query RAG Ablation (`Phase15_RAG_Benchmark.csv`):** `100%` Recall@1 (`MRR = 1.000`, `nDCG@5 = 1.000`), `p95 = 11.65 ms` for `hybrid-auth-validity` (with `-0.35` superseded penalty and `+0.10` authority boost).
- **PostgreSQL 16 Live Benchmark:** **Pending Credentials** (no `Phase15_PostgreSQL_Benchmark.csv` generated).
