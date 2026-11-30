# Phase 15.10 Statistical Analysis
- **500-Query Classifier:** `493/500 = 98.6%` (`95% Wilson CI: [97.1%, 99.3%]`). Per-class F1: `student-success 100.0%`, `finance 100.0%`, `nirf 100.0%`, `admissions 100.0%`, `out-of-domain 100.0%`, `accreditation 95.2%`, `timetable 94.7%` (7 typoed `timetabl` queries fell back to `accreditation`).
- **Phase 14 vs. Phase 15 OOD & Fault Injection:** OOD detection improved from `0/20 (0.0%)` to `20/20 (100.0%, CI [83.9%, 100.0%])`; fault-injection completion improved from `60/70 (85.7%)` to `70/70 (100.0%, CI [94.8%, 100.0%])`.
- **Caveat:** Synthetic template expansion (`7` batches) introduces lexical correlation across batches; independent native-speaker multi-campus query logs are required for external generalization.
