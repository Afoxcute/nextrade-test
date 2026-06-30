// scripts/bootstrap-treasury.ts
//
// One-time setup: creates (or reports) the singleton treasury Wallet row and
// prints its address so it can be funded with devnet SOL before sweeps/payouts
// are exercised. Safe to re-run — it's idempotent.
import 'dotenv/config';
import prisma from '../src/lib/prisma';
import { getOrCreateTreasuryWallet } from '../src/services/wallet.service';
import { getSolBalance } from '../src/services/blockchain.service';

async function main() {
  const treasury = await getOrCreateTreasuryWallet();
  const solBalance = await getSolBalance(treasury.address).catch(() => 0);

  console.log('\nTreasury wallet ready.');
  console.log(`Address: ${treasury.address}`);
  console.log(`Current SOL balance: ${solBalance}`);
  console.log('\nFund it on devnet, e.g.:');
  console.log(`  solana airdrop 2 ${treasury.address} --url devnet`);
  console.log('or via https://faucet.solana.com\n');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
