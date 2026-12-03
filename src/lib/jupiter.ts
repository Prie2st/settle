// Jupiter Swap API v2 (server only). /order returns a quote and a ready-to-sign
// transaction; /execute lands the signed transaction. No Solana RPC needed.

import "server-only";
import { ApiError } from "./coingecko";

const BASE = "https://api.jup.ag/swap/v2";

// Keyless access is limited to 0.5 requests/second; a free key allows 1/second.
let last = 0;
async function pace() {
  const gap = process.env.JUPITER_API_KEY ? 1050 : 2100;
  const wait = last + gap - Date.now();
  last = Math.max(Date.now(), last + gap);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
}

function headers(): HeadersInit {
  const h: Record<string, string> = { accept: "application/json" };
  if (process.env.JUPITER_API_KEY) h["x-api-key"] = process.env.JUPITER_API_KEY;
  return h;
}

export type JupOrder = {
  inAmount: string;
  outAmount: string;
  otherAmountThreshold: string;
  priceImpactPct?: string;
  transaction: string | null;
  requestId: string;
  router?: string;
  gasless?: boolean;
  signatureFeeLamports?: number;
  signatureFeePayer?: string;
  prioritizationFeeLamports?: number;
  prioritizationFeePayer?: string;
  rentFeeLamports?: number;
  rentFeePayer?: string;
  expireAt?: string;
  errorCode?: number;
  errorMessage?: string;
  error?: string;
};

export async function order(p: { inputMint: string; outputMint: string; amount: string; taker?: string; receiver?: string; slippageBps?: string }): Promise<JupOrder> {
  const url = new URL(BASE + "/order");
  for (const [k, v] of Object.entries(p)) if (v) url.searchParams.set(k, v);
  for (let attempt = 0; ; attempt++) {
    await pace();
    const res = await fetch(url, { headers: headers(), cache: "no-store" });
    if (res.status === 429 && attempt < 3) continue;
    const body = (await res.json().catch(() => ({}))) as JupOrder;
    // Jupiter's routers occasionally fail to answer in time ("Failed to get quotes"); a retry usually works.
    const transient = res.status >= 500 || /failed to get quotes/i.test(body.errorMessage ?? body.error ?? "");
    if (transient && attempt < 2) continue;
    if (!res.ok) {
      const msg = body.errorMessage ?? body.error ?? `Jupiter error ${res.status}`;
      throw new ApiError(res.status === 400 || res.status === 404 ? 422 : res.status, /failed to get quotes/i.test(msg) ? "No swap route is available for this token right now. Please try again or pick another token." : msg);
    }
    return body;
  }
}

export type JupExecute = {
  status: "Success" | "Failed";
  signature?: string;
  code?: number;
  error?: string;
  inputAmountResult?: string;
  outputAmountResult?: string;
};

export async function execute(signedTransaction: string, requestId: string): Promise<JupExecute> {
  const res = await fetch(BASE + "/execute", {
    method: "POST",
    headers: { ...headers(), "content-type": "application/json" },
    body: JSON.stringify({ signedTransaction, requestId }),
    cache: "no-store",
  });
  const body = (await res.json().catch(() => ({}))) as JupExecute;
  if (!res.ok && !body.status) throw new ApiError(res.status, body.error ?? `Jupiter error ${res.status}`);
  return body;
}
