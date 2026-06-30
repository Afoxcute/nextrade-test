import { Request, Response } from 'express';
import { OnrampInput, OfframpInput } from '../schemas/fiat.schemas';
import { initiateOnramp, initiateOfframp, getFiatTx, listFiatTx, InsufficientBalanceError } from '../services/fiat.service';
import Logger from '../utils/logger';

export async function onramp(req: Request<{}, {}, OnrampInput>, res: Response) {
  const userId = req.userId!;
  const tx = await initiateOnramp(userId, req.body.amountFiat, req.body.currency);
  res.status(202).json({ fiatTransaction: tx });
}

export async function offramp(req: Request<{}, {}, OfframpInput>, res: Response) {
  const userId = req.userId!;
  try {
    const tx = await initiateOfframp(userId, req.body.amountFiat, req.body.currency);
    res.status(202).json({ fiatTransaction: tx });
  } catch (error) {
    if (error instanceof InsufficientBalanceError) {
      return res.status(400).json({ error: error.message });
    }
    Logger.error(`offramp failed: ${error}`);
    res.status(500).json({ error: 'Failed to initiate off-ramp' });
  }
}

export async function getFiatTransaction(req: Request, res: Response) {
  const userId = req.userId!;
  const tx = await getFiatTx(req.params.id, userId);
  if (!tx) return res.status(404).json({ error: 'Fiat transaction not found' });
  res.json({ fiatTransaction: tx });
}

export async function listMyFiatTransactions(req: Request, res: Response) {
  const userId = req.userId!;
  res.json({ fiatTransactions: await listFiatTx(userId) });
}
