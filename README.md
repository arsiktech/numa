# Numa Pro

Personal capital for spending, multi-currency cash flow, net worth, goals,
holdings, read-only public wallets, and AI drafts grounded in portfolio data.
Numa Shared has its own release lane. Pro retains shared-pod compatibility.

## Expo app

[Expo setup and checks](apps/numa/README.md) cover iOS, Android and web.
[App CI](.github/workflows/ci.yml) runs separately from the legacy web checks
and uses an isolated backend for the [rendered journeys](apps/numa/e2e/README.md).
[Native demo journeys](.github/workflows/ios-sim.yml) run in the simulator.

- [Finance contract](docs/FINANCE-CONTRACT.md)
- [Pulse design system](docs/rebuild/DESIGN.md)
- [Expo release guide](docs/rebuild/RELEASE.md)

## Money and access rules

- Splits and ownership use basis points (`10000` is 100 percent). The server
  validates participant uniqueness and membership and that custom splits total
  `10000`. Shared pods are single-currency; the server does no FX.
- Owners manage structure (invites, members, groups); editors create, update
  and delete finance and pod activity; viewers read. Pod members update only
  their own card metadata where the server allows it.
- Shared mode blocks personal surfaces (money, wealth), including direct routes.
- This public repo is a snapshot; personal details are replaced with examples.

## Legacy web development

The Vite web app lives in `src/`. Install the Node version declared in
[`package.json`](package.json), then install the locked dependencies.

```bash
npm ci
npm run dev
```

On first setup, copy `.env.example` to `.env.local`. Keep any existing local
configuration intact. Set `VITE_NUMA_CLOUD_AUTH=1` and pair `VITE_CONVEX_URL`
and `VITE_CONVEX_SITE_URL` for the same development deployment. Provider
callbacks use the site URL. Vite serves local API fixtures. To exercise the
serverless handlers, run `npx vercel dev --listen 3000` with the API configured
for that same DEV deployment. Apply each route's authorization, CORS, input
validation and usage limits before provider calls.

### Verification

Run the affected unit or browser tests for focused changes. Use `npm run verify`
for legacy web release readiness, changes that cross web runtime boundaries or
unresolved integration risk. For loading changes, measure cold and warm starts
and check runtime errors on the affected route. For Convex schema or API
changes, run `npx convex codegen` against the development deployment and
typecheck with
`node node_modules/typescript7/bin/tsc -p convex/tsconfig.json --noEmit`.
[Legacy SwiftUI setup and checks](ios/Numa/README.md) cover the native client.

For the legacy holding form, transaction entry and wealth snapshots, run
`node scripts/preview-experience.mjs` and open <http://127.0.0.1:5174>.
The fictional-data preview exercises save states with local stubs. Never turn
it into a production auth bypass: keep its auth and service substitutions out
of the app entrypoint and the Vercel build. For rendered UI
checks, exercise the affected journey at desktop and mobile widths, in light
and dark themes, and with enlarged text. Keep the primary action reachable on
quick forms, check compact labels for unintended wrapping, and preserve
scrolling, keyboard focus and reduced motion.
The transaction-entry parser is deterministic. Review copy should describe
what it parsed without assigning confidence scores.

For authenticated web QA, never use a human account: use a dedicated QA identity or opt in to disposable
signup with `NUMA_E2E_CREATE_QA_ACCOUNT=1 npm run test:ui:auth` against a
verified DEV target. Confirm any reused Playwright server belongs to the
intended checkout and report which journeys skipped. Fixture and simulator
results cover their local scenarios. Authenticated cloud and physical-device
acceptance require evidence from those targets.

## Deployment and project history

See [legacy deployment](DEPLOYMENT.md) for target pairing and live checks.
`build:vercel` deploys Convex when `CONVEX_DEPLOY_KEY` is set, so it is not a
local build substitute. Production deploys, environment changes,
migrations and data writes require explicit authorization for the action.
Verify release and deployment status at the intended target.

- [Legacy release record](docs/NUMA-PRO-PUBLIC-RELEASE.md)
- [Decision log](DECISIONS.md) and [known failures](ERRORS.md)
- [Historical code wiki](docs/wiki/README.md) and [backlog](ROADMAP.md)
