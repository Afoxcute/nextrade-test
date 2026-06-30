import { z } from 'zod';

export const onrampSchema = z.object({
  amountFiat: z.number().positive('amountFiat must be greater than 0'),
  currency: z.string().length(3).optional().default('USD'),
});
export type OnrampInput = z.infer<typeof onrampSchema>;

export const offrampSchema = z.object({
  amountFiat: z.number().positive('amountFiat must be greater than 0'),
  currency: z.string().length(3).optional().default('USD'),
});
export type OfframpInput = z.infer<typeof offrampSchema>;
