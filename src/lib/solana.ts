// Direct payments when the customer already holds the token the merchant wants
// (USDC or cNGN, no swap needed), and sending signed transactions.
// Uses a Solana RPC node: the public one by default, or SOLANA_RPC_URL if set.

import "server-only";
import { ComputeBudgetProgram, Connection, PublicKey, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
const RPC = process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
const conn = () => new Connection(RPC, "confirmed");
export const ATA_RENT_LAMPORTS = 2_039_280;
const PRIORITY_MICROLAMPORTS = 50_000;
const CU_LIMIT = 60_000;

export async function buildTokenTransfer(mintAddress: string, decimals: number, payer: string, merchant: string, amountRaw: bigint) {
  const c = conn();
  const mint = new PublicKey(mintAddress);
  const from = new PublicKey(payer);
  const to = new PublicKey(merchant);
  const fromAta = getAssociatedTokenAddressSync(mint, from);
  const toAta = getAssociatedTokenAddressSync(mint, to, true);

  const [fromInfo, toInfo, { blockhash, lastValidBlockHeight }] = await Promise.all([
    c.getTokenAccountBalance(fromAta).catch(() => null),
    c.getAccountInfo(toAta),
    c.getLatestBlockhash("confirmed"),
  ]);
  const balanceRaw = fromInfo ? BigInt(fromInfo.value.amount) : BigInt(0);

  const ixs = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: CU_LIMIT }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRIORITY_MICROLAMPORTS }),
    // Creates the merchant's token account if they don't have one yet (no-op otherwise).
    createAssociatedTokenAccountIdempotentInstruction(from, toAta, to, mint),
    createTransferCheckedInstruction(fromAta, mint, toAta, from, amountRaw, decimals),
  ];
  const msg = new TransactionMessage({ payerKey: from, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message();
  const tx = new VersionedTransaction(msg);

  const feeLamports = 5000 + Math.ceil((PRIORITY_MICROLAMPORTS * CU_LIMIT) / 1e6);
  return {
    transaction: Buffer.from(tx.serialize()).toString("base64"),
    lastValidBlockHeight,
    balanceRaw,
    networkLamports: feeLamports + (toInfo ? 0 : ATA_RENT_LAMPORTS),
  };
}

/** Send a signed transaction and wait (up to ~60s) for it to confirm. */
export async function sendAndConfirm(signedBase64: string): Promise<{ ok: boolean; signature: string; error?: string }> {
  const c = conn();
  const bytes = Buffer.from(signedBase64, "base64");
  const tx = VersionedTransaction.deserialize(bytes);
  const signature = await c.sendRawTransaction(bytes, { skipPreflight: false, maxRetries: 5 });
  const { lastValidBlockHeight } = await c.getLatestBlockhash("confirmed");
  try {
    const r = await c.confirmTransaction({ signature, blockhash: tx.message.recentBlockhash, lastValidBlockHeight: lastValidBlockHeight + 150 }, "confirmed");
    if (r.value.err) return { ok: false, signature, error: "The transaction failed on-chain." };
    return { ok: true, signature };
  } catch {
    return { ok: false, signature, error: "The network didn't confirm the payment in time. Check Solscan before trying again." };
  }
}
