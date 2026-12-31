/**
 * Balances for public wallet addresses from free, keyless public APIs: mempool.space for
 * Bitcoin, Blockscout explorers for EVM tokens (with the chain itself as a fallback, see
 * `tokenFallback.ts`), and public RPC nodes for DeFi positions (Aave V3, Compound V3 and liquidity
 * pools; see `defiPositions.ts`), read straight from the protocols' contracts. Each chain is checked on its own; one that can't be reached is listed in
 * `failedChains`, never counted as zero.
 */

import { aaveLegs, chainDrafts, etherfiCash, etherfiHeldTokens, fluidLending, morpho, priceDrafts, priceLegs, type Draft, type Post } from "./defiPositions";
import { BLOCKSCOUT_PRO, explorerGet, firstWord, multicall, pad } from "./evm";
import { fallbackTokens } from "./tokenFallback";

export type Get = (url: string) => Promise<unknown>;
/** A JSON-RPC `eth_call` against a chain's public node, optionally as `from`; returns the hex result. */
export type Call = (rpcUrl: string, to: string, data: string, from?: string) => Promise<string>;

export type WalletToken = {
  id: string;
  chain: string;
  chainName: string;
  tokenAddress?: string;
  symbol: string;
  name: string;
  quantity: string;
  priceUsd?: number;
  valueUsd?: number;
  verified: boolean;
  suspectedSpam: boolean;
};

export type DefiPosition = {
  id: string;
  chain: string;
  chainName: string;
  protocol: string;
  label: string;
  kind: "supplied" | "borrowed" | "liquidity";
  positionAddress?: string;
  valueUsd: number;
  assetValueUsd: number;
  debtValueUsd: number;
  healthFactor?: number;
  symbols: string[];
  /** Token by token, only when every part is priced; the totals above stay the authority. */
  assets?: DefiAsset[];
};

/** One token inside a DeFi position: supplied, or owed when `debt`. */
export type DefiAsset = { symbol: string; quantity?: string; valueUsd: number; debt?: boolean };

export type PublicWalletSnapshot = {
  provider: "public";
  addressType: "bitcoin" | "evm";
  tokenValueUsd: number;
  defiValueUsd: number;
  debtValueUsd: number;
  totalValueUsd: number;
  tokens: WalletToken[];
  defiPositions: DefiPosition[];
  chains: string[];
  failedChains: string[];
  tokenFailedChains: string[];
  /** Chains whose explorer was down, so only their main tokens were read from the chain itself. */
  tokenFallbackChains: string[];
  defiFailedChains: string[];
  tokensFetchedAt: number;
  defiFetchedAt?: number;
  updatedAt: number;
  partial: boolean;
};

// `aave` is the Aave V3 Pool on each chain; `rpc` is a keyless public node; `host` is its public explorer.
export const EVM_CHAIN_LIST = [
  { id: "ethereum", alchemy: "eth-mainnet", chainId: 1, name: "Ethereum", host: "https://eth.blockscout.com", coin: "ETH", coinName: "Ether", rpc: "https://ethereum-rpc.publicnode.com", aave: "0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2" },
  { id: "base", alchemy: "base-mainnet", chainId: 8453, name: "Base", host: "https://base.blockscout.com", coin: "ETH", coinName: "Ether", rpc: "https://base-rpc.publicnode.com", aave: "0xA238Dd80C259a72e81d7e4664a9801593F98d1c5" },
  { id: "arbitrum", alchemy: "arb-mainnet", chainId: 42161, name: "Arbitrum", host: "https://arbitrum.blockscout.com", coin: "ETH", coinName: "Ether", rpc: "https://arbitrum-one-rpc.publicnode.com", aave: "0x794a61358D6845594F94dc1DB02A252b5b4814aD" },
  { id: "optimism", alchemy: "opt-mainnet", chainId: 10, name: "Optimism", host: "https://explorer.optimism.io", coin: "ETH", coinName: "Ether", rpc: "https://optimism-rpc.publicnode.com", aave: "0x794a61358D6845594F94dc1DB02A252b5b4814aD" },
  { id: "polygon", alchemy: "polygon-mainnet", chainId: 137, name: "Polygon", host: "https://polygon.blockscout.com", coin: "POL", coinName: "Polygon", rpc: "https://polygon-bor-rpc.publicnode.com", aave: "0x794a61358D6845594F94dc1DB02A252b5b4814aD" },
] as const;

/**
 * Aave's own tokens for a deposit (aBasUSDC) or a loan (variableDebtBasUSDC). They are counted
 * through the Aave position instead, so they are never added as wallet tokens too.
 */
export const isAaveToken = (symbol: string, name: string) =>
  /^Aave (Ethereum|Base|Arbitrum|Optimism|Polygon) /.test(name) || /^(variableDebt|stableDebt)/.test(symbol) || /^a(Eth|Bas|Arb|Opt|Pol)[A-Z]/.test(symbol);

/** getUserAccountData(address): totals in US dollars with 8 decimals, and the health factor with 18. */
export async function aaveV3(chain: (typeof EVM_CHAIN_LIST)[number], address: string, call: Call): Promise<DefiPosition | null> {
  const hex = await call(chain.rpc, chain.aave, "0xbf92857c" + address.toLowerCase().replace(/^0x/, "").padStart(64, "0"));
  if (!/^0x[0-9a-f]{384,}$/i.test(hex)) throw new Error("bad response");
  const word = (i: number) => BigInt("0x" + hex.slice(2 + i * 64, 2 + (i + 1) * 64));
  const usd = (raw: bigint) => Number(raw) / 1e8;
  const collateral = round(usd(word(0))), debt = round(usd(word(1)));
  if (collateral === 0 && debt === 0) return null;
  const health = word(5);
  return {
    id: `${chain.id}:aave-v3`, chain: chain.id, chainName: chain.name, protocol: "Aave V3", label: debt > 0 ? "Aave V3 lending and borrowing" : "Aave V3 lending",
    kind: "supplied", valueUsd: round(collateral - debt), assetValueUsd: collateral, debtValueUsd: debt,
    // With no loan the contract reports an endless health factor; that is left out, not stored as a huge number.
    healthFactor: debt > 0 && health < 10n ** 30n ? Number(health) / 1e18 : undefined,
    symbols: [],
  };
}

/** Priced tokens worth less than this are left out: they are mostly airdropped spam. */
const MIN_TOKEN_USD = 1;
const MAX_TOKENS_PER_CHAIN = 30;

/** "1234500", 6 → "1.2345". Exact, using integers, so big balances keep every digit. */
export function formatUnits(raw: string, decimals: number): string {
  if (!/^\d+$/.test(raw) || !Number.isInteger(decimals) || decimals < 0 || decimals > 36) throw new Error("bad amount");
  const value = BigInt(raw);
  if (decimals === 0) return value.toString();
  const base = 10n ** BigInt(decimals);
  const whole = value / base;
  const fraction = (value % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

const num = (value: unknown): number | undefined => {
  const n = typeof value === "string" ? Number(value) : typeof value === "number" ? value : NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
};
const round = (n: number) => Math.round(n * 100) / 100;

function priced(token: Omit<WalletToken, "valueUsd" | "priceUsd">, priceUsd: number | undefined): WalletToken {
  if (priceUsd === undefined) return token;
  return { ...token, priceUsd, valueUsd: round(Number(token.quantity) * priceUsd) };
}

async function bitcoin(address: string, get: Get): Promise<WalletToken[]> {
  const [info, prices] = await Promise.allSettled([get(`https://mempool.space/api/address/${address}`), get("https://mempool.space/api/v1/prices")]);
  if (info.status === "rejected") throw info.reason;
  const stats = info.value as { chain_stats?: Record<string, number>; mempool_stats?: Record<string, number> };
  const c = stats.chain_stats, m = stats.mempool_stats;
  if (!c || typeof c.funded_txo_sum !== "number" || typeof c.spent_txo_sum !== "number") throw new Error("bad response");
  const sats = c.funded_txo_sum - c.spent_txo_sum + (m?.funded_txo_sum ?? 0) - (m?.spent_txo_sum ?? 0);
  const price = prices.status === "fulfilled" ? num((prices.value as { USD?: unknown }).USD) : undefined;
  return [priced({ id: "bitcoin:native", chain: "bitcoin", chainName: "Bitcoin", symbol: "BTC", name: "Bitcoin", quantity: formatUnits(String(Math.max(0, sats)), 8), verified: true, suspectedSpam: false }, price)];
}

type EvmChain = (typeof EVM_CHAIN_LIST)[number] & { hosts: readonly string[]; nftApi?: string };
type IndexedToken = { token: WalletToken; rawValue?: string; indexerDecimals?: number; native?: boolean };
const EVM_ADDRESS = /^0x[0-9a-f]{40}$/i;

async function evmChain(chain: EvmChain, address: string, get: Get): Promise<IndexedToken[]> {
  const info = (await explorerGet(chain.hosts, `/api/v2/addresses/${address}`, get)) as { coin_balance?: unknown; exchange_rate?: unknown };
  if (!info || typeof info !== "object") throw new Error("bad response");
  const out: IndexedToken[] = [];
  const coin = typeof info.coin_balance === "string" ? info.coin_balance : info.coin_balance === null ? "0" : null;
  if (coin === null) throw new Error("bad response");
  if (coin !== "0") {
    out.push({ token: priced({ id: `${chain.id}:native`, chain: chain.id, chainName: chain.name, symbol: chain.coin, name: chain.coinName, quantity: formatUnits(coin, 18), verified: true, suspectedSpam: false }, num(info.exchange_rate)), native: true });
  }
  const page = (await explorerGet(chain.hosts, `/api/v2/addresses/${address}/tokens?type=ERC-20`, get)) as { items?: unknown };
  const items = Array.isArray(page?.items) ? page.items : [];
  const tokens: IndexedToken[] = [];
  for (const item of items as Array<{ value?: unknown; token?: Record<string, unknown> }>) {
    const t = item.token;
    if (!t || typeof item.value !== "string" || typeof t.symbol !== "string") continue;
    if (t.reputation === "scam") continue;
    if (isAaveToken(t.symbol, String(t.name ?? ""))) continue;
    const price = num(t.exchange_rate);
    if (price === undefined) continue; // No market price: almost always spam, and never counted.
    if (!/^\d+$/.test(item.value) || BigInt(item.value) === 0n) continue;
    const rawDecimals = t.decimals === null || t.decimals === undefined || t.decimals === "" ? undefined : Number(t.decimals);
    const indexerDecimals = rawDecimals !== undefined && Number.isInteger(rawDecimals) && rawDecimals >= 0 && rawDecimals <= 36 ? rawDecimals : undefined;
    // Do not filter by explorer decimals or $1 here: on-chain balanceOf() and decimals() decide the real value.
    tokens.push({
      token: {
        id: `${chain.id}:${String(t.address_hash ?? t.symbol).toLowerCase()}`, chain: chain.id, chainName: chain.name,
        tokenAddress: typeof t.address_hash === "string" ? t.address_hash.toLowerCase() : undefined,
        symbol: t.symbol.slice(0, 24), name: String(t.name ?? t.symbol).slice(0, 80), quantity: "0", priceUsd: price,
        verified: t.reputation === "ok", suspectedSpam: false,
      },
      rawValue: item.value,
      indexerDecimals,
    });
  }
  return [...out, ...tokens];
}

/**
 * Verifies every indexer-reported ERC-20 balance and decimals directly against `balanceOf(address)`
 * and `decimals()` on the chain in one Multicall3 request, keyed by chain + contract + holder.
 * Explorers and token indexers can keep stale balances or wrong decimals; the chain is the authority.
 * An invalid/unreadable `decimals()`, reverting/short `balanceOf()`, malformed contract address, or
 * conflicting duplicate price marks the chain failed rather than guessing from explorer metadata.
 */
async function verifyErc20Balances(
  chain: EvmChain,
  address: string,
  items: IndexedToken[],
  call: Call | undefined,
  nativeFirst: boolean,
): Promise<{ tokens: WalletToken[]; failed: boolean }> {
  const native = items.filter((i) => i.native).map((i) => i.token);
  const byContract = new Map<string, { item: IndexedToken; conflict: boolean }>();
  const unaddressable: IndexedToken[] = [];
  let failed = false;
  for (const item of items) {
    if (item.native) continue;
    const key = item.token.tokenAddress?.toLowerCase();
    if (!key || (call && !EVM_ADDRESS.test(key))) {
      if (call) failed = true;
      else unaddressable.push(item);
      continue;
    }
    const existing = byContract.get(key);
    if (!existing) {
      byContract.set(key, { item, conflict: false });
      continue;
    }
    if (item.token.verified && !existing.item.token.verified) {
      byContract.set(key, { item, conflict: false });
    } else if (
      item.token.verified === existing.item.token.verified &&
      (item.token.priceUsd !== existing.item.token.priceUsd || (!call && (item.indexerDecimals !== existing.item.indexerDecimals || item.rawValue !== existing.item.rawValue)))
    ) {
      existing.conflict = true;
    }
  }
  const candidates: IndexedToken[] = [];
  for (const entry of byContract.values()) {
    if (entry.conflict) failed = true;
    else candidates.push(entry.item);
  }
  let verified: WalletToken[];
  if (!call) {
    verified = [];
    for (const item of [...candidates, ...unaddressable]) {
      if (item.indexerDecimals === undefined || !item.rawValue || item.token.priceUsd === undefined) { failed = true; continue; }
      const quantity = formatUnits(item.rawValue, item.indexerDecimals);
      const valueUsd = round(Number(quantity) * item.token.priceUsd);
      if (Number.isFinite(valueUsd) && valueUsd >= MIN_TOKEN_USD) verified.push({ ...item.token, quantity, valueUsd });
    }
  } else if (!candidates.length) {
    verified = [];
  } else {
    let results: Array<string | null>;
    try {
      results = await multicall(call, chain.rpc, candidates.flatMap((i) => [
        { to: i.token.tokenAddress!, data: "0x70a08231" + pad(address) }, // balanceOf
        { to: i.token.tokenAddress!, data: "0x313ce567" }, // decimals()
      ]));
      if (results.length !== candidates.length * 2) throw new Error("bad response");
    } catch {
      // RPC verification failed: keep any native balance already read, never count unverified ERC-20s, and mark the chain failed.
      return { tokens: native, failed: true };
    }
    verified = [];
    for (let i = 0; i < candidates.length; i++) {
      const raw = firstWord(results[i * 2]);
      if (raw === null) { failed = true; continue; }
      if (raw === 0n) continue;
      const chainDecimals = firstWord(results[i * 2 + 1]);
      if (chainDecimals === null || chainDecimals > 36n) { failed = true; continue; }
      const { token } = candidates[i];
      if (token.priceUsd === undefined) { failed = true; continue; }
      const quantity = formatUnits(raw.toString(), Number(chainDecimals));
      const valueUsd = round(Number(quantity) * token.priceUsd);
      if (Number.isFinite(valueUsd) && valueUsd >= MIN_TOKEN_USD) verified.push({ ...token, quantity, valueUsd });
    }
  }
  const tokens = nativeFirst
    ? (verified.sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0)), [...native, ...verified.slice(0, MAX_TOKENS_PER_CHAIN)])
    : [...native, ...verified].sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0)).slice(0, MAX_TOKENS_PER_CHAIN);
  return { tokens, failed };
}

/** Aave, Compound and pools on one chain, before pool and Compound tokens are priced. */
async function evmDefi(chain: EvmChain, address: string, call: Call, get: Get): Promise<{ aave: DefiPosition | null; drafts: Draft[]; priced: DefiPosition[]; incomplete: boolean }> {
  const [aave, { drafts, incomplete }, fluid] = await Promise.all([aaveV3(chain, address, call), chainDrafts(chain, address, call, get), fluidLending(chain, address, get)]);
  // Aave's totals come from its own oracle; the token-by-token split is extra and may be missing.
  if (aave) {
    const assets = await aaveLegs(chain, address, call).then((legs) => priceLegs(chain.id, legs, get)).catch(() => null);
    if (assets) aave.assets = assets;
  }
  return { aave, drafts, priced: fluid, incomplete };
}

/** A chain's tokens from its explorer (verified against on-chain balanceOf and decimals), or, when the explorer is down, its main tokens from the chain. */
async function evmTokens(chain: EvmChain, address: string, get: Get, call?: Call, post?: Post, alchemyKey?: string): Promise<{ tokens: WalletToken[]; fallback: boolean; failed: boolean }> {
  let indexed: { items: IndexedToken[]; nativeFirst: boolean } | null = null;
  try {
    indexed = { items: await evmChain(chain, address, get), nativeFirst: true };
  } catch (error) {
    if (alchemyKey && post) {
      try { indexed = { items: await alchemyTokens(chain, address, alchemyKey, post), nativeFirst: false }; } catch { /* the chain itself is next */ }
    }
    if (!indexed) {
      if (!call) throw error;
      return { tokens: await fallbackTokens(chain, address, call, get), fallback: true, failed: false };
    }
  }
  const checked = await verifyErc20Balances(chain, address, indexed.items, call, indexed.nativeFirst);
  return { ...checked, fallback: false };
}

/** Every token on one chain with Alchemy's price, from its Data API, up to six pages (spam-heavy wallets run to three). */
async function alchemyTokens(chain: EvmChain, address: string, key: string, post: Post): Promise<IndexedToken[]> {
  type Row = { tokenAddress?: string | null; tokenBalance?: string; tokenMetadata?: { symbol?: string | null; decimals?: number | null; name?: string | null }; tokenPrices?: Array<{ currency?: string; value?: string }> };
  const tokens: IndexedToken[] = [];
  let pageKey: string | undefined;
  for (let page = 0; page < 6; page++) {
    const body = (await post(`https://api.g.alchemy.com/data/v1/${key}/assets/tokens/by-address`, {
      addresses: [{ address, networks: [chain.alchemy] }], withMetadata: true, withPrices: true, includeNativeTokens: true, ...(pageKey ? { pageKey } : {}),
    })) as { data?: { tokens?: Row[]; pageKey?: string | null } };
    if (!Array.isArray(body?.data?.tokens)) throw new Error("bad response");
    for (const t of body.data.tokens) {
      const native = !t.tokenAddress;
      const symbol = native ? chain.coin : t.tokenMetadata?.symbol;
      const price = num(t.tokenPrices?.find((p) => p.currency === "usd")?.value);
      if (!symbol || price === undefined || !/^0x[0-9a-f]+$/i.test(t.tokenBalance ?? "")) continue; // Unpriced: almost always spam.
      if (!native && isAaveToken(symbol, String(t.tokenMetadata?.name ?? ""))) continue;
      const raw = BigInt(t.tokenBalance!);
      if (raw === 0n) continue;
      if (native) {
        const token = priced({
          id: `${chain.id}:native`, chain: chain.id, chainName: chain.name, symbol: symbol.slice(0, 24), name: chain.coinName,
          quantity: formatUnits(raw.toString(), 18), verified: true, suspectedSpam: false,
        }, price);
        if ((token.valueUsd ?? 0) >= MIN_TOKEN_USD) tokens.push({ token, native: true });
        continue;
      }
      const d = t.tokenMetadata?.decimals;
      const indexerDecimals = typeof d === "number" && Number.isInteger(d) && d >= 0 && d <= 36 ? d : undefined;
      // Keep ERC-20s even when Alchemy omits decimals; on-chain balanceOf() and decimals() decide the real value.
      tokens.push({
        token: {
          id: `${chain.id}:${t.tokenAddress!.toLowerCase()}`, chain: chain.id, chainName: chain.name,
          tokenAddress: t.tokenAddress!.toLowerCase(), symbol: symbol.slice(0, 24),
          name: String(t.tokenMetadata?.name ?? symbol).slice(0, 80), quantity: "0", priceUsd: price,
          verified: true, suspectedSpam: false,
        },
        rawValue: raw.toString(),
        indexerDecimals,
      });
    }
    pageKey = body.data.pageKey ?? undefined;
    if (!pageKey) break;
  }
  return tokens;
}

/** Optional server keys that fill in what a public explorer won't serve. */
export type WalletSources = {
  /** Blockscout PRO: an explorer that turns Numa away (Base and Arbitrum refuse datacenters) is asked through PRO. */
  blockscoutPro?: boolean;
  /** Alchemy (free tier): every token with a price, and Uniswap V4 positions, on any chain whose explorer failed. */
  alchemyKey?: string;
};

export async function fetchPublicWallet(address: string, addressType: "bitcoin" | "evm", get: Get, now: number, call?: Call, post?: Post, sources: WalletSources = {}): Promise<PublicWalletSnapshot> {
  const { blockscoutPro = false, alchemyKey } = sources;
  const EVM_CHAINS: EvmChain[] = EVM_CHAIN_LIST.map((c) => ({
    ...c, hosts: blockscoutPro ? [c.host, `${BLOCKSCOUT_PRO}/${c.chainId}`] : [c.host],
    ...(alchemyKey ? { nftApi: `https://${c.alchemy}.g.alchemy.com/nft/v3/${alchemyKey}` } : {}),
  }));
  // Tokens and DeFi positions are read separately: a chain whose explorer is down still counts
  // its lending and pools, and the part that failed is named, never counted as zero.
  const tokenJobs = addressType === "bitcoin"
    ? [{ id: "bitcoin", run: async () => ({ tokens: await bitcoin(address, get), fallback: false, failed: false }) }]
    : EVM_CHAINS.map((chain) => ({ id: chain.id, run: () => evmTokens(chain, address, get, call, post, alchemyKey) }));
  const defiJobs = addressType === "evm" && call
    ? EVM_CHAINS.map((chain) => ({ id: chain.id, run: () => evmDefi(chain, address, call, get) }))
    : [];
  const [tokenResults, defiResults, morphoResult, etherfiResult, etherfiHeld] = await Promise.all([
    Promise.allSettled(tokenJobs.map((job) => job.run())),
    Promise.allSettled(defiJobs.map((job) => job.run())),
    defiJobs.length && post ? morpho([...EVM_CHAINS], address, post).catch(() => null) : Promise.resolve(undefined),
    defiJobs.length && call ? etherfiCash(address, call, get).catch(() => null) : Promise.resolve(undefined),
    defiJobs.length && call ? etherfiHeldTokens(address, call, get).catch(() => null) : Promise.resolve(undefined),
  ]);
  let tokens: WalletToken[] = [];
  const defiPositions: DefiPosition[] = [];
  const tokenFailedChains: string[] = [];
  const tokenFallbackChains: string[] = [];
  const defiFailed = new Set<string>();
  const drafts: Draft[] = [];
  tokenResults.forEach((r, i) => {
    if (r.status === "rejected") { tokenFailedChains.push(tokenJobs[i].id); return; }
    tokens.push(...r.value.tokens);
    if (r.value.fallback) tokenFallbackChains.push(tokenJobs[i].id);
    if (r.value.failed) tokenFailedChains.push(tokenJobs[i].id);
  });
  defiResults.forEach((r, i) => {
    if (r.status === "rejected") { defiFailed.add(defiJobs[i].id); return; }
    if (r.value.aave) defiPositions.push(r.value.aave);
    defiPositions.push(...r.value.priced);
    if (r.value.incomplete) defiFailed.add(defiJobs[i].id);
    drafts.push(...r.value.drafts);
  });
  if (drafts.length) {
    try { defiPositions.push(...await priceDrafts(drafts, get)); } catch { drafts.forEach((d) => defiFailed.add(d.chain.id)); }
  }
  if (morphoResult === null) EVM_CHAINS.forEach((c) => defiFailed.add(c.id));
  else if (morphoResult) { defiPositions.push(...morphoResult.positions); morphoResult.failed.forEach((c) => defiFailed.add(c)); }
  // ether.fi Cash lives on Optimism (and Scroll, which Numa doesn't otherwise read); a failure is reported on Optimism.
  if (etherfiResult === null) defiFailed.add("optimism");
  else if (etherfiResult) defiPositions.push(...etherfiResult);
  // Wrapped stocks in an ether.fi Safe's own balance (explorers often miss them) are wallet tokens; one an explorer did list is not counted twice.
  if (etherfiHeld === null) defiFailed.add("optimism");
  else if (etherfiHeld) tokens.push(...etherfiHeld.filter((h) => !tokens.some((t) => t.id.toLowerCase() === h.id)));
  const defiFailedChains: string[] = defiJobs.map((job) => job.id).filter((id) => defiFailed.has(id));
  // A Compound market or a Morpho vault is also a token in the wallet; it is counted once, as the position, on that chain.
  const inDefi = new Set(defiPositions.filter((p) => p.positionAddress).map((p) => `${p.chain}:${p.positionAddress}`));
  tokens = tokens.filter((t) => !t.tokenAddress || !inDefi.has(`${t.chain}:${t.tokenAddress}`));
  const ids: string[] = tokenJobs.map((job) => job.id);
  const chains = ids.filter((id) => !tokenFailedChains.includes(id) || (defiJobs.length > 0 && !defiFailedChains.includes(id)));
  const failedChains = ids.filter((id) => tokenFailedChains.includes(id) || defiFailedChains.includes(id));
  if (!chains.length) throw new Error("No chain could be checked");
  const tokenValueUsd = round(tokens.reduce((sum, t) => sum + (t.valueUsd ?? 0), 0));
  const defiValueUsd = round(defiPositions.reduce((sum, p) => sum + p.assetValueUsd, 0));
  const debtValueUsd = round(defiPositions.reduce((sum, p) => sum + p.debtValueUsd, 0));
  const unpriced = tokens.some((t) => t.valueUsd === undefined && Number(t.quantity) > 0);
  return {
    provider: "public", addressType, tokenValueUsd, defiValueUsd, debtValueUsd, totalValueUsd: round(tokenValueUsd + defiValueUsd - debtValueUsd),
    tokens, defiPositions, chains, failedChains, tokenFailedChains, tokenFallbackChains, defiFailedChains, tokensFetchedAt: now, defiFetchedAt: defiJobs.length ? now : undefined, updatedAt: now,
    partial: failedChains.length > 0 || tokenFallbackChains.length > 0 || unpriced,
  };
}

/**
 * True when an incoming public snapshot failed on-chain token verification on any chain or
 * regressed a previously full chain onto the fixed fallback list. In that case `saveSnapshot`
 * keeps the wallet's previous coherent snapshot whole (marking it `partial: true`) rather than
 * mixing rows from different reads, dropping holdings, or fabricating daily earnings.
 */
export function shouldKeepPreviousSnapshot(
  previous: { tokenFallbackChains?: string[] },
  next: { provider: "moralis" | "public"; tokenFailedChains?: string[]; tokenFallbackChains?: string[] },
): boolean {
  if (next.provider !== "public") return false;
  if ((next.tokenFailedChains?.length ?? 0) > 0) return true;
  const prevFallback = new Set(previous.tokenFallbackChains ?? []);
  return (next.tokenFallbackChains ?? []).some((chain) => !prevFallback.has(chain));
}
