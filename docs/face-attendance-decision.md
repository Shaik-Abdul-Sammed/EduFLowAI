# Classroom Face-Attendance Architecture & Gate Decision

**Status Label:** `blocked` (Deferred Post-Demo)  
**DECISION LOCKED — 2026-12-03 — Shaik. Abdul Sammed**  
**Pointer:** Backlog scope in `docs/face-attendance-backlog.md`

---

## Gate 1 — Executive Dossier Alignment & Contradiction Resolution
`docs/EduFlow_AI_OS_Executive_Dossier.pdf` explicitly states *"Zero Biometric Storage — Strict architectural prohibition against facial recognition or fingerprint scans"* and *"No continuous GPS coordinates, biometric face templates, or raw MAC addresses are ever stored on disk."* In our shipped institutional narrative, attendance relies on passive BLE 5.2 and Wi-Fi 6 AP presence telemetry. Therefore, classroom photo face-scan attendance is classified strictly as **(c) a separate post-demo opt-in module**. The dossier's zero-biometric guarantee remains unchanged for the demo, and no biometric capture or template code enters the demo codebase.

## Gate 2 — Workstream Decomposition
Attempting all eight workstreams in a single sprint (~40–60 engineering hours) introduces unacceptable quality and compliance risk. If executive sponsorship and legal sign-off are obtained after the demo, work MUST be decomposed cleanly so that **Workstream 1 (DPDP Consent Flow, Retention Schema & DPIA Prerequisite Specification)** is the **sole immediate deliverable** before any engineering or model code begins. Workstreams 2 through 8 (camera capture UI, face detection service, embedding enrollment & 1-to-1 matching, period-level student portal UI, delayed teacher correction CRUD audit trail, automated 3-month / end-of-semester erasure job, and critical-scenario/ESLint enforcement) are strictly deferred.

## Gate 3 — Target Repository Selection
The active target for the institutional demo is **EduFlowAI** (`demo/final-sprint`). The external `SriSudha` directory remains completely untouched and excluded from demo scope. Demo readiness verification focuses exclusively on `EduFlowAI` core operational flows (`attendance`, `examination`, `studentManagement`, `bulkImport`, `fees`, `authRoles`).

## Gate 4 — DPDP Act 2023 Special-Category Biometric Governance
Facial images and derived facial embeddings constitute sensitive biometric/personal data requiring explicit informed consent, clear purpose limitation, guardian/minor applicability checks, a completed Data Protection Impact Assessment (DPIA), and Data Protection Officer (DPO) sign-off. **No** written legal or DPO consent language has been provided. Consequently, face-scan attendance **cannot ship** prior to formal legal/DPO review and explicit opt-in consent flows.
