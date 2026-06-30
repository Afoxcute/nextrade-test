import { Request, Response } from 'express';
import prisma from '../lib/prisma';
import { runSweepCycle } from '../services/sweep.service';
import Logger from '../utils/logger';

export async function triggerSweep(req: Request, res: Response) {
  try {
    const result = await runSweepCycle();
    res.json({ message: 'Sweep cycle complete', ...result });
  } catch (error) {
    Logger.error(`Manual sweep trigger failed: ${error}`);
    res.status(500).json({ error: 'Sweep cycle failed' });
  }
}

export async function listSweeps(req: Request, res: Response) {
  const sweeps = await prisma.sweepTx.findMany({
    orderBy: { createdAt: 'desc' },
    include: { wallet: { select: { address: true, userId: true } } },
    take: 100,
  });
  res.json({ sweeps });
}
