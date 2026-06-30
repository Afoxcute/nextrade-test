// src/config/env.ts
import dotenv from 'dotenv';

dotenv.config();

export const config = {
  port: parseInt(process.env.PORT || '3000', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  jwtSecret: process.env.JWT_SECRET || 'your-secret-key',

  database: {
    url: process.env.DATABASE_URL || 'postgresql://username:password@localhost:5432/cryptofiat',
  },

  cors: {
    allowedOrigins: process.env.ALLOWED_ORIGINS?.split(',') || ['http://localhost:3000'],
    maxAge: parseInt(process.env.CORS_MAX_AGE || '86400', 10),
  },

  solana: {
    network: process.env.SOLANA_NETWORK || 'devnet',
    rpcUrl: process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com',
    // SPL token mint used as the platform's USD-pegged asset for this MVP.
    // A self-minted devnet token ("mUSDC") rather than the real devnet USDC mint,
    // because we need mint authority to freely create test deposits. See README.
    tokenMint: process.env.SOLANA_TOKEN_MINT || '',
    tokenSymbol: process.env.SOLANA_TOKEN_SYMBOL || 'MUSDC',
    tokenDecimals: parseInt(process.env.SOLANA_TOKEN_DECIMALS || '6', 10),
  },

  wallet: {
    // 32-byte (64 hex char) key for AES-256-GCM encryption of custodial secret keys at rest.
    // Stand-in for a real KMS/HSM-backed envelope encryption scheme in production.
    encryptionKey: process.env.WALLET_ENCRYPTION_KEY || '',
  },

  sweep: {
    // Minimum token balance in a user deposit wallet that triggers a sweep to treasury.
    thresholdAmount: parseFloat(process.env.SWEEP_THRESHOLD_AMOUNT || '10'),
    // Minimum SOL a deposit wallet should hold to cover transaction fees before sweeping.
    minSolReserve: parseFloat(process.env.SWEEP_MIN_SOL_RESERVE || '0.002'),
    // SOL sent from treasury to top up a deposit wallet's gas reserve when below threshold.
    gasTopupAmount: parseFloat(process.env.SWEEP_GAS_TOPUP_AMOUNT || '0.003'),
  },

  cron: {
    depositScanIntervalSeconds: parseInt(process.env.CRON_DEPOSIT_SCAN_SECONDS || '15', 10),
    sweepIntervalSeconds: parseInt(process.env.CRON_SWEEP_SECONDS || '60', 10),
    confirmationIntervalSeconds: parseInt(process.env.CRON_CONFIRMATION_SECONDS || '10', 10),
  },

  retry: {
    maxAttempts: parseInt(process.env.MAX_RETRY_ATTEMPTS || '5', 10),
  },
};
