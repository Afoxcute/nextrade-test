import { Request, Response } from 'express';
import { CreatePayoutInput } from '../schemas/payout.schemas';
import { requestPayout, getPayout, listPayouts, InvalidPayoutAddressError } from '../services/payout.service';
import { InsufficientBalanceError } from '../services/ledger.service';
import Logger from '../utils/logger';

export async function createPayout(req: Request<{}, {}, CreatePayoutInput>, res: Response) {
  const userId = req.userId!;
  const { toAddress, amount } = req.body;

  try {
    const payout = await requestPayout(userId, toAddress, amount);
    res.status(201).json({ payout });
  } catch (error) {
    if (error instanceof InvalidPayoutAddressError) {
      return res.status(400).json({ error: error.message });
    }
    if (error instanceof InsufficientBalanceError) {
      return res.status(400).json({ error: error.message });
    }
    Logger.error(`createPayout failed: ${error}`);
    res.status(502).json({ error: 'Payout submission failed. The amount has been refunded to your balance.' });
  }
}

export async function getPayoutById(req: Request, res: Response) {
  const userId = req.userId!;
  const payout = await getPayout(req.params.id, userId);
  if (!payout) return res.status(404).json({ error: 'Payout not found' });
  res.json({ payout });
}

export async function listMyPayouts(req: Request, res: Response) {
  const userId = req.userId!;
  res.json({ payouts: await listPayouts(userId) });
}
