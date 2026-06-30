import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import prisma from '../lib/prisma';
import Logger from '../utils/logger';
import { generateToken } from '../middleware/auth.middleware';
import { createDepositWallet } from '../services/wallet.service';
import { RegisterInput, LoginInput } from '../schemas/auth.schemas';

export async function register(req: Request<{}, {}, RegisterInput>, res: Response) {
  const { email, password } = req.body;

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    return res.status(409).json({ error: 'A user with this email already exists' });
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const user = await prisma.user.create({ data: { email, passwordHash } });

  // Every user gets a custodial deposit wallet immediately so they can receive funds right away.
  const wallet = await createDepositWallet(user.id);

  const token = generateToken(user.id);
  Logger.info(`Registered user ${user.id} with deposit wallet ${wallet.address}`);

  res.status(201).json({
    token,
    user: { id: user.id, email: user.email },
    depositAddress: wallet.address,
  });
}

export async function login(req: Request<{}, {}, LoginInput>, res: Response) {
  const { email, password } = req.body;

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || !user.isActive) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  const token = generateToken(user.id);
  res.json({ token, user: { id: user.id, email: user.email } });
}

export async function getCurrentUser(req: Request, res: Response) {
  const user = await prisma.user.findUnique({
    where: { id: req.userId },
    select: { id: true, email: true, isActive: true, createdAt: true },
  });
  if (!user) return res.status(404).json({ error: 'User not found' });
  res.json({ user });
}
