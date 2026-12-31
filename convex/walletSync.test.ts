// @vitest-environment node
import { describe, expect, it } from "vitest";
import { privacyFixture } from "../src/test/privacyFixture";
import { add as addWallet } from "./cryptoWallets";
import { countedWalletCents } from "./lib/countedWallets";
import { MULTICALL } from "./lib/evm";
import { fetchPublicWallet, type Call, type Get } from "./lib/publicWallets";
import { saveSnapshot } from "./walletSync";

const EVM = "0x3304e22ddaa22bcdc5fca2269b418046ae7b566a";
const STALE = "0x1111111111111111111111111111111111111111";
const USDC = "0x2222222222222222222222222222222222222222";
const word = (n: bigint | number | string) => (typeof n === "string" ? n.replace(/^0x/, "").padStart(64, "0") : (BigInt(n) < 0n ? 2n ** 256n + BigInt(n) : BigInt(n)).toString(16).padStart(64, "0"));
const ret = (...xs: Array<bigint | number | string>) => "0x" + xs.map(word).join("");
const ZERO6 = "0x" + word(0n).repeat(6);

function multicallAnswer(data: string, answer: (to: string, data: string) => string | null): string {
  const h = data.slice(10);
  const at = (byte: number) => Number(BigInt("0x" + h.slice(byte * 2, byte * 2 + 64)));
  const n = at(32), base = 64;
  const results = Array.from({ length: n }, (_, i) => {
    const t = base + at(base + i * 32);
    const to = "0x" + h.slice((t + 12) * 2, (t + 32) * 2), len = at(t + 96);
    return answer(to, "0x" + h.slice((t + 128) * 2, (t + 128 + len) * 2));
  });
  const tuples = results.map((r) => { const d = (r ?? "0x").slice(2); return word(r === null ? 0 : 1) + word(0x40) + word(d.length / 2) + d.padEnd(Math.ceil(d.length / 64) * 64, "0"); });
  let off = n * 32;
  const heads = tuples.map((t) => { const x = off; off += t.length / 2; return word(x); });
  return "0x" + word(0x20) + word(n) + heads.join("") + tuples.join("");
}

function fake(routes: Record<string, unknown>): Get {
  return async (url) => {
    for (const [prefix, body] of Object.entries(routes)) {
      if (url.startsWith(prefix)) {
        if (body instanceof Error) throw body;
        return body;
      }
    }
    throw new Error(`blocked ${url}`);
  };
}

function seedWallet(label: string) {
  const f = privacyFixture();
  f.seed("portfolios", "pf", { name: "Synthetic", ownerId: "user", defaultCurrency: "USD", type: "personal" });
  f.seed("memberships", "mine", { portfolioId: "pf", userId: "user", role: "owner" });
  return { f, add: () => f.call(addWallet, { portfolioId: "pf", address: EVM, addressType: "evm", label, includeInNetWorth: true, clientMutationId: `w:${label}` }) };
}

describe("walletSync.saveSnapshot verification-outage protection", () => {
  const explorer = fake({
    [`https://eth.blockscout.com/api/v2/addresses/${EVM}/tokens`]: { items: [] },
    [`https://eth.blockscout.com/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "2500" },
    [`https://explorer.optimism.io/api/v2/addresses/${EVM}/tokens`]: { items: [
      { value: "2000320999999999488", token: { address_hash: STALE, symbol: "WEETH", name: "Wrapped eETH", decimals: "18", exchange_rate: "1811.41", reputation: "ok" } },
      { value: "250000000", token: { address_hash: USDC, symbol: "USDC", name: "USD Coin", decimals: "6", exchange_rate: "1", reputation: "ok" } },
    ] },
    [`https://explorer.optimism.io/api/v2/addresses/${EVM}`]: { coin_balance: "1000000000000000000", exchange_rate: "2500" },
    "https://api.fluid.instadapp.io/": { data: [] },
  });

  const rpc = (balances: Record<string, bigint>, failOptimism = false): Call => async (url, to, data) => {
    if (to === MULTICALL && url.includes("optimism")) {
      if (failOptimism) throw new Error("rpc down");
      return multicallAnswer(data, (target, calldata) => {
        const sel = calldata.slice(0, 10);
        const addr = target.toLowerCase();
        if (sel === "0x70a08231") return addr in balances ? ret(balances[addr]) : null;
        if (sel === "0x313ce567") return addr === STALE ? ret(18n) : addr === USDC ? ret(6n) : null;
        return null;
      });
    }
    return ZERO6;
  };

  it("preserves last on-chain-verified chain tokens through a Multicall3 RPC outage without dropping net worth or resurrecting stale WEETH", async () => {
    const { f, add } = seedWallet("Verified");
    const added = await add();
    const walletId = typeof added === "string" ? added : added.id;
    f.signIn(null);

    // Tick 1: healthy verified refresh ($2,500 ETH + $250 USDC = $2,750; stale WEETH dropped).
    const healthy = await fetchPublicWallet(EVM, "evm", explorer, 1000, rpc({ [STALE]: 0x6f3f9ab5afn, [USDC]: 250_000_000n }));
    await f.call(saveSnapshot, { walletId, snapshot: healthy });
    const afterHealthy = f.rows.get(walletId);
    expect(countedWalletCents(afterHealthy, "USD", null)).toEqual({ ownedCents: 275_000, owedCents: 0 });
    expect(afterHealthy.snapshot.tokens.map((t: { symbol: string }) => t.symbol)).toEqual(["ETH", "USDC"]);

    // Tick 2: Optimism Multicall3 RPC outage. Net worth must stay $2,750 (not drop to $0) and stay marked partial.
    const outage1 = await fetchPublicWallet(EVM, "evm", explorer, 2000, rpc({}, true));
    await f.call(saveSnapshot, { walletId, snapshot: outage1 });
    const afterOutage1 = f.rows.get(walletId);
    expect(countedWalletCents(afterOutage1, "USD", null)).toEqual({ ownedCents: 275_000, owedCents: 0 });
    expect(afterOutage1.snapshot.tokens.map((t: { chain: string; symbol: string; valueUsd?: number }) => [t.chain, t.symbol, t.valueUsd])).toEqual([
      ["optimism", "ETH", 2500],
      ["optimism", "USDC", 250],
    ]);
    expect(afterOutage1.snapshot.tokenFailedChains).toContain("optimism");
    expect(afterOutage1.snapshot.failedChains).toContain("optimism");
    expect(afterOutage1.snapshot.partial).toBe(true);

    // Tick 3: second consecutive outage still keeps verified holdings and never introduces WEETH.
    const outage2 = await fetchPublicWallet(EVM, "evm", explorer, 3000, rpc({}, true));
    await f.call(saveSnapshot, { walletId, snapshot: outage2 });
    const afterOutage2 = f.rows.get(walletId);
    expect(countedWalletCents(afterOutage2, "USD", null)).toEqual({ ownedCents: 275_000, owedCents: 0 });
    expect(afterOutage2.snapshot.tokens.some((t: { symbol: string }) => t.symbol === "WEETH")).toBe(false);
    expect(afterOutage2.snapshot.partial).toBe(true);

    // Tick 4: RPC recovers after USDC was spent on-chain; snapshot updates cleanly to $2,500.
    const recovered = await fetchPublicWallet(EVM, "evm", explorer, 4000, rpc({ [STALE]: 0x6f3f9ab5afn, [USDC]: 0n }));
    await f.call(saveSnapshot, { walletId, snapshot: recovered });
    const afterRecover = f.rows.get(walletId);
    expect(countedWalletCents(afterRecover, "USD", null)).toEqual({ ownedCents: 250_000, owedCents: 0 });
    expect(afterRecover.snapshot.tokens.map((t: { symbol: string }) => t.symbol)).toEqual(["ETH"]);
    expect(afterRecover.snapshot.tokenFailedChains).not.toContain("optimism");
  });

  it("never carries forward unverified tokens from an older pre-verification snapshot during an RPC outage", async () => {
    const { f, add } = seedWallet("Legacy");
    const added = await add();
    const walletId = typeof added === "string" ? added : added.id;
    // Seed an older snapshot written before on-chain ERC-20 verification (no tokenVerifiedChains).
    f.rows.get(walletId).snapshot = {
      provider: "public",
      addressType: "evm",
      tokenValueUsd: 3623.4,
      defiValueUsd: 0,
      debtValueUsd: 0,
      totalValueUsd: 3623.4,
      tokens: [{
        id: `optimism:${STALE}`, chain: "optimism", chainName: "Optimism", tokenAddress: STALE,
        symbol: "WEETH", name: "Wrapped eETH", quantity: "2.000320999999999488", priceUsd: 1811.41, valueUsd: 3623.4,
        verified: true, suspectedSpam: false,
      }],
      defiPositions: [],
      chains: ["ethereum", "optimism"],
      failedChains: [],
      tokenFailedChains: [],
      tokenFallbackChains: [],
      defiFailedChains: [],
      tokensFetchedAt: 500,
      updatedAt: 500,
      partial: false,
    };
    f.signIn(null);

    const outage = await fetchPublicWallet(EVM, "evm", explorer, 1000, rpc({}, true));
    await f.call(saveSnapshot, { walletId, snapshot: outage });
    const saved = f.rows.get(walletId);
    expect(saved.snapshot.tokens).toEqual([]);
    expect(saved.snapshot.totalValueUsd).toBe(0);
    expect(saved.snapshot.tokenFailedChains).toContain("optimism");
    expect(saved.snapshot.partial).toBe(true);
  });
});
