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
const CUSTOM = "0x2222222222222222222222222222222222222222";
const WSTETH = "0x3333333333333333333333333333333333333333";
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
  const allOtherChainsEmpty = {
    [`https://eth.blockscout.com/api/v2/addresses/${EVM}/tokens`]: { items: [] },
    [`https://eth.blockscout.com/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "2500" },
    [`https://base.blockscout.com/api/v2/addresses/${EVM}/tokens`]: { items: [] },
    [`https://base.blockscout.com/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "2500" },
    [`https://arbitrum.blockscout.com/api/v2/addresses/${EVM}/tokens`]: { items: [] },
    [`https://arbitrum.blockscout.com/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "2500" },
    [`https://polygon.blockscout.com/api/v2/addresses/${EVM}/tokens`]: { items: [] },
    [`https://polygon.blockscout.com/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "2500" },
    "https://api.fluid.instadapp.io/": { data: [] },
  };

  const optimismExplorer = (ethWei = "1000000000000000000", failExplorer = false) => fake({
    ...(failExplorer
      ? { "https://explorer.optimism.io/": new Error("HTTP 403") }
      : {
          [`https://explorer.optimism.io/api/v2/addresses/${EVM}/tokens`]: { items: [
            { value: "2000320999999999488", token: { address_hash: STALE, symbol: "WEETH", name: "Wrapped eETH", decimals: "18", exchange_rate: "1811.41", reputation: "ok" } },
            { value: "250000000", token: { address_hash: CUSTOM, symbol: "CUSTOM", name: "Custom Token", decimals: "6", exchange_rate: "1", reputation: "ok" } },
            { value: "1000000000000000000", token: { address_hash: WSTETH, symbol: "wstETH", name: "Wrapped stETH", decimals: "18", exchange_rate: "3000", reputation: "ok" } },
          ] },
          [`https://explorer.optimism.io/api/v2/addresses/${EVM}`]: { coin_balance: ethWei, exchange_rate: "2500" },
        }),
    "https://coins.llama.fi/": { coins: { "optimism:0x0000000000000000000000000000000000000000": { price: 2500, decimals: 18, symbol: "ETH" } } },
    ...allOtherChainsEmpty,
  });

  const rpc = (
    balances: Record<string, bigint | null>,
    opts: { failOptimism?: boolean; nativeWei?: bigint } = {},
  ): Call => async (url, to, data) => {
    if (to === MULTICALL && url.includes("optimism")) {
      if (opts.failOptimism) throw new Error("rpc down");
      return multicallAnswer(data, (target, calldata) => {
        const sel = calldata.slice(0, 10);
        const addr = target.toLowerCase();
        if (sel === "0x4d2301cc") return ret(opts.nativeWei ?? 0n);
        if (sel === "0x70a08231") {
          const val = balances[addr];
          return val === null || val === undefined ? (addr in balances ? null : ret(0n)) : ret(val);
        }
        if (sel === "0x313ce567") return addr === CUSTOM ? ret(6n) : ret(18n);
        return null;
      });
    }
    return ZERO6;
  };

  it("keeps the previous snapshot whole across RPC outages, short balanceOf reads, and fallback regressions without false DeFi earnings or advancing updatedAt", async () => {
    const { f, add } = seedWallet("Verified");
    const added = await add();
    const walletId = typeof added === "string" ? added : added.id;
    f.signIn(null);

    const day1 = Date.UTC(2026, 11, 30, 23, 0, 0);
    const day2a = Date.UTC(2026, 11, 31, 0, 30, 0);
    const day2b = Date.UTC(2026, 11, 31, 1, 0, 0);
    const day2c = Date.UTC(2026, 11, 31, 1, 30, 0);
    const day2d = Date.UTC(2026, 11, 31, 2, 0, 0);
    const day2e = Date.UTC(2026, 11, 31, 2, 30, 0);

    // Day 1: healthy verified refresh ($2,500 ETH + $250 CUSTOM + $3,000 wstETH = $5,750; stale WEETH dropped).
    const healthy = await fetchPublicWallet(EVM, "evm", optimismExplorer(), day1, rpc({ [STALE]: 0x6f3f9ab5afn, [CUSTOM]: 250_000_000n, [WSTETH]: 10n ** 18n }));
    await f.call(saveSnapshot, { walletId, snapshot: healthy, refs: { ETH: 2500 } });
    const afterHealthy = f.rows.get(walletId);
    expect(countedWalletCents(afterHealthy, "USD", null)).toEqual({ ownedCents: 575_000, owedCents: 0 });
    expect(afterHealthy.snapshot.tokens.map((t: { symbol: string }) => t.symbol)).toEqual(["ETH", "wstETH", "CUSTOM"]);
    expect(afterHealthy.snapshot.partial).toBe(false);
    expect(f.all("defiReadings").map((r: { day: string }) => r.day)).toEqual(["2026-12-30"]);

    // Day 2 tick A: Optimism Multicall3 RPC outage (explorer also reports 0 ETH now).
    // Previous coherent snapshot stays intact (marked partial: true), updatedAt does not advance, and NO Day 2 defiReading is written with Day 1 values + Day 2 ETH ref!
    const outage1 = await fetchPublicWallet(EVM, "evm", optimismExplorer("0"), day2a, rpc({}, { failOptimism: true }));
    await f.call(saveSnapshot, { walletId, snapshot: outage1, refs: { ETH: 2600 } });
    const afterOutage1 = f.rows.get(walletId);
    expect(countedWalletCents(afterOutage1, "USD", null)).toEqual({ ownedCents: 575_000, owedCents: 0 });
    expect(afterOutage1.snapshot.updatedAt).toBe(day1);
    expect(afterOutage1.snapshot.partial).toBe(true);
    expect(afterOutage1.snapshot.tokenFailedChains).toEqual([]);
    expect(f.all("defiReadings").map((r: { day: string }) => r.day)).toEqual(["2026-12-30"]);

    // Day 2 tick B: short/reverting balanceOf on CUSTOM does NOT erase CUSTOM from the saved snapshot.
    const shortRead = await fetchPublicWallet(EVM, "evm", optimismExplorer(), day2b, rpc({ [STALE]: 0x6f3f9ab5afn, [CUSTOM]: null, [WSTETH]: 10n ** 18n }));
    await f.call(saveSnapshot, { walletId, snapshot: shortRead, refs: { ETH: 2600 } });
    const afterShort = f.rows.get(walletId);
    expect(countedWalletCents(afterShort, "USD", null)).toEqual({ ownedCents: 575_000, owedCents: 0 });
    expect(afterShort.snapshot.tokens.some((t: { symbol: string }) => t.symbol === "CUSTOM")).toBe(true);
    expect(afterShort.snapshot.partial).toBe(true);

    // Day 2 tick C: explorer fails -> fallbackTokens (fixed list without CUSTOM) does NOT erase CUSTOM.
    const fallbackRead = await fetchPublicWallet(EVM, "evm", optimismExplorer("0", true), day2c, rpc({}, { nativeWei: 10n ** 18n }));
    await f.call(saveSnapshot, { walletId, snapshot: fallbackRead, refs: { ETH: 2600 } });
    const afterFallback = f.rows.get(walletId);
    expect(countedWalletCents(afterFallback, "USD", null)).toEqual({ ownedCents: 575_000, owedCents: 0 });
    expect(afterFallback.snapshot.tokens.some((t: { symbol: string }) => t.symbol === "CUSTOM")).toBe(true);
    expect(afterFallback.snapshot.partial).toBe(true);

    // Day 2 tick D: subsequent full RPC outage STILL retains Day 1's full verified snapshot (no WEETH).
    const outage2 = await fetchPublicWallet(EVM, "evm", optimismExplorer(), day2d, rpc({}, { failOptimism: true }));
    await f.call(saveSnapshot, { walletId, snapshot: outage2, refs: { ETH: 2600 } });
    const afterOutage2 = f.rows.get(walletId);
    expect(countedWalletCents(afterOutage2, "USD", null)).toEqual({ ownedCents: 575_000, owedCents: 0 });
    expect(afterOutage2.snapshot.tokens.some((t: { symbol: string }) => t.symbol === "WEETH")).toBe(false);
    expect(afterOutage2.snapshot.updatedAt).toBe(day1);
    expect(f.all("defiReadings").map((r: { day: string }) => r.day)).toEqual(["2026-12-30"]);

    // Day 2 tick E: clean verified recovery after CUSTOM was spent on-chain; snapshot updates cleanly and writes Day 2 reading.
    const recovered = await fetchPublicWallet(EVM, "evm", optimismExplorer(), day2e, rpc({ [STALE]: 0x6f3f9ab5afn, [CUSTOM]: 0n, [WSTETH]: 10n ** 18n }));
    await f.call(saveSnapshot, { walletId, snapshot: recovered, refs: { ETH: 2600 } });
    const afterRecover = f.rows.get(walletId);
    expect(countedWalletCents(afterRecover, "USD", null)).toEqual({ ownedCents: 550_000, owedCents: 0 });
    expect(afterRecover.snapshot.tokens.map((t: { symbol: string }) => t.symbol)).toEqual(["ETH", "wstETH"]);
    expect(afterRecover.snapshot.updatedAt).toBe(day2e);
    expect(afterRecover.snapshot.partial).toBe(false);
    expect(f.all("defiReadings").map((r: { day: string }) => r.day)).toEqual(["2026-12-30", "2026-12-31"]);
  });

  it("on a first-ever refresh during an ERC-20 RPC outage, keeps fresh native ETH, never counts unverified ERC-20s, and marks the chain failed", async () => {
    const { f, add } = seedWallet("BrandNew");
    const added = await add();
    const walletId = typeof added === "string" ? added : added.id;
    f.signIn(null);

    const first = await fetchPublicWallet(EVM, "evm", optimismExplorer(), 1000, rpc({}, { failOptimism: true }));
    await f.call(saveSnapshot, { walletId, snapshot: first });
    const saved = f.rows.get(walletId);
    expect(countedWalletCents(saved, "USD", null)).toEqual({ ownedCents: 250_000, owedCents: 0 });
    expect(saved.snapshot.tokens.map((t: { chain: string; symbol: string; valueUsd?: number }) => [t.chain, t.symbol, t.valueUsd])).toEqual([
      ["optimism", "ETH", 2500],
    ]);
    expect(saved.snapshot.tokens.some((t: { symbol: string }) => t.symbol === "WEETH")).toBe(false);
    expect(saved.snapshot.tokenFailedChains).toContain("optimism");
    expect(saved.snapshot.failedChains).toContain("optimism");
    expect(saved.snapshot.partial).toBe(true);
  });
});
