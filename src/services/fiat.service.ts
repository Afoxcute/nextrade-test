// src/services/fiat.service.ts
//
// Mocked fiat on/off-ramp "provider" integration. No real banking rails are
// involved — this simulates the async, sometimes-failing nature of a real
// provider (Stripe/Wise/MoonPay-style) callback so the rest of the system
// has something realistic to handle. A 1:1 fiat-to-token rate is assumed for
// simplicity (this MVP's token already stands in for a USD-pegged asset).
import { FiatDirection, FiatStatus, LedgerEntryType } from '@prisma/client';
import { randomUUID } from 'crypto';
import prisma from '../lib/prisma';
import Logger from '../utils/logger';
import { config } from '../config/env';
import * as ledgerService from './ledger.service';
import { InsufficientBalanceError } from './ledger.service';

const ASSET = config.solana.tokenSymbol;
const SIMULATED_PROCESSING_MS = 1500;
const SIMULATED_FAILURE_RATE = 0.1;

export class InvalidFiatAmountError extends Error {
  constructor() {
    super('Amount must be positive');
  }
}

export async function initiateOnramp(userId: string, amountFiat: number, currency = 'USD') {
  if (amountFiat <= 0) throw new InvalidFiatAmountError();

  const providerRef = `mock_onramp_${randomUUID()}`;
  const tx = await prisma.fiatTx.create({
    data: {
      userId,
      direction: FiatDirection.ONRAMP,
      amountFiat,
      currency,
      asset: ASSET,
      amountCrypto: amountFiat,
      status: FiatStatus.PENDING,
      providerRef,
    },
  });

  // Fire-and-forget simulated provider callback, mirroring a real webhook-driven integration.
  setTimeout(() => settleOnramp(tx.id).catch((e) => Logger.error(`onramp settle failed: ${e}`)), SIMULATED_PROCESSING_MS);

  return tx;
}

async function settleOnramp(id: string) {
  const tx = await prisma.fiatTx.findUnique({ where: { id } });
  if (!tx || tx.status !== FiatStatus.PENDING) return;

  const succeeded = Math.random() > SIMULATED_FAILURE_RATE;
  if (!succeeded) {
    await prisma.fiatTx.update({
      where: { id },
      data: { status: FiatStatus.FAILED, errorMessage: 'Mock provider declined the on-ramp (simulated)' },
    });
    Logger.warn(`Fiat onramp ${id} failed (simulated)`);
    return;
  }

  await ledgerService.credit(tx.userId, tx.asset, tx.amountCrypto, LedgerEntryType.FIAT_ONRAMP, tx.id);
  await prisma.fiatTx.update({ where: { id }, data: { status: FiatStatus.COMPLETED } });
  Logger.info(`Fiat onramp ${id} completed: credited ${tx.amountCrypto} ${tx.asset}`);
}

export async function initiateOfframp(userId: string, amountFiat: number, currency = 'USD') {
  if (amountFiat <= 0) throw new InvalidFiatAmountError();
  const amountCrypto = amountFiat;

  // Hold synchronously so the user's available balance reflects the pending withdrawal immediately.
  await ledgerService.hold(userId, ASSET, amountCrypto, LedgerEntryType.FIAT_OFFRAMP);

  const providerRef = `mock_offramp_${randomUUID()}`;
  const tx = await prisma.fiatTx.create({
    data: {
      userId,
      direction: FiatDirection.OFFRAMP,
      amountFiat,
      currency,
      asset: ASSET,
      amountCrypto,
      status: FiatStatus.PENDING,
      providerRef,
    },
  });

  setTimeout(() => settleOfframp(tx.id).catch((e) => Logger.error(`offramp settle failed: ${e}`)), SIMULATED_PROCESSING_MS);

  return tx;
}

async function settleOfframp(id: string) {
  const tx = await prisma.fiatTx.findUnique({ where: { id } });
  if (!tx || tx.status !== FiatStatus.PENDING) return;

  const succeeded = Math.random() > SIMULATED_FAILURE_RATE;
  if (!succeeded) {
    await ledgerService.releaseHold(tx.userId, tx.asset, tx.amountCrypto, LedgerEntryType.FIAT_OFFRAMP, tx.id);
    await prisma.fiatTx.update({
      where: { id },
      data: { status: FiatStatus.FAILED, errorMessage: 'Mock provider declined the off-ramp (simulated)' },
    });
    Logger.warn(`Fiat offramp ${id} failed (simulated) — held balance refunded`);
    return;
  }

  // Held amount is simply removed from `pending` for good; it has left the platform as fiat.
  await prisma.balance.update({
    where: { userId_asset: { userId: tx.userId, asset: tx.asset } },
    data: { pending: { decrement: tx.amountCrypto } },
  });
  await prisma.fiatTx.update({ where: { id }, data: { status: FiatStatus.COMPLETED } });
  Logger.info(`Fiat offramp ${id} completed: debited ${tx.amountCrypto} ${tx.asset}`);
}

export async function getFiatTx(id: string, userId: string) {
  return prisma.fiatTx.findFirst({ where: { id, userId } });
}

export async function listFiatTx(userId: string) {
  return prisma.fiatTx.findMany({ where: { userId }, orderBy: { createdAt: 'desc' } });
}

export { InsufficientBalanceError };
