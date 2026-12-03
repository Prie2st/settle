// Work out exactly how much of the customer's token pays the bill.
//
// Jupiter only quotes "I put in X, how much comes out?", but a bill needs the
// reverse. So we ask with a first guess from CoinGecko's market price, then scale
// the input until the LEAST the merchant can receive (after slippage) covers the
// bill. The merchant always gets at least the full amount; the customer sees the
// exact cost, and how it compares with the market, before signing anything.
//
// The merchant receives USDC (digital dollars) or cNGN (digital naira). A bill is
// converted at MARKET value: e.g. ₦5,000 → its dollar value via CoinGecko's NGN
// rate → that many dollars' worth of cNGN at cNGN's live onchain price. cNGN often
// trades below ₦1, so the merchant gets enough cNGN to be worth the full bill.

import "server-only";
import { ApiError, tokenPricesUsd, tokenSafety, usdcInCurrency } from "./coingecko";
import { order, type JupOrder } from "./jupiter";
import { buildTokenTransfer } from "./solana";
import { SETTLE_TOKENS, USDC_MINT, WSOL_MINT, type BillInfo, type PaymentRequest, type Quote } from "./payment";

const WARN_EXTRA_PCT = 3;
const BLOCK_EXTRA_PCT = 15;
// Tolerance for the price moving between quote and landing. Any of it not used
// ends up with the merchant, so keep it tight.
const SLIPPAGE_BPS = "50";

/** The bill in US dollars and in the merchant's settlement token (raw units). */
export async function billFor(req: Pick<PaymentRequest, "amount" | "cur" | "recv">) {
  const settle = SETTLE_TOKENS[req.recv];
  const perUsdc = await usdcInCurrency(req.cur); // local currency units per USDC
  const billUsd = req.amount / perUsdc; // USDC ≈ $1, measured directly against the local currency
  let settlePriceUsd = 1;
  if (settle.mint !== USDC_MINT) {
    const p = (await tokenPricesUsd([settle.mint]))[settle.mint];
    if (!p) throw new ApiError(502, `No market price for ${settle.symbol} right now.`);
    settlePriceUsd = p;
  }
  const scale = 10 ** settle.decimals;
  const targetRaw = BigInt(Math.ceil((billUsd / settlePriceUsd) * scale));
  return { settle, billUsd, targetRaw, billSettle: Number(targetRaw) / scale, settlePriceUsd, perUsdc };
}

export async function billInfo(req: Pick<PaymentRequest, "amount" | "cur" | "recv">): Promise<BillInfo> {
  const b = await billFor(req);
  // What one settlement token is worth in the bill's currency (e.g. 1 cNGN ≈ ₦0.92).
  const settlePriceLocal = b.settle.mint === USDC_MINT ? b.perUsdc : b.settlePriceUsd * b.perUsdc;
  return { billUsd: b.billUsd, settleSymbol: b.settle.symbol, billSettle: b.billSettle, settlePriceLocal };
}

const ceilDiv = (a: bigint, b: bigint) => (a + b - BigInt(1)) / b;

/** Scale an input amount so the quoted minimum output reaches the target, plus a hair of headroom. */
function scaleUp(inRaw: bigint, gotRaw: bigint, targetRaw: bigint, symbol: string): bigint {
  if (gotRaw <= BigInt(0)) throw new ApiError(422, `No route to ${symbol} for this token right now.`);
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
  const { settle, billUsd, targetRaw, billSettle } = await billFor(req);
  const settleScale = 10 ** settle.decimals;
  const prices = await tokenPricesUsd([...new Set([mint, WSOL_MINT])]);
  const solUsd = prices[WSOL_MINT] ?? 0;

  // The customer already holds what the merchant wants: a plain transfer, no swap.
  if (mint === settle.mint) {
    const t = await buildTokenTransfer(settle.mint, settle.decimals, payer, req.to, targetRaw);
    const networkCostUsd = (t.networkLamports / 1e9) * solUsd;
    return {
      kind: "transfer",
      mint,
      symbol: settle.symbol,
      inAmount: billSettle,
      inAmountRaw: targetRaw.toString(),
      inUsd: billUsd,
      billUsd,
      settleSymbol: settle.symbol,
      billSettle,
      minReceived: billSettle,
      extraPct: 0,
      networkCostUsd,
      priceImpactPct: null,
      router: null,
      warnings: networkCostUsd > 0.1 ? [`Includes about $${networkCostUsd.toFixed(2)} in SOL to open the merchant's ${settle.symbol} account. Later payments to them won't have this.`] : [],
      blocked: t.balanceRaw < targetRaw ? `You don't have enough ${settle.symbol} for this bill.` : null,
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
  const swap = (amount: bigint, real: boolean) =>
    order({
      inputMint: mint,
      outputMint: settle.mint,
      amount: amount.toString(),
      slippageBps: SLIPPAGE_BPS,
      ...(real ? { taker: payer, receiver: req.to } : {}),
    });

  // 1) First guess from the market price, then 2) a priced quote to correct it.
  const guess = BigInt(Math.ceil((billUsd / price) * Number(scale) * 1.01));
  const probe = await swap(guess, false);
  let inRaw = scaleUp(guess, BigInt(probe.otherAmountThreshold), targetRaw, settle.symbol);

  // 3) The real order: signed by the customer, delivered straight to the merchant.
  let o = await swap(inRaw, true);
  if (BigInt(o.otherAmountThreshold) < targetRaw) {
    inRaw = scaleUp(inRaw, BigInt(o.otherAmountThreshold), targetRaw, settle.symbol);
    o = await swap(inRaw, true);
  }
  if (!o.transaction) {
    throw new ApiError(422, o.errorMessage ? `Jupiter couldn't build this payment: ${o.errorMessage}` : "Jupiter couldn't build this payment.");
  }
  if (BigInt(o.otherAmountThreshold) < targetRaw) throw new ApiError(422, "Prices are moving too fast. Please try again.");

  const inAmount = Number(o.inAmount) / Number(scale);
  const inUsd = inAmount * price;
  const extraPct = ((inUsd - billUsd) / billUsd) * 100;
  const networkCostUsd = (lamportsPaidBy(o, payer) / 1e9) * solUsd;
  const impact = o.priceImpactPct !== undefined ? Number(o.priceImpactPct) * 100 : null;

  // Thin trading on either side makes the swap expensive. If the merchant's token is
  // the thin one (cNGN), say so: picking a different token won't help much.
  const thinSide = settle.mint !== USDC_MINT ? `${settle.symbol} has little trading on Solana, so bigger bills cost more to convert` : `${safety.symbol} has thin trading`;
  const fix = settle.mint !== USDC_MINT ? `Ask the shop for a USDC link instead, or split the bill.` : `Pick a more traded token.`;
  const warnings: string[] = [];
  let blocked: string | null = null;
  if (extraPct > BLOCK_EXTRA_PCT) {
    blocked = `This would cost ${extraPct.toFixed(1)}% more than the bill: ${thinSide}. ${fix}`;
  } else if (extraPct > WARN_EXTRA_PCT) {
    warnings.push(`You'd pay ${extraPct.toFixed(1)}% more than the bill at market prices: ${thinSide}.`);
  }
  if (networkCostUsd > 0.1) {
    warnings.push(`Includes about $${networkCostUsd.toFixed(2)} in SOL to open the merchant's ${settle.symbol} account. Later payments to them won't have this.`);
  }

  return {
    kind: "swap",
    mint,
    symbol: safety.symbol,
    inAmount,
    inAmountRaw: o.inAmount,
    inUsd,
    billUsd,
    settleSymbol: settle.symbol,
    billSettle,
    minReceived: Number(o.otherAmountThreshold) / settleScale,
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
