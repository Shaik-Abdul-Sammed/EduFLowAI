# Face-Attendance Deferred Backlog (Post-Demo Only)

**Status Label:** `blocked`  
**Rule:** Zero biometric libraries, models, capture routes, or embedding storage may be added until Workstream 1 clears legal/DPO review. Do not estimate or commit to a ship date prior to DPO approval.

---

## Deferred Workstreams (Post-Demo Scope)

### Workstream 1 — DPDP Consent Notice, Retention Schema & DPIA Specification
- **Description:** Design explicit opt-in/withdrawal student & guardian consent flow, PostgreSQL schema for purpose receipts, retention timers (default 90 days for raw classroom frame + semester-end purge markers), and DPIA documentation.
- **DPDP Implication:** Mandatory legal prerequisite under DPDP Act 2023 notice, consent (§6), and data minimization/erasure (§8) obligations before any biometric capture occurs.
- **Estimated Effort:** 6–8 hours
- **Prerequisite:** Written institution DPO & legal policy approval (this workstream must complete before Workstreams 2–8).
- **Gate Status:** `BLOCKED ON: DPO review`

### Workstream 2 — Classroom Photo Capture UI & Secure Multipart Upload
- **Description:** Faculty frontend flow to capture or upload timestamped classroom lecture frames bound to a scheduled course, section, and period slot, with preview confirmation.
- **DPDP Implication:** Raw images contain recognizable faces of non-consenting bystanders unless masked or filtered prior to storage.
- **Estimated Effort:** 6–8 hours
- **Prerequisite:** Workstream 1 (verified active DPDP consent registry + upload encryption policy).
- **Gate Status:** `BLOCKED ON: DPO review`

### Workstream 3 — Face Detection, Quality Gate & Blur/Lighting Diagnostics Service
- **Description:** Local computer-vision detector isolating classroom faces, measuring Laplacian sharpness, occlusion, and illumination bounds before feature extraction.
- **DPDP Implication:** Ephemeral in-memory image processing must prevent unintended frame caching in `/tmp` or container logs.
- **Estimated Effort:** 8–10 hours
- **Prerequisite:** Workstream 1 & Workstream 2.
- **Gate Status:** `BLOCKED ON: DPO review`

### Workstream 4 — Consent-Gated Embedding Enrollment & 1-to-1 Optimal Assignment Matcher
- **Description:** Encodes enrolled students' reference portraits (only for students with active opt-in consent) and assigns detected classroom faces via bounded optimal bipartite matching with confidence margin abstention.
- **DPDP Implication:** Stored facial embeddings qualify as irreversible or derived biometric templates requiring encryption at rest, role-restricted access, and immediate cascade deletion on consent withdrawal.
- **Estimated Effort:** 8–10 hours
- **Prerequisite:** Workstream 1, Workstream 2, Workstream 3.
- **Gate Status:** `BLOCKED ON: DPO review`

### Workstream 5 — Student Portal Period-by-Period Attendance Ledger View
- **Description:** Updates the student attendance portal to display period-level timestamps, recognition source tag (`MANUAL`, `BLE_WIFI`, or opt-in `OPT_IN_PHOTO`), and challenge/dispute flag.
- **DPDP Implication:** Satisfies Data Principal transparency and right-of-access/correction workflows without exposing other students' classroom photos.
- **Estimated Effort:** 4–6 hours
- **Prerequisite:** Workstream 1 & Workstream 4.
- **Gate Status:** `BLOCKED ON: DPO review`

### Workstream 6 — Teacher Delayed-Update CRUD & Immutable Correction Audit Trail
- **Description:** Time-bounded teacher correction workflow (`UPDATE` within configurable review window, reason-code mandatory) preserving original vs. adjusted marks in `audit_logs`.
- **DPDP Implication:** Ensures accuracy (§8(3)) and non-repudiation when automated predictions are challenged by students.
- **Estimated Effort:** 5–7 hours
- **Prerequisite:** Workstream 1 & Workstream 5.
- **Gate Status:** `BLOCKED ON: DPO review`

### Workstream 7 — Automated 3-Month Image Retention & End-of-Semester Cryptographic Purge
- **Description:** Background retention worker deleting raw classroom photos after 90 days by default and purging derived session artifacts upon official semester completion lock, logging signed purge receipts.
- **DPDP Implication:** Enforces DPDP §8(7) storage limitation once educational purpose concludes.
- **Estimated Effort:** 4–6 hours
- **Prerequisite:** Workstream 1 & Workstream 2.
- **Gate Status:** `BLOCKED ON: DPO review`

### Workstream 8 — Critical-Scenario Test Suite & Zero-Warning ESLint Hardening
- **Description:** Adversarial tests covering lighting variation, partial occlusion, lookalike collision rejection, withdrawn consent opt-out, concurrent edits, and expired-semester purge guarantees, plus zero-warning ESLint pass.
- **DPDP Implication:** Verifies fail-closed enforcement of opt-in consent, cross-tenant isolation, and erasure guarantees prior to any controlled pilot.
- **Estimated Effort:** 6–8 hours
- **Prerequisite:** Workstream 1 through Workstream 7.
- **Gate Status:** `BLOCKED ON: DPO review`
