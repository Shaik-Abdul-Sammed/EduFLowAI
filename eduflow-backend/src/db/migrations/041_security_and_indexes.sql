-- 041_security_and_indexes.sql
-- Reconciles role constraints (including superadmin), invoice numbering sequence, and hot-path composite indexes.

CREATE SEQUENCE IF NOT EXISTS invoice_number_seq START WITH 100 INCREMENT BY 1;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'users') THEN
    ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
    ALTER TABLE users ADD CONSTRAINT users_role_check
      CHECK (role IN ('superadmin', 'admin', 'registrar', 'finance_officer', 'accounts_staff', 'hod', 'faculty', 'staff', 'student', 'parent'));
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_audit_logs_institution_created ON audit_logs(institution_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_records_inst_date ON attendance_records(institution_id, date DESC);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_token ON refresh_tokens(token_hash);
CREATE INDEX IF NOT EXISTS idx_photo_sessions_inst_date ON classroom_photo_sessions(institution_id, session_date DESC);
CREATE INDEX IF NOT EXISTS idx_photo_attendance_session_roll ON classroom_photo_attendance_records(session_id, roll_number);
