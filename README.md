# Cryptofiat — Custodial Crypto-to-Fiat MVP

A backend service implementing the core money-movement lifecycle of a crypto-to-fiat
platform — **deposit**, **payout**, and **sweep** — on a single chain (Solana, devnet),
with an internal balance ledger, encrypted custodial key management, and mocked
fiat on/off-ramp integrations.

## Contents

- [Architecture](#architecture)
- [Why these decisions](#why-these-decisions-trade-offs)
- [Data model](#data-model)
- [Running the project](#running-the-project)
- [API reference / testing](#api-reference--testing)
- [Failure handling](#failure-handling)

## Architecture

```
                       ┌─────────────────────────┐
   external sender ──► │  per-user deposit wallet │  (custodial keypair, encrypted at rest)
                       └────────────┬────────────┘
                                    │ deposit-scan cron (every 15s)
                                    ▼
                       ┌─────────────────────────┐
                       │   internal ledger        │  ◄── fiat on/off-ramp (mocked)
                       │  (Balance + LedgerEntry) │
                       └────────────┬────────────┘
                                    │ sweep cron (every 60s, threshold-based)
                                    ▼
                       ┌─────────────────────────┐
                       │   treasury wallet         │ ──► payout to external address
                       └─────────────────────────┘
                                    ▲
                       confirmation cron (every 10s)
                       polls signature status, confirms
                       or refunds failed payouts/sweeps
```

**Deposit.** Every user gets one custodial Solana keypair at registration — their deposit
address. A cron job scans each deposit wallet's associated token account for new
incoming transfers (using `getSignaturesForAddress` with a per-wallet cursor), and
credits the user's **internal ledger balance** the moment a transfer is detected
on-chain. The on-chain funds themselves stay in the deposit wallet until swept.

**Payout.** A user requests a withdrawal to an external address. The requested amount
is moved from `available` to `pending` in the same database transaction that validates
sufficient balance (so two concurrent payout requests can't double-spend). The actual
transfer is sent from the **treasury wallet** (not the user's own deposit wallet — by
the time a payout is requested, the user's historical deposits have likely already been
swept into treasury). A confirmation job later finalizes the hold or refunds it.

**Sweep.** Funds should not sit idle in user-facing deposit wallets — every 60 seconds a
job checks each deposit wallet's on-chain token balance, and once it crosses
`SWEEP_THRESHOLD_AMOUNT` it transfers the full balance to the treasury wallet (topping
up the wallet's SOL gas reserve from treasury first if needed). Sweeping is pure custody
housekeeping: it never touches a user's internal ledger balance, since that was already
credited at deposit-detection time.

**Fiat on/off-ramp (mocked).** `POST /api/fiat/onramp` and `/api/fiat/offramp` simulate a
third-party provider (Stripe/Wise/MoonPay-style): an async ~1.5s "processing" delay, a
~10% simulated random failure rate, and a `providerRef` returned as if it came from a
webhook-driven integration. On-ramp credits the ledger on success; off-ramp holds the
balance immediately and releases it back on simulated failure.

## Why these decisions (trade-offs)

- **Single chain: Solana devnet.** Per the assessment's scope constraint. Devnet avoids
  any real-money risk while keeping the code identical to what would run on mainnet
  (only `SOLANA_RPC_URL`/`SOLANA_NETWORK` change).
- **Self-minted "mUSDC" token instead of the real devnet USDC mint.** We don't control
  the real USDC mint authority, so there's no way to freely generate test deposits
  against it without depending on an external faucet (which may rate-limit or run dry).
  `scripts/create-test-token.ts` deploys our own 6-decimal SPL token with the treasury
  wallet as mint authority, and `scripts/mint-test-tokens.ts` mints it to any address on
  demand — making the whole deposit→sweep→payout flow demoable end-to-end without
  external dependencies. The trade-off is this isn't *actually* USDC; the code path is
  identical to what real USDC would use.
- **Per-user random keypair, not HD-derived from a single seed.** Simpler to reason
  about and to revoke/rotate a single compromised user wallet in isolation. The
  trade-off versus HD derivation is that backup/recovery means backing up N encrypted
  keys instead of one seed — acceptable for an MVP, but a real system would likely
  move to HD derivation (or a real KMS that never exports key material at all).
- **AES-256-GCM encryption-at-rest with an app-level master key, not a real KMS/HSM.**
  `WALLET_ENCRYPTION_KEY` (32 random bytes, hex) encrypts each wallet's secret key
  before it's stored; decryption only happens transiently, in-memory, for the duration
  of a signing call. This is explicitly a stand-in: a production system should use a
  cloud KMS or HSM so the master key (and ideally the private keys themselves) never
  exist anywhere the application process can read them directly. Documented here rather
  than implemented because it requires cloud infrastructure out of scope for a
  take-home MVP.
- **Threshold + cron-poll sweep, not event-driven.** Polling every 60 seconds is simple,
  resilient to RPC websocket disconnects, and easy to reason about/test deterministically
  (`POST /api/admin/sweep/run` runs the exact same code path on demand). The trade-off
  is up to 60 seconds of "idle" funds in the deposit wallet before a sweep fires,
  versus near-instant sweeping with a websocket subscription — acceptable given the
  explicit "based on certain thresholds" framing in the brief, which reads as a
  scheduled/threshold check rather than a hard real-time requirement.
- **`confirmed` commitment, not `finalized`.** Faster feedback loop for an MVP/demo;
  the trade-off is a small (sub-1%) chance of confirming a transaction that's later
  rolled back in a fork. A production system handling real money would wait for
  `finalized` (or at least track both) before treating a payout as irreversibly done.
- **Treasury liquidity is not pre-funded automatically.** A payout can fail with "treasury
  liquidity insufficient" if outstanding swept balance hasn't caught up to outstanding
  payout demand yet. This is a deliberate simplification (no float/liquidity-management
  layer) — see [Failure handling](#failure-handling) for what happens when it occurs.
- **Admin sweep endpoints have no extra auth layer.** In production these would sit
  behind a separate internal role/API key. Left open here purely for fast manual
  testing of the sweep path without standing up an admin auth system.

## Data model

| Model | Purpose |
|---|---|
| `User` | email + password hash (bcrypt) |
| `Wallet` | one `DEPOSIT` wallet per user + one singleton `TREASURY` wallet; holds the AES-256-GCM-encrypted secret key, never the plaintext |
| `Balance` | cached `available`/`pending` totals per `(userId, asset)`, kept consistent with `LedgerEntry` inside DB transactions |
| `LedgerEntry` | append-only audit trail of every balance change — the source of truth `Balance` is derived from |
| `DepositTx` | one row per credited on-chain deposit, deduped by unique `signature` |
| `SweepTx` | one row per deposit-wallet → treasury sweep attempt, with retry/error tracking |
| `PayoutTx` | one row per user payout request, with retry/error tracking |
| `FiatTx` | mocked on/off-ramp transactions |

## Running the project

### Prerequisites

- Node.js 18+
- A PostgreSQL database
- (For the demo flow) the [Solana CLI](https://docs.solanalabs.com/cli/install) is handy
  for airdropping devnet SOL, but not required — you can also use https://faucet.solana.com

### Setup

```bash
npm install
cp .env.example .env
```

Edit `.env`:

```bash
DATABASE_URL="postgresql://user:pass@localhost:5432/cryptofiat"
JWT_SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
WALLET_ENCRYPTION_KEY=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
```

```bash
npx prisma migrate dev --name init   # creates tables
npm run bootstrap:treasury           # creates the treasury wallet, prints its address
```

Fund the printed treasury address with devnet SOL (needed to pay gas for sweeps/payouts
and to top up deposit wallets):

```bash
solana airdrop 2 <treasury-address> --url devnet
```

```bash
npm run create:test-token            # deploys the mUSDC mint, prints SOLANA_TOKEN_MINT
```

Add the printed `SOLANA_TOKEN_MINT` value to `.env`, then start the server:

```bash
npm run dev
```

The server starts on `http://localhost:3000` and immediately begins running the
deposit-scan, sweep, and confirmation background jobs.

### Exercising the full flow

```bash
# 1. Register (this also creates your custodial deposit wallet)
curl -s -X POST localhost:3000/api/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"email":"alice@example.com","password":"correct-horse-battery-staple"}'
# → { token, user, depositAddress }

TOKEN=<token from above>
DEPOSIT_ADDR=<depositAddress from above>

# 2. Simulate an incoming deposit (mints test mUSDC straight to the deposit wallet)
npm run mint:test-tokens -- $DEPOSIT_ADDR 25

# 3. Force a deposit scan (the cron would pick this up within 15s anyway)
curl -s -X POST localhost:3000/api/wallet/scan -H "Authorization: Bearer $TOKEN"

# 4. Check balance — should show 25 MUSDC available
curl -s localhost:3000/api/wallet -H "Authorization: Bearer $TOKEN"

# 5. Trigger a sweep cycle (moves the 25 MUSDC from the deposit wallet into treasury;
#    your internal balance is unaffected — it was already credited in step 3)
curl -s -X POST localhost:3000/api/admin/sweep/run

# 6. Pay out 10 MUSDC to some other devnet address
curl -s -X POST localhost:3000/api/payout -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"toAddress":"<some other devnet address>","amount":10}'
# Confirmation cron picks this up within ~10s and marks it CONFIRMED

# 7. Mocked fiat rails
curl -s -X POST localhost:3000/api/fiat/onramp -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"amountFiat":50}'
curl -s -X POST localhost:3000/api/fiat/offramp -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"amountFiat":20}'
```

## API reference / testing

A Postman collection covering every endpoint (with example bodies and a `{{baseUrl}}` /
`{{token}}` variable setup that auto-populates the token after register/login) is at
[`cryptofiat.postman_collection.json`](cryptofiat.postman_collection.json). Import it and
set `baseUrl` to `http://localhost:3000`.

| Method & path | Auth | Description |
|---|---|---|
| `POST /api/auth/register` | – | Create a user + custodial deposit wallet |
| `POST /api/auth/login` | – | Get a JWT |
| `GET /api/auth/me` | ✓ | Current user |
| `GET /api/wallet` | ✓ | Deposit address, on-chain balance, internal balance |
| `POST /api/wallet/scan` | ✓ | Force a deposit scan now (same code path as the cron) |
| `GET /api/wallet/transactions` | ✓ | Deposit + payout history |
| `POST /api/payout` | ✓ | `{ toAddress, amount }` — withdraw to an external address |
| `GET /api/payout` / `/api/payout/:id` | ✓ | Payout history / status |
| `POST /api/fiat/onramp` | ✓ | `{ amountFiat, currency? }` — mocked fiat→crypto |
| `POST /api/fiat/offramp` | ✓ | `{ amountFiat, currency? }` — mocked crypto→fiat |
| `GET /api/fiat` / `/api/fiat/:id` | ✓ | Fiat tx history / status |
| `POST /api/admin/sweep/run` | – | Manually trigger a sweep cycle |
| `GET /api/admin/sweep` | – | Sweep history |
| `GET /health` | – | Liveness check |
| `GET /api-docs` | – | Swagger UI (basic info only — see note below) |

> Swagger is wired up but intentionally left without per-route JSDoc annotations for
> this MVP — the Postman collection and the table above are the primary API reference,
> which was a better time trade-off than maintaining duplicate OpenAPI comments.

## Failure handling

This isn't just the happy path:

- **Insufficient balance** → `requestPayout`/`offramp` reject with 400 *before* anything
  on-chain is attempted (the balance hold check and the DB write happen atomically).
- **Invalid destination address** → validated up front (`PublicKey` parse), 400.
- **Treasury illiquid at payout time** → the hold is taken, the on-chain send is attempted,
  fails fast with a clear error, and the hold is **automatically refunded** to the user's
  available balance — they see a 502 with an explanatory message, not a silent loss of funds.
- **Dropped/expired Solana transactions** (a real and common failure mode — a transaction
  can be submitted successfully and still never land if its blockhash expires before a
  validator includes it) → the confirmation job polls `getSignatureStatus` and only
  trusts `confirmed`/`finalized` outcomes. After `MAX_RETRY_ATTEMPTS` polls with no
  resolution, the payout is marked `FAILED` and refunded; a sweep in the same state is
  marked `FAILED` and will simply be retried on the next sweep cycle, since the funds
  never left the deposit wallet.
- **Duplicate deposit credit** → `DepositTx.signature` is a unique DB constraint; a crash
  between detecting a deposit and advancing the scan cursor just re-detects (and the
  unique constraint silently no-ops) the same signature next cycle.
- **Concurrent payout requests racing the same balance** → the available→pending move
  happens inside one Prisma transaction guarded by a balance check, so two simultaneous
  requests can't both succeed against the same funds.
- **Mocked fiat provider failures** → ~10% of on/off-ramp transactions simulate a
  provider-side decline; on-ramp simply never credits, off-ramp refunds the hold it took.
- **Background job overlap** → each cron job is wrapped so a slow cycle can't start a
  second overlapping run against the same wallets.

## What's intentionally out of scope

- Real KYC/AML, real banking rails, real USDC (see trade-offs above)
- Multi-chain support
- Rate limiting / admin auth (would be added before any real deployment)
- HD wallet derivation / external KMS integration (documented as the production path)
