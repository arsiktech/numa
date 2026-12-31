// @vitest-environment node
import { describe, expect, it } from "vitest";
import { privacyFixture } from "../src/test/privacyFixture";
import { add as addWallet } from "./cryptoWallets";
import { countedWalletCents } from "./lib/countedWallets";
import { MULTICALL } from "./lib/evm";
import { fetchPublicWallet, type Call, type Get } from "./lib/publicWallets";
import { FALLBACK_TOKENS } from "./lib/tokenFallback";
import { saveSnapshot } from "./walletSync";

const EVM = "0x3304e22ddaa22bcdc5fca2269b418046ae7b566a";
const STALE = "0x1111111111111111111111111111111111111111";
const CUSTOM = "0x2222222222222222222222222222222222222222";
const REVERTING = "0x3333333333333333333333333333333333333333";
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

describe("walletSync.saveSnapshot on-chain-verified token rule", () => {
  const optimismExplorer = (opts: { includeReverting?: boolean; ethWei?: string } = {}) => fake({
    [`https://explorer.optimism.io/api/v2/addresses/${EVM}/tokens`]: { items: [
      { value: "2000320999999999488", token: { address_hash: STALE, symbol: "WEETH", name: "Wrapped eETH", decimals: "18", exchange_rate: "1811.41", reputation: "ok" } },
      { value: "250000000", token: { address_hash: CUSTOM, symbol: "CUSTOM", name: "Custom Token", decimals: "6", exchange_rate: "1", reputation: "ok" } },
      ...(opts.includeReverting
        ? [{ value: "1000000000000000000", token: { address_hash: REVERTING, symbol: "BROKEN", name: "Reverting Token", decimals: "18", exchange_rate: "50", reputation: "ok" } }]
        : []),
    ] },
    [`https://explorer.optimism.io/api/v2/addresses/${EVM}`]: { coin_balance: opts.ethWei ?? "1000000000000000000", exchange_rate: "2500" },
    ...allOtherChainsEmpty,
  });

  const rpc = (
    balances: Record<string, bigint | null>,
    opts: { failOptimism?: boolean; failAll?: boolean; nativeWei?: bigint; decimals?: Record<string, bigint | null> } = {},
  ): Call => async (url, to, data) => {
    if (opts.failAll) throw new Error("all rpcs down");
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
        if (sel === "0x313ce567") {
          if (opts.decimals && addr in opts.decimals) {
            const dec = opts.decimals[addr];
            return dec === null ? null : ret(dec);
          }
          return addr === CUSTOM ? ret(6n) : ret(18n);
        }
        return null;
      });
    }
    return ZERO6;
  };

  it("saves each refresh normally, drops unverified rows, clears legacy stale balances, advances updatedAt, and marks partial", async () => {
    const { f, add } = seedWallet("Verified");
    const added = await add();
    const walletId = typeof added === "string" ? added : added.id;
    f.signIn(null);

    const t0 = Date.UTC(2026, 11, 29, 23, 30, 0);
    const t1 = Date.UTC(2026, 11, 30, 0, 30, 0);
    const t2 = Date.UTC(2026, 11, 30, 1, 0, 0);
    const t3 = Date.UTC(2026, 11, 30, 1, 30, 0);

    // Seed a legacy pre-fix snapshot that still counted stale 2.000321 WEETH.
    await f.call(saveSnapshot, {
      walletId,
      snapshot: {
        provider: "public", addressType: "evm", tokenValueUsd: 3623.4, defiValueUsd: 0, debtValueUsd: 0, totalValueUsd: 3623.4,
        tokens: [{ id: `optimism:${STALE}`, chain: "optimism", chainName: "Optimism", tokenAddress: STALE, symbol: "WEETH", name: "Wrapped eETH", quantity: "2.000320999999999488", priceUsd: 1811.41, valueUsd: 3623.4, verified: true, suspectedSpam: false }],
        defiPositions: [], chains: ["ethereum", "base", "arbitrum", "optimism", "polygon"], failedChains: [], tokenFailedChains: [], tokenFallbackChains: [], defiFailedChains: [],
        tokensFetchedAt: t0, defiFetchedAt: t0, updatedAt: t0, partial: false,
      },
    });
    expect(countedWalletCents(f.rows.get(walletId), "USD", null)).toEqual({ ownedCents: 362_340, owedCents: 0 });

    // Refresh 1: WEETH confirmed dust, CUSTOM verified ($250), BROKEN reverts -> partial snapshot contains NO unverified row and immediately clears legacy WEETH.
    const partialWithReverting = await fetchPublicWallet(
      EVM, "evm", optimismExplorer({ includeReverting: true }), t1,
      rpc({ [STALE]: 0x6f3f9ab5afn, [CUSTOM]: 250_000_000n, [REVERTING]: null }),
    );
    expect(await f.call(saveSnapshot, { walletId, snapshot: partialWithReverting })).toBe(true);
    const afterT1 = f.rows.get(walletId);
    expect(countedWalletCents(afterT1, "USD", null)).toEqual({ ownedCents: 275_000, owedCents: 0 });
    expect(afterT1.snapshot.tokens.map((t: { symbol: string }) => t.symbol)).toEqual(["ETH", "CUSTOM"]);
    expect(afterT1.snapshot.tokens.some((t: { symbol: string }) => t.symbol === "WEETH" || t.symbol === "BROKEN")).toBe(false);
    expect(afterT1.snapshot.updatedAt).toBe(t1);
    expect(afterT1.snapshot.chains).toContain("optimism");
    expect(afterT1.snapshot.tokenFailedChains).toContain("optimism");
    expect(afterT1.snapshot.failedChains).toContain("optimism");
    expect(afterT1.snapshot.partial).toBe(true);

    // Refresh 2: full Optimism RPC outage -> saves normally (timestamp advances), keeps fresh native ETH ($2,500), contains NO unverified ERC-20s, marks partial.
    const rpcOutage = await fetchPublicWallet(EVM, "evm", optimismExplorer(), t2, rpc({}, { failOptimism: true }));
    expect(await f.call(saveSnapshot, { walletId, snapshot: rpcOutage })).toBe(true);
    const afterT2 = f.rows.get(walletId);
    expect(countedWalletCents(afterT2, "USD", null)).toEqual({ ownedCents: 250_000, owedCents: 0 });
    expect(afterT2.snapshot.tokens.map((t: { symbol: string }) => t.symbol)).toEqual(["ETH"]);
    expect(afterT2.snapshot.updatedAt).toBe(t2);
    expect(afterT2.snapshot.chains).toContain("optimism");
    expect(afterT2.snapshot.tokenFailedChains).toContain("optimism");
    expect(afterT2.snapshot.partial).toBe(true);

    // Refresh 3: clean recovery -> verified ETH + CUSTOM ($2,750), partial clears to false.
    const recovered = await fetchPublicWallet(EVM, "evm", optimismExplorer(), t3, rpc({ [STALE]: 0x6f3f9ab5afn, [CUSTOM]: 250_000_000n }));
    expect(await f.call(saveSnapshot, { walletId, snapshot: recovered })).toBe(true);
    const afterT3 = f.rows.get(walletId);
    expect(countedWalletCents(afterT3, "USD", null)).toEqual({ ownedCents: 275_000, owedCents: 0 });
    expect(afterT3.snapshot.tokens.map((t: { symbol: string }) => t.symbol)).toEqual(["ETH", "CUSTOM"]);
    expect(afterT3.snapshot.updatedAt).toBe(t3);
    expect(afterT3.snapshot.tokenFailedChains).toEqual([]);
    expect(afterT3.snapshot.partial).toBe(false);
  });

  it("on a brand-new wallet, keeps fresh native ETH when token checks fail on one chain or every chain at once", async () => {
    const { f, add } = seedWallet("BrandNew");
    const added = await add();
    const walletId = typeof added === "string" ? added : added.id;
    f.signIn(null);

    // Single-chain Optimism RPC outage on first-ever refresh.
    const single = await fetchPublicWallet(EVM, "evm", optimismExplorer(), 1000, rpc({}, { failOptimism: true }));
    expect(await f.call(saveSnapshot, { walletId, snapshot: single })).toBe(true);
    const afterSingle = f.rows.get(walletId);
    expect(countedWalletCents(afterSingle, "USD", null)).toEqual({ ownedCents: 250_000, owedCents: 0 });
    expect(afterSingle.snapshot.tokens.map((t: { chain: string; symbol: string; valueUsd?: number }) => [t.chain, t.symbol, t.valueUsd])).toEqual([
      ["optimism", "ETH", 2500],
    ]);
    expect(afterSingle.snapshot.tokenFailedChains).toContain("optimism");
    expect(afterSingle.snapshot.partial).toBe(true);

    // Every EVM chain's RPC fails simultaneously while all 5 explorers return ERC-20s and Optimism returns 1 ETH.
    const erc20 = { items: [{ value: "2000320999999999488", token: { address_hash: STALE, symbol: "WEETH", name: "Wrapped eETH", decimals: "18", exchange_rate: "1811.41", reputation: "ok" } }] };
    const allExplorers = fake({
      [`https://eth.blockscout.com/api/v2/addresses/${EVM}/tokens`]: erc20,
      [`https://eth.blockscout.com/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "2500" },
      [`https://base.blockscout.com/api/v2/addresses/${EVM}/tokens`]: erc20,
      [`https://base.blockscout.com/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "2500" },
      [`https://arbitrum.blockscout.com/api/v2/addresses/${EVM}/tokens`]: erc20,
      [`https://arbitrum.blockscout.com/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "2500" },
      [`https://explorer.optimism.io/api/v2/addresses/${EVM}/tokens`]: erc20,
      [`https://explorer.optimism.io/api/v2/addresses/${EVM}`]: { coin_balance: "1000000000000000000", exchange_rate: "2500" },
      [`https://polygon.blockscout.com/api/v2/addresses/${EVM}/tokens`]: erc20,
      [`https://polygon.blockscout.com/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "1" },
      "https://api.fluid.instadapp.io/": { data: [] },
    });
    const allOutage = await fetchPublicWallet(EVM, "evm", allExplorers, 2000, rpc({}, { failAll: true }));
    expect(await f.call(saveSnapshot, { walletId, snapshot: allOutage })).toBe(true);
    const afterAll = f.rows.get(walletId);
    expect(countedWalletCents(afterAll, "USD", null)).toEqual({ ownedCents: 250_000, owedCents: 0 });
    expect(afterAll.snapshot.tokens.map((t: { chain: string; symbol: string; valueUsd?: number }) => [t.chain, t.symbol, t.valueUsd])).toEqual([
      ["optimism", "ETH", 2500],
    ]);
    expect(afterAll.snapshot.updatedAt).toBe(2000);
    expect(afterAll.snapshot.chains).toEqual(["ethereum", "base", "arbitrum", "optimism", "polygon"]);
    expect(afterAll.snapshot.tokenFailedChains).toEqual(["ethereum", "base", "arbitrum", "optimism", "polygon"]);
    expect(afterAll.snapshot.partial).toBe(true);
  });

  it("on a chain read through fallbackTokens, drops a reverting token and marks the chain partial instead of treating it as zero", async () => {
    const { f, add } = seedWallet("Fallback");
    const added = await add();
    const walletId = typeof added === "string" ? added : added.id;
    f.signIn(null);

    const opUsdc = FALLBACK_TOKENS.optimism.USDC.toLowerCase();
    const opWbtc = FALLBACK_TOKENS.optimism.WBTC.toLowerCase();
    const fallbackGet = fake({
      "https://explorer.optimism.io/": new Error("HTTP 403"),
      "https://coins.llama.fi/": { coins: {
        "optimism:0x0000000000000000000000000000000000000000": { price: 2500, decimals: 18, symbol: "ETH" },
        [`optimism:${opUsdc}`]: { price: 1, decimals: 6, symbol: "USDC" },
        [`optimism:${opWbtc}`]: { price: 90_000, decimals: 8, symbol: "WBTC" },
      } },
      ...allOtherChainsEmpty,
    });

    // Tick 1: healthy fallback read ($2,500 ETH + $250 USDC = $2,750).
    const fbOk = await fetchPublicWallet(
      EVM, "evm", fallbackGet, 1000,
      rpc({ [opUsdc]: 250_000_000n }, { nativeWei: 10n ** 18n, decimals: { [opUsdc]: 6n } }),
    );
    expect(await f.call(saveSnapshot, { walletId, snapshot: fbOk })).toBe(true);
    expect(countedWalletCents(f.rows.get(walletId), "USD", null)).toEqual({ ownedCents: 275_000, owedCents: 0 });
    expect(f.rows.get(walletId).snapshot.tokenFallbackChains).toEqual(["optimism"]);
    expect(f.rows.get(walletId).snapshot.tokenFailedChains).toEqual([]);

    // Tick 2: USDC balanceOf reverts while ETH ($2,500) and WBTC ($14.96) succeed -> USDC dropped, Optimism marked in tokenFailedChains and partial.
    const fbReverted = await fetchPublicWallet(
      EVM, "evm", fallbackGet, 2000,
      rpc({ [opUsdc]: null, [opWbtc]: 16_626n }, { nativeWei: 10n ** 18n, decimals: { [opUsdc]: 6n, [opWbtc]: 8n } }),
    );
    expect(await f.call(saveSnapshot, { walletId, snapshot: fbReverted })).toBe(true);
    const saved = f.rows.get(walletId);
    expect(saved.snapshot.tokens.map((t: { symbol: string; valueUsd?: number }) => [t.symbol, t.valueUsd])).toEqual([
      ["ETH", 2500],
      ["WBTC", 14.96],
    ]);
    expect(saved.snapshot.updatedAt).toBe(2000);
    expect(saved.snapshot.tokenFallbackChains).toEqual(["optimism"]);
    expect(saved.snapshot.tokenFailedChains).toEqual(["optimism"]);
    expect(saved.snapshot.failedChains).toContain("optimism");
    expect(saved.snapshot.partial).toBe(true);
  });
});
