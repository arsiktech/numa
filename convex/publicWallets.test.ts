import { describe, expect, it } from "vitest";
import { MULTICALL } from "./lib/evm";
import { fetchPublicWallet, formatUnits, isAaveToken, type Call, type Get } from "./lib/publicWallets";

const BTC = "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh";
const EVM = "0x3304e22ddaa22bcdc5fca2269b418046ae7b566a";

const word = (n: bigint | number | string) => (typeof n === "string" ? n.replace(/^0x/, "").padStart(64, "0") : (BigInt(n) < 0n ? 2n ** 256n + BigInt(n) : BigInt(n)).toString(16).padStart(64, "0"));
const ret = (...xs: Array<bigint | number | string>) => "0x" + xs.map(word).join("");

/** A Multicall3 mock that answers each inner call with `answer`, matching aggregate3 ABI encoding. */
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

describe("formatUnits", () => {
  it("keeps every digit", () => {
    expect(formatUnits("1234500", 6)).toBe("1.2345");
    expect(formatUnits("5769549980403065014", 18)).toBe("5.769549980403065014");
    expect(formatUnits("100000000", 8)).toBe("1");
    expect(formatUnits("0", 18)).toBe("0");
  });
  it("rejects anything that isn't a whole number", () => {
    expect(() => formatUnits("1.5", 2)).toThrow();
    expect(() => formatUnits("-3", 2)).toThrow();
  });
});

describe("fetchPublicWallet", () => {
  it("reads a Bitcoin balance including unconfirmed coins, priced in USD", async () => {
    const s = await fetchPublicWallet(BTC, "bitcoin", fake({
      [`https://mempool.space/api/address/${BTC}`]: { chain_stats: { funded_txo_sum: 150_000_000, spent_txo_sum: 50_000_000 }, mempool_stats: { funded_txo_sum: 10_000_000, spent_txo_sum: 0 } },
      "https://mempool.space/api/v1/prices": { USD: 80_000 },
    }), 1000);
    expect(s.tokens).toEqual([expect.objectContaining({ symbol: "BTC", quantity: "1.1", priceUsd: 80_000, valueUsd: 88_000 })]);
    expect(s).toMatchObject({ provider: "public", totalValueUsd: 88_000, chains: ["bitcoin"], failedChains: [], partial: false, updatedAt: 1000 });
  });

  it("keeps a Bitcoin balance without a price as unknown, not zero", async () => {
    const s = await fetchPublicWallet(BTC, "bitcoin", fake({
      [`https://mempool.space/api/address/${BTC}`]: { chain_stats: { funded_txo_sum: 100_000_000, spent_txo_sum: 0 } },
      "https://mempool.space/api/v1/prices": new Error("down"),
    }), 1000);
    expect(s.tokens[0].valueUsd).toBeUndefined();
    expect(s.partial).toBe(true);
  });

  it("adds native coins and priced tokens per chain and lists chains it couldn't reach", async () => {
    const usdc = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
    const dust = "0x9999999999999999999999999999999999999999";
    const call: Call = async (rpc, to, data) => {
      if (rpc.includes("ethereum") && to === MULTICALL) {
        return multicallAnswer(data, (t, d) => {
          if (d.startsWith("0x70a08231")) return t === usdc ? ret(6_017_015_879n) : t === dust ? ret(1n) : ret(0n);
          if (d === "0x313ce567") return t === usdc ? ret(6n) : ret(18n);
          return null;
        });
      }
      if (rpc.includes("base") || rpc.includes("arbitrum") || rpc.includes("polygon")) throw new Error("rpc down");
      return "0x" + word(0n).repeat(6);
    };
    const s = await fetchPublicWallet(EVM, "evm", fake({
      [`https://eth.blockscout.com/api/v2/addresses/${EVM}/tokens`]: { items: [
        { value: "6017015879", token: { address_hash: usdc, symbol: "USDC", name: "USDC", decimals: "6", exchange_rate: "1", reputation: "ok" } },
        { value: "999", token: { address_hash: "0xspam", symbol: "FREE", name: "Claim now", decimals: "0", exchange_rate: null, reputation: "ok" } },
        { value: "5000000000000000000", token: { address_hash: "0xscam", symbol: "SCAM", decimals: "18", exchange_rate: "100", reputation: "scam" } },
        { value: "1", token: { address_hash: dust, symbol: "DUST", decimals: "18", exchange_rate: "0.5", reputation: "ok" } },
      ] },
      [`https://eth.blockscout.com/api/v2/addresses/${EVM}`]: { coin_balance: "2000000000000000000", exchange_rate: "2500" },
      [`https://explorer.optimism.io/api/v2/addresses/${EVM}/tokens`]: { items: [] },
      [`https://explorer.optimism.io/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "2500" },
      "https://api.fluid.instadapp.io/": { data: [] },
    }), 1000, call);
    expect(s.tokens.map((t) => [t.chain, t.symbol, t.quantity, t.valueUsd])).toEqual([
      ["ethereum", "ETH", "2", 5000],
      ["ethereum", "USDC", "6017.015879", 6017.02],
    ]);
    expect(s.chains).toEqual(["ethereum", "optimism"]);
    expect(s.failedChains).toEqual(["base", "arbitrum", "polygon"]);
    expect(s).toMatchObject({ totalValueUsd: 11017.02, partial: true });
  });

  it("asks Blockscout PRO by chain id when a public explorer turns it away, and only when a key is set", async () => {
    const usdc = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
    const routes = {
      [`https://base.blockscout.com/`]: new Error("HTTP 403"),
      [`https://api.blockscout.com/8453/api/v2/addresses/${EVM}/tokens`]: { items: [
        { value: "2500000000", token: { address_hash: usdc, symbol: "USDC", name: "USDC", decimals: "6", exchange_rate: "1", reputation: "ok" } },
      ] },
      [`https://api.blockscout.com/8453/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "2500" },
      "https://api.fluid.instadapp.io/": { data: [] },
    };
    const baseOnlyCall: Call = async (rpc, to, data) => {
      if (rpc.includes("base") && to === MULTICALL) return multicallAnswer(data, (t, d) => (t === usdc ? (d.startsWith("0x70a08231") ? ret(2_500_000_000n) : d === "0x313ce567" ? ret(6n) : null) : null));
      if (rpc.includes("base")) return "0x" + word(0n).repeat(6);
      throw new Error("rpc down");
    };
    const withKey = await fetchPublicWallet(EVM, "evm", fake(routes), 1000, baseOnlyCall, undefined, { blockscoutPro: true });
    expect(withKey.tokens.map((t) => [t.chain, t.symbol, t.valueUsd])).toEqual([["base", "USDC", 2500]]);
    expect(withKey.chains).toEqual(["base"]);
    const ethOnlyCall: Call = async (rpc) => {
      if (rpc.includes("ethereum")) return "0x" + word(0n).repeat(6);
      throw new Error("rpc down");
    };
    const without = await fetchPublicWallet(EVM, "evm", fake({ ...routes, [`https://eth.blockscout.com/api/v2/addresses/${EVM}/tokens`]: { items: [] }, [`https://eth.blockscout.com/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "2500" } }), 1000, ethOnlyCall);
    expect(without.chains).toEqual(["ethereum"]);
    expect(without.tokenFailedChains).toContain("base");
  });

  it("reads every priced token from Alchemy when the explorer refuses and the server has a free Alchemy key", async () => {
    const cbbtc = "0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf";
    const asked: unknown[] = [];
    const post = async (url: string, body: unknown) => {
      if (url.includes("morpho")) return { data: { ethereum: null, base: null, arbitrum: null, optimism: null, polygon: null }, errors: ["ethereum", "base", "arbitrum", "optimism", "polygon"].map((c) => ({ path: [c], status: "NOT_FOUND" })) };
      expect(url).toBe("https://api.g.alchemy.com/data/v1/free-key/assets/tokens/by-address");
      asked.push(body);
      return { data: { pageKey: null, tokens: [
        { tokenAddress: null, tokenBalance: "0x0de0b6b3a7640000", tokenMetadata: { symbol: null, decimals: null }, tokenPrices: [{ currency: "usd", value: "2400" }] },
        { tokenAddress: cbbtc, tokenBalance: "0x5f5e100", tokenMetadata: { symbol: "cbBTC", decimals: 8, name: "Coinbase Wrapped BTC" }, tokenPrices: [{ currency: "usd", value: "100000" }] },
        { tokenAddress: "0xSPAM", tokenBalance: "0x10", tokenMetadata: { symbol: "FREE", decimals: 0 }, tokenPrices: [] },
        { tokenAddress: "0xA", tokenBalance: "0x5f5e100", tokenMetadata: { symbol: "aBasUSDC", decimals: 6, name: "Aave Base USDC" }, tokenPrices: [{ currency: "usd", value: "1" }] },
      ] } };
    };
    const call: Call = async (_rpc, to, data) => {
      if (to === MULTICALL) return multicallAnswer(data, (t, d) => (t === cbbtc ? (d.startsWith("0x70a08231") ? ret(100_000_000n) : d === "0x313ce567" ? ret(8n) : null) : null));
      return "0x" + word(0n).repeat(6);
    };
    const get = fake({ [`https://eth.blockscout.com/api/v2/addresses/${EVM}/tokens`]: { items: [] }, [`https://eth.blockscout.com/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "2500" }, "https://api.fluid.instadapp.io/": { data: [] } });
    const s = await fetchPublicWallet(EVM, "evm", get, 1000, call, post, { alchemyKey: "free-key" });
    expect(s.tokens.filter((t) => t.chain === "base").map((t) => [t.symbol, t.quantity, t.valueUsd])).toEqual([["cbBTC", "1", 100_000], ["ETH", "1", 2400]]);
    expect(s.tokenFailedChains).toEqual([]);
    expect(s.tokenFallbackChains).toEqual([]);
    expect(asked).toContainEqual(expect.objectContaining({ addresses: [{ address: EVM, networks: ["base-mainnet"] }], withPrices: true }));
  });

  it("fails when no chain answers, so the last good snapshot stays", async () => {
    await expect(fetchPublicWallet(EVM, "evm", fake({}), 1000)).rejects.toThrow();
  });

  it("counts an Aave V3 position as what it holds less what it owes, and skips Aave's own tokens", async () => {
    const word = (n: bigint) => n.toString(16).padStart(64, "0");
    // 109,583.16 supplied, 36,422.29 borrowed, health factor 2.5.
    const account = "0x" + [10958316000000n, 3642229000000n, 0n, 0n, 0n, 2_500000000000000000n].map(word).join("");
    const calls: string[] = [];
    const call: Call = async (rpc, to, data) => {
      calls.push(`${rpc} ${to} ${data.slice(0, 10)}`);
      if (to === "0xA238Dd80C259a72e81d7e4664a9801593F98d1c5") return account;
      if (rpc.includes("polygon")) throw new Error("down");
      return "0x" + word(0n).repeat(6);
    };
    const s = await fetchPublicWallet(EVM, "evm", fake({
      [`https://eth.blockscout.com/api/v2/addresses/${EVM}/tokens`]: { items: [
        { value: "1000000000", token: { address_hash: "0xa", symbol: "aEthUSDC", name: "Aave Ethereum USDC", decimals: "6", exchange_rate: "1", reputation: "ok" } },
        { value: "1000000000", token: { address_hash: "0xd", symbol: "variableDebtEthUSDC", name: "Aave Ethereum Variable Debt USDC", decimals: "6", exchange_rate: "1", reputation: "ok" } },
      ] },
      [`https://eth.blockscout.com/api/v2/addresses/${EVM}`]: { coin_balance: "1000000000000000000", exchange_rate: "2500" },
      "https://api.fluid.instadapp.io/": { data: [] },
    }), 1000, call);
    expect(calls).toContain(`https://base-rpc.publicnode.com 0xA238Dd80C259a72e81d7e4664a9801593F98d1c5 0xbf92857c`);
    expect(s.tokens.map((t) => t.symbol)).toEqual(["ETH"]);
    expect(s.defiPositions).toEqual([expect.objectContaining({ chain: "base", protocol: "Aave V3", assetValueUsd: 109583.16, debtValueUsd: 36422.29, valueUsd: 73160.87, healthFactor: 2.5 })]);
    expect(s).toMatchObject({ tokenValueUsd: 2500, defiValueUsd: 109583.16, debtValueUsd: 36422.29, totalValueUsd: 75660.87, partial: true });
    // Base's explorer didn't answer but its Aave position did: Base still counts, with the gap named.
    expect(s.chains).toEqual(["ethereum", "base", "arbitrum", "optimism"]);
    expect(s.tokenFailedChains).toEqual(["base", "arbitrum", "optimism", "polygon"]);
    expect(s.defiFailedChains).toEqual(["polygon"]);
    expect(s.failedChains).toEqual(["base", "arbitrum", "optimism", "polygon"]);
  });

  it("recognises Aave deposit and loan tokens, and nothing else", () => {
    expect(isAaveToken("aBasUSDC", "Aave Base USDC")).toBe(true);
    expect(isAaveToken("variableDebtBasUSDC", "Aave Base Variable Debt USDC")).toBe(true);
    expect(isAaveToken("aArbWETH", "")).toBe(true);
    expect(isAaveToken("AAVE", "Aave Token")).toBe(false);
    expect(isAaveToken("axlUSDC", "Axelar Wrapped USDC")).toBe(false);
  });
});

describe("fetchPublicWallet with lending and pools", () => {
  const COMET = "0xb125e6687d4313864e53df431d5425969c15eb2f", USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
  const call: Call = async (_rpc, to, data) => {
    if (to === MULTICALL) return multicallAnswer(data, (t, d) => (t.toLowerCase() === COMET ? (d.startsWith("0x70a08231") ? ret(1_000_000_000n) : d === "0x313ce567" ? ret(6n) : null) : ret(0n)));
    if (to.toLowerCase() !== COMET) return "0x" + word(0n).repeat(6);
    const sel = data.slice(0, 10);
    if (sel === "0xdc4abafd") return "0x" + [5n, 0n, 0n, 0n, 0n].map(word).join("");
    if (sel === "0xc55dae63") return "0x" + word(USDC);
    return "0x" + word(1_000_000_000n); // 1,000 USDC supplied.
  };
  const explorer = {
    [`https://base.blockscout.com/api/v2/addresses/${EVM}/tokens`]: { items: [
      { value: "1000000000", token: { address_hash: COMET, symbol: "cUSDCv3", name: "Compound USDC", decimals: "6", exchange_rate: "1", reputation: "ok" } },
    ] },
    [`https://base.blockscout.com/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "2500" },
  };

  it("counts Compound and Morpho once each, as positions, not again as wallet tokens", async () => {
    const s = await fetchPublicWallet(EVM, "evm", fake({ ...explorer, "https://api.fluid.instadapp.io/": { data: [] }, "https://coins.llama.fi/": { coins: { [`base:${USDC}`]: { price: 1, decimals: 6, symbol: "USDC" } } } }), 1000, call, async () => ({
      data: { ethereum: null, base: { marketPositions: [], vaultPositions: [{ vault: { name: "Spark USDC Vault", address: "0x7bfa", asset: { symbol: "USDC" } }, state: { assetsUsd: 250 } }] }, arbitrum: null, optimism: null, polygon: null },
      errors: ["ethereum", "arbitrum", "optimism", "polygon"].map((c) => ({ path: [c], status: "NOT_FOUND" })),
    }));
    expect(s.tokens).toEqual([]);
    expect(s.defiPositions.map((p) => [p.protocol, p.assetValueUsd])).toEqual([["Compound V3", 1000], ["Morpho", 250]]);
    expect(s.defiFailedChains).toEqual([]);
    expect(s.totalValueUsd).toBe(1250);
  });

  it("names the chains whose positions couldn't be priced or read, and still counts the rest", async () => {
    const s = await fetchPublicWallet(EVM, "evm", fake({ ...explorer, "https://coins.llama.fi/": new Error("down") }), 1000, call, async () => { throw new Error("down"); });
    expect(s.defiPositions).toEqual([]);
    expect(s.defiFailedChains).toEqual(["ethereum", "base", "arbitrum", "optimism", "polygon"]);
    expect(s.tokens.map((t) => t.symbol)).toEqual(["cUSDCv3"]);
    expect(s.partial).toBe(true);
  });
});

describe("on-chain verification of ERC-20 token balances", () => {
  const STALE = "0x1111111111111111111111111111111111111111";
  const LIVE = "0x2222222222222222222222222222222222222222";
  const PARTIAL = "0x3333333333333333333333333333333333333333";
  const REVERTING = "0x4444444444444444444444444444444444444444";
  const HOLDER_ARG = word(EVM);
  const ZERO6 = "0x" + word(0n).repeat(6);

  function chainRpc(
    balances: Record<string, bigint | null>,
    opts: { failRpc?: boolean; asked?: Array<{ rpc: string; to: string; holder: string }>; decimals?: Record<string, bigint | null> } = {},
  ): Call {
    return async (rpc, to, data) => {
      if (to === MULTICALL && rpc.includes("optimism")) {
        if (opts.failRpc) throw new Error("rpc down");
        return multicallAnswer(data, (target, calldata) => {
          const sel = calldata.slice(0, 10);
          const addr = target.toLowerCase();
          if (sel === "0x70a08231") {
            opts.asked?.push({ rpc, to: addr, holder: calldata.slice(10) });
            const bal = balances[addr];
            return bal === null || bal === undefined ? null : ret(bal);
          }
          if (sel === "0x313ce567") {
            const dec = opts.decimals?.[addr];
            return dec === null || dec === undefined ? null : ret(dec);
          }
          return null;
        });
      }
      return ZERO6;
    };
  }

  it("drops a stale 2.000321 explorer balance when on-chain balanceOf returns dust and corrects partial staleness", async () => {
    const asked: Array<{ rpc: string; to: string; holder: string }> = [];
    const get = fake({
      [`https://explorer.optimism.io/api/v2/addresses/${EVM}/tokens`]: { items: [
        { value: "2000320999999999488", token: { address_hash: STALE, symbol: "WEETH", name: "Wrapped eETH", decimals: "18", exchange_rate: "1811.41", reputation: "ok" } },
        { value: "16626", token: { address_hash: LIVE, symbol: "WBTC", name: "Wrapped BTC", decimals: "8", exchange_rate: "90000", reputation: "ok" } },
        { value: "500000000", token: { address_hash: PARTIAL, symbol: "USDC", name: "USD Coin", decimals: "6", exchange_rate: "1", reputation: "ok" } },
        // Duplicate contract entry from a noisy indexer must only be counted once.
        { value: "16626", token: { address_hash: LIVE.toUpperCase().replace("0X", "0x"), symbol: "WBTC", name: "Wrapped BTC", decimals: "8", exchange_rate: "90000", reputation: "ok" } },
      ] },
      [`https://explorer.optimism.io/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "2500" },
      "https://api.fluid.instadapp.io/": { data: [] },
    });
    const call = chainRpc(
      { [STALE]: 0x6f3f9ab5afn, [LIVE]: 16_626n, [PARTIAL]: 200_000_000n },
      { asked, decimals: { [STALE]: 18n, [LIVE]: 8n, [PARTIAL]: 6n } },
    );
    const s = await fetchPublicWallet(EVM, "evm", get, 1000, call);
    expect(asked).toEqual([
      { rpc: "https://optimism-rpc.publicnode.com", to: STALE, holder: HOLDER_ARG },
      { rpc: "https://optimism-rpc.publicnode.com", to: LIVE, holder: HOLDER_ARG },
      { rpc: "https://optimism-rpc.publicnode.com", to: PARTIAL, holder: HOLDER_ARG },
    ]);
    expect(s.tokens.map((t) => [t.chain, t.tokenAddress, t.symbol, t.quantity, t.valueUsd])).toEqual([
      ["optimism", PARTIAL, "USDC", "200", 200],
      ["optimism", LIVE, "WBTC", "0.00016626", 14.96],
    ]);
    expect(s.tokenValueUsd).toBe(214.96);
    expect(s.totalValueUsd).toBe(214.96);
    expect(s.tokenFailedChains).not.toContain("optimism");
    expect(s.tokenFallbackChains).not.toContain("optimism");
  });

  it("drops a stale 2.000321 Alchemy balance when explorer fails and on-chain balanceOf returns dust", async () => {
    const get = fake({
      "https://explorer.optimism.io/": new Error("HTTP 403"),
      "https://api.fluid.instadapp.io/": { data: [] },
    });
    const post = async (url: string, body: unknown) => {
      if (url.includes("morpho")) return { data: { ethereum: null, base: null, arbitrum: null, optimism: null, polygon: null }, errors: ["ethereum", "base", "arbitrum", "optimism", "polygon"].map((c) => ({ path: [c], status: "NOT_FOUND" })) };
      const net = (body as { addresses: Array<{ networks: string[] }> }).addresses[0].networks[0];
      if (net !== "opt-mainnet") return { data: { pageKey: null, tokens: [] } };
      return { data: { pageKey: null, tokens: [
        { tokenAddress: STALE, tokenBalance: "0x1bc29159f1c10e00", tokenMetadata: { symbol: "WEETH", decimals: 18, name: "Wrapped eETH" }, tokenPrices: [{ currency: "usd", value: "1811.41" }] },
        { tokenAddress: LIVE, tokenBalance: "0x40f2", tokenMetadata: { symbol: "WBTC", decimals: 8, name: "Wrapped BTC" }, tokenPrices: [{ currency: "usd", value: "90000" }] },
      ] } };
    };
    const call = chainRpc({ [STALE]: 0x6f3f9ab5afn, [LIVE]: 16_626n }, { decimals: { [STALE]: 18n, [LIVE]: 8n } });
    const s = await fetchPublicWallet(EVM, "evm", get, 1000, call, post, { alchemyKey: "free-key" });
    expect(s.tokens.map((t) => [t.chain, t.tokenAddress, t.symbol, t.quantity, t.valueUsd])).toEqual([
      ["optimism", LIVE, "WBTC", "0.00016626", 14.96],
    ]);
    expect(s.tokenValueUsd).toBe(14.96);
    expect(s.tokenFailedChains).toEqual([]);
    expect(s.tokenFallbackChains).toEqual([]);
    expect(s.partial).toBe(false);
  });

  it("refuses to count unverified indexer balances when RPC fails, drops reverting tokens, and recovers once RPC answers", async () => {
    const get = fake({
      [`https://eth.blockscout.com/api/v2/addresses/${EVM}/tokens`]: { items: [] },
      [`https://eth.blockscout.com/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "2500" },
      [`https://explorer.optimism.io/api/v2/addresses/${EVM}/tokens`]: { items: [
        { value: "2000320999999999488", token: { address_hash: STALE, symbol: "WEETH", name: "Wrapped eETH", decimals: "18", exchange_rate: "1811.41", reputation: "ok" } },
        { value: "16626", token: { address_hash: LIVE, symbol: "WBTC", name: "Wrapped BTC", decimals: "8", exchange_rate: "90000", reputation: "ok" } },
        { value: "1000000000000000000", token: { address_hash: REVERTING, symbol: "BROKEN", name: "Reverting Token", decimals: "18", exchange_rate: "50", reputation: "ok" } },
      ] },
      [`https://explorer.optimism.io/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "2500" },
      "https://api.fluid.instadapp.io/": { data: [] },
    });
    const down = await fetchPublicWallet(EVM, "evm", get, 1000, chainRpc({}, { failRpc: true }));
    expect(down.tokens).toEqual([]);
    expect(down.tokenValueUsd).toBe(0);
    expect(down.tokenFailedChains).toContain("optimism");
    expect(down.failedChains).toContain("optimism");
    expect(down.partial).toBe(true);

    const recovered = await fetchPublicWallet(
      EVM,
      "evm",
      get,
      2000,
      chainRpc({ [STALE]: 0x6f3f9ab5afn, [LIVE]: 16_626n, [REVERTING]: null }, { decimals: { [STALE]: 18n, [LIVE]: 8n, [REVERTING]: 18n } }),
    );
    expect(recovered.tokens.map((t) => [t.chain, t.tokenAddress, t.symbol, t.quantity, t.valueUsd])).toEqual([
      ["optimism", LIVE, "WBTC", "0.00016626", 14.96],
    ]);
    expect(recovered.tokenValueUsd).toBe(14.96);
    expect(recovered.tokenFailedChains).toContain("optimism");
    expect(recovered.partial).toBe(true);
  });

  it("uses on-chain decimals() regardless of wrong or missing explorer/Alchemy decimals, refuses invalid decimals(), and flags conflicting duplicates", async () => {
    const WRONG_DEC = "0x5555555555555555555555555555555555555555";
    const MISSING_DEC = "0x6666666666666666666666666666666666666666";
    const BAD_CHAIN_DEC = "0x7777777777777777777777777777777777777777";
    const CONFLICT = "0x8888888888888888888888888888888888888888";
    const baseRoutes = {
      [`https://eth.blockscout.com/api/v2/addresses/${EVM}/tokens`]: { items: [] },
      [`https://eth.blockscout.com/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "2500" },
      [`https://base.blockscout.com/api/v2/addresses/${EVM}/tokens`]: { items: [] },
      [`https://base.blockscout.com/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "2500" },
      [`https://arbitrum.blockscout.com/api/v2/addresses/${EVM}/tokens`]: { items: [] },
      [`https://arbitrum.blockscout.com/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "2500" },
      [`https://polygon.blockscout.com/api/v2/addresses/${EVM}/tokens`]: { items: [] },
      [`https://polygon.blockscout.com/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "2500" },
      [`https://explorer.optimism.io/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "2500" },
      "https://api.fluid.instadapp.io/": { data: [] },
    };

    // Explorer reporting 18 decimals for a 6-decimal $250 USDC (would look like dust pre-RPC) and missing decimals (null) are both resolved via on-chain decimals().
    const decSnap = await fetchPublicWallet(
      EVM,
      "evm",
      fake({
        [`https://explorer.optimism.io/api/v2/addresses/${EVM}/tokens`]: { items: [
          { value: "250000000", token: { address_hash: WRONG_DEC, symbol: "USDC", name: "USD Coin", decimals: "18", exchange_rate: "1", reputation: "ok" } },
          { value: "250000000", token: { address_hash: MISSING_DEC, symbol: "USDT", name: "Tether USD", decimals: null, exchange_rate: "1", reputation: "ok" } },
        ] },
        ...baseRoutes,
      }),
      1000,
      chainRpc(
        { [WRONG_DEC]: 250_000_000n, [MISSING_DEC]: 250_000_000n },
        { decimals: { [WRONG_DEC]: 6n, [MISSING_DEC]: 6n } },
      ),
    );
    expect(decSnap.tokens.map((t) => [t.tokenAddress, t.symbol, t.quantity, t.valueUsd])).toEqual([
      [WRONG_DEC, "USDC", "250", 250],
      [MISSING_DEC, "USDT", "250", 250],
    ]);
    expect(decSnap.tokenValueUsd).toBe(500);
    expect(decSnap.tokenFailedChains).toEqual([]);
    expect(decSnap.partial).toBe(false);

    // Alchemy omitting tokenMetadata.decimals still resolves via on-chain decimals().
    const alchemyMissingDec = await fetchPublicWallet(
      EVM,
      "evm",
      fake({ "https://explorer.optimism.io/": new Error("HTTP 403"), ...baseRoutes }),
      1000,
      chainRpc({ [MISSING_DEC]: 250_000_000n }, { decimals: { [MISSING_DEC]: 6n } }),
      async (url, body) => {
        if (url.includes("morpho")) return { data: { ethereum: null, base: null, arbitrum: null, optimism: null, polygon: null }, errors: ["ethereum", "base", "arbitrum", "optimism", "polygon"].map((c) => ({ path: [c], status: "NOT_FOUND" })) };
        const net = (body as { addresses: Array<{ networks: string[] }> }).addresses[0].networks[0];
        if (net !== "opt-mainnet") return { data: { pageKey: null, tokens: [] } };
        return { data: { pageKey: null, tokens: [
          { tokenAddress: MISSING_DEC, tokenBalance: "0xee6b280", tokenMetadata: { symbol: "USDC", decimals: null, name: "USD Coin" }, tokenPrices: [{ currency: "usd", value: "1" }] },
        ] } };
      },
      { alchemyKey: "free-key" },
    );
    expect(alchemyMissingDec.tokens.map((t) => [t.tokenAddress, t.symbol, t.quantity, t.valueUsd])).toEqual([
      [MISSING_DEC, "USDC", "250", 250],
    ]);
    expect(alchemyMissingDec.partial).toBe(false);

    // Invalid (256) or unreadable (null) on-chain decimals() must NOT fall back to explorer decimals; drops token and marks chain failed/partial.
    const invalidDecSnap = await fetchPublicWallet(
      EVM,
      "evm",
      fake({
        [`https://explorer.optimism.io/api/v2/addresses/${EVM}/tokens`]: { items: [
          { value: "250000000", token: { address_hash: BAD_CHAIN_DEC, symbol: "ODD", name: "Invalid Decimals", decimals: "5", exchange_rate: "1", reputation: "ok" } },
        ] },
        ...baseRoutes,
      }),
      1000,
      chainRpc({ [BAD_CHAIN_DEC]: 250_000_000n }, { decimals: { [BAD_CHAIN_DEC]: 256n } }),
    );
    expect(invalidDecSnap.tokens).toEqual([]);
    expect(invalidDecSnap.tokenFailedChains).toContain("optimism");
    expect(invalidDecSnap.partial).toBe(true);

    const unreadableDecSnap = await fetchPublicWallet(
      EVM,
      "evm",
      fake({
        [`https://explorer.optimism.io/api/v2/addresses/${EVM}/tokens`]: { items: [
          { value: "250000000", token: { address_hash: BAD_CHAIN_DEC, symbol: "NODEC", name: "No Decimals", decimals: "6", exchange_rate: "1", reputation: "ok" } },
        ] },
        ...baseRoutes,
      }),
      1000,
      chainRpc({ [BAD_CHAIN_DEC]: 250_000_000n }, { decimals: { [BAD_CHAIN_DEC]: null } }),
    );
    expect(unreadableDecSnap.tokens).toEqual([]);
    expect(unreadableDecSnap.tokenFailedChains).toContain("optimism");
    expect(unreadableDecSnap.partial).toBe(true);

    // Malformed contract address, reverting balanceOf, or conflicting duplicate prices drop the row and mark chain failed/partial.
    const malformedSnap = await fetchPublicWallet(
      EVM,
      "evm",
      fake({
        [`https://explorer.optimism.io/api/v2/addresses/${EVM}/tokens`]: { items: [
          { value: "16626", token: { address_hash: LIVE, symbol: "WBTC", name: "Wrapped BTC", decimals: "8", exchange_rate: "90000", reputation: "ok" } },
          { value: "250000000", token: { address_hash: "not-a-contract", symbol: "ODD", name: "Malformed Row", decimals: "6", exchange_rate: "1", reputation: "ok" } },
        ] },
        ...baseRoutes,
      }),
      1000,
      chainRpc({ [LIVE]: 16_626n }, { decimals: { [LIVE]: 8n } }),
    );
    expect(malformedSnap.tokens.map((t) => t.symbol)).toEqual(["WBTC"]);
    expect(malformedSnap.tokenFailedChains).toContain("optimism");
    expect(malformedSnap.partial).toBe(true);

    const revertingSnap = await fetchPublicWallet(
      EVM,
      "evm",
      fake({
        [`https://explorer.optimism.io/api/v2/addresses/${EVM}/tokens`]: { items: [
          { value: "16626", token: { address_hash: LIVE, symbol: "WBTC", name: "Wrapped BTC", decimals: "8", exchange_rate: "90000", reputation: "ok" } },
          { value: "1000000000000000000", token: { address_hash: REVERTING, symbol: "BROKEN", name: "Reverting Token", decimals: "18", exchange_rate: "50", reputation: "ok" } },
        ] },
        ...baseRoutes,
      }),
      1000,
      chainRpc({ [LIVE]: 16_626n, [REVERTING]: null }, { decimals: { [LIVE]: 8n, [REVERTING]: 18n } }),
    );
    expect(revertingSnap.tokens.map((t) => t.symbol)).toEqual(["WBTC"]);
    expect(revertingSnap.tokenFailedChains).toContain("optimism");
    expect(revertingSnap.partial).toBe(true);

    const conflictSnap = await fetchPublicWallet(
      EVM,
      "evm",
      fake({
        [`https://explorer.optimism.io/api/v2/addresses/${EVM}/tokens`]: { items: [
          { value: "250000000", token: { address_hash: CONFLICT, symbol: "DUP", name: "Duplicate High", decimals: "6", exchange_rate: "10", reputation: "ok" } },
          { value: "250000000", token: { address_hash: CONFLICT, symbol: "DUP", name: "Duplicate Low", decimals: "6", exchange_rate: "1", reputation: "ok" } },
        ] },
        ...baseRoutes,
      }),
      1000,
      chainRpc({ [CONFLICT]: 250_000_000n }, { decimals: { [CONFLICT]: 6n } }),
    );
    expect(conflictSnap.tokens).toEqual([]);
    expect(conflictSnap.tokenFailedChains).toContain("optimism");
    expect(conflictSnap.partial).toBe(true);

    // Equal-price duplicates with conflicting symbols/names and Alchemy rows with an absent contract address also fail cleanly.
    const labelConflictSnap = await fetchPublicWallet(
      EVM,
      "evm",
      fake({
        [`https://explorer.optimism.io/api/v2/addresses/${EVM}/tokens`]: { items: [
          { value: "250000000", token: { address_hash: CONFLICT, symbol: "USDC", name: "USD Coin", decimals: "6", exchange_rate: "1", reputation: "ok" } },
          { value: "250000000", token: { address_hash: CONFLICT, symbol: "WEETH", name: "Wrapped eETH", decimals: "6", exchange_rate: "1", reputation: "ok" } },
        ] },
        ...baseRoutes,
      }),
      1000,
      chainRpc({ [CONFLICT]: 250_000_000n }, { decimals: { [CONFLICT]: 6n } }),
    );
    expect(labelConflictSnap.tokens).toEqual([]);
    expect(labelConflictSnap.tokenFailedChains).toContain("optimism");
    expect(labelConflictSnap.partial).toBe(true);

    const alchemyNoAddr = await fetchPublicWallet(
      EVM,
      "evm",
      fake({ "https://explorer.optimism.io/": new Error("HTTP 403"), ...baseRoutes }),
      1000,
      chainRpc({}, {}),
      async (url, body) => {
        if (url.includes("morpho")) return { data: { ethereum: null, base: null, arbitrum: null, optimism: null, polygon: null }, errors: ["ethereum", "base", "arbitrum", "optimism", "polygon"].map((c) => ({ path: [c], status: "NOT_FOUND" })) };
        const net = (body as { addresses: Array<{ networks: string[] }> }).addresses[0].networks[0];
        if (net !== "opt-mainnet") return { data: { pageKey: null, tokens: [] } };
        return { data: { pageKey: null, tokens: [
          { tokenAddress: null, tokenBalance: "0xee6b280", tokenMetadata: { symbol: "USDC", decimals: 6, name: "USD Coin" }, tokenPrices: [{ currency: "usd", value: "1" }] },
        ] } };
      },
      { alchemyKey: "free-key" },
    );
    expect(alchemyNoAddr.tokens).toEqual([]);
    expect(alchemyNoAddr.tokenFailedChains).toContain("optimism");
    expect(alchemyNoAddr.partial).toBe(true);
  });

  it("keeps fresh native ETH even when every EVM chain's RPC fails at once", async () => {
    const erc20 = { items: [{ value: "2000320999999999488", token: { address_hash: STALE, symbol: "WEETH", name: "Wrapped eETH", decimals: "18", exchange_rate: "1811.41", reputation: "ok" } }] };
    const get = fake({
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
    const allRpcDown: Call = async () => { throw new Error("all rpcs down"); };
    const s = await fetchPublicWallet(EVM, "evm", get, 1000, allRpcDown);
    expect(s.tokens.map((t) => [t.chain, t.symbol, t.valueUsd])).toEqual([["optimism", "ETH", 2500]]);
    expect(s.tokenValueUsd).toBe(2500);
    expect(s.totalValueUsd).toBe(2500);
    expect(s.chains).toEqual(["ethereum", "base", "arbitrum", "optimism", "polygon"]);
    expect(s.tokenFailedChains).toEqual(["ethereum", "base", "arbitrum", "optimism", "polygon"]);
    expect(s.defiFailedChains).toEqual(["ethereum", "base", "arbitrum", "optimism", "polygon"]);
    expect(s.failedChains).toEqual(["ethereum", "base", "arbitrum", "optimism", "polygon"]);
    expect(s.partial).toBe(true);
  });

  it("keeps native ETH when explorer /tokens returns 503 with RPC down, when Alchemy page 2 fails, when >30 ERC-20s exceed the cap, or when native is unpriced", async () => {
    const emptyOthers = {
      [`https://eth.blockscout.com/api/v2/addresses/${EVM}/tokens`]: { items: [] },
      [`https://eth.blockscout.com/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "2500" },
      [`https://base.blockscout.com/api/v2/addresses/${EVM}/tokens`]: { items: [] },
      [`https://base.blockscout.com/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "2500" },
      [`https://arbitrum.blockscout.com/api/v2/addresses/${EVM}/tokens`]: { items: [] },
      [`https://arbitrum.blockscout.com/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "2500" },
      [`https://polygon.blockscout.com/api/v2/addresses/${EVM}/tokens`]: { items: [] },
      [`https://polygon.blockscout.com/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "1" },
      "https://api.fluid.instadapp.io/": { data: [] },
    };

    // 1. Blockscout /addresses succeeds with $2,500 ETH, /tokens returns 503, and Optimism RPC is down -> keep $2,500 ETH and mark Optimism failed.
    const splitExplorer = await fetchPublicWallet(
      EVM,
      "evm",
      fake({
        [`https://explorer.optimism.io/api/v2/addresses/${EVM}/tokens`]: new Error("HTTP 503"),
        [`https://explorer.optimism.io/api/v2/addresses/${EVM}`]: { coin_balance: "1000000000000000000", exchange_rate: "2500" },
        ...emptyOthers,
      }),
      1000,
      async (rpc) => {
        if (rpc.includes("optimism")) throw new Error("rpc down");
        return ZERO6;
      },
    );
    expect(splitExplorer.tokens.map((t) => [t.chain, t.symbol, t.valueUsd])).toEqual([["optimism", "ETH", 2500]]);
    expect(splitExplorer.chains).toContain("optimism");
    expect(splitExplorer.tokenFailedChains).toContain("optimism");
    expect(splitExplorer.partial).toBe(true);

    // 2. Alchemy page 1 returns native ETH + verified token and page 2 fails -> keep page 1 native ETH and mark Optimism failed.
    const alcPage2Fail = await fetchPublicWallet(
      EVM,
      "evm",
      fake({ "https://explorer.optimism.io/": new Error("HTTP 403"), ...emptyOthers }),
      1000,
      chainRpc({ [LIVE]: 16_626n }, { decimals: { [LIVE]: 8n } }),
      async (url, body) => {
        if (url.includes("morpho")) return { data: { ethereum: null, base: null, arbitrum: null, optimism: null, polygon: null }, errors: ["ethereum", "base", "arbitrum", "optimism", "polygon"].map((c) => ({ path: [c], status: "NOT_FOUND" })) };
        const req = body as { addresses: Array<{ networks: string[] }>; pageKey?: string };
        if (req.addresses[0].networks[0] !== "opt-mainnet") return { data: { pageKey: null, tokens: [] } };
        if (req.pageKey) throw new Error("HTTP 500");
        return { data: { pageKey: "page-2", tokens: [
          { tokenAddress: null, tokenBalance: "0x0de0b6b3a7640000", tokenMetadata: { symbol: null, decimals: null }, tokenPrices: [{ currency: "usd", value: "2500" }] },
          { tokenAddress: LIVE, tokenBalance: "0x40f2", tokenMetadata: { symbol: "WBTC", decimals: 8, name: "Wrapped BTC" }, tokenPrices: [{ currency: "usd", value: "90000" }] },
        ] } };
      },
      { alchemyKey: "free-key" },
    );
    expect(alcPage2Fail.tokens.map((t) => [t.symbol, t.valueUsd])).toEqual([["ETH", 2500], ["WBTC", 14.96]]);
    expect(alcPage2Fail.tokenFailedChains).toContain("optimism");
    expect(alcPage2Fail.partial).toBe(true);

    // 3. Alchemy with 32 higher-value ERC-20s ($10,000 each) + native ETH ($2,500) -> native ETH is NOT evicted by the 30-token cap.
    const manyContracts = Array.from({ length: 32 }, (_, i) => `0x${(i + 0x100).toString(16).padStart(40, "0")}`);
    const manyBalances = Object.fromEntries(manyContracts.map((a) => [a, 10_000_000_000n]));
    const manyDecimals = Object.fromEntries(manyContracts.map((a) => [a, 6n]));
    const alcMany = await fetchPublicWallet(
      EVM,
      "evm",
      fake({ "https://explorer.optimism.io/": new Error("HTTP 403"), ...emptyOthers }),
      1000,
      chainRpc(manyBalances, { decimals: manyDecimals }),
      async (url, body) => {
        if (url.includes("morpho")) return { data: { ethereum: null, base: null, arbitrum: null, optimism: null, polygon: null }, errors: ["ethereum", "base", "arbitrum", "optimism", "polygon"].map((c) => ({ path: [c], status: "NOT_FOUND" })) };
        const req = body as { addresses: Array<{ networks: string[] }> };
        if (req.addresses[0].networks[0] !== "opt-mainnet") return { data: { pageKey: null, tokens: [] } };
        return { data: { pageKey: null, tokens: [
          { tokenAddress: null, tokenBalance: "0x0de0b6b3a7640000", tokenMetadata: { symbol: null, decimals: null }, tokenPrices: [{ currency: "usd", value: "2500" }] },
          ...manyContracts.map((addr, idx) => ({
            tokenAddress: addr, tokenBalance: "0x2540be400", tokenMetadata: { symbol: `T${idx}`, decimals: 6, name: `Token ${idx}` }, tokenPrices: [{ currency: "usd", value: "1" }],
          })),
        ] } };
      },
      { alchemyKey: "free-key" },
    );
    expect(alcMany.tokens.filter((t) => t.chain === "optimism")).toHaveLength(31);
    expect(alcMany.tokens).toContainEqual(expect.objectContaining({ id: "optimism:native", symbol: "ETH", valueUsd: 2500 }));
    expect(alcMany.partial).toBe(false);

    // 4. Unpriced native ETH on Alchemy is kept (never silently dropped) and marks wallet partial.
    const alcUnpricedNative = await fetchPublicWallet(
      EVM,
      "evm",
      fake({ "https://explorer.optimism.io/": new Error("HTTP 403"), ...emptyOthers }),
      1000,
      chainRpc({}, {}),
      async (url, body) => {
        if (url.includes("morpho")) return { data: { ethereum: null, base: null, arbitrum: null, optimism: null, polygon: null }, errors: ["ethereum", "base", "arbitrum", "optimism", "polygon"].map((c) => ({ path: [c], status: "NOT_FOUND" })) };
        const req = body as { addresses: Array<{ networks: string[] }> };
        if (req.addresses[0].networks[0] !== "opt-mainnet") return { data: { pageKey: null, tokens: [] } };
        return { data: { pageKey: null, tokens: [
          { tokenAddress: null, tokenBalance: "0x0de0b6b3a7640000", tokenMetadata: { symbol: null, decimals: null }, tokenPrices: [] },
        ] } };
      },
      { alchemyKey: "free-key" },
    );
    expect(alcUnpricedNative.tokens).toEqual([expect.objectContaining({ id: "optimism:native", symbol: "ETH", quantity: "1" })]);
    expect(alcUnpricedNative.tokens[0].valueUsd).toBeUndefined();
    expect(alcUnpricedNative.partial).toBe(true);
  });

  it("flags cross-reputation duplicate conflicts, malformed explorer payloads/rows, zero-balance unreadable decimals(), and fails closed without RPC", async () => {
    const CONFLICT = "0x8888888888888888888888888888888888888888";
    const emptyOthers = {
      [`https://eth.blockscout.com/api/v2/addresses/${EVM}/tokens`]: { items: [] },
      [`https://eth.blockscout.com/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "2500" },
      [`https://base.blockscout.com/api/v2/addresses/${EVM}/tokens`]: { items: [] },
      [`https://base.blockscout.com/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "2500" },
      [`https://arbitrum.blockscout.com/api/v2/addresses/${EVM}/tokens`]: { items: [] },
      [`https://arbitrum.blockscout.com/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "2500" },
      [`https://polygon.blockscout.com/api/v2/addresses/${EVM}/tokens`]: { items: [] },
      [`https://polygon.blockscout.com/api/v2/addresses/${EVM}`]: { coin_balance: "0", exchange_rate: "1" },
      [`https://explorer.optimism.io/api/v2/addresses/${EVM}`]: { coin_balance: "1000000000000000000", exchange_rate: "2500" },
      "https://api.fluid.instadapp.io/": { data: [] },
    };

    // 1. Conflicting duplicate rows across reputation levels ("ok" vs null) drop the token and flag partial in either input order.
    for (const items of [
      [
        { value: "250000000", token: { address_hash: CONFLICT, symbol: "USDC", name: "USD Coin", decimals: "6", exchange_rate: "1", reputation: "ok" } },
        { value: "250000000", token: { address_hash: CONFLICT, symbol: "USDC", name: "Spoofed Coin", decimals: "6", exchange_rate: "10", reputation: null } },
      ],
      [
        { value: "250000000", token: { address_hash: CONFLICT, symbol: "USDC", name: "Spoofed Coin", decimals: "6", exchange_rate: "10", reputation: null } },
        { value: "250000000", token: { address_hash: CONFLICT, symbol: "USDC", name: "USD Coin", decimals: "6", exchange_rate: "1", reputation: "ok" } },
      ],
    ]) {
      const snap = await fetchPublicWallet(
        EVM, "evm",
        fake({ [`https://explorer.optimism.io/api/v2/addresses/${EVM}/tokens`]: { items }, ...emptyOthers }),
        1000,
        chainRpc({ [CONFLICT]: 250_000_000n }, { decimals: { [CONFLICT]: 6n } }),
      );
      expect(snap.tokens.map((t) => [t.symbol, t.valueUsd])).toEqual([["ETH", 2500]]);
      expect(snap.tokenFailedChains).toContain("optimism");
      expect(snap.partial).toBe(true);
    }

    // 2. Zero-balance token whose on-chain decimals() reverts still flags the chain partial.
    const zeroBadDec = await fetchPublicWallet(
      EVM, "evm",
      fake({
        [`https://explorer.optimism.io/api/v2/addresses/${EVM}/tokens`]: { items: [
          { value: "250000000", token: { address_hash: STALE, symbol: "WEETH", name: "Wrapped eETH", decimals: "18", exchange_rate: "1811.41", reputation: "ok" } },
        ] },
        ...emptyOthers,
      }),
      1000,
      chainRpc({ [STALE]: 0n }, { decimals: { [STALE]: null } }),
    );
    expect(zeroBadDec.tokens.map((t) => [t.symbol, t.valueUsd])).toEqual([["ETH", 2500]]);
    expect(zeroBadDec.tokenFailedChains).toContain("optimism");
    expect(zeroBadDec.partial).toBe(true);

    // 3. Non-array token list and priced malformed row (missing both address and symbol) keep native ETH and flag partial.
    const nonArrayPage = await fetchPublicWallet(
      EVM, "evm",
      fake({ [`https://explorer.optimism.io/api/v2/addresses/${EVM}/tokens`]: { items: "not-an-array" }, ...emptyOthers }),
      1000,
      chainRpc({}, {}),
    );
    expect(nonArrayPage.tokens.map((t) => [t.symbol, t.valueUsd])).toEqual([["ETH", 2500]]);
    expect(nonArrayPage.tokenFailedChains).toContain("optimism");
    expect(nonArrayPage.partial).toBe(true);

    const malformedRow = await fetchPublicWallet(
      EVM, "evm",
      fake({
        [`https://explorer.optimism.io/api/v2/addresses/${EVM}/tokens`]: { items: [
          { value: "250000000", token: { exchange_rate: "1", reputation: "ok" } },
        ] },
        ...emptyOthers,
      }),
      1000,
      chainRpc({}, {}),
    );
    expect(malformedRow.tokens.map((t) => [t.symbol, t.valueUsd])).toEqual([["ETH", 2500]]);
    expect(malformedRow.tokenFailedChains).toContain("optimism");
    expect(malformedRow.partial).toBe(true);

    // 4. Calling fetchPublicWallet without an RPC callback fails closed: keeps native ETH, drops unverified ERC-20s, and flags partial.
    const noRpc = await fetchPublicWallet(
      EVM, "evm",
      fake({
        [`https://explorer.optimism.io/api/v2/addresses/${EVM}/tokens`]: { items: [
          { value: "2000320999999999488", token: { address_hash: STALE, symbol: "WEETH", name: "Wrapped eETH", decimals: "18", exchange_rate: "1811.41", reputation: "ok" } },
        ] },
        ...emptyOthers,
      }),
      1000,
    );
    expect(noRpc.tokens.map((t) => [t.chain, t.symbol, t.valueUsd])).toEqual([["optimism", "ETH", 2500]]);
    expect(noRpc.tokenFailedChains).toContain("optimism");
    expect(noRpc.failedChains).toContain("optimism");
    expect(noRpc.partial).toBe(true);
  });
});
