#!/usr/bin/env bash
# IMP-15 evidence item 2: generated schema on a fresh database, per adapter.
# Usage (repo root): fresh.sh <postgres|mysql|sqlite|mongodb|memory> <outdir>
# Needs the same servers as run.sh (MySQL / MongoDB containers running).
set -euo pipefail
db=$1; out=$(realpath -m "$2"); root=$(pwd)
mkdir -p "$out"
case $db in
postgres) PGPASSWORD=password psql -h localhost -U user -d better_auth -qc "drop database if exists imp15fresh" -c "create database imp15fresh" ;;
mysql) docker exec imp15-mysql mysql -uroot -proot_password -e "drop database if exists imp15fresh; create database imp15fresh" 2>/dev/null ;;
esac
t="$root/tests/unit/zz-imp15-fresh.test.ts"
trap 'rm -f "$t"' EXIT
cp "$root/.coordination/v0.1.5/impl/imp15/fresh.test.ts" "$t"
DB=$db OUT=$out ./node_modules/.bin/vitest run "$t" --typecheck.enabled=false --reporter=dot > "$out/fresh-$db-vitest.txt" 2>&1 || { tail -30 "$out/fresh-$db-vitest.txt"; exit 1; }
echo "fresh $db ok"
