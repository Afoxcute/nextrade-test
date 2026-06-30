// src/services/payout.service.ts
//
// Withdraws crypto to an external address. Balance is moved to `pending`
// synchronously (so it can't be double-spent by a concurrent request) before
// any on-chain action is attempted; confirmation.service finalizes or refunds
// it once the transfer's outcome is known.
import { PayoutStatus, LedgerEntryType } from '@prisma/client';
import prisma from '../lib/prisma';
import Logger from '../utils/logger';
import { config } from '../config/env';
import { isValidAddress, sendTokenTransfer, getTokenBalance, getSolBalance } from './blockchain.service';
import { getOrCreateTreasuryWallet, loadKeypair } from './wallet.service';
import * as ledgerService from './ledger.service';

const ASSET = config.solana.tokenSymbol;

export class InvalidPayoutAddressError extends Error {
  constructor() {
    super('Invalid destination address');
  }
}

export async function requestPayout(userId: string, toAddress: string, amount: number) {
  if (!isValidAddress(toAddress)) {
    throw new InvalidPayoutAddressError();
  }
  if (amount <= 0) {
    throw new Error('Amount must be positive');
  }

  // Hold first: this is the balance-safety boundary. If this throws InsufficientBalanceError
  // the caller (controller) maps it to a 400 before anything on-chain happens.
  await ledgerService.hold(userId, ASSET, amount, LedgerEntryType.PAYOUT_HOLD);

  const payout = await prisma.payoutTx.create({
    data: { userId, toAddress, asset: ASSET, amount, status: PayoutStatus.PENDING },
  });

  try {
    const treasury = await getOrCreateTreasuryWallet();
    const treasuryBalance = await getTokenBalance(treasury.address);
    if (treasuryBalance < amount) {
      throw new Error(
        `Treasury liquidity (${treasuryBalance} ${ASSET}) insufficient for payout of ${amount} ${ASSET}. ` +
          'Run a sweep cycle or fund the treasury directly.'
      );
    }

    const treasuryKeypair = loadKeypair(treasury);
    const signature = await sendTokenTransfer(treasuryKeypair, toAddress, amount);

    await prisma.payoutTx.update({
      where: { id: payout.id },
      data: { status: PayoutStatus.SUBMITTED, signature },
    });
  } catch (error: any) {
    Logger.error(`Payout ${payout.id} submission failed: ${error}`);
    await prisma.payoutTx.update({
      where: { id: payout.id },
      data: { status: PayoutStatus.FAILED, errorMessage: error?.message ?? 'Unknown error' },
    });
    await ledgerService.releaseHold(userId, ASSET, amount, LedgerEntryType.PAYOUT_REFUND, payout.id);
    throw error;
  }

  return prisma.payoutTx.findUniqueOrThrow({ where: { id: payout.id } });
}

export async function getPayout(id: string, userId: string) {
  return prisma.payoutTx.findFirst({ where: { id, userId } });
}

export async function listPayouts(userId: string) {
  return prisma.payoutTx.findMany({ where: { userId }, orderBy: { createdAt: 'desc' } });
}
