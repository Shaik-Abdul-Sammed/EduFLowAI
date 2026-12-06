# Classroom Face-Attendance Architecture & Gate Decision

**Status Label:** `verified-by-test` (Opt-In CV Classroom Photo Attendance; institutional DPO DPIA sign-off required prior to live campus rollout)  
**UPDATED — 2026-12-05 — User Directive & Architecture Sync**  
**Pointer:** Backlog tracking in `docs/face-attendance-backlog.md`

---

## Gate 1 — Executive Dossier Alignment & Contradiction Resolution
Previous revisions of `docs/EduFlow_AI_OS_Executive_Dossier.pdf` prohibited facial recognition. Per explicit user directive on `2026-12-05`, the Executive Dossier (`scripts/generate_executive_dossier.py`) has been updated so no contradiction exists: EduFlow AI OS now provides **Opt-In Classroom Computer Vision Photo Attendance** (`OpenCV YuNet + SFace + SciPy Hungarian 1-to-1 matching`) alongside BLE/Wi-Fi proximity, governed by strict DPDP Act 2023 controls (zero fingerprint hardware queues, automatic **90-day default** and **end-of-semester** raw photo erasure, and automatic exclusion of opted-out students).

## Gate 2 — Implemented Deliverables vs Institutional Rollout
Implemented and `verified-by-test` in the codebase:
- Classroom wide-photo capture/upload & multi-face matching (`services/cv/classroom_face_matcher.py`)
- Cross-section (`WRONG_CLASS_STUDENT`) & unrecognized visitor (`UNREGISTERED_PERSON`) faculty alerts
- Student Portal live period-wise attendance display (`GET /api/v1/attendance/student/:id` -> `attendanceOverview.jsx`)
- Teacher 7-day delayed correction CRUD with immutable audit trail (`PUT /api/v1/attendance/photo-session/:id/records/:rollNumber`)
- Automated 90-day (3-month) & end-of-semester raw image erasure preserving scalar ledger marks (`POST /api/v1/attendance/photo-retention/purge`)

## Gate 3 — Target Repository Selection
All implementation and tests live in `EduFLowAI` (`eduflow-backend` + `eduflow-core/web`). `SriSudha` remains untouched.

## Gate 4 — DPDP Act 2023 Special-Category Biometric Governance
Engineering safeguards enforce explicit per-student consent (`student_privacy_consents`), opt-out exclusion before inference, 90-day TTL (`photoExpiresAt`), and end-of-semester purge (`semesterComplete`). Before enabling live campus deployment on real student populations, institutional DPO approval of consent notices and DPIA documentation must be finalized by the university administration.
