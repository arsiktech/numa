#!/usr/bin/env bash
set -euo pipefail

BASE=""
DIFF_ONLY=0
FULL=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --base)
      BASE="${2:?--base requires a git ref}"
      shift 2
      ;;
    --diff-only)
      DIFF_ONLY=1
      shift
      ;;
    --full)
      FULL=1
      shift
      ;;
    *)
      echo "verify-numa: unknown option: $1" >&2
      exit 2
      ;;
  esac
done

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"

if [[ -z "$BASE" ]]; then
  if git rev-parse --verify --quiet origin/main >/dev/null; then
    BASE="origin/main"
  elif git rev-parse --verify --quiet main >/dev/null; then
    BASE="main"
  fi
fi

check_no_weakened_tests() {
  local base_ref="$1"
  if [[ -z "$base_ref" ]] || ! git rev-parse --verify --quiet "$base_ref" >/dev/null; then
    echo "verify-numa: base ref unavailable; skipping diff weakening check"
    return 0
  fi
  node - "$base_ref" <<'JS'
const { execFileSync } = require("node:child_process");

const base = process.argv[2];
const testFileRe = /(?:^|\/)(?:__tests__|tests?)\/.*\.[cm]?[jt]sx?$|\.(?:test|spec)\.[cm]?[jt]sx?$/;
const weakenRe = /\.(?:skip|only|todo)\s*\(|\b(?:xdescribe|xit|xtest|fdescribe|fit)\s*\(|\btest\.fixme\b|eslint-disable|@ts-(?:ignore|expect-error|nocheck)/;
const assertRe = /\bexpect\s*\(|\bassert(?:\.\w+)?\s*\(/;

let diffBase = base;
try {
  const mb = execFileSync("git", ["merge-base", base, "HEAD"], { encoding: "utf8" }).trim();
  if (mb) diffBase = mb;
} catch {}
const diff = execFileSync("git", ["diff", "--unified=0", diffBase, "--"], { encoding: "utf8" });

let curFile = null;
const addedAsserts = new Map();
const removedAsserts = new Map();
const violations = [];

for (const line of diff.split("\n")) {
  if (line.startsWith("+++ b/")) {
    curFile = line.slice(6);
    continue;
  }
  if (line.startsWith("--- ")) continue;
  if (!curFile || !testFileRe.test(curFile)) continue;
  if (line.startsWith("+") && !line.startsWith("+++")) {
    const body = line.slice(1);
    if (weakenRe.test(body)) {
      violations.push(`${curFile}: weakened test marker added: ${body.trim()}`);
    }
    if (assertRe.test(body)) {
      addedAsserts.set(curFile, (addedAsserts.get(curFile) ?? 0) + 1);
    }
  } else if (line.startsWith("-") && !line.startsWith("---")) {
    const body = line.slice(1);
    if (assertRe.test(body)) {
      removedAsserts.set(curFile, (removedAsserts.get(curFile) ?? 0) + 1);
    }
  }
}

for (const [file, removed] of [...removedAsserts.entries()].sort()) {
  if (removed > 0 && (addedAsserts.get(file) ?? 0) === 0) {
    violations.push(`${file}: removed ${removed} assertion(s) without adding any replacement assertion`);
  }
}

if (violations.length) {
  console.error("verify-numa: FAILED no-weakened-tests check:");
  for (const v of violations) console.error(`  - ${v}`);
  process.exit(1);
}
console.log("verify-numa: no-weakened-tests check OK");
JS
}

check_no_weakened_tests "$BASE"

if [[ "$DIFF_ONLY" -eq 1 ]]; then
  exit 0
fi

npm run lint
npm run build
npm run check:bundle
npm run test

if [[ "$FULL" -eq 1 ]]; then
  npm run test:ui
  npm run audit:release
fi
