#!/usr/bin/env bash
# Run the database tests in supabase/tests against a scratch Postgres.
#
# Builds a throwaway database from scripts/dev/seed/supabase-stub.sql and every
# migration, runs each test file in it, and drops it again. A test raises on
# the first failed check. Needs only psql and a Postgres you may create
# databases on; the dev stack is not touched.
#
#   PGHOST=/tmp PGPORT=5432 PGUSER=postgres scripts/dev/test-sql.sh [test.sql ...]
#
# Connection: the usual PG* variables (PGHOST, PGPORT, PGUSER, PGPASSWORD).
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
# shellcheck source=scripts/dev/lib.sh
source scripts/dev/lib.sh

TESTS=("$@")
[ ${#TESTS[@]} -gt 0 ] || TESTS=(supabase/tests/*.sql)

DB="cfjm_sql_test_$$"
ADMIN_DB="${PGDATABASE:-postgres}"
q() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }
cleanup() { q -d "$ADMIN_DB" -c "DROP DATABASE IF EXISTS ${DB}_run" >/dev/null 2>&1 || true; q -d "$ADMIN_DB" -c "DROP DATABASE IF EXISTS $DB" >/dev/null 2>&1 || true; }
trap cleanup EXIT

info "building $DB from the stub and $(ls supabase/migrations/*.sql | wc -l) migrations"
q -d "$ADMIN_DB" -c "CREATE DATABASE $DB" >/dev/null
q -d "$DB" -f scripts/dev/seed/supabase-stub.sql >/dev/null
for f in supabase/migrations/*.sql; do
  q -d "$DB" -f "$f" >/dev/null 2>"/tmp/$DB.err" || { cat "/tmp/$DB.err" >&2; die "migration failed: $f"; }
done

failed=0
for t in "${TESTS[@]}"; do
  # Each test gets a fresh copy, so tests cannot see each other's rows.
  q -d "$ADMIN_DB" -c "DROP DATABASE IF EXISTS ${DB}_run" >/dev/null 2>&1
  q -d "$ADMIN_DB" -c "CREATE DATABASE ${DB}_run TEMPLATE $DB" >/dev/null
  if q -d "${DB}_run" -f "$t" >/dev/null 2>"/tmp/$DB.err"; then
    printf '\033[32mok\033[0m    %s\n' "$t"
  else
    printf '\033[31mFAIL\033[0m  %s\n' "$t"; sed 's/^/      /' "/tmp/$DB.err"; failed=1
  fi
  q -d "$ADMIN_DB" -c "DROP DATABASE IF EXISTS ${DB}_run" >/dev/null 2>&1
done
rm -f "/tmp/$DB.err"
exit $failed
