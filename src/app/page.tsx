"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ConnectButton, Card, Shell } from "@/components/ui";
import { BASE58, CURRENCIES, encodeRequest, formatFiat, newId, shortAddr, type CurrencyCode, type RateInfo } from "@/lib/payment";

const STORE = "settle:merchant";

export default function CreatePage() {
  const router = useRouter();
  const [to, setTo] = useState("");
  const [name, setName] = useState("");
  const [cur, setCur] = useState<CurrencyCode>("usd");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [rate, setRate] = useState<RateInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Remember the merchant's wallet, name and currency on this device.
  useEffect(() => {
    const id = setTimeout(() => {
      try {
        const s = JSON.parse(localStorage.getItem(STORE) ?? "{}");
        if (s.to) setTo(s.to);
        if (s.name) setName(s.name);
        if (s.cur && CURRENCIES.some((c) => c.code === s.cur)) setCur(s.cur);
      } catch {}
    }, 0);
    return () => clearTimeout(id);
  }, []);

  useEffect(() => {
    let live = true;
    fetch(`/api/rate?cur=${cur}`)
      .then((r) => r.json())
      .then((r) => live && !r.error && setRate(r))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [cur]);

  const value = Number(amount.replace(/,/g, ""));
  const usdc = rate && value > 0 && rate.cur === cur ? value / rate.unitsPerUsdc : null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!BASE58.test(to.trim())) return setError("Enter the Solana wallet address where you want to receive USDC.");
    if (!(value > 0)) return setError("Enter the amount to charge.");
    setError(null);
    localStorage.setItem(STORE, JSON.stringify({ to: to.trim(), name: name.trim(), cur }));
    const q = encodeRequest({ to: to.trim(), amount: value, cur, name: name.trim(), note: note.trim(), id: newId(), t: Math.floor(Date.now() / 1000) });
    router.push(`/r?${q}`);
  };

  return (
    <Shell>
      <section className="grid items-start gap-10 pt-6 lg:grid-cols-[1fr_440px] lg:pt-14">
        <div className="lg:pt-6">
          <h1 className="text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
            Charge in your currency. <span className="text-brand">Get paid in USDC.</span>
          </h1>
          <p className="mt-5 max-w-xl text-lg text-soft text-pretty">
            Make a payment link or QR code for any amount in naira, shillings, pesos, euros or dollars. Your customer pays with whatever token
            they have on Solana. You receive digital dollars in seconds.
          </p>
          <ol className="mt-8 space-y-4">
            {[
              ["Create a link", "Enter the amount in your own currency. No sign-up, no fees from us."],
              ["Customer pays with anything", "SOL, BONK, JUP, USDT… we check the live price and make sure it covers your bill."],
              ["You get USDC", "It lands straight in your wallet. Your screen turns green when it arrives."],
            ].map(([t, d], i) => (
              <li key={t} className="flex gap-4">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-soft font-semibold text-brand-dark">{i + 1}</span>
                <div>
                  <p className="font-semibold">{t}</p>
                  <p className="text-soft">{d}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>

        <Card>
          <form onSubmit={submit} className="space-y-4">
            <h2 className="text-lg font-semibold">New payment</h2>

            <div>
              <label className="mb-1.5 block text-sm font-medium" htmlFor="amount">
                Amount
              </label>
              <div className="flex rounded-2xl border border-line bg-cream focus-within:ring-2 focus-within:ring-brand/40">
                <select
                  aria-label="Currency"
                  value={cur}
                  onChange={(e) => setCur(e.target.value as CurrencyCode)}
                  className="rounded-l-2xl bg-transparent py-3 pl-4 pr-2 font-medium outline-none"
                >
                  {CURRENCIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code.toUpperCase()}
                    </option>
                  ))}
                </select>
                <input
                  id="amount"
                  inputMode="decimal"
                  placeholder="0"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value.replace(/[^0-9.,]/g, ""))}
                  className="num min-w-0 flex-1 bg-transparent px-3 py-3 text-2xl font-semibold outline-none"
                />
              </div>
              <p className="num mt-1.5 h-5 text-sm text-soft">{usdc !== null ? `≈ ${usdc.toFixed(2)} USDC at today's rate` : ""}</p>
            </div>

            <div>
              <label className="mb-1.5 block text-sm font-medium" htmlFor="note">
                What&apos;s it for? <span className="font-normal text-soft">(optional)</span>
              </label>
              <input
                id="note"
                maxLength={120}
                placeholder="2 shirts, size M"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className="w-full rounded-2xl border border-line bg-cream px-4 py-3 outline-none focus:ring-2 focus:ring-brand/40"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-sm font-medium" htmlFor="name">
                Your business name <span className="font-normal text-soft">(optional)</span>
              </label>
              <input
                id="name"
                maxLength={60}
                placeholder="Ada's Shop"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-2xl border border-line bg-cream px-4 py-3 outline-none focus:ring-2 focus:ring-brand/40"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-sm font-medium" htmlFor="to">
                Receive USDC in this Solana wallet
              </label>
              {BASE58.test(to) ? (
                <div className="flex items-center justify-between rounded-2xl border border-line bg-cream px-4 py-3">
                  <span className="font-mono text-sm">{shortAddr(to)}</span>
                  <button type="button" onClick={() => setTo("")} className="text-sm text-soft underline">
                    Change
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  <ConnectButton onConnected={(c) => setTo(c.address)} label="Use my connected wallet" className="py-3 text-sm" />
                  <input
                    id="to"
                    placeholder="…or paste a wallet address"
                    spellCheck={false}
                    value={to}
                    onChange={(e) => setTo(e.target.value.trim())}
                    className="w-full rounded-2xl border border-line bg-cream px-4 py-3 font-mono text-sm outline-none placeholder:font-sans focus:ring-2 focus:ring-brand/40"
                  />
                </div>
              )}
            </div>

            {error && <p className="text-sm text-bad">{error}</p>}

            <button type="submit" className="w-full rounded-2xl bg-brand px-5 py-4 text-lg font-semibold text-white hover:bg-brand-dark">
              {value > 0 ? `Create link for ${formatFiat(value, cur)}` : "Create payment link"}
            </button>
          </form>
        </Card>
      </section>
    </Shell>
  );
}
