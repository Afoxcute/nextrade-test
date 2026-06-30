import { z } from 'zod';

export const createPayoutSchema = z.object({
  toAddress: z.string().min(32, 'toAddress must be a valid Solana address'),
  amount: z.number().positive('amount must be greater than 0'),
});
export type CreatePayoutInput = z.infer<typeof createPayoutSchema>;
