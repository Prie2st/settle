// A payment request lives entirely in its link: no database, nothing to sign up for.
// Shared by browser and server.

export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const WSOL_MINT = "So11111111111111111111111111111111111111112";
export const NATIVE_SOL = "11111111111111111111111111111111"; // how CoinGecko lists native SOL balances
export const CNGN_MINT = "3jiqwBQVRC5zRwHyqvnkQurebJ5RNxg3F5fXMwaxgkv8"; // Compliant Naira (cNGN), official Solana mint per CoinGecko

/** What the merchant can choose to receive. */
export const SETTLE_TOKENS = {
  usdc: { mint: USDC_MINT, symbol: "USDC", decimals: 6, label: "USDC", blurb: "Digital dollars" },
  cngn: { mint: CNGN_MINT, symbol: "cNGN", decimals: 6, label: "cNGN", blurb: "Digital naira" },
} as const;
export type SettleCode = keyof typeof SETTLE_TOKENS;

export const CURRENCIES = [
  { code: "usd", symbol: "$", name: "US dollar", decimals: 2 },
  { code: "eur", symbol: "€", name: "Euro", decimals: 2 },
  { code: "gbp", symbol: "£", name: "British pound", decimals: 2 },
  { code: "ngn", symbol: "₦", name: "Nigerian naira", decimals: 0 },
  { code: "kes", symbol: "KSh", name: "Kenyan shilling", decimals: 0 },
  { code: "ghs", symbol: "GH₵", name: "Ghanaian cedi", decimals: 2 },
  { code: "zar", symbol: "R", name: "South African rand", decimals: 2 },
  { code: "inr", symbol: "₹", name: "Indian rupee", decimals: 0 },
  { code: "php", symbol: "₱", name: "Philippine peso", decimals: 2 },
  { code: "idr", symbol: "Rp", name: "Indonesian rupiah", decimals: 0 },
  { code: "myr", symbol: "RM", name: "Malaysian ringgit", decimals: 2 },
  { code: "brl", symbol: "R$", name: "Brazilian real", decimals: 2 },
  { code: "mxn", symbol: "MX$", name: "Mexican peso", decimals: 2 },
  { code: "cad", symbol: "CA$", name: "Canadian dollar", decimals: 2 },
  { code: "aud", symbol: "A$", name: "Australian dollar", decimals: 2 },
] as const;

export type CurrencyCode = (typeof CURRENCIES)[number]["code"];
export const currency = (code: string) => CURRENCIES.find((c) => c.code === code);

export type PaymentRequest = {
  to: string; // merchant's Solana wallet (receives USDC)
  amount: number; // in local currency
  cur: CurrencyCode;
  recv: SettleCode; // token the merchant receives
  name: string; // merchant display name
  note: string; // what it's for
  id: string; // short random id, so two identical bills are distinguishable
  t: number; // created at (unix seconds): payments before this don't count
};

export const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function encodeRequest(r: PaymentRequest): string {
  const p = new URLSearchParams({ to: r.to, amount: String(r.amount), cur: r.cur, name: r.name, note: r.note, id: r.id, t: String(r.t) });
  if (r.recv !== "usdc") p.set("recv", r.recv); // USDC is the default, keep old links short
  return p.toString();
}

export function decodeRequest(params: URLSearchParams): PaymentRequest | { error: string } {
  const to = params.get("to") ?? "";
  const amount = Number(params.get("amount"));
  const cur = (params.get("cur") ?? "").toLowerCase();
  const t = Number(params.get("t"));
  if (!BASE58.test(to)) return { error: "This payment link has an invalid wallet address." };
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e12) return { error: "This payment link has an invalid amount." };
  if (!currency(cur)) return { error: "This payment link uses a currency we don't support." };
  const recv = (params.get("recv") ?? "usdc").toLowerCase();
  if (!(recv in SETTLE_TOKENS)) return { error: "This payment link asks for a token we don't support." };
  return {
    to,
    amount,
    cur: cur as CurrencyCode,
    recv: recv as SettleCode,
    name: (params.get("name") ?? "").slice(0, 60),
    note: (params.get("note") ?? "").slice(0, 120),
    id: (params.get("id") ?? "").slice(0, 16),
    t: Number.isFinite(t) && t > 0 ? t : 0,
  };
}

export function newId(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 8);
}

export function formatFiat(amount: number, code: string): string {
  const c = currency(code);
  if (!c) return amount.toFixed(2);
  const n = amount.toLocaleString("en-US", { minimumFractionDigits: c.decimals, maximumFractionDigits: c.decimals });
  return c.symbol.length > 1 && /[A-Za-z]$/.test(c.symbol) ? `${c.symbol} ${n}` : `${c.symbol}${n}`;
}

export function formatToken(amount: number, maxDecimals = 6): string {
  const abs = Math.abs(amount);
  const d = abs >= 1000 ? 2 : abs >= 1 ? 4 : maxDecimals;
  return amount.toLocaleString("en-US", { maximumFractionDigits: d });
}

export const shortAddr = (a: string) => a.slice(0, 4) + "…" + a.slice(-4);

// ---- API shapes ----

export type Holding = {
  mint: string; // mint to swap from (native SOL is reported as the wSOL mint)
  native: boolean;
  symbol: string;
  name: string;
  image: string | null;
  decimals: number;
  balance: number;
  priceUsd: number;
  valueUsd: number;
  liquidityUsd: number;
};

export type Quote = {
  kind: "swap" | "transfer";
  mint: string;
  symbol: string;
  inAmount: number; // in tokens, what the customer pays
  inAmountRaw: string;
  inUsd: number; // market value of what they pay (CoinGecko price)
  billUsd: number; // the bill in US dollars
  settleSymbol: string; // what the merchant receives: USDC or cNGN
  billSettle: number; // the bill in the settlement token, at market price
  minReceived: number; // the least the merchant can receive, in the settlement token
  extraPct: number; // how much more than the bill the customer pays, at market prices
  networkCostUsd: number; // rent / fees the customer pays in SOL
  priceImpactPct: number | null;
  router: string | null;
  warnings: string[];
  blocked: string | null; // reason we refuse to let them pay with this token
  transaction: string; // base64, unsigned
  requestId: string | null; // Jupiter execute id (swaps only)
  expiresAt: number; // unix seconds
};

export type RateInfo = { cur: string; usdcPerUnit: number; unitsPerUsdc: number; updatedAt: number };

export type PaymentStatus = { paid: false } | { paid: true; tx: string; amount: number; symbol: string; at: string; from: string };

/** The bill expressed in the settlement token, shown before a quote exists. */
export type BillInfo = { billUsd: number; settleSymbol: string; billSettle: number; settlePriceLocal: number | null };
