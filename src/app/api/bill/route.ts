// GET /api/bill?amount=5000&cur=ngn&recv=cngn → the bill in dollars and in the settlement token.
import { fail } from "@/lib/http";
import { currency, SETTLE_TOKENS, type CurrencyCode, type SettleCode } from "@/lib/payment";
import { billInfo } from "@/lib/quote";

export async function GET(request: Request) {
  const p = new URL(request.url).searchParams;
  const amount = Number(p.get("amount"));
  const cur = (p.get("cur") ?? "").toLowerCase();
  const recv = (p.get("recv") ?? "usdc").toLowerCase();
  if (!(amount > 0) || !currency(cur) || !(recv in SETTLE_TOKENS)) return Response.json({ error: "Invalid bill." }, { status: 400 });
  try {
    return Response.json(await billInfo({ amount, cur: cur as CurrencyCode, recv: recv as SettleCode }));
  } catch (err) {
    return fail(err);
  }
}
