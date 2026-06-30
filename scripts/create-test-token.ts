// scripts/create-test-token.ts
//
// Deploys a devnet SPL token ("mUSDC") that stands in for USDC throughout
// this MVP. We use our own mint (authority = treasury wallet) instead of the
// real devnet USDC mint because we need to freely mint test deposits — see
// README "Trade-offs" for the rationale.
import 'dotenv/config';
import { Connection, clusterApiUrl } from '@solana/web3.js';
import { createMint } from '@solana/spl-token';
import prisma from '../src/lib/prisma';
import { getOrCreateTreasuryWallet, loadKeypair } from '../src/services/wallet.service';
import { config } from '../src/config/env';

async function main() {
  const treasury = await getOrCreateTreasuryWallet();
  const treasuryKeypair = loadKeypair(treasury);
  const connection = new Connection(config.solana.rpcUrl, 'confirmed');

  console.log(`Creating ${config.solana.tokenSymbol} mint with treasury (${treasury.address}) as mint authority...`);

  const mint = await createMint(
    connection,
    treasuryKeypair, // payer
    treasuryKeypair.publicKey, // mint authority
    null, // no freeze authority
    config.solana.tokenDecimals
  );

  console.log('\nToken mint created.');
  console.log(`Mint address: ${mint.toBase58()}`);
  console.log('\nAdd this to your .env:');
  console.log(`SOLANA_TOKEN_MINT=${mint.toBase58()}\n`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
