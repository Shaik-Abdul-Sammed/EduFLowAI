-- 026_row_level_security.sql: Database-Enforced Multi-Tenant Row-Level Security (RLS)
-- Phase 18 Repair: Supports UUID, INTEGER, and TEXT institution_id columns safely without implicit integer casts,
-- and removes unprivileged app.bypass_rls GUC bypasses so tenant isolation relies strictly on PostgreSQL roles/RLS.

-- 1. Helper functions to set current session institution (both UUID and legacy INTEGER overloads)
CREATE OR REPLACE FUNCTION set_current_institution(inst_id UUID) RETURNS VOID AS $$
BEGIN
  PERFORM set_config('app.current_institution_id', inst_id::TEXT, false);
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION set_current_institution(inst_id INTEGER) RETURNS VOID AS $$
BEGIN
  PERFORM set_config('app.current_institution_id', inst_id::TEXT, false);
END;
$$ LANGUAGE plpgsql;

-- 2. Create restricted application role if not exists
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'eduflow_app') THEN
    CREATE ROLE eduflow_app WITH LOGIN;
  END IF;
END
$$;

-- Ensure institution_id exists on multi-tenant tables (UUID aligned to institutions.id)
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'invoices') THEN
    ALTER TABLE invoices ADD COLUMN IF NOT EXISTS institution_id UUID DEFAULT '00000000-0000-4000-8000-000000000001'::uuid;
  END IF;
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'leads') THEN
    ALTER TABLE leads ADD COLUMN IF NOT EXISTS institution_id UUID DEFAULT '00000000-0000-4000-8000-000000000001'::uuid;
  END IF;
END
$$;

-- 3. Enable RLS and apply column-type-aware tenant_isolation_policy on multi-tenant tables
DO $$
DECLARE
  tbl TEXT;
  col_type TEXT;
  pred TEXT;
  tbls TEXT[] := ARRAY[
    'users',
    'students',
    'faculty',
    'courses',
    'leads',
    'invoices',
    'officer_sessions',
    'audit_logs',
    'attendance_records',
    'academic_calendars',
    'calendar_events',
    'staff_permissions',
    'support_tickets',
    'monitoring_events',
    'demo_students',
    'departments',
    'grievances'
  ];
BEGIN
  FOREACH tbl IN ARRAY tbls LOOP
    SELECT data_type INTO col_type
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'institution_id'
    LIMIT 1;

    IF col_type IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
      EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON %I;', tbl);

      IF col_type = 'uuid' THEN
        pred := 'institution_id = CASE WHEN NULLIF(current_setting(''app.current_institution_id'', true), '''') ~* ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'' THEN current_setting(''app.current_institution_id'', true)::UUID ELSE NULL END';
      ELSIF col_type IN ('integer', 'bigint', 'smallint') THEN
        pred := 'institution_id = CASE WHEN NULLIF(current_setting(''app.current_institution_id'', true), '''') ~ ''^[0-9]+$'' THEN current_setting(''app.current_institution_id'', true)::INTEGER ELSE NULL END';
      ELSE
        pred := 'institution_id = NULLIF(current_setting(''app.current_institution_id'', true), '''')';
      END IF;

      EXECUTE format(
        'CREATE POLICY tenant_isolation_policy ON %I FOR ALL TO PUBLIC USING (%s) WITH CHECK (%s);',
        tbl, pred, pred
      );
    END IF;
  END LOOP;
END
$$;
