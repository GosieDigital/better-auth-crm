#!/usr/bin/env bash
# IMP-15 / RR-21 on MySQL (container crm-mysql or imp15-mysql at 3306,
# root/root_password). Usage (repo root): rr21.sh <outdir> <tree-with-better-auth-1.6.0>
# The second tree is a copy of this repository with better-auth@1.6.0
# installed (pnpm add -D better-auth@1.6.0) and the head src/.
set -euo pipefail
out=$(realpath -m "$1"); ba16=$(realpath "$2"); root=$(pwd)
mkdir -p "$out"; rm -f "$out/rr21-mysql-"*
c=$(docker ps --format '{{.Names}}' | grep -E '^(crm-mysql|imp15-mysql)$' | head -1)
docker exec "$c" mysql -uroot -proot_password -e "drop database if exists imp15_rr21; create database imp15_rr21" 2>/dev/null
step() { # tree step
  cp "$root/.coordination/v0.1.5/impl/imp15/rr21.test.ts" "$1/tests/unit/zz-rr21.test.ts"
  (cd "$1" && STEP=$2 OUT=$out ./node_modules/.bin/vitest run tests/unit/zz-rr21.test.ts --typecheck.enabled=false --reporter=dot) >> "$out/rr21-mysql-vitest.txt" 2>&1
  rm -f "$1/tests/unit/zz-rr21.test.ts"
  echo "$2 done ($(grep '"version"' "$1/node_modules/better-auth/package.json" | tr -d ' ,'))" | tee -a "$out/rr21-mysql-log.txt"
}
step "$ba16" migrate16
step "$root" migrate17
step "$root" manual
step "$root" plan17
