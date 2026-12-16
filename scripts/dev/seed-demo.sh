#!/usr/bin/env bash
# Fill the dev database with the synthetic demo household instead of a copy of
# production. Safe to re-run: it replaces the demo users (*@demo.invalid) and
# everything they own, and leaves every other user alone.
#
#   scripts/dev/seed-demo.sh [--today yyyy-mm-dd] [--seed N] [--scale N] [--months N] [--yes]
#
#   --today    anchor day the data is built around (default: today in Zurich)
#   --seed     random seed (default 1); same seed + same day = same data
#   --scale    multiplies everyday spending, for performance work (default 1)
#   --months   months of history before the current one (12-36, default 18)
#   --yes      do not ask before marking the database as dev
#
# Env:
#   DEMO_PASSWORD  password for the demo logins (default: a random one, printed)
#   DATABASE_URL   seed this Postgres instead of the dev Supabase stack
#                  (a local database, CI); it must already be marked, see below
#   DEV_PROJECT    dev compose project, autodetected
#
# The SQL refuses to run unless the database setting app.environment is dev,
# demo or test, which production never has. On the dev stack this script sets
# it once, after the same compose-project checks clone-prod-db.sh makes.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
# shellcheck source=scripts/dev/lib.sh
source scripts/dev/lib.sh

GEN_ARGS=() ASSUME_YES=0
while [ $# -gt 0 ]; do
  case "$1" in
    --today|--seed|--scale|--months)
      [ $# -ge 2 ] || die "$1 needs a value"
      GEN_ARGS+=("$1" "$2"); shift ;;
    --yes|-y) ASSUME_YES=1 ;;
    -h|--help) sed -n '2,23p' "$0"; exit 0 ;;
    *) die "unknown option: $1" ;;
  esac
  shift
done

# ----------------------------------------------------------------- target --
if [ -n "${DATABASE_URL:-}" ]; then
  info "target: \$DATABASE_URL"
  run_psql() { psql "$DATABASE_URL" -v ON_ERROR_STOP=1 "$@"; }
else
  DEV_PROJECT_NAME=$(detect_dev_project)
  assert_is_dev_project "$DEV_PROJECT_NAME"
  DEV_DB=$(find_container "$DEV_PROJECT_NAME" db)
  [ -n "$DEV_DB" ] || die "no running 'db' service in compose project '$DEV_PROJECT_NAME'"
  info "target: $DEV_DB  [project $DEV_PROJECT_NAME]"
  run_psql() { psql_dev "$DEV_DB" "$@"; }

  marker=$(run_psql -tAc "select coalesce(current_setting('app.environment', true), '')")
  if [ -z "$marker" ]; then
    info "the dev database is not marked as dev yet"
    if [ "$ASSUME_YES" -eq 0 ]; then
      read -r -p "Mark it (ALTER DATABASE postgres SET app.environment = 'dev')? [y/N] " reply
      case "$reply" in y|Y|yes) ;; *) die "aborted" ;; esac
    fi
    run_psql -qc "ALTER DATABASE postgres SET app.environment = 'dev'"
  fi
fi

# --------------------------------------------------------------- generate --
SQL=$(mktemp)
trap 'rm -f "$SQL"' EXIT
if command -v bun >/dev/null 2>&1; then
  bun scripts/dev/seed/generate.ts "${GEN_ARGS[@]}" > "$SQL"
else
  scripts/dev/tools.sh bun scripts/dev/seed/generate.ts "${GEN_ARGS[@]}" > "$SQL"
fi

# ------------------------------------------------------------------- seed --
GENERATED=0
if [ -z "${DEMO_PASSWORD:-}" ]; then
  DEMO_PASSWORD=$(head -c 18 /dev/urandom | base64 | tr -d '/+=' | head -c 20)
  GENERATED=1
fi

info "seeding (one transaction; nothing changes if any check fails)"
run_psql -q -o /dev/null -v demo_password="$DEMO_PASSWORD" < "$SQL"
# PostgREST caches nothing about rows, but a fresh stack may not have loaded the
# schema yet; harmless otherwise.
run_psql -qc "NOTIFY pgrst, 'reload schema'" >/dev/null 2>&1 || true

info "demo logins:"
run_psql -tAc "select '   ' || u.email || coalesce('  (' || string_agg(r.role::text, ', ') || ')', '')
                 from auth.users u left join public.user_roles r on r.user_id = u.id
                where u.email like '%@demo.invalid' group by u.email order by u.email"
if [ "$GENERATED" -eq 1 ]; then
  info "password (generated, shown once): $DEMO_PASSWORD"
  info "Lea's API token: cfjm_demo_$DEMO_PASSWORD"
else
  info "password: \$DEMO_PASSWORD"
  info "Lea's API token: cfjm_demo_\$DEMO_PASSWORD"
fi
info "done"
