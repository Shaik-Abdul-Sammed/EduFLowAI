# EduFlow AI-OS — Software Requirements Specification (SRS)

---

## 1. Introduction & Scope

| Section | Detail |
|:---|:---|
| **System Name** | EduFlow AI-OS (Higher Education Enterprise Operating System) |
| **System Version** | Release 2.4.0-Enterprise |
| **Primary Purpose** | Provide unified academic operations, automated attendance, dynamic scheduling, AI officer advisors, and regulatory reporting. |
| **Target Audience** | University Leadership, Academic Deans, Department Heads (HODs), Faculty, Students, Parents, IT Administrators. |

---

## 2. User Roles & Role-Based Access Control (RBAC)

| Role Code | Role Name | System Access Scope | Default Permissions |
|:---|:---|:---|:---|
| **ADM** | System Administrator | Institution-wide configuration, audit logs, backup management, user tracking. | Full read/write across all modules |
| **DEN** | Academic Dean / Registrar | Curriculum approvals, master timetable release, faculty allocations, NAAC reports. | Institutional academic oversight |
| **HOD** | Head of Department | Departmental faculty logs, student performance, lab bookings, subject allocations. | Department-scoped read/write |
| **FAC** | Faculty / Lecturer | Daily attendance entry, internal marks upload, parent communications, leave requests. | Assigned course/class scope |
| **STU** | Student | Attendance dashboard, fee payment, assignment submissions, course evaluations. | Personal profile & enrolled subjects |
| **PAR** | Parent / Guardian | Child daily attendance, fee receipts, term grades, direct messaging with faculty. | Linked child data only |

---

## 3. Functional Requirements Specification

| Requirement ID | Module / Feature | Authorized Roles | Input Data | Processing & Logic | Expected Output / Artifact | Priority |
|:---|:---|:---|:---|:---|:---|:---:|
| **FR-ATT-01** | Multi-Modal Attendance | FAC, STU | Wi-Fi handshake, BLE beacon RSSI, GPS coords | Validates device signature; applies RSSI signal filter (>= -72 dBm) and dwell check. | Verified attendance log with tamper-evident timestamp | High |
| **FR-ATT-02** | WhatsApp Attendance Parser | FAC | Raw text string e.g., `"CSE 3A present 45 absent 5"` | Regex parsing and NLP extraction to extract section, present count, absent list. | Staged attendance batch awaiting confirmation | Medium |
| **FR-TIM-01** | Automated Timetabling | DEN, HOD | Course credits, room capacities, faculty availability | Multi-variable Constraint Satisfaction Problem (CSP) solver resolving room/faculty clashes. | Master weekly timetable grid exportable to PDF/Excel | High |
| **FR-TIM-02** | Timetable Delta Regeneration | HOD | Faculty leave / room maintenance constraints | Re-allocates conflicting slots while preserving >= 85% of existing schedule. | Comparison delta view and affected student notices | High |
| **FR-STU-01** | Student Risk Identification | HOD, FAC | Internal marks, attendance percentage, fee status | Calculates aggregate risk score; flags students with attendance < 75% or grade < 40%. | At-risk student dashboard with recommended counseling | High |
| **FR-FEE-01** | UPI Fee Collection | STU, PAR | Student roll number, fee head, amount due | Encodes merchant VPA, transaction amount, reference ID into dynamic UPI intent URI. | Interactive QR code & one-click mobile UPI intent | High |
| **FR-FEE-02** | Transaction Reconciliation | ADM, FAC | Bank UTR reference code | Matches bank settlement feed with pending fee invoices. | Instant fee clearance receipt and updated ledger | High |
| **FR-PAR-01** | Guardian Portal Alerts | PAR | Mobile authentication / OTP | Retrieves daily attendance snapshot, missing homework notices, fee reminders. | Parent mobile dashboard with push notifications | Medium |
| **FR-PAR-02** | Faculty-Parent Messaging | FAC, PAR | Message subject, body text | Secure end-to-end messaging thread linked to student roll number. | In-app notification and email/SMS broadcast | Medium |
| **FR-ACC-01** | NAAC Accreditation Analytics | DEN, ADM | Institutional metrics (Criteria 1 through 7) | Aggregates student-teacher ratio, publications, placements, infrastructure spending. | Predicted NAAC CGPA and pre-formatted SSR draft | High |
| **FR-HST-01** | Hostel Room Allocation | ADM, STU | Department, gender, room capacity constraints | Optimizes bed allocation by branch cohort; tracks warden shift inspections. | Hostel occupancy chart and warden incident log | Medium |
| **FR-RES-01** | Emergency Backup & DRaaS | ADM | Backup trigger payload | Generates encrypted database dump; transfers payload to off-site cloud vault. | Encrypted snapshot hash and audit log entry | High |

---

## 4. External Interface Requirements

| Interface Category | Specification Details | Protocol / Format |
|:---|:---|:---|
| **User Interface (UI)** | Single Page Application with dynamic theme support (Dark/Light), responsive drawer layout for mobile screens (`< 768px`), zero horizontal scrolling. | HTML5, CSS3 (`100dvh`, CSS Grid), React 18 |
| **Application Programming Interface (API)** | RESTful API endpoints adhering to standard HTTP verb semantics with standardized JSON error formatting (`{ success: false, error: string }`). | JSON over HTTPS, Bearer JWT Auth |
| **Database Interface** | Relational SQL database supporting connection pooling (max 20 concurrent connections), parameterized queries, and transactional rollbacks. | PostgreSQL 16 driver / In-memory SQL |
| **Hardware / Sensor Interface** | Mobile device Bluetooth Low Energy (BLE) scanning, Wi-Fi BSSID capture, and camera stream capture for QR and document digitization. | Web Bluetooth API / Cordova / Native Flutter |

---

## 5. Non-Functional Requirements (NFR)

| NFR ID | Category | Metric / Specification | Target Threshold |
|:---|:---|:---|:---|
| **NFR-PERF-01** | Latency | API response time for non-AI database queries | `< 250 ms` under 500 concurrent connections |
| **NFR-PERF-02** | Page Load | Client-side Largest Contentful Paint (LCP) | `< 1.8 seconds` on standard 4G networks |
| **NFR-SCAL-01** | Concurrency | Peak concurrent active users during registration | `>= 5,000 active sessions` without degradation |
| **NFR-AVAL-01** | Availability | System uptime during academic semester operating hours | `>= 99.9% uptime` excluding scheduled maintenance |
| **NFR-SECU-01** | Encryption | Data protection at rest and in transit | TLS 1.3 in transit; AES-256-GCM for sensitive fields |
| **NFR-SECU-02** | Authentication | Password storage and session tokens | Argon2id password hashing; JWT tokens with 15-min expiration |
| **NFR-COMP-01** | Compliance | Student data privacy standards | India Digital Personal Data Protection (DPDP) Act & FERPA |
| **NFR-RESP-01** | Mobile UX | Viewport adaptability across device form factors | Seamless UI scaling from `320px` to `4K` displays |

---

## 6. Data Entity Model & Relational Schema

| Entity | Primary Key | Foreign Keys | Key Attributes |
|:---|:---|:---|:---|
| **users** | `id` (UUID) | `institution_id` -> `institutions.id` | `email`, `password_hash`, `role`, `is_active`, `created_at` |
| **students** | `id` (UUID) | `user_id` -> `users.id`, `dept_id` -> `departments.id` | `roll_number`, `semester`, `cohort_year`, `cgpa`, `risk_level` |
| **faculty** | `id` (UUID) | `user_id` -> `users.id`, `dept_id` -> `departments.id` | `employee_code`, `designation`, `specialization`, `max_hours` |
| **attendance_records** | `id` (UUID) | `student_id` -> `students.id`, `slot_id` -> `slots.id` | `date`, `status` (Present/Absent/Late), `verification_method`, `rssi_dbm` |
| **courses** | `id` (UUID) | `dept_id` -> `departments.id` | `code`, `name`, `credits`, `lecture_hours`, `lab_hours` |
| **timetable_slots** | `id` (UUID) | `course_id` -> `courses.id`, `faculty_id` -> `faculty.id`, `room_id` -> `rooms.id` | `day_of_week`, `start_time`, `end_time`, `is_relocated` |
| **fee_invoices** | `id` (UUID) | `student_id` -> `students.id` | `invoice_number`, `amount_due`, `due_date`, `status`, `utr_reference` |
| **parent_messages** | `id` (UUID) | `faculty_id` -> `faculty.id`, `parent_id` -> `users.id` | `student_id`, `subject`, `body`, `sent_at`, `is_resolved` |

---

## 7. Verification & Acceptance Criteria

| Criteria ID | Verification Method | Acceptance Standard |
|:---|:---|:---|
| **AC-01** | Automated Unit & Integration Testing | 100% pass rate across all 318 test suites in CI pipeline. |
| **AC-02** | Accessibility & Mobile Audit | Zero layout blowout on 320px viewport; WCAG 2.1 AA keyboard/screen reader compliance. |
| **AC-03** | Security Vulnerability Scan | Zero hardcoded API keys; all secrets loaded via environment variables; parameterized SQL. |
| **AC-04** | Disaster Recovery Simulation | Automated recovery from encrypted database snapshot completed in `< 5 minutes`. |
