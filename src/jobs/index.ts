// src/jobs/index.ts
//
// Background jobs that make deposit detection, sweeping, and transaction
// confirmation happen automatically without any user/API action. Each job
// guards against overlap so a slow cycle can't pile up concurrent runs
// against the same wallets.
import cron from 'node-cron';
import Logger from '../utils/logger';
import { config } from '../config/env';
import { scanAllDepositWallets } from '../services/deposit.service';
import { runSweepCycle } from '../services/sweep.service';
import { runConfirmationCycle } from '../services/confirmation.service';

function everySeconds(seconds: number): string {
  return seconds < 60 ? `*/${seconds} * * * * *` : `*/${Math.round(seconds / 60)} * * * *`;
}

function guarded(name: string, fn: () => Promise<unknown>) {
  let running = false;
  return async () => {
    if (running) {
      Logger.debug(`${name} skipped: previous run still in progress`);
      return;
    }
    running = true;
    try {
      await fn();
    } catch (error) {
      Logger.error(`${name} failed: ${error}`);
    } finally {
      running = false;
    }
  };
}

export function startJobs() {
  cron.schedule(everySeconds(config.cron.depositScanIntervalSeconds), guarded('deposit-scan', async () => {
    const credited = await scanAllDepositWallets();
    if (credited > 0) Logger.info(`Deposit scan job credited ${credited} new deposit(s)`);
  }));

  cron.schedule(everySeconds(config.cron.sweepIntervalSeconds), guarded('sweep-cycle', runSweepCycle));

  cron.schedule(everySeconds(config.cron.confirmationIntervalSeconds), guarded('confirmation-cycle', runConfirmationCycle));

  Logger.info('Background jobs started: deposit-scan, sweep-cycle, confirmation-cycle');
}
