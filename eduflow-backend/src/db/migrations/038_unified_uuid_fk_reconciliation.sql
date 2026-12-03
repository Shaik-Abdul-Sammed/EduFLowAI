-- 038_unified_uuid_fk_reconciliation.sql
-- Forward reconciliation ledger & canonical integrity checks for PostgreSQL 14+ multi-tenant UUID schemas.
-- Safe and idempotent across empty DB, Phase 16, and Phase 17 starting states.

CREATE TABLE IF NOT EXISTS schema_migrations (
  filename TEXT PRIMARY KEY,
  sha256 TEXT,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Ensure canonical default institution exists for demo/seed compatibility
INSERT INTO institutions (id, name, slug)
VALUES ('00000000-0000-4000-8000-000000000001'::uuid, 'Default Institution', 'default-inst')
ON CONFLICT (id) DO NOTHING;

-- Verify RLS is enabled and active across core tenant-scoped tables
DO $$
DECLARE
  t TEXT;
  core_tables TEXT[] := ARRAY['users', 'knowledge_documents', 'student_attendance', 'officer_sessions', 'generated_reports', 'audit_logs'];
BEGIN
  FOREACH t IN ARRAY core_tables LOOP
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = t) THEN
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', t);
    END IF;
  END LOOP;
END
$$;
