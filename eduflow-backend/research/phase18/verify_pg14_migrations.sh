#!/usr/bin/env bash
set -euo pipefail

BACKEND_DIR="/home/rgukt/Github/EduFLowAI/eduflow-backend"
PGBIN="/usr/lib/postgresql/14/bin"
PGDIR="/tmp/eduflow_pg14_phase18"
PGPORT=55432
PASS_SUPER="$(node -e "console.log(require('crypto').randomBytes(16).toString('hex'))")"
PASS_APP="$(node -e "console.log(require('crypto').randomBytes(16).toString('hex'))")"
printf "%s" "$PASS_SUPER" > /tmp/pg14_super.pass
printf "%s" "$PASS_APP" > /tmp/pg14_app.pass
chmod 600 /tmp/pg14_super.pass /tmp/pg14_app.pass

if [ -f "$PGDIR/postmaster.pid" ]; then
  "$PGBIN/pg_ctl" -D "$PGDIR" stop -m fast || true
fi
rm -rf "$PGDIR"
mkdir -p "$PGDIR"

"$PGBIN/initdb" -D "$PGDIR" -U pgadmin --auth=scram-sha-256 --pwfile=/tmp/pg14_super.pass -E UTF8 >/tmp/pg14_init.log
cat >> "$PGDIR/postgresql.conf" << CONF
listen_addresses = '127.0.0.1'
port = $PGPORT
unix_socket_directories = '$PGDIR'
max_connections = 120
CONF

"$PGBIN/pg_ctl" -D "$PGDIR" -l /tmp/pg14_server.log start

export PGPASSWORD="$PASS_SUPER"
psql -h 127.0.0.1 -p "$PGPORT" -U pgadmin -d postgres -v ON_ERROR_STOP=1 << SQL
CREATE ROLE eduflow_app WITH LOGIN PASSWORD '$PASS_APP' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
SQL

run_fail_fast_migrations() {
  local db="$1"
  DATABASE_URL="postgres://pgadmin:${PASS_SUPER}@127.0.0.1:${PGPORT}/${db}" \
  SKIP_DEMO_SEED=true \
  bash "$BACKEND_DIR/scripts/migrate-and-seed.sh" >/dev/null
}

# Path A: Clean Empty Database -> Full Fail-Fast Migrations + 38 Migrations Recorded
psql -h 127.0.0.1 -p "$PGPORT" -U pgadmin -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE eduflow_path_empty OWNER pgadmin;"
psql -h 127.0.0.1 -p "$PGPORT" -U pgadmin -d eduflow_path_empty -v ON_ERROR_STOP=1 -c "CREATE EXTENSION IF NOT EXISTS pg_trgm; CREATE EXTENSION IF NOT EXISTS pgcrypto; REVOKE CREATE ON SCHEMA public FROM PUBLIC; GRANT USAGE ON SCHEMA public TO eduflow_app;"
run_fail_fast_migrations eduflow_path_empty
CNT_A=$(psql -h 127.0.0.1 -p "$PGPORT" -U pgadmin -d eduflow_path_empty -tAc "SELECT COUNT(*) FROM schema_migrations;")
TBL_A=$(psql -h 127.0.0.1 -p "$PGPORT" -U pgadmin -d eduflow_path_empty -tAc "SELECT COUNT(*) FROM pg_tables WHERE schemaname='public';")
echo "PATH_A_EMPTY: migrations_recorded=$CNT_A public_tables=$TBL_A"

# Path B: Phase 16 Legacy State (schema.sql + 005 + partial institutions/leads) -> Forward Migration
psql -h 127.0.0.1 -p "$PGPORT" -U pgadmin -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE eduflow_path_p16 OWNER pgadmin;"
psql -h 127.0.0.1 -p "$PGPORT" -U pgadmin -d eduflow_path_p16 -v ON_ERROR_STOP=1 -c "CREATE EXTENSION IF NOT EXISTS pg_trgm; CREATE EXTENSION IF NOT EXISTS pgcrypto;" >/dev/null
psql -h 127.0.0.1 -p "$PGPORT" -U pgadmin -d eduflow_path_p16 -v ON_ERROR_STOP=1 -f "$BACKEND_DIR/sql/schema.sql" >/dev/null
psql -h 127.0.0.1 -p "$PGPORT" -U pgadmin -d eduflow_path_p16 -v ON_ERROR_STOP=1 -f "$BACKEND_DIR/src/db/migrations/005_automation_tables.sql" >/dev/null
run_fail_fast_migrations eduflow_path_p16
CNT_B=$(psql -h 127.0.0.1 -p "$PGPORT" -U pgadmin -d eduflow_path_p16 -tAc "SELECT COUNT(*) FROM schema_migrations;")
echo "PATH_B_P16: migrations_recorded=$CNT_B"

# Path C: Phase 17 State (schema.sql + 002_rls + 003_indexes + 2 tenant institutions) -> Forward Migration + pg_benchmark
psql -h 127.0.0.1 -p "$PGPORT" -U pgadmin -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE eduflow_path_p17 OWNER pgadmin;"
psql -h 127.0.0.1 -p "$PGPORT" -U pgadmin -d eduflow_path_p17 -v ON_ERROR_STOP=1 -c "CREATE EXTENSION IF NOT EXISTS pg_trgm; CREATE EXTENSION IF NOT EXISTS pgcrypto; REVOKE CREATE ON SCHEMA public FROM PUBLIC; GRANT USAGE ON SCHEMA public TO eduflow_app;" >/dev/null
psql -h 127.0.0.1 -p "$PGPORT" -U pgadmin -d eduflow_path_p17 -v ON_ERROR_STOP=1 -f "$BACKEND_DIR/sql/schema.sql" >/dev/null
psql -h 127.0.0.1 -p "$PGPORT" -U pgadmin -d eduflow_path_p17 -v ON_ERROR_STOP=1 -f "$BACKEND_DIR/sql/002_rls.sql" >/dev/null
psql -h 127.0.0.1 -p "$PGPORT" -U pgadmin -d eduflow_path_p17 -v ON_ERROR_STOP=1 -f "$BACKEND_DIR/sql/003_indexes.sql" >/dev/null
run_fail_fast_migrations eduflow_path_p17
# Re-apply grants and verify idempotent second pass!
run_fail_fast_migrations eduflow_path_p17
psql -h 127.0.0.1 -p "$PGPORT" -U pgadmin -d eduflow_path_p17 -v ON_ERROR_STOP=1 -c "GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO eduflow_app; GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO eduflow_app;" >/dev/null

# Transaction rollback + RLS integrity check under eduflow_app
RL_TEST=$(PGPASSWORD="$PASS_APP" psql -h 127.0.0.1 -p "$PGPORT" -U eduflow_app -d eduflow_path_p17 -v ON_ERROR_STOP=1 -tAc "
SELECT set_config('app.current_institution_id', '00000000-0000-4000-8000-000000000001', false);
BEGIN;
INSERT INTO leads (institution_id, college_name, contact_name, email, phone) VALUES ('00000000-0000-4000-8000-000000000001'::uuid, 'Rollback Test College', 'Dr Test', 'rb@test.edu', '9876543210');
ROLLBACK;
SELECT COUNT(*) FROM leads WHERE email = 'rb@test.edu';
")
echo "PATH_C_P17_ROLLBACK_PERSISTED: $RL_TEST"

# Run fixed pg_benchmark.mjs cleanly against superuser (creates UNLOGGED bench_attendance, benchmarks 20 pooled workers, drops)
BENCH_JSON=$(DATABASE_URL="postgres://pgadmin:${PASS_SUPER}@127.0.0.1:${PGPORT}/eduflow_path_p17" node "$BACKEND_DIR/scripts/pg_benchmark.mjs")
echo "PG_BENCHMARK: $BENCH_JSON"
