"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Card, ConnectButton, Notice, Shell, Spinner } from "@/components/ui";
import { decodeRequest, encodeRequest, formatFiat, formatToken, SETTLE_TOKENS, shortAddr, USDC_MINT, WSOL_MINT, type BillInfo, type Holding, type PaymentRequest, type Quote } from "@/lib/payment";
import { signTransaction, type Connected } from "@/lib/wallet";

const MIN_LIQUIDITY_USD = 20_000; // below this a token is too thinly traded to pay with
const SOL_FEE_RESERVE_USD = 0.6; // leave some SOL for network fees

export default function PayPage() {
  return (
    <Suspense fallback={null}>
      <PayView />
    </Suspense>
  );
}

function PayView() {
  const params = useSearchParams();
  const req = useMemo(() => decodeRequest(new URLSearchParams(params.toString())), [params]);
  if ("error" in req) {
    return (
      <Shell narrow>
        <Card className="mt-10 text-center text-bad">{req.error}</Card>
      </Shell>
    );
  }
  return <Pay req={req} />;
}

type Done = { signature: string; paid: string; received: number | null };

function Pay({ req }: { req: PaymentRequest }) {
  const query = encodeRequest(req);
  const [bill, setBill] = useState<BillInfo | null>(null);
  const settle = SETTLE_TOKENS[req.recv];
  const [wallet, setWallet] = useState<Connected | null>(null);
  const [holdings, setHoldings] = useState<Holding[] | null>(null);
  const [loadingHoldings, setLoadingHoldings] = useState(false);
  const [selected, setSelected] = useState<Holding | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [paying, setPaying] = useState<null | "sign" | "send">(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    fetch(`/api/bill?amount=${req.amount}&cur=${req.cur}&recv=${req.recv}`)
      .then((r) => r.json())
      .then((r) => !r.error && setBill(r))
      .catch(() => {});
  }, [req.amount, req.cur, req.recv]);

  useEffect(() => {
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);

  const billUsd = bill?.billUsd ?? null;

  const onConnected = async (c: Connected) => {
    setWallet(c);
    setError(null);
    setLoadingHoldings(true);
    try {
      const r = await (await fetch(`/api/holdings?wallet=${c.address}`)).json();
      if (r.error) throw new Error(r.error);
      // Native SOL is what wallets show as "SOL"; skip wrapped-SOL accounts to avoid two "SOL" rows.
      setHoldings((r.holdings as Holding[]).filter((h) => h.native || h.mint !== WSOL_MINT));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoadingHoldings(false);
    }
  };

  const getQuote = useCallback(
    async (h: Holding) => {
      if (!wallet) return;
      setSelected(h);
      setQuote(null);
      setError(null);
      setQuoting(true);
      try {
        const r = await (
          await fetch("/api/quote", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ request: query, payer: wallet.address, mint: h.mint }),
          })
        ).json();
        if (r.error) throw new Error(r.error);
        setQuote(r);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setQuoting(false);
      }
    },
    [wallet, query],
  );

  const pay = async () => {
    if (!wallet || !quote) return;
    setError(null);
    try {
      setPaying("sign");
      const signed = await signTransaction(wallet, quote.transaction);
      setPaying("send");
      const r = await (
        await fetch(quote.kind === "swap" ? "/api/execute" : "/api/send", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(quote.kind === "swap" ? { signedTransaction: signed, requestId: quote.requestId } : { signedTransaction: signed }),
        })
      ).json();
      if (!r.ok) throw new Error(r.error ?? "The payment didn't go through.");
      setDone({
        signature: r.signature,
        paid: `${formatToken(quote.inAmount)} ${quote.symbol}`,
        received: r.receivedRaw ? Number(r.receivedRaw) / 10 ** settle.decimals : quote.kind === "transfer" ? quote.billSettle : null,
      });
    } catch (e) {
      const msg = (e as Error).message || "";
      setError(/reject|cancel|denied|declined/i.test(msg) ? "You cancelled in your wallet. Nothing was paid." : msg);
    } finally {
      setPaying(null);
    }
  };

  const can = (h: Holding) => {
    if (!billUsd) return { ok: false, why: "" };
    const spendable = h.valueUsd - (h.native ? SOL_FEE_RESERVE_USD : 0);
    const direct = h.mint === settle.mint; // already holds what the shop wants: a plain transfer
    if (spendable < billUsd * (direct ? 1 : 1.02)) return { ok: false, why: "Not enough" };
    if (!direct && h.mint !== USDC_MINT && h.liquidityUsd < MIN_LIQUIDITY_USD) return { ok: false, why: "Too little trading" };
    return { ok: true, why: "" };
  };

  const sorted = holdings ? [...holdings].sort((a, b) => Number(can(b).ok) - Number(can(a).ok) || b.valueUsd - a.valueUsd) : null;
  const expired = quote ? now >= quote.expiresAt - 2 : false;

  if (done) {
    return (
      <Shell narrow>
        <Card className="mt-4 py-10 text-center">
          <div className="pop mx-auto grid h-20 w-20 place-items-center rounded-full bg-brand text-4xl text-white">✓</div>
          <h1 className="mt-5 text-2xl font-semibold">Payment sent</h1>
          <p className="num mt-1 text-4xl font-bold tracking-tight">{formatFiat(req.amount, req.cur)}</p>
          <p className="mt-1 text-soft">to {req.name || shortAddr(req.to)}</p>
          <dl className="num mx-auto mt-6 max-w-xs space-y-1.5 text-left text-sm">
            <Row k="You paid" v={done.paid} />
            {done.received !== null && <Row k="They received" v={`${formatToken(done.received, 2)} ${settle.symbol}`} />}
          </dl>
          <a
            href={`https://solscan.io/tx/${done.signature}`}
            target="_blank"
            rel="noreferrer"
            className="mt-6 inline-block rounded-xl border border-line px-4 py-2 text-sm hover:bg-cream"
          >
            View receipt on Solscan
          </a>
        </Card>
      </Shell>
    );
  }

  return (
    <Shell narrow>
      <Card className="mt-4 text-center">
        <p className="text-sm font-medium text-soft">{req.name ? `Pay ${req.name}` : `Pay ${shortAddr(req.to)}`}</p>
        <p className="num mt-1 text-5xl font-bold tracking-tight">{formatFiat(req.amount, req.cur)}</p>
        {req.note && <p className="mt-2 text-soft">{req.note}</p>}
        <p className="num mt-3 text-sm text-soft">{bill ? `= ${formatToken(bill.billSettle, 2)} ${bill.settleSymbol} at today's market price` : " "}</p>
      </Card>

      <div className="mt-4 space-y-4">
        {!wallet ? (
          <Card>
            <p className="mb-4 text-center text-soft">
              Pay with any token in your Solana wallet. The shop receives {settle.symbol === "USDC" ? "USDC" : `${settle.symbol} (digital naira)`}.
            </p>
            <ConnectButton onConnected={onConnected} label="Connect wallet to pay" />
          </Card>
        ) : (
          <Card className="p-4">
            <div className="flex items-center justify-between px-2 pb-3">
              <h2 className="font-semibold">Pay with</h2>
              <span className="font-mono text-xs text-soft">{shortAddr(wallet.address)}</span>
            </div>
            {loadingHoldings && (
              <p className="flex items-center justify-center gap-2 py-6 text-soft">
                <Spinner /> Checking your wallet
              </p>
            )}
            {sorted && sorted.length === 0 && <p className="px-2 py-6 text-center text-soft">This wallet has no tokens on Solana yet.</p>}
            <ul className="space-y-1">
              {sorted?.slice(0, 12).map((h) => {
                const c = can(h);
                const active = selected?.mint === h.mint && selected.native === h.native;
                return (
                  <li key={h.mint + h.native}>
                    <button
                      disabled={!c.ok || quoting || paying !== null}
                      onClick={() => getQuote(h)}
                      className={`flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition ${
                        active ? "bg-brand-soft ring-2 ring-brand" : c.ok ? "hover:bg-cream" : "opacity-45"
                      }`}
                    >
                      {h.image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={h.image} alt="" className="h-9 w-9 rounded-full bg-cream" />
                      ) : (
                        <span className="grid h-9 w-9 place-items-center rounded-full bg-cream text-xs font-semibold">{h.symbol.slice(0, 3)}</span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold">{h.symbol}</span>
                        <span className="num block truncate text-xs text-soft">
                          {formatToken(h.balance)} · ${h.valueUsd.toFixed(2)}
                        </span>
                      </span>
                      <span className="text-xs text-soft">{c.ok ? (active && quoting ? <Spinner /> : "") : c.why}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </Card>
        )}

        {quoting && (
          <Notice tone="info">
            <span className="flex items-center gap-2">
              <Spinner /> Finding the best price for {selected?.symbol}…
            </span>
          </Notice>
        )}

        {quote && !quoting && (
          <Card>
            <p className="text-center text-sm text-soft">You pay</p>
            <p className="num mt-1 text-center text-3xl font-bold">
              {formatToken(quote.inAmount)} {quote.symbol}
            </p>
            <dl className="num mt-5 space-y-2 text-sm">
              <Row k="Bill" v={`${formatFiat(req.amount, req.cur)} = ${formatToken(quote.billSettle, 2)} ${quote.settleSymbol}`} />
              <Row k="Shop receives at least" v={`${formatToken(quote.minReceived, 2)} ${quote.settleSymbol}`} />
              {quote.kind === "swap" && (
                <Row
                  k="Market value of what you pay"
                  v={`$${quote.inUsd.toFixed(2)} (${quote.extraPct >= 0 ? "+" : ""}${quote.extraPct.toFixed(1)}%)`}
                  hint="Compared with CoinGecko's live market price. The difference covers swap fees and price movement."
                />
              )}
              <Row k="Network cost" v={quote.networkCostUsd < 0.01 ? "under $0.01" : `$${quote.networkCostUsd.toFixed(2)}`} />
            </dl>
            <div className="mt-4 space-y-2">
              {quote.warnings.map((w) => (
                <Notice key={w} tone="warn">
                  {w}
                </Notice>
              ))}
              {quote.blocked && <Notice tone="bad">{quote.blocked}</Notice>}
            </div>
            {!quote.blocked &&
              (expired ? (
                <button
                  onClick={() => selected && getQuote(selected)}
                  className="mt-5 w-full rounded-2xl border border-line px-5 py-4 text-lg font-semibold hover:bg-cream"
                >
                  Price expired. Get a new one
                </button>
              ) : (
                <button
                  onClick={pay}
                  disabled={paying !== null}
                  className="mt-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-brand px-5 py-4 text-lg font-semibold text-white hover:bg-brand-dark disabled:opacity-70"
                >
                  {paying && <Spinner />}
                  {paying === "sign" ? "Approve in your wallet…" : paying === "send" ? "Sending payment…" : `Pay ${formatFiat(req.amount, req.cur)}`}
                </button>
              ))}
            {!quote.blocked && !expired && !paying && (
              <p className="num mt-2 text-center text-xs text-soft">Price held for {Math.max(0, quote.expiresAt - 2 - now)}s</p>
            )}
          </Card>
        )}

        {error && <Notice tone="bad">{error}</Notice>}

        <p className="px-4 text-center text-xs text-soft">
          Prices from CoinGecko, swaps routed by Jupiter. Your wallet shows exactly what you&apos;re signing before anything moves.{" "}
          <Link href="/" className="underline">
            Make your own payment link
          </Link>
        </p>
      </div>
    </Shell>
  );
}

function Row({ k, v, hint }: { k: string; v: string; hint?: string }) {
  return (
    <div className="flex justify-between gap-4" title={hint}>
      <dt className="text-soft">{k}</dt>
      <dd className="text-right font-medium">{v}</dd>
    </div>
  );
}
