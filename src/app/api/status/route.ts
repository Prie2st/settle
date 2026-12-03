// GET /api/status?<payment link query> → has the merchant received this payment yet?
// Looks for the settlement token (USDC or cNGN) arriving in the merchant's wallet,
// since the request was created, in an amount that matches the bill.
import { incomingTransfers } from "@/lib/coingecko";
import { fail } from "@/lib/http";
import { decodeRequest, USDC_MINT, type PaymentStatus } from "@/lib/payment";
import { billFor } from "@/lib/quote";

export async function GET(request: Request) {
  const req = decodeRequest(new URL(request.url).searchParams);
  if ("error" in req) return Response.json({ error: req.error }, { status: 400 });
  try {
    const { settle, targetRaw } = await billFor(req);
    const transfers = await incomingTransfers(req.to, settle.mint, req.t);
    // A Settle payment lands at the bill amount or slightly above it (the swap's
    // headroom). The lower bound allows for the rate moving since the link was made;
    // the upper bound stops a different, larger payment being mistaken for this one.
    // cNGN's market price moves more than USDC's, so it gets a wider band.
    const [lo, hi] = settle.mint === USDC_MINT ? [99, 103] : [96, 106];
    const min = (targetRaw * BigInt(lo)) / BigInt(100);
    const max = (targetRaw * BigInt(hi)) / BigInt(100);
    const scale = 10 ** settle.decimals;
    const hit = transfers
      .filter((t) => Date.parse(t.block_timestamp) / 1000 >= req.t - 5 && BigInt(t.amount_raw) >= min && BigInt(t.amount_raw) <= max)
      .sort((a, b) => Date.parse(a.block_timestamp) - Date.parse(b.block_timestamp))[0];
    const body: PaymentStatus = hit
      ? { paid: true, tx: hit.tx_hash, amount: Number(hit.amount_raw) / scale, symbol: settle.symbol, at: hit.block_timestamp, from: hit.from_address }
      : { paid: false };
    return Response.json(body);
  } catch (err) {
    return fail(err);
  }
}
