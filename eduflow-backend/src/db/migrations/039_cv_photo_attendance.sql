-- 039_cv_photo_attendance.sql: Classroom CV photo attendance, non-class alerts, delayed CRUD & 90-day / semester-end erasure

CREATE TABLE IF NOT EXISTS classroom_photo_sessions (
  id VARCHAR(80) PRIMARY KEY,
  institution_id INTEGER NOT NULL DEFAULT 1,
  course_code VARCHAR(40) NOT NULL,
  course_name VARCHAR(150),
  section VARCHAR(40) NOT NULL,
  period_label VARCHAR(120) NOT NULL,
  session_date DATE NOT NULL,
  faculty_id VARCHAR(80),
  image_data_url TEXT,
  image_hash VARCHAR(128),
  image_erased BOOLEAN NOT NULL DEFAULT FALSE,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  retention_days INTEGER NOT NULL DEFAULT 90,
  photo_expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '90 days'),
  correction_window_expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '7 days'),
  semester_code VARCHAR(40),
  semester_completed BOOLEAN NOT NULL DEFAULT FALSE,
  erased_at TIMESTAMPTZ,
  erasure_reason VARCHAR(120),
  detected_faces_count INTEGER NOT NULL DEFAULT 0,
  matched_count INTEGER NOT NULL DEFAULT 0,
  unknown_person_count INTEGER NOT NULL DEFAULT 0,
  status VARCHAR(30) NOT NULL DEFAULT 'ACTIVE'
);

CREATE TABLE IF NOT EXISTS classroom_photo_attendance_records (
  id SERIAL PRIMARY KEY,
  session_id VARCHAR(80) NOT NULL REFERENCES classroom_photo_sessions(id) ON DELETE CASCADE,
  student_id VARCHAR(80),
  roll_number VARCHAR(60) NOT NULL,
  student_name VARCHAR(150),
  course_code VARCHAR(40) NOT NULL,
  period_label VARCHAR(120) NOT NULL,
  session_date DATE NOT NULL,
  status VARCHAR(20) NOT NULL,
  source VARCHAR(40) NOT NULL DEFAULT 'CV_CLASSROOM_SCAN',
  match_confidence NUMERIC(5,4),
  face_box JSONB,
  overridden_by VARCHAR(120),
  override_reason VARCHAR(200),
  audit_trail JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(session_id, roll_number)
);

CREATE TABLE IF NOT EXISTS classroom_photo_unknown_alerts (
  id VARCHAR(80) PRIMARY KEY,
  session_id VARCHAR(80) NOT NULL REFERENCES classroom_photo_sessions(id) ON DELETE CASCADE,
  classification VARCHAR(50) NOT NULL,
  matched_roll VARCHAR(60),
  matched_section VARCHAR(40),
  confidence NUMERIC(5,4),
  face_box JSONB,
  crop_data_url TEXT,
  resolution_status VARCHAR(40) NOT NULL DEFAULT 'OPEN',
  resolved_by VARCHAR(120),
  resolution_note TEXT,
  resolved_at TIMESTAMPTZ,
  erased_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_photo_sessions_course_date ON classroom_photo_sessions(course_code, session_date);
CREATE INDEX IF NOT EXISTS idx_photo_sessions_expires ON classroom_photo_sessions(photo_expires_at) WHERE image_erased = FALSE;
CREATE INDEX IF NOT EXISTS idx_photo_records_roll_date ON classroom_photo_attendance_records(roll_number, session_date DESC);
CREATE INDEX IF NOT EXISTS idx_photo_alerts_session ON classroom_photo_unknown_alerts(session_id, resolution_status);
