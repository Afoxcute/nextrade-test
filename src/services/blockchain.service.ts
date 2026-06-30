// src/services/blockchain.service.ts
//
// Thin wrapper around @solana/web3.js + @solana/spl-token for the single
// chain this MVP targets: Solana devnet. Holds the one Connection instance
// the rest of the app shares.
import {
  Connection,
  PublicKey,
  Keypair,
  LAMPORTS_PER_SOL,
  Transaction,
  SystemProgram,
  SignatureStatus,
} from '@solana/web3.js';
import {
  getMint,
  getAccount,
  getAssociatedTokenAddress,
  createAssociatedTokenAccountInstruction,
  createTransferInstruction,
  TokenAccountNotFoundError,
} from '@solana/spl-token';
import Logger from '../utils/logger';
import { config } from '../config/env';

export const connection = new Connection(config.solana.rpcUrl, 'confirmed');

export function getTokenMint(): PublicKey {
  if (!config.solana.tokenMint) {
    throw new Error('SOLANA_TOKEN_MINT is not configured. Run scripts/create-test-token.ts first.');
  }
  return new PublicKey(config.solana.tokenMint);
}

export function isValidAddress(address: string): boolean {
  try {
    new PublicKey(address);
    return true;
  } catch {
    return false;
  }
}

export async function getSolBalance(address: string): Promise<number> {
  const lamports = await connection.getBalance(new PublicKey(address));
  return lamports / LAMPORTS_PER_SOL;
}

/** Token balance in human units (e.g. 12.5), 0 if the token account doesn't exist yet. */
export async function getTokenBalance(address: string): Promise<number> {
  try {
    const ata = await getAssociatedTokenAddress(getTokenMint(), new PublicKey(address));
    const account = await getAccount(connection, ata);
    const mintInfo = await getMint(connection, getTokenMint());
    return Number(account.amount) / 10 ** mintInfo.decimals;
  } catch (error) {
    if (error instanceof TokenAccountNotFoundError) return 0;
    Logger.error(`getTokenBalance failed for ${address}: ${error}`);
    return 0;
  }
}

async function ensureAssociatedTokenAccount(
  ownerPubkey: PublicKey,
  payerKeypair: Keypair,
  tx: Transaction
): Promise<PublicKey> {
  const ata = await getAssociatedTokenAddress(getTokenMint(), ownerPubkey);
  const info = await connection.getAccountInfo(ata);
  if (!info) {
    tx.add(
      createAssociatedTokenAccountInstruction(payerKeypair.publicKey, ata, ownerPubkey, getTokenMint())
    );
  }
  return ata;
}

/**
 * Sign and send a platform-token transfer from a custodial keypair to a destination address.
 * The sending keypair also pays the SOL transaction fee, so callers must ensure it holds
 * enough SOL first (see sweep.service's gas top-up logic).
 */
export async function sendTokenTransfer(
  fromKeypair: Keypair,
  toAddress: string,
  amountUi: number
): Promise<string> {
  const toPubkey = new PublicKey(toAddress);
  const mintInfo = await getMint(connection, getTokenMint());
  const rawAmount = BigInt(Math.round(amountUi * 10 ** mintInfo.decimals));

  const tx = new Transaction();
  const fromAta = await ensureAssociatedTokenAccount(fromKeypair.publicKey, fromKeypair, tx);
  const toAta = await ensureAssociatedTokenAccount(toPubkey, fromKeypair, tx);

  tx.add(createTransferInstruction(fromAta, toAta, fromKeypair.publicKey, rawAmount));

  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed');
  tx.recentBlockhash = blockhash;
  tx.feePayer = fromKeypair.publicKey;
  tx.sign(fromKeypair);

  const signature = await connection.sendRawTransaction(tx.serialize(), {
    skipPreflight: false,
  });
  Logger.info(`Submitted token transfer ${amountUi} -> ${toAddress}: ${signature}`);
  return signature;
}

export async function sendSolTransfer(
  fromKeypair: Keypair,
  toAddress: string,
  amountSol: number
): Promise<string> {
  const tx = new Transaction().add(
    SystemProgram.transfer({
      fromPubkey: fromKeypair.publicKey,
      toPubkey: new PublicKey(toAddress),
      lamports: Math.round(amountSol * LAMPORTS_PER_SOL),
    })
  );
  const { blockhash } = await connection.getLatestBlockhash('confirmed');
  tx.recentBlockhash = blockhash;
  tx.feePayer = fromKeypair.publicKey;
  tx.sign(fromKeypair);

  const signature = await connection.sendRawTransaction(tx.serialize());
  Logger.info(`Submitted SOL top-up ${amountSol} SOL -> ${toAddress}: ${signature}`);
  return signature;
}

/** Returns null while still pending, or the final status once the cluster has one. */
export async function getSignatureStatus(signature: string): Promise<SignatureStatus | null> {
  const res = await connection.getSignatureStatus(signature, { searchTransactionHistory: true });
  return res.value;
}

export async function getRecentSignatures(address: string, until?: string) {
  return connection.getSignaturesForAddress(new PublicKey(address), { until }, 'confirmed');
}
