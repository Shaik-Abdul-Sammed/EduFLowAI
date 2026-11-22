# EduFlow AI OS — Institutional Demo Readiness Audit

> **Single Source of Truth:** Synchronized with `docs/demo-manifest.json`.
> To update this document or the Executive Dossier, edit `docs/demo-manifest.json` and run `npm run sync-demo`.

## 1. Institutional Parameters
- **Target Institution:** Sri Sudha Institute of Technology
- **Active Student Population:** 4,000+
- **Faculty Strength:** 180
- **Projected Net Annual Savings:** ₹30–40 Lakhs
- **Pilot Duration:** 30 Days

## 2. Core Operational Flows

| Operational Flow | Status | Verification Evidence / Test Suite |
|---|---|---|
| `attendance` | `verified-by-test` | tests/integration/attendance.edge-cases.test.js |
| `examination` | `verified-by-test` | tests/integration/exam.edge-cases.test.js |
| `studentManagement` | `verified-by-test` | tests/integration/student-management.edge-cases.test.js |
| `bulkImport` | `verified-by-test` | tests/integration/student-management.edge-cases.test.js |
| `fees` | `verified-by-test` | tests/integration/fees.edge-cases.test.js |
| `authRoles` | `verified-by-test` | tests/integration/auth.edge-cases.test.js |

## 3. Preview & In-Development Modules
The following advanced modules are accessible as previews in the demo environment:
- NAAC Criteria 1–7 SSR engine
- NIRF rank simulator
- CareerForge ATS resume builder
- AI code proctor
- Digital Twins engine
- Rubric grading studio
- UGC PBAS appraisal dossier
- Multilingual WhatsApp alert bridge
- Faculty workload auto-balancer
- Budget variance forecaster
- Bus fleet GPS dispatch

## 4. Verification Summary
- **Verified by Test:** 6 flows
- **Preview Modules:** 11 modules
- **Hidden from Demo:** 0 flows
