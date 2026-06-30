// src/services/wallet.service.ts
//
// Custodial keypair lifecycle: each user gets one freshly generated Solana
// keypair as their deposit address; the platform holds one more as the
// central treasury. Private keys are encrypted at rest (see lib/encryption)
// and only ever decrypted in-memory for the duration of a signing operation.
import { Keypair } from '@solana/web3.js';
import { WalletType, type Wallet } from '@prisma/client';
import prisma from '../lib/prisma';
import { encrypt, decrypt } from '../lib/encryption';
import Logger from '../utils/logger';

function persistableKeypair(keypair: Keypair) {
  const secretKeyB64 = Buffer.from(keypair.secretKey).toString('base64');
  const enc = encrypt(secretKeyB64);
  return {
    address: keypair.publicKey.toBase58(),
    encryptedSecretKey: enc.ciphertext,
    iv: enc.iv,
    authTag: enc.authTag,
  };
}

export async function createDepositWallet(userId: string): Promise<Wallet> {
  const existing = await prisma.wallet.findUnique({ where: { userId } });
  if (existing) return existing;

  const keypair = Keypair.generate();
  const { address, encryptedSecretKey, iv, authTag } = persistableKeypair(keypair);

  const wallet = await prisma.wallet.create({
    data: { userId, type: WalletType.DEPOSIT, address, encryptedSecretKey, iv, authTag },
  });
  Logger.info(`Created deposit wallet ${address} for user ${userId}`);
  return wallet;
}

/** Idempotently ensures the singleton treasury wallet exists and returns it. */
export async function getOrCreateTreasuryWallet(): Promise<Wallet> {
  const existing = await prisma.wallet.findFirst({ where: { type: WalletType.TREASURY } });
  if (existing) return existing;

  const keypair = Keypair.generate();
  const { address, encryptedSecretKey, iv, authTag } = persistableKeypair(keypair);

  const wallet = await prisma.wallet.create({
    data: { type: WalletType.TREASURY, address, encryptedSecretKey, iv, authTag },
  });
  Logger.warn(
    `Created NEW treasury wallet ${address} — fund it with devnet SOL before running sweeps/payouts.`
  );
  return wallet;
}

export function loadKeypair(wallet: Wallet): Keypair {
  const secretKeyB64 = decrypt({
    ciphertext: wallet.encryptedSecretKey,
    iv: wallet.iv,
    authTag: wallet.authTag,
  });
  return Keypair.fromSecretKey(Buffer.from(secretKeyB64, 'base64'));
}

export async function getDepositWalletForUser(userId: string): Promise<Wallet | null> {
  return prisma.wallet.findUnique({ where: { userId } });
}
