#!/usr/bin/env bash
# ==============================================================================
# EduFlow AI OS — Fail-Fast Database Migration & Seeding Script (Phase 18)
# Provisions base schema, applies ordered migrations with ON_ERROR_STOP=1,
# records applied migrations in schema_migrations, and seeds idempotently.
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

echo "🚀 [EduFlow Migration] Starting fail-fast database provisioning..."

if [ -z "${DATABASE_URL:-}" ]; then
  echo "❌ [EduFlow Migration] DATABASE_URL is not set. Aborting fail-fast migration."
  exit 1
fi

cd "$BACKEND_DIR"

if command -v psql >/dev/null 2>&1; then
  echo "📡 [EduFlow Migration] Using psql CLI with ON_ERROR_STOP=1..."

  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 << 'SQL'
CREATE TABLE IF NOT EXISTS schema_migrations (
  filename TEXT PRIMARY KEY,
  sha256 TEXT,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
SQL

  # 1. Base schema, RLS, and core indexes
  for base_sql in "$BACKEND_DIR/sql/schema.sql" "$BACKEND_DIR/sql/002_rls.sql" "$BACKEND_DIR/sql/003_indexes.sql"; do
    if [ -f "$base_sql" ]; then
      echo "📜 [EduFlow Migration] Applying $(basename "$base_sql")..."
      psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$base_sql"
    fi
  done

  # 2. Automation bootstrap (005)
  if [ -f "$BACKEND_DIR/src/db/migrations/005_automation_tables.sql" ]; then
    echo "📜 [EduFlow Migration] Applying 005_automation_tables.sql..."
    psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$BACKEND_DIR/src/db/migrations/005_automation_tables.sql"
    psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "INSERT INTO schema_migrations (filename) VALUES ('005_automation_tables.sql') ON CONFLICT (filename) DO NOTHING;"
  fi

  # 3. Remaining migrations in natural sorted order
  if [ -d "$BACKEND_DIR/src/db/migrations" ]; then
    for migration in $(ls "$BACKEND_DIR/src/db/migrations"/*.sql | sort -V); do
      fname="$(basename "$migration")"
      if [ "$fname" != "005_automation_tables.sql" ]; then
        echo "📜 [EduFlow Migration] Applying $fname..."
        psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$migration"
        psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "INSERT INTO schema_migrations (filename) VALUES ('$fname') ON CONFLICT (filename) DO NOTHING;"
      fi
    done
  fi
else
  echo "❌ [EduFlow Migration] psql binary not found in PATH; install postgresql-client to run fail-fast migrations."
  exit 1
fi

if [ "${SKIP_DEMO_SEED:-false}" != "true" ]; then
  echo "🌱 [EduFlow Migration] Seeding default institution and demo users..."
  node scripts/seed-demo.js
fi

echo "✅ [EduFlow Migration] Fail-fast provisioning complete."
