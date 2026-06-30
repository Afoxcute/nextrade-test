// src/services/ledger.service.ts
//
// Internal balance bookkeeping. Every change to a user's balance happens
// inside a single Prisma transaction alongside an append-only LedgerEntry,
// so the running `available`/`pending` totals on Balance are always
// reconstructable/auditable from the ledger.
import { Prisma, LedgerEntryType } from '@prisma/client';
import prisma from '../lib/prisma';

export class InsufficientBalanceError extends Error {
  constructor(asset: string) {
    super(`Insufficient available balance in ${asset}`);
  }
}

async function getOrCreateBalance(
  tx: Prisma.TransactionClient,
  userId: string,
  asset: string
) {
  return tx.balance.upsert({
    where: { userId_asset: { userId, asset } },
    update: {},
    create: { userId, asset, available: 0, pending: 0 },
  });
}

/** Credits `available` balance (deposits, fiat onramp, payout refunds). */
export async function credit(
  userId: string,
  asset: string,
  amount: Prisma.Decimal | number | string,
  type: LedgerEntryType,
  referenceId?: string
) {
  return prisma.$transaction(async (tx) => {
    const balance = await getOrCreateBalance(tx, userId, asset);
    const updated = await tx.balance.update({
      where: { id: balance.id },
      data: { available: { increment: amount } },
    });
    await tx.ledgerEntry.create({
      data: {
        userId,
        asset,
        type,
        amount,
        balanceAfter: updated.available,
        referenceId,
      },
    });
    return updated;
  });
}

/**
 * Moves `amount` from `available` to `pending` for a payout/offramp request.
 * Throws InsufficientBalanceError if the user doesn't have enough available.
 *
 * The available->pending move is a single conditional UPDATE (`WHERE available >= amount`),
 * not a separate read-then-write — Prisma's default Read Committed isolation does not lock
 * rows on SELECT, so a naive "read balance, check in app code, then update" sequence lets two
 * concurrent holds both pass the check against the same starting balance and both succeed,
 * driving `available` negative. The conditional UPDATE makes the check-and-decrement atomic
 * at the database level regardless of isolation level.
 */
export async function hold(
  userId: string,
  asset: string,
  amount: Prisma.Decimal | number | string,
  type: LedgerEntryType,
  referenceId?: string
) {
  return prisma.$transaction(async (tx) => {
    await getOrCreateBalance(tx, userId, asset); // ensure the row exists before the conditional update

    const rows = await tx.$queryRaw<Array<{ id: string; available: Prisma.Decimal; pending: Prisma.Decimal }>>`
      UPDATE "balances"
      SET "available" = "available" - ${amount}::numeric,
          "pending" = "pending" + ${amount}::numeric,
          "updatedAt" = now()
      WHERE "userId" = ${userId} AND "asset" = ${asset} AND "available" >= ${amount}::numeric
      RETURNING "id", "available", "pending"
    `;

    if (rows.length === 0) {
      throw new InsufficientBalanceError(asset);
    }
    const updated = rows[0];

    await tx.ledgerEntry.create({
      data: {
        userId,
        asset,
        type,
        amount: new Prisma.Decimal(amount).negated(),
        balanceAfter: updated.available,
        referenceId,
      },
    });
    return updated;
  });
}

/** Finalizes a held amount once the on-chain transfer is confirmed: removes it from `pending` permanently. */
export async function settleHold(
  userId: string,
  asset: string,
  amount: Prisma.Decimal | number | string,
  type: LedgerEntryType,
  referenceId?: string
) {
  return prisma.$transaction(async (tx) => {
    const balance = await getOrCreateBalance(tx, userId, asset);
    const updated = await tx.balance.update({
      where: { id: balance.id },
      data: { pending: { decrement: amount } },
    });
    await tx.ledgerEntry.create({
      data: {
        userId,
        asset,
        type,
        amount: 0,
        balanceAfter: updated.available,
        referenceId,
      },
    });
    return updated;
  });
}

/** Refunds a held amount back to `available` when the on-chain transfer permanently fails. */
export async function releaseHold(
  userId: string,
  asset: string,
  amount: Prisma.Decimal | number | string,
  type: LedgerEntryType,
  referenceId?: string
) {
  return prisma.$transaction(async (tx) => {
    const balance = await getOrCreateBalance(tx, userId, asset);
    const updated = await tx.balance.update({
      where: { id: balance.id },
      data: { available: { increment: amount }, pending: { decrement: amount } },
    });
    await tx.ledgerEntry.create({
      data: {
        userId,
        asset,
        type,
        amount,
        balanceAfter: updated.available,
        referenceId,
      },
    });
    return updated;
  });
}

export async function getBalances(userId: string) {
  return prisma.balance.findMany({ where: { userId } });
}
