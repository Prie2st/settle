// POST /api/send { signedTransaction } → sends a signed USDC transfer and waits for confirmation.
import { fail } from "@/lib/http";
import { sendAndConfirm } from "@/lib/solana";

export const maxDuration = 90;

export async function POST(request: Request) {
  try {
    const { signedTransaction } = (await request.json()) as { signedTransaction?: string };
    if (!signedTransaction) return Response.json({ error: "Missing transaction." }, { status: 400 });
    return Response.json(await sendAndConfirm(signedTransaction));
  } catch (err) {
    const msg = err instanceof Error && /insufficient|0x1\b/i.test(err.message) ? "Not enough balance to cover this payment and the network fee." : null;
    if (msg) return Response.json({ ok: false, error: msg });
    return fail(err);
  }
}
