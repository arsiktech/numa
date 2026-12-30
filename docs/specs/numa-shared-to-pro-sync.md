# Numa Shared → Numa Pro sync

Status: draft spec. The balance pull already exists in both products. This
document records what that connection is, what it is not, and the remaining
work. A first slice in this repo puts the existing pull behind an off-by-default
flag. Nothing here authorizes a merge, a deploy, or a production flag change.

All examples use fake ids and amounts.

## Current state

The two products stay separate: separate repos, Convex deployments, identities,
and databases.

| | Numa Shared (`arsiktech/numashared`) | Numa Pro (`arsiktech/numa`) |
| --- | --- | --- |
| Purpose | Household ledger: who paid, who benefited, who owes whom. Never moves money. | Personal capital: cashflow, net worth, holdings, goals. |
| Identity | Convex `accounts` keyed by Apple/Google subject hash. Households are `pots`. Members bind to units / budget groups. | Convex Auth users. Money lives in `portfolios` with `memberships`. |
| Money | Integer minor units, household currency, exponent from the pot. | Major units (`12.50`), `EUR` or `USD` only. |
| Source of truth for splits | Append-only `events`, reduced to unit nets. | Hand-entered transactions, assets, liabilities, holdings. |

Existing connection, already shipped in both trees:

1. In Shared, Settings → AI agents issues a read-only key `nspro_…`. Shared stores only the SHA-256 (`proLinks`). One live key per account. The key works on `POST /pro/balances` and nowhere else.
2. In Pro, Settings → Shared balances accepts a household id and that key. Pro stores the key on `sharedLinks` (server-only; data export strips it).
3. Pro pulls `POST /pro/balances` with `Authorization: Bearer nspro_…` and `{ "household": "<id>" }`. Default URL is the public Shared host; `NUMA_SHARED_BALANCES_URL` may override it when it is an https host.
4. Shared returns the connected person's settlement-plan position against each other unit. Negative minor units mean the person owes that unit. Positive means that unit owes the person. The payload includes `yourMinorUnits` and the counterparty lines; Pro rejects a reading whose lines do not add up.
5. Pro writes one asset (receivable) or liability (debt) per counterparty, marked `sharedSync: { householdId, unitId, … }`. Hand-entered records are never overwritten. A failed or incomplete read keeps the last amounts and marks them stale. It does not write zero.
6. A Convex cron `refresh shared balances` runs every 30 minutes. Connect and Sync now also schedule a read. Pro never writes to Shared.

What does **not** exist today:

- Copying Shared expenses, repayments, or other members' private notes into Pro transactions.
- A webhook from Shared to Pro.
- An off-by-default deployment flag (this draft adds one in Pro).
- Hashing the Pro-side copy of the key (Shared already hashes; Pro stores the bearer so it can pull).

Owner direction (22 Oct 2026): Shared should feed outstanding debts and receivables into Pro capital. Reverse writes, money movement, and disclosure of household records are out of scope. Counting the original Shared expense again in Pro cashflow would double-count.

## User story

As a person who keeps household splits in Numa Shared and personal capital in Numa Pro, I connect one Shared household to one Pro space. After that, money other people in that household still owe me shows up as receivables, and money I still owe shows up as liabilities. The amounts follow Shared. I do not re-enter them. Other members' private expenses do not appear in my Pro cashflow unless I later opt in to a narrower, named share.

Example: household `household-one-test`, counterparty unit `unit-other`. Shared reports `-1250` minor units. Pro stores one liability `Numa Shared · Other` for `12.50` EUR. A later reading of `400` removes that liability and stores one asset for `4.00` EUR. A second sync of the same reading updates the same record.

## Data mapping

Sync means **outstanding balances**, not a second copy of the household ledger.

| Shared | Pro | Rule |
| --- | --- | --- |
| Connected person's net vs one counterparty unit, negative | `liabilities` row, `kind: "other"`, `counterparty` = unit label | Amount = abs(minor) / 100. Currency must be EUR or USD. |
| Same net, positive | `assets` row, `kind: "other"`, `owedBy` = unit label | Same conversion. |
| Net zero, or unit missing from a later ok reading | Existing synced row set to `0` (kept, not deleted) | Hand-entered rows untouched. |
| Sign flip | Delete the previous synced side, write the other | One amount, counted once. |
| Shared expense the person paid | Not copied | Would double-count against cash already recorded in Pro, and would leak household spend into personal Flow. |
| Shared repayment | Not copied as a Pro transaction | The next balance reading already reflects it. |
| Other members' expenses, notes, emails, account ids | Never copied | Labels on the person's own counterparty lines are the only household names that cross. |

Dedupe key: `(portfolioId, householdId, unitId)` on `sharedSync`. One Pro record per counterparty per linked household.

Pro money pods (`/pod`) are a different product surface inside Numa Pro. They are not Numa Shared households and are not part of this sync.

## Direction

One way: Shared → Pro. Pro never writes expenses, repayments, members, or keys back to Shared. Disconnecting in Pro deletes the local `sharedLinks` row. Revoking the key in Shared makes the next Pro read fail closed (stale, amounts unchanged).

## Trigger

Keep the scheduled pull. Shared already exposes a read-only balances route; Pro already polls it.

- On connect and on Sync now: Pro schedules `sharedLinks.syncOne`.
- Every 30 minutes: `sharedLinks.refreshDue` reads up to 25 links whose last check is older than 25 minutes.
- A webhook is not required for the first slice. A later push would still need a Shared change and a Pro ingest secret.

## Auth between the apps

- The person creates the Shared key on device. Shared stores `sha256(key)` only.
- The person pastes household id + key into Pro. Pro stores the key on `sharedLinks.token` and never returns it to the client or to data export.
- Pro sends the key only as `Authorization: Bearer`. The household id goes in the JSON body.
- The key cannot add, edit, or manage a household. Issuing a new key in Shared revokes the previous one.
- No app-to-app shared secret lives in either repo. Optional URL override is a Convex env var, not a committed secret.
- Rate limit on Shared: 30 calls per minute per key.

Follow-up: hash or encrypt the Pro-side token at rest, matching Shared. That is a Pro schema change and a migration, not part of the flag slice.

## Idempotency and dedupe

- Replaying the same ok reading updates the same `sharedSync` record. It does not insert a second asset or liability.
- `planRecords` matches on `unitId`. A hand-entered record with no `unitId` is ignored.
- Shared `POST /pro/balances` is a read. Repeating it does not change the household.
- Connect of an existing `(portfolioId, householdId)` replaces the stored key and reads again.

## Conflicts and deletion

| Event | Behaviour |
| --- | --- |
| Shared read fails, 401/403/404, timeout, bad JSON, lines that do not add up, unsupported currency | Keep last amounts. Mark link and synced records stale. Never write zero for a failed read. |
| Person edits a synced amount by hand | Refused (`SYNCED_RECORD`). |
| Person disconnects in Pro | Link row deleted. Synced records stay, still marked, until the person deletes them. Amounts stop updating. |
| Person revokes the Shared key | Next read is stale. Records stay. |
| Counterparty settles to zero | Synced record balance becomes `0`. |
| Household deleted or membership archived in Shared | Read returns unavailable / 404. Pro marks stale. |
| Flag turned off | No new connects, no Sync now, no scheduled pull. Existing links can still be disconnected. Last amounts stay. |

Pro does not auto-delete synced records on disconnect, so a temporary unlink does not erase capital history. Open question below.

## Privacy

- Only the connected person's own nets cross: their position vs each counterparty unit in that household.
- Counterparty labels are the unit labels Shared already shows that person. Other members' emails, account ids, private notes, and expenses that do not affect the person's net are not requested.
- The Pro key cannot list household history.
- A Pro space can have several members. The Shared key belongs to the Pro user who pasted it. Open question: whether a shared Pro space should be allowed to hold a household link at all.
- Opt-in for anything beyond balances (for example the person's own share of a named expense) is a later, separate consent. Default is balances only.

## Feature flag

`NUMA_SHARED_SYNC_ENABLED` on the **Pro Convex deployment**. Off unless the value is exactly `1`.

When off:

- `sharedLinks.connect` and `sharedLinks.syncNow` refuse.
- `sharedLinks.syncOne` and `sharedLinks.refreshDue` no-op.
- Web and iOS hide Connect / Sync now. If a link already exists, Disconnect stays available.
- Existing synced amounts stay visible and stay uneditable by hand.

When on: current pull behaviour.

This flag is new. Before it, any signed-in cloud user could connect. Turning the flag off after this change is the rollback for the pull. Shipping the flag off by default **stops** scheduled reads on a deployment that already had links, until an owner sets `NUMA_SHARED_SYNC_ENABLED=1`. That is intentional for this draft and needs an explicit rollout decision.

Do not put the flag in client `VITE_*` / `EXPO_PUBLIC_*` env. The server query `sharedLinks.syncEnabled` is the source of truth for the UI.

## Rollout and rollback

Rollout (after approval, not in this draft):

1. Merge only with owner approval.
2. Deploy Pro with the flag unset. Confirm Settings hides Connect when no link exists, and that the cron writes nothing.
3. On a non-production Convex deployment, set `NUMA_SHARED_SYNC_ENABLED=1`, connect a synthetic household, confirm one liability or asset, confirm a second sync does not duplicate.
4. Production flag stays off until the owner asks to enable it.

Rollback:

1. Unset `NUMA_SHARED_SYNC_ENABLED` (or set it to anything other than `1`). Pulls stop. Amounts stay.
2. Users can disconnect leftover links.
3. Revert the Pro commit if the flag itself is the problem. Shared needs no change for this slice.

## Tests

Already in tree, synthetic fixtures only:

- `convex/sharedLinks.test.ts`: negative → liability, positive → asset, stale on bad payload, bearer header, same record on replay, sign flip, hand-entered row untouched, hand edit refused.
- Shared `convex/proBalances.test.ts`: key auth, revoke, counterparty plan, owner-only lines.
- iOS `SharedBalancesSection.test.tsx`: key is not re-shown; stale counterparty.

This draft adds:

- Flag parser: off unless `1`.
- Connect and Sync now refuse while the flag is off.
- Schedule and `syncOne` do not read or write while the flag is off.
- Connect succeeds when the flag is `1`.
- iOS hides Connect and Sync now when the flag is off, Disconnect remains.

Still needed before enabling in production:

- End-to-end against local Shared + local Pro with a synthetic household.
- Currency other than EUR/USD stays stale.
- Two households, two counterparties, no cross-link writes.
- Revoked key → stale, amounts unchanged.
- Disconnect leaves records; a later reconnect updates the same `unitId` rows.

## Open questions for Arseny

1. Confirm sync stays **balances only**. Copying the Pro user's share of Shared expenses into Pro Flow would double-count cash and is not in the 22 Oct direction.
2. This draft turns the existing pull **off by default**. Should production keep pulling until you set the flag, or should the flag ship off and pause current links until you enable it?
3. On disconnect, keep the last synced amounts (current behaviour) or zero / remove those records?
4. Should Pro hash the stored `nspro_` key, as Shared already hashes it?
5. Shared households can use currencies other than EUR/USD. Leave those links stale, or add a Pro currency path?
6. May a Pro space with more than one member hold a Shared link, given the key is one person's household view?
7. Is a 30-minute pull enough, or do you want a later Shared webhook?
8. Counterparty labels currently copy into Pro record names (`Numa Shared · Other`). Keep labels, or store opaque unit ids only?
9. Couple / budget-group units: confirm the Shared settlement plan's "includes you" net is the share Pro should record.

## Follow-ups not in this slice

- Transaction or category copy (needs a Shared read API and a Pro mapping; both repos).
- Webhook ingest (needs a Shared sender and a Pro signing secret).
- Pro-side token hashing.
- Production flag enablement, deploy, or merge.
- End-to-end Shared+Pro run on local Convex.
