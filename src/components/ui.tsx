"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { Wallet } from "@wallet-standard/base";
import { connectWallet, onWalletsChange, solanaWallets, type Connected } from "@/lib/wallet";

export function Shell({ children, narrow }: { children: React.ReactNode; narrow?: boolean }) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-5 py-5">
        <Link href="/" className="flex items-center gap-2 text-lg font-semibold tracking-tight">
          <span className="grid h-8 w-8 place-items-center rounded-full bg-brand text-sm font-bold text-white">S</span>
          Settle
        </Link>
        <span className="hidden text-sm text-soft sm:block">Any token in. USDC out.</span>
      </header>
      <main className={`mx-auto w-full flex-1 px-5 pb-16 ${narrow ? "max-w-md" : "max-w-5xl"}`}>{children}</main>
      <footer className="border-t border-line py-6 text-center text-xs text-soft">
        <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer" className="underline decoration-dotted hover:text-ink">
          Data by CoinGecko API
        </a>
        <span className="mx-2">·</span>Swaps by Jupiter<span className="mx-2">·</span>Payments on Solana
      </footer>
    </div>
  );
}

export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`rounded-3xl border border-line bg-card p-6 shadow-[0_1px_0_rgba(0,0,0,0.03),0_12px_40px_-20px_rgba(23,32,27,0.25)] ${className}`}>{children}</div>;
}

export function Spinner() {
  return <span className="spinner" aria-hidden />;
}

export function Notice({ tone, children }: { tone: "warn" | "bad" | "good" | "info"; children: React.ReactNode }) {
  const cls = {
    warn: "bg-warn-soft text-warn",
    bad: "bg-bad-soft text-bad",
    good: "bg-brand-soft text-brand-dark",
    info: "bg-cream text-soft",
  }[tone];
  return (
    <div className={`rounded-2xl px-4 py-3 text-sm ${cls}`} role={tone === "bad" ? "alert" : undefined}>
      {children}
    </div>
  );
}

/** "Connect wallet" button with a picker when more than one wallet is installed. */
export function ConnectButton({ onConnected, label = "Connect wallet", className = "" }: { onConnected: (c: Connected) => void; label?: string; className?: string }) {
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const id = setTimeout(() => setWallets(solanaWallets()), 0);
    const off = onWalletsChange(() => setWallets(solanaWallets()));
    return () => {
      clearTimeout(id);
      off();
    };
  }, []);

  const pick = async (w: Wallet) => {
    setOpen(false);
    setBusy(true);
    setError(null);
    try {
      onConnected(await connectWallet(w));
    } catch (e) {
      setError((e as Error).message || "Connection cancelled.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => (wallets.length === 1 ? pick(wallets[0]) : setOpen((o) => !o))}
        disabled={busy}
        className={`flex w-full items-center justify-center gap-2 rounded-2xl bg-ink px-5 py-3.5 font-semibold text-white hover:bg-black disabled:opacity-60 ${className}`}
      >
        {busy && <Spinner />}
        {label}
      </button>
      {open && (
        <div className="absolute inset-x-0 z-20 mt-2 rounded-2xl border border-line bg-card p-2 shadow-xl">
          {wallets.length === 0 ? (
            <p className="p-3 text-sm text-soft">
              No Solana wallet found in this browser. Install{" "}
              <a className="underline" href="https://phantom.com" target="_blank" rel="noreferrer">
                Phantom
              </a>{" "}
              or Solflare, or open this page inside your wallet app&apos;s browser.
            </p>
          ) : (
            wallets.map((w) => (
              <button key={w.name} type="button" onClick={() => pick(w)} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-cream">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={w.icon} alt="" className="h-7 w-7 rounded-lg" />
                {w.name}
              </button>
            ))
          )}
        </div>
      )}
      {error && <p className="mt-2 text-center text-sm text-bad">{error}</p>}
    </div>
  );
}
