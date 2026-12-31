---
name: verify-numa
description: Run Numa lint, build, bundle check, unit tests, and a diff guard that blocks weakened or skipped tests before committing or opening a PR.
---

# Verify Numa

Run before committing or opening a PR:

```sh
bash .agents/skills/verify-numa/scripts/verify.sh
```

Options:
- `--diff-only` — run only the "no weakened tests" diff check against the base ref.
- `--full` — also run `npm run test:ui` and `npm run audit:release`.
- `--base <ref>` — compare against a specific base ref (defaults to `origin/main`).

What it checks:
1. **No weakened tests:** fails if added lines in test files introduce `.skip`, `.only`, `.todo`, `test.fixme`, `xdescribe`/`xit`/`xtest`, `eslint-disable`, `@ts-ignore`/`@ts-expect-error`/`@ts-nocheck`, or drop assertions without replacement.
2. **Core verification:** `npm run lint`, `npm run build`, `npm run check:bundle`, `npm run test` (plus Playwright UI smoke and release audit with `--full`).
