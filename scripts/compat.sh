#!/usr/bin/env bash
# Runs typecheck + the full test suite against specific Better Auth versions,
# each in an isolated copy of the repository so the real lockfile is untouched.
#
#   scripts/compat.sh 1.6.0 1.6.35 1.7.0 latest beta
#
# Exit code is non-zero if any version fails. A summary table is printed last.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="${COMPAT_WORKDIR:-$(mktemp -d)}"
VERSIONS=("$@")
[ ${#VERSIONS[@]} -eq 0 ] && VERSIONS=(1.6.35 latest beta)

declare -a RESULTS=()
status=0

for version in "${VERSIONS[@]}"; do
  dir="$WORK/better-auth-$version"
  rm -rf "$dir" && mkdir -p "$dir"
  # Copy tracked + untracked (non-ignored) files, never node_modules/dist.
  (cd "$ROOT" && git ls-files -co --exclude-standard -z | xargs -0 -I{} cp --parents {} "$dir")

  echo "::group::better-auth@$version"
  (
    cd "$dir" &&
      pnpm install --frozen-lockfile --silent &&
      pnpm add -D "better-auth@$version" --silent &&
      resolved="$(node -p "require('./node_modules/better-auth/package.json').version" 2>/dev/null ||
        grep -m1 '"version"' node_modules/better-auth/package.json | sed -E 's/.*"([^"]+)",?/\1/')" &&
      echo "resolved better-auth@$resolved" &&
      echo "$resolved" > .resolved-version &&
      pnpm typecheck &&
      pnpm test
  )
  code=$?
  echo "::endgroup::"
  resolved="$(cat "$dir/.resolved-version" 2>/dev/null || echo "?")"
  if [ $code -eq 0 ]; then
    RESULTS+=("| $version | $resolved | ✅ pass |")
  else
    RESULTS+=("| $version | $resolved | ❌ fail |")
    status=1
  fi
done

echo
echo "| requested | resolved | typecheck + tests |"
echo "| --------- | -------- | ----------------- |"
printf '%s\n' "${RESULTS[@]}"
exit $status
