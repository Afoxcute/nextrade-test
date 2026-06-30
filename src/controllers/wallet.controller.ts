import { Request, Response } from 'express';
import prisma from '../lib/prisma';
import { config } from '../config/env';
import { getDepositWalletForUser, createDepositWallet } from '../services/wallet.service';
import { getSolBalance, getTokenBalance } from '../services/blockchain.service';
import { scanWalletForDeposits } from '../services/deposit.service';
import { getBalances } from '../services/ledger.service';

export async function getWallet(req: Request, res: Response) {
  const userId = req.userId!;
  let wallet = await getDepositWalletForUser(userId);
  if (!wallet) {
    // Defensive: should already exist from registration, but heals itself if missing.
    wallet = await createDepositWallet(userId);
  }

  const [onChainToken, onChainSol, internalBalances] = await Promise.all([
    getTokenBalance(wallet.address),
    getSolBalance(wallet.address),
    getBalances(userId),
  ]);

  res.json({
    depositAddress: wallet.address,
    onChain: {
      [config.solana.tokenSymbol]: onChainToken,
      sol: onChainSol,
    },
    internalBalances,
  });
}

export async function scanDeposits(req: Request, res: Response) {
  const userId = req.userId!;
  const wallet = await getDepositWalletForUser(userId);
  if (!wallet) return res.status(404).json({ error: 'No deposit wallet found for this user' });

  const credited = await scanWalletForDeposits(wallet);
  res.json({ message: `Scan complete`, newDepositsCredited: credited });
}

export async function getTransactions(req: Request, res: Response) {
  const userId = req.userId!;
  const [deposits, payouts] = await Promise.all([
    prisma.depositTx.findMany({ where: { userId }, orderBy: { createdAt: 'desc' } }),
    prisma.payoutTx.findMany({ where: { userId }, orderBy: { createdAt: 'desc' } }),
  ]);
  res.json({ deposits, payouts });
}
