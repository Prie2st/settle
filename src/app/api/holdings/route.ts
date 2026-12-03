// GET /api/holdings?wallet=... → the tokens this wallet holds, valued in USD.
import { walletHoldings } from "@/lib/coingecko";
import { fail } from "@/lib/http";
import { BASE58 } from "@/lib/payment";

export async function GET(request: Request) {
  const wallet = new URL(request.url).searchParams.get("wallet") ?? "";
  if (!BASE58.test(wallet)) return Response.json({ error: "Invalid wallet address." }, { status: 400 });
  try {
    return Response.json({ holdings: await walletHoldings(wallet) });
  } catch (err) {
    return fail(err);
  }
}
