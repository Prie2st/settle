"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import QRCode from "qrcode";
import { Card, Notice, Shell, Spinner } from "@/components/ui";
import { decodeRequest, encodeRequest, formatFiat, formatToken, SETTLE_TOKENS, shortAddr, type PaymentRequest, type PaymentStatus } from "@/lib/payment";

export default function RequestPage() {
  return (
    <Suspense fallback={null}>
      <RequestView />
    </Suspense>
  );
}

function RequestView() {
  const params = useSearchParams();
  const req = useMemo(() => decodeRequest(new URLSearchParams(params.toString())), [params]);
  if ("error" in req) {
    return (
      <Shell narrow>
        <Card className="mt-10 text-center">
          <p className="text-bad">{req.error}</p>
          <Link href="/" className="mt-4 inline-block underline">
            Create a new payment
          </Link>
        </Card>
      </Shell>
    );
  }
  return <Request req={req} />;
}

function Request({ req }: { req: PaymentRequest }) {
  const [origin, setOrigin] = useState("");
  const [qr, setQr] = useState<string | null>(null);
  const [status, setStatus] = useState<PaymentStatus>({ paid: false });
  const [copied, setCopied] = useState(false);
  const query = encodeRequest(req);
  const payUrl = origin ? `${origin}/pay?${query}` : "";

  useEffect(() => {
    const id = setTimeout(() => setOrigin(window.location.origin), 0);
    return () => clearTimeout(id);
  }, []);

  useEffect(() => {
    if (!payUrl) return;
    QRCode.toDataURL(payUrl, { margin: 1, width: 560, color: { dark: "#17201b", light: "#ffffff" }, errorCorrectionLevel: "M" }).then(setQr);
  }, [payUrl]);

  // Watch the merchant's wallet for the incoming USDC.
  useEffect(() => {
    if (status.paid) return;
    let live = true;
    const check = async () => {
      try {
        const r = (await (await fetch(`/api/status?${query}`)).json()) as PaymentStatus;
        if (live && r.paid) setStatus(r);
      } catch {}
    };
    check();
    const id = setInterval(check, 6000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [query, status.paid]);

  const share = async () => {
    const text = `${req.name ? req.name + ": " : ""}pay ${formatFiat(req.amount, req.cur)}${req.note ? " for " + req.note : ""}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: "Payment request", text, url: payUrl });
        return;
      } catch {}
    }
    await navigator.clipboard.writeText(payUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <Shell narrow>
      <Card className="mt-4 text-center">
        {status.paid ? (
          <div className="py-6">
            <div className="pop mx-auto grid h-20 w-20 place-items-center rounded-full bg-brand text-4xl text-white">✓</div>
            <h1 className="mt-5 text-2xl font-semibold">Paid</h1>
            <p className="num mt-1 text-4xl font-bold tracking-tight">{formatFiat(req.amount, req.cur)}</p>
            <p className="num mt-2 text-soft">
              {formatToken(status.amount, 2)} {status.symbol} received
            </p>
            <p className="mt-1 text-sm text-soft">{new Date(status.at).toLocaleString()}</p>
            <a
              href={`https://solscan.io/tx/${status.tx}`}
              target="_blank"
              rel="noreferrer"
              className="mt-5 inline-block rounded-xl border border-line px-4 py-2 text-sm hover:bg-cream"
            >
              View on Solscan
            </a>
          </div>
        ) : (
          <>
            {req.name && <p className="text-sm font-medium text-soft">{req.name}</p>}
            <p className="num mt-1 text-5xl font-bold tracking-tight">{formatFiat(req.amount, req.cur)}</p>
            {req.note && <p className="mt-2 text-soft">{req.note}</p>}

            <div className="mx-auto mt-6 aspect-square w-full max-w-[280px] rounded-2xl border border-line bg-white p-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {qr ? <img src={qr} alt="QR code to pay this request" className="h-full w-full" /> : <div className="h-full w-full animate-pulse rounded-xl bg-cream" />}
            </div>
            <p className="mt-3 text-sm text-soft">Scan with a phone camera to pay with any Solana token</p>

            <div className="mt-5 grid grid-cols-2 gap-2">
              <button onClick={share} className="rounded-2xl bg-ink px-4 py-3 font-semibold text-white hover:bg-black">
                {copied ? "Link copied" : "Share link"}
              </button>
              <a href={payUrl || "#"} target="_blank" rel="noreferrer" className="rounded-2xl border border-line px-4 py-3 font-semibold hover:bg-cream">
                Open pay page
              </a>
            </div>

            <div className="mt-6 flex items-center justify-center gap-2 text-sm text-soft" aria-live="polite">
              <Spinner /> Waiting for payment
            </div>
          </>
        )}
      </Card>

      <div className="mt-4 space-y-3">
        <Notice tone="info">
          {SETTLE_TOKENS[req.recv].symbol} goes to <span className="font-mono">{shortAddr(req.to)}</span>. Confirmation here can take up to a minute after the customer pays;
          their screen confirms instantly.
        </Notice>
        <Link href="/" className="block text-center text-sm text-soft underline">
          New payment
        </Link>
      </div>
    </Shell>
  );
}
