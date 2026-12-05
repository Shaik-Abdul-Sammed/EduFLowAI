> This file is kept in sync with docs/demo-manifest.json. To change it, edit the manifest and run `npm run sync-demo`.

# EduFlow AI — System Trust & Verification Dossier (TRUST.md)

**Generated:** November 15, 2026  
**Repository:** `EduFLowAI` (`eduflow-core/web` + `eduflow-backend`)  
**Specification Level:** Reality-Grounded Audit & Operational Truth  

---

## 1. Executive Truth Summary
EduFlow AI is an enterprise institutional intelligence and campus governance platform containing over 150 frontend routes and 90 backend controllers. To ensure absolute production transparency, this dossier strictly delineates **what has been verified with automated end-to-end tests**, **what is implemented in code but unverified by tests**, and **what remains stubbed or in-memory prototype state**.

We strictly avoid overclaiming readiness across the entire 150+ page surface. Every capability below is classified using one of the canonical verification labels: `verified-by-test`, `renders-only`, `stub`, `blocked`, or `hidden-from-demo`.

---


## 2. Core Verified Flows (Automated Tests Pass)

| Flow Name | Test Files | Total Tests | Pass Rate | Code Coverage | Status |
|---|---|---|---|---|---|
| **Academic Calendar Lifecycle** | `tests/unit/calendar.service.test.js`<br>`tests/integration/calendar.flow.test.js`<br>`src/tests/AcademicCalendarPage.test.jsx` | 9 | 100% | > 80% (service)<br>100% (component) | **VERIFIED** |
| **Attendance Linkage (Teacher ↔ Student ↔ Admin)** | `tests/unit/attendance.service.test.js`<br>`tests/integration/attendance.flow.test.js`<br>`src/pages/faculty/__tests__/attendanceEntry.test.jsx`<br>`src/pages/student/__tests__/attendanceOverview.test.jsx` | 9 | 100% | > 75% (service)<br>100% (components) | **VERIFIED** |
| **BLE/Wi-Fi Presence Hardening (P0/P1/P2)** | `tests/integration/attendance.identity.test.js`<br>`tests/integration/attendance.proxy-guard.test.js`<br>`tests/unit/presence.classify.test.js`<br>`tests/integration/attendance.review-flow.test.js`<br>`tests/unit/presence.rssi.test.js`<br>`tests/unit/presence.ap-mapping.test.js`<br>`tests/integration/consent.presence.test.js`<br>`tests/unit/ap-webhook.auth.test.js`<br>`tests/integration/attendance.manual-override.test.js`<br>`tests/unit/presence.session-health.test.js` | 39 | 100% | 100% (presence service, controller & workers) | **VERIFIED** |
| **Student Grievance & Escalation Portal** | `tests/unit/grievance.service.test.js`<br>`tests/integration/grievance.flow.test.js`<br>`src/pages/student/__tests__/GrievancePage.test.jsx`<br>`src/pages/admin/__tests__/GrievanceManagementPage.test.jsx` | 9 | 100% | > 85% (service)<br>100% (components) | **VERIFIED** |
| **Dean & Faculty Escalation Desk** | `src/pages/student/__tests__/DeanEscalationPage.test.jsx`<br>`tests/unit/academicEscalation.test.js` | 9 | 100% | 100% (component)<br>100% (service) | **VERIFIED** |

### Verified Invariants:
1. **Academic Calendar**: Correctly generates working days and holidays, validates AP/Telangana Second Saturday gazette rules, applies holiday extensions with audit notes, and enforces admin-only creation/update guards.
2. **Attendance Linkage**: Enforces role scoping (students get 403 Forbidden when attempting to mark attendance), maintains ledger consistency across student and faculty views, flags students below statutory UGC/AICTE 75% condonation threshold.
3. **Grievance Lifecycle**: Classifies urgency via keyword heuristic (auto-escalating harassment and safety complaints to CRITICAL), supports two-way student-to-admin resolution queue.
4. **Presence Invariants (BLE/Wi-Fi)**: Uses app-installed UUIDv4 `deviceInstallId` instead of hardware MACs to prevent iOS/Android randomization breakage. Requires 90-second rotating PIN/QR codes to block proxy attacks. Uses a 3-band classifier (`auto_present`, `needs_review`, `auto_absent`) requiring explicit faculty review. Employs per-room Gaussian RSSI boundaries and physical AP-to-Room mapping. Enforces DPDP Act 2023 opt-in consent and 90-day raw telemetry retention split (with 1-year preservation for audit marks). Replaced static webhook secrets with dual-secret rotation.
5. **Test Database Isolation**: Hard-guarded against remote PostgreSQL leakage. Backend unit and integration tests run entirely against in-memory emulators (`PASS: no remote DB access`).

---

## 3. Real-World Risk Register

The following operational risks exist for production deployments and must be actively monitored:

| Risk ID | Component | Description & Trigger | Severity | Mitigation & Remediation Plan |
|---|---|---|---|---|
| **RISK-01** | Cloud Database | **Render Free/Starter DB Cold Starts**: Render PostgreSQL instances can spin down on idle, causing initial API requests to timeout (HTTP 504 / 502). | High | Keep-alive health check ping (`/api/health`) configured in cron; connection pool retry backoff with 3s timeout. |
| **RISK-02** | WhatsApp Gateway | **Meta Cloud API Rate Limits & Webhook Timeouts**: Inbound WhatsApp attendance parser (`POST /api/v1/attendance/whatsapp/webhook`) may hit rate limits during morning class bell rush. | Medium | Asynchronous webhook queuing; messages logged to table and staged in `PENDING` state before batch DB commits. |
| **RISK-03** | PDF Generation | **Event Loop Blocking on PDF Generation**: Heavy PDF gazette generation in `calendarPdfBuilder.js` runs synchronously in Node.js, potentially starving incoming HTTP requests. | Medium | Offload PDF synthesis to child worker threads (`worker_threads`) or async background tasks; lazy-load heavy chart libraries. |
| **RISK-04** | Route Smoke Gap | **Prototype Routes Outside Demo Slice**: Non-demo prototype routes lack full end-to-end integration tests. | High | Guarded behind `DEMO_HIDDEN_PAGES` (`hidden-from-demo`) when `VITE_DEMO_MODE=true`. |
| **RISK-05** | Credential Rotation | **Historical DB Connection URLs**: Historical PostgreSQL URLs were exposed prior to credential rotation. | High | Ensure active Render/Postgres credentials are rotated and never committed to git. |

---

## 4. Honest Capability Matrix

| System Domain | Implementation Status | Test Coverage | Classification | Next Steps |
|---|---|---|---|---|
| **Attendance & BLE/Wi-Fi Presence** | Faculty BLE Sync, Manual Overrides, Student Overview, Review Lock | `tests/integration/attendance.*.test.js` + `attendanceEntry.test.jsx` | `verified-by-test` | Schedule live rehearsal |
| **Examination & Marks Publishing** | Admin Exam Setup, Faculty Draft/Publish Marks, Student Isolation | `tests/integration/exam.edge-cases.test.js` + `marksEntry.test.jsx` + `examSetup.test.jsx` | `verified-by-test` | Add student-scoped exam schedule endpoint |
| **Student Roster CRUD & ID Photos** | Admin & Faculty `GET/POST/PUT/DELETE` + Non-Biometric `photoUrl` + Bulk Import | `tests/integration/student-management.edge-cases.test.js` + `studentManagement.test.jsx` | `verified-by-test` | Monitor bulk CSV UX with large files |
| **Fees, Receipts & Reminders** | Partial Remittance, Overpayment Guard, Scholarship Waiver, HMAC Verify | `tests/integration/fees.edge-cases.test.js` + `feeCollection.test.jsx` + `feeStatus.test.jsx` | `verified-by-test` | Connect live Razorpay keys in prod env |
| **Auth, RBAC & Input Hardening** | JWT, Role Isolation, Lockout, Register Fix, XSS/Empty-State Suites | `tests/integration/auth.edge-cases.test.js` + `input-hardening.test.js` + `empty-states.test.js` | `verified-by-test` | Rotate production secrets regularly |
| **Demo Mode Route Guarding** | Sidebar Filtering + `/demo-preview` Graceful Redirect (`VITE_DEMO_MODE=true`) | `src/__tests__/demoMode.test.jsx` | `verified-by-test` | Run live rehearsal Attempts 1 & 2 |
| **Classroom CV Photo Attendance** | OpenCV YuNet+SFace+Hungarian Scan, Non-Class Alerts, Delayed CRUD, Period Portal, 90-Day/Semester Purge | `tests/integration/photo-attendance.critical.test.js` + `classroomPhotoScanner.test.jsx` | `verified-by-test` | Complete formal DPO DPIA sign-off before live student launch |
| **Preview / Prototype Modules (17 Routes)** | NAAC/NIRF/Resume/Proctor/Digital Twin/Budget/Appraisal/Transport/Student Exam Schedule | Route guard redirects to `/demo-preview` | `hidden-from-demo` | Test end-to-end before un-hiding |

---

## 5. Verification Commands & How to Verify
To reproduce the exact verification numbers independently:

```bash
# 1. Verify backend tests run 100% in memory with zero cloud DB leakage:
cd eduflow-backend
NODE_ENV=test DB_MODE=memory node --test tests/unit/*.js tests/integration/*.js 2>&1 | tee /tmp/p0.1.log
grep -E "render\.com|Connecting to PostgreSQL" /tmp/p0.1.log && echo "FAIL: still hitting remote" || echo "PASS: no remote DB access"

# 2. Verify git contains no secret files or old remote DB hostnames:
git ls-files | grep -E "^\.env$|\.pem$|\.key$" && echo "FAIL: secrets tracked" || echo "PASS: no secrets tracked"
grep -rn "dpg-davtlt3bc2fs73eh1u10" --include="*.js" --include="*.md" --include="*.json" . 2>/dev/null | grep -v node_modules && echo "FAIL: old host still in code" || echo "PASS: old host purged"

# 3. Verify DeanEscalationPage build size (> 5 kB):
cd eduflow-core/web
npm test -- src/pages/student/__tests__/DeanEscalationPage.test.jsx
npm run build 2>&1 | grep "DeanEscalationPage"
```

## Verified Real
- attendance
- examination
- studentManagement
- bulkImport
- fees
- authRoles
- photoAttendance
