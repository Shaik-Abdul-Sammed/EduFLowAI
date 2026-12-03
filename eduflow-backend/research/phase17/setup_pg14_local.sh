#!/usr/bin/env bash
# Reproducible isolated user-space PostgreSQL 14.24 setup (no hardcoded secrets)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
PGDIR="/tmp/eduflow_pg14_phase17"
PGBIN="/usr/lib/postgresql/14/bin"
PGPORT="${PG_BENCH_PORT:-55432}"

if [ -f "$PGDIR/postmaster.pid" ]; then
  "$PGBIN/pg_ctl" -D "$PGDIR" stop -m fast || true
fi
rm -rf "$PGDIR"
mkdir -p "$PGDIR"

PASS_SUPER="$(node -e "console.log(require('crypto').randomBytes(16).toString('hex'))")"
PASS_APP="$(node -e "console.log(require('crypto').randomBytes(16).toString('hex'))")"
printf "%s" "$PASS_SUPER" > /tmp/pg14_super.pass
printf "%s" "$PASS_APP" > /tmp/pg14_app.pass
chmod 600 /tmp/pg14_super.pass /tmp/pg14_app.pass

"$PGBIN/initdb" -D "$PGDIR" -U pgadmin --auth=scram-sha-256 --pwfile=/tmp/pg14_super.pass -E UTF8 >/tmp/pg14_init.log
cat >> "$PGDIR/postgresql.conf" << CONF
listen_addresses = '127.0.0.1'
port = $PGPORT
unix_socket_directories = '$PGDIR'
max_connections = 100
CONF

"$PGBIN/pg_ctl" -D "$PGDIR" -l /tmp/pg14_server.log start

PGPASSWORD="$PASS_SUPER" psql -h 127.0.0.1 -p "$PGPORT" -U pgadmin -d postgres -v ON_ERROR_STOP=1 << SQL
CREATE ROLE eduflow_app WITH LOGIN PASSWORD '$PASS_APP' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
CREATE DATABASE eduflow_phase17 OWNER pgadmin;
\c eduflow_phase17
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO eduflow_app;
SQL

PGPASSWORD="$PASS_SUPER" psql -h 127.0.0.1 -p "$PGPORT" -U pgadmin -d eduflow_phase17 -f "$BACKEND_DIR/sql/schema.sql" -v ON_ERROR_STOP=1 >/dev/null
PGPASSWORD="$PASS_SUPER" psql -h 127.0.0.1 -p "$PGPORT" -U pgadmin -d eduflow_phase17 -f "$BACKEND_DIR/sql/002_rls.sql" -v ON_ERROR_STOP=1 >/dev/null
PGPASSWORD="$PASS_SUPER" psql -h 127.0.0.1 -p "$PGPORT" -U pgadmin -d eduflow_phase17 -f "$BACKEND_DIR/sql/003_indexes.sql" -v ON_ERROR_STOP=1 >/dev/null

PGPASSWORD="$PASS_SUPER" psql -h 127.0.0.1 -p "$PGPORT" -U pgadmin -d eduflow_phase17 -v ON_ERROR_STOP=1 << 'SQL'
CREATE INDEX IF NOT EXISTS idx_knowledge_docs_text_trgm ON knowledge_documents USING gin (extracted_text gin_trgm_ops);
INSERT INTO institutions (id, name, slug) VALUES
  ('11111111-1111-4111-8111-111111111111', 'Tenant Alpha College', 'alpha-college'),
  ('22222222-2222-4222-8222-222222222222', 'Tenant Beta University', 'beta-univ')
ON CONFLICT (id) DO NOTHING;
DELETE FROM knowledge_documents;
INSERT INTO knowledge_documents (institution_id, doc_type, source_name, extracted_text, structured_knowledge, status)
SELECT
  CASE WHEN g <= 250 THEN '11111111-1111-4111-8111-111111111111'::uuid ELSE '22222222-2222-4222-8222-222222222222'::uuid END,
  'pdf',
  'Circular_' || g,
  CASE WHEN g % 25 = 0 THEN 'UGC Minimum Standards of Instruction mandate 75% attendance requirement across lectures and practicals.'
       ELSE 'Institutional administrative memo ' || g || ' covering library timetable hostel bus schedule and fee calendar.' END,
  jsonb_build_object('verified', (g % 25 = 0), 'superseded', false, 'version', '2024.1'),
  'done'
FROM generate_series(1, 500) AS g;
ANALYZE knowledge_documents;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO eduflow_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO eduflow_app;
SQL

echo "PostgreSQL 14.24 isolated cluster ready on 127.0.0.1:$PGPORT"
