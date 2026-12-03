// POST /api/execute { signedTransaction, requestId } → Jupiter lands the signed swap.
import { execute } from "@/lib/jupiter";
import { fail } from "@/lib/http";

export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const { signedTransaction, requestId } = (await request.json()) as { signedTransaction?: string; requestId?: string };
    if (!signedTransaction || !requestId) return Response.json({ error: "Missing transaction." }, { status: 400 });
    const r = await execute(signedTransaction, requestId);
    if (r.status !== "Success") {
      return Response.json({ ok: false, signature: r.signature ?? null, error: r.error ?? "The payment didn't go through. Nothing was taken." }, { status: 200 });
    }
    return Response.json({ ok: true, signature: r.signature, receivedRaw: r.outputAmountResult ?? null });
  } catch (err) {
    return fail(err);
  }
}
