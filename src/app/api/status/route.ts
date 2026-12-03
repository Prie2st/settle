// GET /api/status?<payment link query> → has the merchant received this payment yet?
// Looks for incoming USDC to the merchant, since the request was created, that covers the bill.
import { incomingUsdc } from "@/lib/coingecko";
import { fail } from "@/lib/http";
import { decodeRequest, type PaymentStatus } from "@/lib/payment";
import { billInUsdc } from "@/lib/quote";

export async function GET(request: Request) {
  const req = decodeRequest(new URL(request.url).searchParams);
  if ("error" in req) return Response.json({ error: req.error }, { status: 400 });
  try {
    const [{ targetRaw }, transfers] = await Promise.all([billInUsdc(req), incomingUsdc(req.to, req.t)]);
    // A Settle payment lands at the bill amount or slightly above it (the swap's
    // headroom). Allow -1% for the exchange rate moving since the link was made, and
    // +3% above, so a different, larger payment to the same wallet isn't mistaken for this one.
    const min = (targetRaw * BigInt(99)) / BigInt(100);
    const max = (targetRaw * BigInt(103)) / BigInt(100);
    const hit = transfers
      .filter((t) => Date.parse(t.block_timestamp) / 1000 >= req.t - 5 && BigInt(t.amount_raw) >= min && BigInt(t.amount_raw) <= max)
      .sort((a, b) => Date.parse(a.block_timestamp) - Date.parse(b.block_timestamp))[0];
    const body: PaymentStatus = hit
      ? { paid: true, tx: hit.tx_hash, amountUsdc: Number(hit.amount_raw) / 1e6, at: hit.block_timestamp, from: hit.from_address }
      : { paid: false };
    return Response.json(body);
  } catch (err) {
    return fail(err);
  }
}
