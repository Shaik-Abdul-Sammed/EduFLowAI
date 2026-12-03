#!/usr/bin/env bash
set -euo pipefail

BACKEND_DIR="/home/rgukt/Github/EduFLowAI/eduflow-backend"
PGBIN="/usr/lib/postgresql/14/bin"
PGDIR="/tmp/eduflow_pg14_phase19"
PGPORT=55433
PASS_SUPER="$(node -e "console.log(require('crypto').randomBytes(16).toString('hex'))")"
PASS_APP="$(node -e "console.log(require('crypto').randomBytes(16).toString('hex'))")"
printf "%s" "$PASS_SUPER" > /tmp/pg14_p19_super.pass
printf "%s" "$PASS_APP" > /tmp/pg14_p19_app.pass
chmod 600 /tmp/pg14_p19_super.pass /tmp/pg14_p19_app.pass

if [ -f "$PGDIR/postmaster.pid" ]; then
  "$PGBIN/pg_ctl" -D "$PGDIR" stop -m fast || true
fi
rm -rf "$PGDIR"
mkdir -p "$PGDIR"

"$PGBIN/initdb" -D "$PGDIR" -U pgadmin --auth=scram-sha-256 --pwfile=/tmp/pg14_p19_super.pass -E UTF8 >/tmp/pg14_p19_init.log
cat >> "$PGDIR/postgresql.conf" << CONF
listen_addresses = '127.0.0.1'
port = $PGPORT
unix_socket_directories = '$PGDIR'
max_connections = 150
CONF

"$PGBIN/pg_ctl" -D "$PGDIR" -l /tmp/pg14_p19_server.log start

export PGPASSWORD="$PASS_SUPER"
psql -h 127.0.0.1 -p "$PGPORT" -U pgadmin -d postgres -v ON_ERROR_STOP=1 << SQL
CREATE ROLE eduflow_app WITH LOGIN PASSWORD '$PASS_APP' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
CREATE DATABASE eduflow_phase19 OWNER pgadmin;
SQL

psql -h 127.0.0.1 -p "$PGPORT" -U pgadmin -d eduflow_phase19 -v ON_ERROR_STOP=1 << SQL
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO eduflow_app;
SQL

DATABASE_URL="postgres://pgadmin:${PASS_SUPER}@127.0.0.1:${PGPORT}/eduflow_phase19" \
  SKIP_DEMO_SEED=true \
  bash "$BACKEND_DIR/scripts/migrate-and-seed.sh" >/dev/null

# Idempotent second pass + least-privilege grants
DATABASE_URL="postgres://pgadmin:${PASS_SUPER}@127.0.0.1:${PGPORT}/eduflow_phase19" \
  SKIP_DEMO_SEED=true \
  bash "$BACKEND_DIR/scripts/migrate-and-seed.sh" >/dev/null

psql -h 127.0.0.1 -p "$PGPORT" -U pgadmin -d eduflow_phase19 -v ON_ERROR_STOP=1 << SQL
INSERT INTO institutions (id, name, short_code, subdomain)
VALUES
  ('00000000-0000-4000-8000-000000000001'::uuid, 'Tenant Alpha Institute', 'ALPHA', 'alpha-p19'),
  ('00000000-0000-4000-8000-000000000002'::uuid, 'Tenant Beta Institute', 'BETA', 'beta-p19')
ON CONFLICT (id) DO NOTHING;

INSERT INTO departments (institution_id, code, name)
VALUES
  ('00000000-0000-4000-8000-000000000001'::uuid, 'CSE-P19', 'Computer Science P19'),
  ('00000000-0000-4000-8000-000000000002'::uuid, 'ECE-P19', 'Electronics P19')
ON CONFLICT DO NOTHING;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO eduflow_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO eduflow_app;
SQL

MIG_CNT=$(psql -h 127.0.0.1 -p "$PGPORT" -U pgadmin -d eduflow_phase19 -tAc "SELECT COUNT(*) FROM schema_migrations;")
TBL_CNT=$(psql -h 127.0.0.1 -p "$PGPORT" -U pgadmin -d eduflow_phase19 -tAc "SELECT COUNT(*) FROM pg_tables WHERE schemaname='public';")
echo "PG14_PHASE19_READY port=$PGPORT db=eduflow_phase19 migrations=$MIG_CNT tables=$TBL_CNT"
