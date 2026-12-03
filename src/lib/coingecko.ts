// CoinGecko API client (server only: the key never reaches the browser).

import "server-only";
import { NATIVE_SOL, WSOL_MINT, type Holding } from "./payment";

const BASE = "https://pro-api.coingecko.com/api/v3";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function cg<T>(path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) throw new ApiError(500, "COINGECKO_API_KEY is not set on the server.");
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, String(v));
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { "x-cg-pro-api-key": key, accept: "application/json" }, cache: "no-store" });
    if (res.ok) return (await res.json()) as T;
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      await new Promise((r) => setTimeout(r, 700 * 2 ** attempt));
      continue;
    }
    let msg = `CoinGecko API error ${res.status}`;
    try {
      const b = await res.json();
      msg = b?.status?.error_message ?? b?.error ?? msg;
    } catch {}
    throw new ApiError(res.status, msg);
  }
}

// Short-lived in-memory cache for values that many requests share.
const cache = new Map<string, { at: number; value: unknown }>();
async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as T;
  const value = await load();
  cache.set(key, { at: Date.now(), value });
  return value;
}

/** How many units of a local currency one USDC is worth (e.g. 1354.71 NGN). */
export function usdcInCurrency(cur: string): Promise<number> {
  return cached(`fx:${cur}`, 60_000, async () => {
    const r = await cg<Record<string, Record<string, number>>>("/simple/price", { ids: "usd-coin", vs_currencies: cur });
    const v = r["usd-coin"]?.[cur];
    if (!v) throw new ApiError(502, `No exchange rate for ${cur.toUpperCase()} right now.`);
    return v;
  });
}

/** Market price in USD of Solana tokens, from onchain pools. */
export async function tokenPricesUsd(mints: string[]): Promise<Record<string, number>> {
  const r = await cg<{ data: { attributes: { token_prices: Record<string, string | null> } } }>(
    `/onchain/simple/networks/solana/token_price/${mints.join(",")}`,
  );
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(r.data?.attributes?.token_prices ?? {})) if (v) out[k] = Number(v);
  return out;
}

type BalanceRow = {
  address: string;
  token_type: string;
  name: string;
  symbol: string;
  decimals: number;
  balance: string;
  price_usd: string | null;
  value_usd: string | null;
  total_reserve_in_usd: string | null;
};

/** Everything a wallet holds on Solana, valued in USD, with how much liquidity each token has. */
export async function walletHoldings(wallet: string): Promise<Holding[]> {
  const r = await cg<{ data: { attributes: { balances: BalanceRow[] } } }>(`/onchain/wallets/${wallet}/balances`, {
    networks: "solana",
    per_page: 100,
    value_usd_min: 0.01,
  });
  const rows = r.data?.attributes?.balances ?? [];
  const holdings: Holding[] = [];
  for (const b of rows) {
    const native = b.address === NATIVE_SOL || b.token_type === "native";
    holdings.push({
      mint: native ? WSOL_MINT : b.address,
      native,
      symbol: b.symbol,
      name: native ? "Solana" : b.name,
      image: null,
      decimals: b.decimals,
      balance: Number(b.balance),
      priceUsd: Number(b.price_usd ?? 0),
      valueUsd: Number(b.value_usd ?? 0),
      liquidityUsd: Number(b.total_reserve_in_usd ?? 0),
    });
  }
  // Add logos in one call.
  const mints = [...new Set(holdings.map((h) => h.mint))].slice(0, 30);
  if (mints.length) {
    try {
      const m = await cg<{ data: { attributes: { address: string; image_url: string | null } }[] }>(`/onchain/networks/solana/tokens/multi/${mints.join(",")}`);
      const img = new Map(m.data.map((t) => [t.attributes.address, t.attributes.image_url && t.attributes.image_url !== "missing.png" ? t.attributes.image_url : null]));
      for (const h of holdings) h.image = img.get(h.mint) ?? null;
    } catch {}
  }
  return holdings.sort((a, b) => b.valueUsd - a.valueUsd);
}

export type TokenSafety = {
  symbol: string;
  decimals: number;
  isHoneypot: "yes" | "no" | "unknown";
  freezeAuthority: boolean;
  gtScore: number | null;
};

export function tokenSafety(mint: string): Promise<TokenSafety> {
  return cached(`info:${mint}`, 10 * 60_000, async () => {
    const r = await cg<{
      data: { attributes: { symbol: string; decimals: number; is_honeypot?: string; freeze_authority?: string; gt_score?: number | null } };
    }>(`/onchain/networks/solana/tokens/${mint}/info`);
    const a = r.data.attributes;
    return {
      symbol: a.symbol,
      decimals: a.decimals,
      isHoneypot: (a.is_honeypot as TokenSafety["isHoneypot"]) ?? "unknown",
      freezeAuthority: a.freeze_authority === "yes",
      gtScore: a.gt_score ?? null,
    };
  });
}

type TransferRow = { tx_hash: string; direction: string; token_address: string; amount_raw: string; block_timestamp: string; from_address: string; to_address: string };

/** Transfers of `mint` that arrived in `wallet` since `sinceSec`, newest first. */
export async function incomingTransfers(wallet: string, mint: string, sinceSec: number): Promise<TransferRow[]> {
  const to = Math.floor(Date.now() / 1000) - 5;
  const from = Math.max(sinceSec - 120, to - 30 * 86400 + 60); // API window is at most 30 days
  const r = await cg<{ data: { attributes: TransferRow }[] }>(`/onchain/networks/solana/wallets/${wallet}/transfers`, {
    token: mint,
    direction: "in",
    from,
    to,
    per_page: 100,
  });
  return (r.data ?? []).map((d) => d.attributes).filter((t) => t.token_address === mint && t.to_address === wallet);
}
