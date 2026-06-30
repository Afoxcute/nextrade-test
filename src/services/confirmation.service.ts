// src/services/confirmation.service.ts
//
// Polls outstanding on-chain submissions (payouts and sweeps) and resolves
// them to a terminal state. This is the system's main failure-handling path:
// Solana transactions can be dropped (blockhash expires ~60-90s after the
// node that received it moves on) without ever erroring synchronously, so a
// SUBMITTED status alone doesn't mean success — we only trust CONFIRMED.
import { PayoutStatus, SweepStatus, LedgerEntryType } from '@prisma/client';
import prisma from '../lib/prisma';
import Logger from '../utils/logger';
import { config } from '../config/env';
import { getSignatureStatus } from './blockchain.service';
import * as ledgerService from './ledger.service';

const ASSET = config.solana.tokenSymbol;
const MAX_ATTEMPTS = config.retry.maxAttempts;

export async function confirmPendingPayouts() {
  const pending = await prisma.payoutTx.findMany({ where: { status: PayoutStatus.SUBMITTED } });

  for (const payout of pending) {
    if (!payout.signature) continue;
    const status = await getSignatureStatus(payout.signature);

    if (status?.err) {
      await failPayout(payout.id, payout.userId, Number(payout.amount), JSON.stringify(status.err));
      continue;
    }

    if (status && (status.confirmationStatus === 'confirmed' || status.confirmationStatus === 'finalized')) {
      await prisma.payoutTx.update({ where: { id: payout.id }, data: { status: PayoutStatus.CONFIRMED } });
      await ledgerService.settleHold(payout.userId, ASSET, Number(payout.amount), LedgerEntryType.PAYOUT_CONFIRMED, payout.id);
      Logger.info(`Payout ${payout.id} confirmed (${payout.signature})`);
      continue;
    }

    // Still unknown to the cluster — could be in-flight or already dropped. Retry a bounded
    // number of times before treating it as a lost/expired transaction.
    if (payout.retryCount + 1 >= MAX_ATTEMPTS) {
      await failPayout(payout.id, payout.userId, Number(payout.amount), 'Transaction not confirmed after max retries (likely expired blockhash)');
    } else {
      await prisma.payoutTx.update({ where: { id: payout.id }, data: { retryCount: { increment: 1 } } });
    }
  }
}

async function failPayout(id: string, userId: string, amount: number, errorMessage: string) {
  await prisma.payoutTx.update({ where: { id }, data: { status: PayoutStatus.FAILED, errorMessage } });
  await ledgerService.releaseHold(userId, ASSET, amount, LedgerEntryType.PAYOUT_REFUND, id);
  Logger.warn(`Payout ${id} failed and refunded: ${errorMessage}`);
}

export async function confirmPendingSweeps() {
  const pending = await prisma.sweepTx.findMany({ where: { status: SweepStatus.SUBMITTED } });

  for (const sweep of pending) {
    if (!sweep.signature) continue;
    const status = await getSignatureStatus(sweep.signature);

    if (status?.err) {
      await prisma.sweepTx.update({
        where: { id: sweep.id },
        data: { status: SweepStatus.FAILED, errorMessage: JSON.stringify(status.err) },
      });
      continue;
    }

    if (status && (status.confirmationStatus === 'confirmed' || status.confirmationStatus === 'finalized')) {
      await prisma.sweepTx.update({ where: { id: sweep.id }, data: { status: SweepStatus.CONFIRMED } });
      Logger.info(`Sweep ${sweep.id} confirmed (${sweep.signature})`);
      continue;
    }

    if (sweep.retryCount + 1 >= MAX_ATTEMPTS) {
      // Leftover balance simply gets picked up again by the next sweep cycle since it's
      // still sitting in the deposit wallet — no ledger impact to undo here.
      await prisma.sweepTx.update({
        where: { id: sweep.id },
        data: { status: SweepStatus.FAILED, errorMessage: 'Transaction not confirmed after max retries', retryCount: { increment: 1 } },
      });
    } else {
      await prisma.sweepTx.update({ where: { id: sweep.id }, data: { retryCount: { increment: 1 } } });
    }
  }
}

export async function runConfirmationCycle() {
  await confirmPendingPayouts();
  await confirmPendingSweeps();
}
