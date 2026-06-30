// src/services/deposit.service.ts
//
// Detects incoming token transfers to a user's custodial deposit address and
// credits their internal balance. Uses the wallet's `lastScannedSignature`
// as a cursor so re-scans don't reprocess old transactions, and relies on
// DepositTx.signature being unique so a crash/retry mid-credit can't double-credit.
import { Wallet, LedgerEntryType, DepositStatus } from '@prisma/client';
import { PublicKey } from '@solana/web3.js';
import prisma from '../lib/prisma';
import Logger from '../utils/logger';
import { config } from '../config/env';
import { connection, getRecentSignatures, getTokenMint } from './blockchain.service';
import { getAssociatedTokenAddress } from '@solana/spl-token';
import * as ledgerService from './ledger.service';

const ASSET = config.solana.tokenSymbol;

interface IncomingTransfer {
  signature: string;
  amount: number;
}

async function findIncomingTransfers(wallet: Wallet): Promise<IncomingTransfer[]> {
  const ownerPubkey = new PublicKey(wallet.address);
  const ata = await getAssociatedTokenAddress(getTokenMint(), ownerPubkey);

  const signatures = await getRecentSignatures(ata.toBase58(), wallet.lastScannedSignature ?? undefined);
  if (signatures.length === 0) return [];

  const transfers: IncomingTransfer[] = [];
  // getSignaturesForAddress returns newest-first; process oldest-first so the cursor advances correctly.
  for (const sigInfo of signatures.reverse()) {
    if (sigInfo.err) continue;
    try {
      const parsedTx = await connection.getParsedTransaction(sigInfo.signature, {
        maxSupportedTransactionVersion: 0,
      });
      if (!parsedTx?.meta) continue;

      const pre = parsedTx.meta.preTokenBalances?.find((b) => b.owner === wallet.address);
      const post = parsedTx.meta.postTokenBalances?.find((b) => b.owner === wallet.address);
      const preAmount = pre?.uiTokenAmount.uiAmount ?? 0;
      const postAmount = post?.uiTokenAmount.uiAmount ?? 0;
      const delta = postAmount - preAmount;

      if (delta > 0) {
        transfers.push({ signature: sigInfo.signature, amount: delta });
      }
    } catch (error) {
      Logger.error(`Failed to parse deposit tx ${sigInfo.signature}: ${error}`);
    }
  }
  return transfers;
}

/** Scans one wallet for new deposits, credits the user's balance, and advances the scan cursor. */
export async function scanWalletForDeposits(wallet: Wallet): Promise<number> {
  if (!wallet.userId) return 0;

  const transfers = await findIncomingTransfers(wallet);
  let creditedCount = 0;

  for (const transfer of transfers) {
    try {
      await prisma.$transaction(async (tx) => {
        const deposit = await tx.depositTx.create({
          data: {
            userId: wallet.userId!,
            walletId: wallet.id,
            signature: transfer.signature,
            asset: ASSET,
            amount: transfer.amount,
            status: DepositStatus.DETECTED,
          },
        });

        await tx.balance.upsert({
          where: { userId_asset: { userId: wallet.userId!, asset: ASSET } },
          update: { available: { increment: transfer.amount } },
          create: { userId: wallet.userId!, asset: ASSET, available: transfer.amount, pending: 0 },
        });
        const balance = await tx.balance.findUniqueOrThrow({
          where: { userId_asset: { userId: wallet.userId!, asset: ASSET } },
        });

        await tx.ledgerEntry.create({
          data: {
            userId: wallet.userId!,
            asset: ASSET,
            type: LedgerEntryType.DEPOSIT,
            amount: transfer.amount,
            balanceAfter: balance.available,
            referenceId: deposit.id,
          },
        });

        await tx.depositTx.update({ where: { id: deposit.id }, data: { status: DepositStatus.CREDITED } });
      });
      creditedCount++;
      Logger.info(`Credited deposit ${transfer.amount} ${ASSET} for user ${wallet.userId} (${transfer.signature})`);
    } catch (error: any) {
      // Unique constraint on signature means this deposit was already credited by a prior scan — safe to skip.
      if (error?.code === 'P2002') continue;
      Logger.error(`Failed to credit deposit ${transfer.signature}: ${error}`);
    }
  }

  if (transfers.length > 0) {
    await prisma.wallet.update({
      where: { id: wallet.id },
      data: { lastScannedSignature: transfers[transfers.length - 1].signature },
    });
  }

  return creditedCount;
}

export async function scanAllDepositWallets(): Promise<number> {
  const wallets = await prisma.wallet.findMany({ where: { userId: { not: null } } });
  let total = 0;
  for (const wallet of wallets) {
    total += await scanWalletForDeposits(wallet);
  }
  return total;
}
