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
const codeWeakenRe = /\b(?:test|it|describe|suite|context|t)\b[^\n;]*\.(?:skip|only|todo|fixme|skipIf)\b|^\s*\.(?:skip|only|todo|fixme|skipIf)\b|\.(?:skipIf|fixme)\b|(?:\b(?:test|it|describe|suite|context|t)\b[^\n;]*|^\s*)\.runIf\s*\(\s*false\b|\b(?:xdescribe|xit|xtest|fdescribe|fit)\s*\(|\{\s*(?:skip|only)\s*:\s*true\b/;
const commentWeakenRe = /\beslint-disable\b|@ts-(?:ignore|expect-error|nocheck)\b/;
const assertRe = /\bexpect\s*\(|\bassert(?:\.\w+)?\s*\(/g;

function scanLine(line, state) {
  let code = "";
  let comment = "";
  let i = 0;
  const n = line.length;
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
    if (state.inTemplate) {
      if (line[i] === "\\") {
        i += 2;
        continue;
      }
      if (line[i] === "`") {
        state.inTemplate = false;
        code += " ";
        i += 1;
        continue;
      }
      i += 1;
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
    if (ch === "`") {
      code += " ";
      i += 1;
      let closed = false;
      while (i < n) {
        if (line[i] === "\\") {
          i += 2;
          continue;
        }
        if (line[i] === "`") {
          i += 1;
          closed = true;
          break;
        }
        i += 1;
      }
      if (!closed) {
        state.inTemplate = true;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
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

function scanFileLines(text) {
  const state = { inBlockComment: false, inTemplate: false };
  return text.split("\n").map((line) => scanLine(line, state));
}

function countAssertionsInText(text) {
  let count = 0;
  for (const { code } of scanFileLines(text)) {
    const matches = code.match(assertRe);
    if (matches) count += matches.length;
  }
  return count;
}

function isInsideSkipIfCall(scannedLines, lineIdx) {
  let depth = 0;
  for (let i = lineIdx - 1; i >= 0; i -= 1) {
    const code = scannedLines[i].code;
    for (let j = code.length - 1; j >= 0; j -= 1) {
      const ch = code[j];
      if (ch === ")") depth += 1;
      else if (ch === "(") {
        if (depth === 0) {
          const before = code.slice(0, j);
          if (/\.skipIf\s*$/.test(before)) return true;
          if (/\.runIf\s*$/.test(before)) {
            const argSlice = scannedLines.slice(i, lineIdx + 1).map((x) => x.code).join("\n");
            if (/\bfalse\b/.test(argSlice)) return true;
          }
          return false;
        }
        depth -= 1;
      }
    }
  }
  return false;
}

let diffBase = base;
try {
  const mb = execFileSync("git", ["merge-base", base, "HEAD"], { encoding: "utf8" }).trim();
  if (mb) diffBase = mb;
} catch {}

const violations = [];

// 1. Check deletions and renames out of test discovery (including 0-byte test files)
const nameStatusRaw = execFileSync(
  "git",
  ["-c", "core.quotepath=false", "diff", "--no-ext-diff", "--name-status", "-z", diffBase, "--"],
  { encoding: "utf8" },
);
const nsTokens = nameStatusRaw.split("\0");
for (let i = 0; i < nsTokens.length; ) {
  const status = nsTokens[i++];
  if (!status) break;
  if (status.startsWith("R") || status.startsWith("C")) {
    const oldPath = nsTokens[i++];
    const newPath = nsTokens[i++];
    if (status.startsWith("R") && testFileRe.test(oldPath) && !testFileRe.test(newPath)) {
      violations.push(`${oldPath}: renamed test file out of test discovery (to ${newPath})`);
    }
  } else {
    const filePath = nsTokens[i++];
    if (status === "D" && testFileRe.test(filePath)) {
      violations.push(`${filePath}: deleted test file`);
    }
  }
}

// 2. Scan unified=0 diff with exact line numbers mapped to full-file lexer state
const diff = execFileSync(
  "git",
  ["-c", "core.quotepath=false", "diff", "--no-ext-diff", "--no-color", "--unified=0", diffBase, "--"],
  { encoding: "utf8" },
);

const fileCache = new Map();
function getScannedFile(file) {
  if (!fileCache.has(file)) {
    try {
      fileCache.set(file, scanFileLines(fs.readFileSync(file, "utf8")));
    } catch {
      fileCache.set(file, null);
    }
  }
  return fileCache.get(file);
}

const baseFileCache = new Map();
function getBaseScannedFile(file) {
  if (!baseFileCache.has(file)) {
    try {
      const content = execFileSync("git", ["show", `${diffBase}:${file}`], { encoding: "utf8" });
      baseFileCache.set(file, scanFileLines(content));
    } catch {
      baseFileCache.set(file, null);
    }
  }
  return baseFileCache.get(file);
}

let curFile = null;
let prevFile = null;
let newLineNo = 0;
let oldLineNo = 0;
let hunkAdded = 0;
let hunkRemoved = 0;
const touchedFiles = new Set();

function finishHunk() {
  if (curFile && testFileRe.test(curFile) && hunkRemoved > hunkAdded) {
    violations.push(`${curFile}: hunk dropped assertions (removed ${hunkRemoved}, added ${hunkAdded})`);
  }
  hunkAdded = 0;
  hunkRemoved = 0;
}

for (const line of diff.split("\n")) {
  if (line.startsWith("diff --git ")) {
    finishHunk();
    curFile = null;
    prevFile = null;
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
    curFile = null;
    continue;
  }
  if (line.startsWith("+++ b/")) {
    curFile = line.slice(6).replace(/\t$/, "");
    if (testFileRe.test(curFile)) touchedFiles.add(curFile);
    continue;
  }
  if (line.startsWith("@@ ")) {
    finishHunk();
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    oldLineNo = m ? Number(m[1]) : 1;
    newLineNo = m ? Number(m[2]) : 1;
    continue;
  }
  if (!curFile || !testFileRe.test(curFile)) continue;
  if (line.startsWith("+") && !line.startsWith("+++")) {
    const idx = newLineNo - 1;
    newLineNo += 1;
    const scanned = getScannedFile(curFile);
    const entry = scanned && scanned[idx] ? scanned[idx] : scanLine(line.slice(1), { inBlockComment: false, inTemplate: false });
    if (codeWeakenRe.test(entry.code) || commentWeakenRe.test(entry.comment)) {
      violations.push(`${curFile}:${idx + 1}: weakened test marker added: ${line.slice(1).trim()}`);
    } else if (scanned && entry.code.trim() && isInsideSkipIfCall(scanned, idx)) {
      violations.push(`${curFile}:${idx + 1}: modified skipIf/runIf condition in test file: ${line.slice(1).trim()}`);
    }
    const matches = entry.code.match(assertRe);
    if (matches) hunkAdded += matches.length;
  } else if (line.startsWith("-") && !line.startsWith("---")) {
    const idx = oldLineNo - 1;
    oldLineNo += 1;
    const baseScanned = prevFile ? getBaseScannedFile(prevFile) : null;
    const entry = baseScanned && baseScanned[idx] ? baseScanned[idx] : scanLine(line.slice(1), { inBlockComment: false, inTemplate: false });
    const matches = entry.code.match(assertRe);
    if (matches) hunkRemoved += matches.length;
  }
}
finishHunk();

// 3. Whole-file assertion balance check (catches multi-line /* ... */ commenting out untouched lines!)
for (const file of [...touchedFiles].sort()) {
  const baseScanned = getBaseScannedFile(file);
  const curScanned = getScannedFile(file);
  if (!baseScanned || !curScanned) continue;
  let baseCount = 0;
  let curCount = 0;
  for (const { code } of baseScanned) {
    const m = code.match(assertRe);
    if (m) baseCount += m.length;
  }
  for (const { code } of curScanned) {
    const m = code.match(assertRe);
    if (m) curCount += m.length;
  }
  if (curCount < baseCount) {
    violations.push(`${file}: total active assertions dropped (${baseCount} -> ${curCount})`);
  }
}

// 4. Scan untracked new test files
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
  const scanned = scanFileLines(content);
  for (let i = 0; i < scanned.length; i += 1) {
    const { code, comment } = scanned[i];
    if (codeWeakenRe.test(code) || commentWeakenRe.test(comment)) {
      violations.push(`${file}:${i + 1}: weakened test marker in untracked test file`);
    }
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
