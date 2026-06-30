// src/services/sweep.service.ts
//
// Funds must not sit idle in user-facing deposit wallets. Once a deposit
// wallet's on-chain token balance crosses SWEEP_THRESHOLD_AMOUNT, this moves
// the full balance into the central treasury wallet. This is pure custody
// housekeeping: the user's internal ledger balance was already credited at
// deposit-detection time and is untouched by sweeping.
import { WalletType, SweepStatus } from '@prisma/client';
import prisma from '../lib/prisma';
import Logger from '../utils/logger';
import { config } from '../config/env';
import { getSolBalance, getTokenBalance, sendSolTransfer, sendTokenTransfer } from './blockchain.service';
import { loadKeypair, getOrCreateTreasuryWallet } from './wallet.service';

const ASSET = config.solana.tokenSymbol;

async function ensureGasReserve(wallet: { address: string }, treasuryKeypair: ReturnType<typeof loadKeypair>) {
  const solBalance = await getSolBalance(wallet.address);
  if (solBalance < config.sweep.minSolReserve) {
    Logger.info(`Topping up gas for ${wallet.address}: ${solBalance} SOL < reserve ${config.sweep.minSolReserve}`);
    await sendSolTransfer(treasuryKeypair, wallet.address, config.sweep.gasTopupAmount);
    // Give the cluster a moment to land the top-up before spending it; devnet 'confirmed' commitment
    // is usually enough, but a short wait avoids racing the same slot in the common case.
    await new Promise((r) => setTimeout(r, 2000));
  }
}

export async function runSweepCycle(): Promise<{ swept: number; skipped: number }> {
  const depositWallets = await prisma.wallet.findMany({ where: { type: WalletType.DEPOSIT } });
  const treasury = await getOrCreateTreasuryWallet();
  const treasuryKeypair = loadKeypair(treasury);

  let swept = 0;
  let skipped = 0;

  for (const wallet of depositWallets) {
    const tokenBalance = await getTokenBalance(wallet.address);
    if (tokenBalance < config.sweep.thresholdAmount) {
      skipped++;
      continue;
    }

    const sweepTx = await prisma.sweepTx.create({
      data: {
        walletId: wallet.id,
        toAddress: treasury.address,
        asset: ASSET,
        amount: tokenBalance,
        status: SweepStatus.PENDING,
      },
    });

    try {
      await ensureGasReserve(wallet, treasuryKeypair);
      const depositKeypair = loadKeypair(wallet);
      const signature = await sendTokenTransfer(depositKeypair, treasury.address, tokenBalance);

      await prisma.sweepTx.update({
        where: { id: sweepTx.id },
        data: { status: SweepStatus.SUBMITTED, signature },
      });
      swept++;
    } catch (error: any) {
      Logger.error(`Sweep failed for wallet ${wallet.address}: ${error}`);
      await prisma.sweepTx.update({
        where: { id: sweepTx.id },
        data: {
          status: SweepStatus.FAILED,
          errorMessage: error?.message ?? 'Unknown error',
          retryCount: { increment: 1 },
        },
      });
    }
  }

  Logger.info(`Sweep cycle complete: ${swept} swept, ${skipped} below threshold`);
  return { swept, skipped };
}
