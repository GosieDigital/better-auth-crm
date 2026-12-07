#!/usr/bin/env bash
# Runs the full suite on one database, mirroring .github/workflows/ci.yml.
# Usage: run-matrix.sh <postgres|mysql|mongodb> <worktree> <logfile>
set -u
docker info >/dev/null 2>&1 || { echo "INVALID RUN: docker daemon not running" > "$3"; exit 2; }
db=$1; wt=$2; log=$3
case $db in
postgres)
  docker rm -f crm-postgres >/dev/null 2>&1
  docker run --detach --name crm-postgres --env POSTGRES_USER=user --env POSTGRES_PASSWORD=password \
    --env POSTGRES_DB=better_auth --publish 5432:5432 \
    --health-cmd "pg_isready -h 127.0.0.1 -U user -d better_auth" --health-interval 2s --health-timeout 5s --health-retries 30 \
    postgres:16 -c max_connections=300 >/dev/null
  for _ in $(seq 1 60); do [ "$(docker inspect -f '{{.State.Health.Status}}' crm-postgres)" = healthy ] && break; sleep 1; done
  ver=$(docker exec crm-postgres psql -U user -d better_auth -Atc "select version()")
  ;;
mysql)
  docker rm -f crm-mysql >/dev/null 2>&1
  docker run --detach --name crm-mysql --env MYSQL_ROOT_PASSWORD=root_password --publish 3306:3306 \
    --health-cmd "mysqladmin ping -h 127.0.0.1 -uroot -proot_password --silent" --health-interval 2s --health-timeout 5s --health-retries 60 \
    mysql:8.4 --max-connections=300 >/dev/null
  for _ in $(seq 1 120); do [ "$(docker inspect -f '{{.State.Health.Status}}' crm-mysql)" = healthy ] && break; sleep 1; done
  ver=$(docker exec crm-mysql mysql -uroot -proot_password -Nse "select version(), @@transaction_isolation" 2>/dev/null)
  ;;
mongodb)
  docker rm -f crm-mongo >/dev/null 2>&1
  docker run --detach --name crm-mongo --publish 27017:27017 mongo:7 --replSet rs0 --bind_ip_all \
    --wiredTigerEngineConfigString "file_manager=(close_idle_time=15,close_scan_interval=5,close_handle_minimum=250)" >/dev/null
  for _ in $(seq 1 60); do docker exec crm-mongo mongosh --quiet --eval 'db.runCommand({ ping: 1 }).ok' 2>/dev/null | grep -qx 1 && break; sleep 1; done
  docker exec crm-mongo mongosh --quiet --eval 'rs.initiate({ _id: "rs0", members: [{ _id: 0, host: "127.0.0.1:27017" }] }).ok' >/dev/null
  for _ in $(seq 1 60); do [ "$(docker exec crm-mongo mongosh --quiet --eval 'rs.status().myState')" = 1 ] && break; sleep 1; done
  ver="MongoDB $(docker exec crm-mongo mongosh --quiet --eval 'db.version()')"
  ;;
esac
if [ -z "${ver// /}" ] || [ "$ver" = "MongoDB " ]; then
  echo "INVALID RUN: $db not reachable (docker daemon or container down); suite not executed" > "$log"
  exit 2
fi
{
  echo "DB: $db | $ver"
  echo "commit: $(git -C "$wt" rev-parse --short HEAD)"
  (cd "$wt" && CRM_TEST_ADAPTERS=$db pnpm test 2>&1)
  echo "exit=$?"
  case $db in
  postgres) echo "pg xact_commit: $(docker exec crm-postgres psql -U user -d better_auth -Atc "select xact_commit from pg_stat_database where datname='better_auth'")";;
  mysql) echo "mysql: $(docker exec crm-mysql mysql -uroot -proot_password -Nse "show global status where Variable_name in ('Com_create_db','Com_commit')" 2>/dev/null | tr '\n' ' ')";;
  mongodb) echo "mongo inserts: $(docker exec crm-mongo mongosh --quiet --eval 'Number(db.serverStatus().opcounters.insert)') commits: $(docker exec crm-mongo mongosh --quiet --eval 'Number(db.serverStatus().transactions.totalCommitted)')";;
  esac
} > "$log"
case $db in postgres) docker rm -f crm-postgres;; mysql) docker rm -f crm-mysql;; mongodb) docker rm -f crm-mongo;; esac >/dev/null
