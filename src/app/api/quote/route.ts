// POST /api/quote { request: "<payment link query>", payer, mint } → a ready-to-sign payment.
import { fail } from "@/lib/http";
import { BASE58, decodeRequest } from "@/lib/payment";
import { buildQuote } from "@/lib/quote";

export const maxDuration = 30;

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { request?: string; payer?: string; mint?: string };
    const req = decodeRequest(new URLSearchParams(body.request ?? ""));
    if ("error" in req) return Response.json({ error: req.error }, { status: 400 });
    if (!BASE58.test(body.payer ?? "") || !BASE58.test(body.mint ?? "")) return Response.json({ error: "Invalid wallet or token." }, { status: 400 });
    return Response.json(await buildQuote(req, body.payer!, body.mint!));
  } catch (err) {
    return fail(err);
  }
}
