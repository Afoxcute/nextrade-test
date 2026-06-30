// scripts/mint-test-tokens.ts
//
// Mints test mUSDC to an arbitrary address — used to simulate an incoming
// deposit during manual testing/demo, since we control this mint's authority
// (the treasury wallet) rather than relying on an external faucet.
//
// Usage: npx ts-node scripts/mint-test-tokens.ts <destinationAddress> <amount>
import 'dotenv/config';
import { Connection, PublicKey } from '@solana/web3.js';
import { mintTo, getOrCreateAssociatedTokenAccount } from '@solana/spl-token';
import prisma from '../src/lib/prisma';
import { getOrCreateTreasuryWallet, loadKeypair } from '../src/services/wallet.service';
import { config } from '../src/config/env';
import { getTokenMint } from '../src/services/blockchain.service';

async function main() {
  const [destination, amountStr] = process.argv.slice(2);
  if (!destination || !amountStr) {
    console.error('Usage: npx ts-node scripts/mint-test-tokens.ts <destinationAddress> <amount>');
    process.exit(1);
  }

  const treasury = await getOrCreateTreasuryWallet();
  const treasuryKeypair = loadKeypair(treasury);
  const connection = new Connection(config.solana.rpcUrl, 'confirmed');
  const destinationPubkey = new PublicKey(destination);
  const amount = parseFloat(amountStr);
  const rawAmount = Math.round(amount * 10 ** config.solana.tokenDecimals);

  const ata = await getOrCreateAssociatedTokenAccount(
    connection,
    treasuryKeypair, // payer for ATA creation if needed
    getTokenMint(),
    destinationPubkey
  );

  const signature = await mintTo(connection, treasuryKeypair, getTokenMint(), ata.address, treasuryKeypair, rawAmount);

  console.log(`Minted ${amount} ${config.solana.tokenSymbol} to ${destination}`);
  console.log(`Signature: ${signature}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
