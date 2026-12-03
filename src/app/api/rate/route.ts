// GET /api/rate?cur=ngn → how many units of the currency one USDC buys.
import { usdcInCurrency } from "@/lib/coingecko";
import { fail } from "@/lib/http";
import { currency, type RateInfo } from "@/lib/payment";

export async function GET(request: Request) {
  const cur = (new URL(request.url).searchParams.get("cur") ?? "").toLowerCase();
  if (!currency(cur)) return Response.json({ error: "Unsupported currency." }, { status: 400 });
  try {
    const unitsPerUsdc = await usdcInCurrency(cur);
    const body: RateInfo = { cur, unitsPerUsdc, usdcPerUnit: 1 / unitsPerUsdc, updatedAt: Date.now() };
    return Response.json(body);
  } catch (err) {
    return fail(err);
  }
}
