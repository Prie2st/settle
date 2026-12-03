// Connect any Solana wallet that supports the Wallet Standard (Phantom, Solflare,
// Backpack, ...) and ask it to sign. The wallet always shows the user what they sign.

"use client";

import { getWallets } from "@wallet-standard/app";
import type { Wallet, WalletAccount } from "@wallet-standard/base";

type ConnectFeature = { "standard:connect": { connect: () => Promise<{ accounts: readonly WalletAccount[] }> } };
type SignTxFeature = {
  "solana:signTransaction": {
    supportedTransactionVersions?: readonly (string | number)[];
    signTransaction: (...inputs: { account: WalletAccount; transaction: Uint8Array; chain?: string }[]) => Promise<readonly { signedTransaction: Uint8Array }[]>;
  };
};

export type Connected = { wallet: Wallet; account: WalletAccount; address: string };

export function solanaWallets(): Wallet[] {
  return getWallets()
    .get()
    .filter((w) => w.chains.some((c) => c.startsWith("solana:")) && "standard:connect" in w.features);
}

export function onWalletsChange(cb: () => void): () => void {
  const { on } = getWallets();
  const off1 = on("register", cb);
  const off2 = on("unregister", cb);
  return () => {
    off1();
    off2();
  };
}

export async function connectWallet(wallet: Wallet): Promise<Connected> {
  const feature = (wallet.features as unknown as ConnectFeature)["standard:connect"];
  const { accounts } = await feature.connect();
  const account = accounts.find((a) => a.chains.some((c) => c.startsWith("solana:"))) ?? accounts[0];
  if (!account) throw new Error("The wallet did not share an account.");
  return { wallet, account, address: account.address };
}

const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const toB64 = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};

/** Ask the wallet to sign a base64 transaction; returns the signed transaction as base64. */
export async function signTransaction(c: Connected, base64Tx: string): Promise<string> {
  const feature = (c.wallet.features as unknown as Partial<SignTxFeature>)["solana:signTransaction"];
  if (!feature) throw new Error(`${c.wallet.name} can't sign transactions here. Try Phantom, Solflare or Backpack.`);
  const [out] = await feature.signTransaction({ account: c.account, transaction: fromB64(base64Tx), chain: "solana:mainnet" });
  return toB64(out.signedTransaction);
}
