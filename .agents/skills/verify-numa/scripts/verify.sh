#!/usr/bin/env bash
set -euo pipefail

BASE=""
BASE_EXPLICIT=0
DIFF_ONLY=0
FULL=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --base)
      BASE="${2:?--base requires a git ref}"
      BASE_EXPLICIT=1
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
  if git rev-parse --verify --quiet origin/main^{commit} >/dev/null; then
    BASE="origin/main"
  elif git rev-parse --verify --quiet main^{commit} >/dev/null; then
    BASE="main"
  fi
fi

check_no_weakened_tests() {
  local base_ref="$1"
  if [[ "$BASE_EXPLICIT" -eq 1 ]]; then
    if [[ -z "$base_ref" ]] || ! git rev-parse --verify --quiet "${base_ref}^{commit}" >/dev/null; then
      echo "verify-numa: invalid --base ref: ${base_ref:-<empty>}" >&2
      return 1
    fi
  elif [[ -z "$base_ref" ]] || ! git rev-parse --verify --quiet "${base_ref}^{commit}" >/dev/null; then
    echo "verify-numa: base ref unavailable; skipping diff weakening check"
    return 0
  fi
  node - "$base_ref" <<'JS'
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");

const base = process.argv[2];
const testFileRe = /(?:^|\/)(?:__tests__|tests?)\/.*\.[cm]?[jt]sx?$|\.(?:test|spec)\.[cm]?[jt]sx?$/;
const codeWeakenRe = /\b(?:test|it|describe|suite|context|t)\b[^\n;]*\.(?:skip|only|todo|fixme|skipIf)\b|\.(?:skipIf|fixme)\b|\.runIf\s*\(\s*false\b|\b(?:xdescribe|xit|xtest|fdescribe|fit)\s*\(|\{\s*(?:skip|only)\s*:\s*true\b/;
const commentWeakenRe = /\beslint-disable\b|@ts-(?:ignore|expect-error|nocheck)\b/;
const assertRe = /\bexpect\s*\(|\bassert(?:\.\w+)?\s*\(/g;

function scanLine(line, state) {
  let code = "";
  let comment = "";
  let i = 0;
  const n = line.length;
  if (!state.inBlockComment && /^\s*\*/.test(line)) {
    return { code: "", comment: line };
  }
  while (i < n) {
    if (state.inBlockComment) {
      const end = line.indexOf("*/", i);
      if (end === -1) {
        comment += line.slice(i);
        return { code, comment };
      }
      comment += line.slice(i, end + 2);
      i = end + 2;
      state.inBlockComment = false;
      continue;
    }
    const ch = line[i];
    const next = i + 1 < n ? line[i + 1] : "";
    if (ch === "/" && next === "/") {
      comment += line.slice(i);
      return { code, comment };
    }
    if (ch === "/" && next === "*") {
      state.inBlockComment = true;
      const end = line.indexOf("*/", i + 2);
      if (end === -1) {
        comment += line.slice(i);
        return { code, comment };
      }
      comment += line.slice(i, end + 2);
      i = end + 2;
      state.inBlockComment = false;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      code += " ";
      i += 1;
      while (i < n) {
        if (line[i] === "\\") {
          i += 2;
          continue;
        }
        if (line[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    code += ch;
    i += 1;
  }
  return { code, comment };
}

let diffBase = base;
try {
  const mb = execFileSync("git", ["merge-base", base, "HEAD"], { encoding: "utf8" }).trim();
  if (mb) diffBase = mb;
} catch {}
const diff = execFileSync(
  "git",
  ["-c", "core.quotepath=false", "diff", "--no-ext-diff", "--no-color", "--unified=0", diffBase, "--"],
  { encoding: "utf8" },
);

let prevFile = null;
let curFile = null;
let addState = { inBlockComment: false };
let delState = { inBlockComment: false };
const addedAsserts = new Map();
const removedAsserts = new Map();
const violations = [];

function checkUnclosedBlockComment() {
  if (curFile && testFileRe.test(curFile) && addState.inBlockComment && !delState.inBlockComment) {
    violations.push(`${curFile}: unclosed block comment added in test hunk`);
  }
}

for (const line of diff.split("\n")) {
  if (line.startsWith("diff --git ")) {
    checkUnclosedBlockComment();
    prevFile = null;
    curFile = null;
    addState = { inBlockComment: false };
    delState = { inBlockComment: false };
    continue;
  }
  if (line.startsWith("--- a/")) {
    prevFile = line.slice(6).replace(/\t$/, "");
    continue;
  }
  if (line.startsWith("--- ")) {
    prevFile = null;
    continue;
  }
  if (line === "+++ /dev/null") {
    if (prevFile && testFileRe.test(prevFile)) {
      violations.push(`${prevFile}: deleted test file`);
    }
    curFile = null;
    continue;
  }
  if (line.startsWith("+++ b/")) {
    curFile = line.slice(6).replace(/\t$/, "");
    continue;
  }
  if (line.startsWith("@@ ")) {
    checkUnclosedBlockComment();
    addState = { inBlockComment: false };
    delState = { inBlockComment: false };
    continue;
  }
  if (!curFile || !testFileRe.test(curFile)) continue;
  if (line.startsWith("+") && !line.startsWith("+++")) {
    const body = line.slice(1);
    const { code, comment } = scanLine(body, addState);
    if (codeWeakenRe.test(code) || commentWeakenRe.test(comment)) {
      violations.push(`${curFile}: weakened test marker added: ${body.trim()}`);
    }
    const matches = code.match(assertRe);
    if (matches) {
      addedAsserts.set(curFile, (addedAsserts.get(curFile) ?? 0) + matches.length);
    }
  } else if (line.startsWith("-") && !line.startsWith("---")) {
    const body = line.slice(1);
    const { code } = scanLine(body, delState);
    const matches = code.match(assertRe);
    if (matches) {
      removedAsserts.set(curFile, (removedAsserts.get(curFile) ?? 0) + matches.length);
    }
  }
}
checkUnclosedBlockComment();

const untracked = execFileSync(
  "git",
  ["ls-files", "--others", "--exclude-standard", "-z"],
  { encoding: "utf8" },
).split("\0").filter(Boolean);

for (const file of untracked) {
  if (!testFileRe.test(file)) continue;
  let content;
  try {
    content = fs.readFileSync(file, "utf8");
  } catch {
    continue;
  }
  const state = { inBlockComment: false };
  for (const body of content.split("\n")) {
    const { code, comment } = scanLine(body, state);
    if (codeWeakenRe.test(code) || commentWeakenRe.test(comment)) {
      violations.push(`${file}: weakened test marker in untracked test file: ${body.trim()}`);
    }
  }
}

for (const [file, removed] of [...removedAsserts.entries()].sort()) {
  const added = addedAsserts.get(file) ?? 0;
  if (removed > added) {
    violations.push(`${file}: net assertion count dropped (removed ${removed}, added ${added})`);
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
