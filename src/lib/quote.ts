// Work out exactly how much of the customer's token pays the bill.
//
// Jupiter only quotes "I put in X, how much comes out?", but a bill needs the
// reverse. So we ask with a first guess from CoinGecko's market price, then scale
// the input until the LEAST the merchant can receive (after slippage) covers the
// bill. The merchant always gets at least the full amount; the customer sees the
// exact cost, and how it compares with the market, before signing anything.

import "server-only";
import { ApiError, tokenPricesUsd, tokenSafety, usdcInCurrency } from "./coingecko";
import { order, type JupOrder } from "./jupiter";
import { buildUsdcTransfer } from "./solana";
import { USDC_MINT, WSOL_MINT, type PaymentRequest, type Quote } from "./payment";

const WARN_EXTRA_PCT = 3;
const BLOCK_EXTRA_PCT = 15;
// Tolerance for the price moving between quote and landing. Any of it not used
// ends up with the merchant, so keep it tight.
const SLIPPAGE_BPS = "50";

export async function billInUsdc(req: PaymentRequest) {
  const perUsdc = await usdcInCurrency(req.cur);
  const billUsdc = req.amount / perUsdc;
  const targetRaw = BigInt(Math.ceil(billUsdc * 1e6));
  return { perUsdc, billUsdc: Number(targetRaw) / 1e6, targetRaw };
}

const ceilDiv = (a: bigint, b: bigint) => (a + b - BigInt(1)) / b;

/** Scale an input amount so the quoted minimum output reaches the target, plus a hair of headroom. */
function scaleUp(inRaw: bigint, gotRaw: bigint, targetRaw: bigint): bigint {
  if (gotRaw <= BigInt(0)) throw new ApiError(422, "No route to USDC for this token right now.");
  return ceilDiv(inRaw * targetRaw * BigInt(1002), gotRaw * BigInt(1000)); // +0.2%
}

function lamportsPaidBy(o: JupOrder, taker: string): number {
  let l = 0;
  if (o.signatureFeePayer === taker) l += o.signatureFeeLamports ?? 0;
  if (o.prioritizationFeePayer === taker) l += o.prioritizationFeeLamports ?? 0;
  if (o.rentFeePayer === taker) l += o.rentFeeLamports ?? 0;
  return l;
}

export async function buildQuote(req: PaymentRequest, payer: string, mint: string): Promise<Quote> {
  if (payer === req.to) throw new ApiError(400, "This is the merchant's own wallet. Connect the wallet you want to pay from.");
  const { billUsdc, targetRaw } = await billInUsdc(req);
  const prices = await tokenPricesUsd([...new Set([mint, WSOL_MINT])]);
  const solUsd = prices[WSOL_MINT] ?? 0;

  // Paying in USDC: a plain transfer, no swap.
  if (mint === USDC_MINT) {
    const t = await buildUsdcTransfer(payer, req.to, targetRaw);
    const networkCostUsd = (t.networkLamports / 1e9) * solUsd;
    return {
      kind: "transfer",
      mint,
      symbol: "USDC",
      inAmount: billUsdc,
      inAmountRaw: targetRaw.toString(),
      inUsd: billUsdc,
      billUsdc,
      minReceivedUsdc: billUsdc,
      extraPct: 0,
      networkCostUsd,
      priceImpactPct: null,
      router: null,
      warnings: [],
      blocked: t.balanceRaw < targetRaw ? "You don't have enough USDC for this bill." : null,
      transaction: t.transaction,
      requestId: null,
      expiresAt: Math.floor(Date.now() / 1000) + 60,
    };
  }

  const [safety, price] = [await tokenSafety(mint), prices[mint]];
  if (!price) throw new ApiError(422, "We couldn't find a market price for this token.");
  if (safety.isHoneypot === "yes") {
    throw new ApiError(422, `${safety.symbol} is flagged as a honeypot (it can't be sold), so it can't be used to pay.`);
  }
  const scale = BigInt(10) ** BigInt(safety.decimals);

  // 1) First guess from the market price, then 2) a priced quote to correct it.
  const guess = BigInt(Math.ceil((billUsdc / price) * Number(scale) * 1.01));
  const probe = await order({ inputMint: mint, outputMint: USDC_MINT, amount: guess.toString(), slippageBps: SLIPPAGE_BPS });
  let inRaw = scaleUp(guess, BigInt(probe.otherAmountThreshold), targetRaw);

  // 3) The real order: signed by the customer, USDC delivered straight to the merchant.
  let o = await order({ inputMint: mint, outputMint: USDC_MINT, amount: inRaw.toString(), taker: payer, receiver: req.to, slippageBps: SLIPPAGE_BPS });
  if (BigInt(o.otherAmountThreshold) < targetRaw) {
    inRaw = scaleUp(inRaw, BigInt(o.otherAmountThreshold), targetRaw);
    o = await order({ inputMint: mint, outputMint: USDC_MINT, amount: inRaw.toString(), taker: payer, receiver: req.to, slippageBps: SLIPPAGE_BPS });
  }
  if (!o.transaction) {
    throw new ApiError(422, o.errorMessage ? `Jupiter couldn't build this payment: ${o.errorMessage}` : "Jupiter couldn't build this payment.");
  }
  if (BigInt(o.otherAmountThreshold) < targetRaw) throw new ApiError(422, "Prices are moving too fast. Please try again.");

  const inAmount = Number(o.inAmount) / Number(scale);
  const inUsd = inAmount * price;
  const extraPct = ((inUsd - billUsdc) / billUsdc) * 100;
  const networkCostUsd = (lamportsPaidBy(o, payer) / 1e9) * solUsd;
  const impact = o.priceImpactPct !== undefined ? Number(o.priceImpactPct) * 100 : null;

  const warnings: string[] = [];
  let blocked: string | null = null;
  if (extraPct > BLOCK_EXTRA_PCT) {
    blocked = `Paying with ${safety.symbol} would cost ${extraPct.toFixed(1)}% more than the bill, because it has too little trading. Pick another token.`;
  } else if (extraPct > WARN_EXTRA_PCT) {
    warnings.push(`You'd pay ${extraPct.toFixed(1)}% more than the bill at market prices: ${safety.symbol} has thin trading. A more traded token will be cheaper.`);
  }
  if (networkCostUsd > 0.1) {
    warnings.push(`Includes about $${networkCostUsd.toFixed(2)} in SOL to open the merchant's USDC account. Later payments to them won't have this.`);
  }

  return {
    kind: "swap",
    mint,
    symbol: safety.symbol,
    inAmount,
    inAmountRaw: o.inAmount,
    inUsd,
    billUsdc,
    minReceivedUsdc: Number(o.otherAmountThreshold) / 1e6,
    extraPct,
    networkCostUsd,
    priceImpactPct: impact,
    router: o.router ?? null,
    warnings,
    blocked,
    transaction: o.transaction,
    requestId: o.requestId,
    expiresAt: o.expireAt ? Number(o.expireAt) : Math.floor(Date.now() / 1000) + 30,
  };
}
