#!/usr/bin/env bash
# IMP-15 evidence: v0.1.4 tables filled by the v0.1.4 code, then the head
# code's migration, EXPLAIN before/after, rollback, v0.1.4 re-check.
# Usage (repo root, after pnpm install): run.sh <postgres|mysql|sqlite|mongodb> <outdir> [rows]
# PostgreSQL: the local server at localhost:5432 (user/password). MySQL 8.4
# and MongoDB 7: docker containers started here. Database name: imp15.
set -euo pipefail
db=$1; out=$(realpath -m "$2"); rows=${3:-10000}
root=$(pwd); here="$root/.coordination/v0.1.5/impl/imp15"
mkdir -p "$out"; rm -f "$out/$db-"*
work=$(mktemp -d)
trap 'rm -f "$root/tests/unit/zz-imp15.test.ts" "$work/tests/unit/zz-imp15.test.ts"; git worktree remove --force "$work" >/dev/null 2>&1 || true' EXIT
git worktree add -q --force "$work" v0.1.4
ln -s "$root/node_modules" "$work/node_modules"
case $db in
postgres)
  PGPASSWORD=password psql -h localhost -U user -d better_auth -qc "drop database if exists imp15" -c "create database imp15" ;;
mysql)
  docker rm -f imp15-mysql >/dev/null 2>&1 || true
  docker run -d --name imp15-mysql -e MYSQL_ROOT_PASSWORD=root_password -e MYSQL_DATABASE=imp15 -p 3306:3306 mysql:8.4 >/dev/null
  until docker exec imp15-mysql mysql -uroot -proot_password -e "select 1" imp15 >/dev/null 2>&1; do sleep 2; done
  echo "MySQL $(docker exec imp15-mysql mysql -uroot -proot_password -Nse 'select version()' 2>/dev/null)" > "$out/$db-version.txt" ;;
mongodb)
  docker rm -f imp15-mongo >/dev/null 2>&1 || true
  docker run -d --name imp15-mongo -p 27017:27017 mongo:7 --replSet rs0 --bind_ip_all >/dev/null
  until docker exec imp15-mongo mongosh --quiet --eval 'db.runCommand({ping:1}).ok' 2>/dev/null | grep -qx 1; do sleep 1; done
  docker exec imp15-mongo mongosh --quiet --eval 'rs.initiate({_id:"rs0",members:[{_id:0,host:"127.0.0.1:27017"}]}).ok' >/dev/null
  until [ "$(docker exec imp15-mongo mongosh --quiet --eval 'rs.status().myState')" = 1 ]; do sleep 1; done
  echo "MongoDB $(docker exec imp15-mongo mongosh --quiet --eval 'db.version()')" > "$out/$db-version.txt" ;;
sqlite) rm -f "$out/imp15.sqlite"* ;;
esac
[ "$db" = postgres ] && PGPASSWORD=password psql -h localhost -U user -d imp15 -Atc "select version()" > "$out/$db-version.txt"
phase() { # tree phase
  cp "$here/harness.test.ts" "$1/tests/unit/zz-imp15.test.ts"
  (cd "$1" && DB=$db PHASE=$2 OUT=$out ROWS=$rows ./node_modules/.bin/vitest run tests/unit/zz-imp15.test.ts --typecheck.enabled=false --reporter=dot) > "$out/$db-$2-vitest.txt" 2>&1 \
    || { echo "phase $2 failed"; tail -40 "$out/$db-$2-vitest.txt"; exit 1; }
  rm -f "$1/tests/unit/zz-imp15.test.ts"
  echo "$db $2 ok ($(git -C "$1" rev-parse --short HEAD))"
}
phase "$work" v014
phase "$root" head
phase "$work" v014check
phase "$root" rollback
