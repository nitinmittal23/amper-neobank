# Amper

Fiat & crypto in one account. A sandbox prototype of a hybrid neobank: users hold AED, USD and EUR alongside USDC and EURC, fund by bank transfer or onchain deposit, convert between them, and spend with a card.

> Sandbox only. No real money moves. Provider calls are mocked until sandbox keys are added.

## Stack

| Layer | Now | Next |
| --- | --- | --- |
| Web app + API | Next.js (App Router), TypeScript, Tailwind | |
| Database + ledger | Postgres, Drizzle ORM, double-entry ledger in `src/lib/ledger.ts` | |
| Bank accounts, KYC, ramps | Mock Due (`src/providers/mock/due.ts`) | Due sandbox API |
| Cards | Lithic sandbox when `LITHIC_API_KEY` is set (`src/providers/lithic.ts`), otherwise a mock | |
| Crypto deposits | Real USDC on Base Sepolia, watched by `src/services/chain.ts` | |
| Login + wallets | Privy email login + embedded wallet on Base Sepolia (falls back to a local form without keys) | |

## Run it locally

Requires Node 22+ and Docker (or any Postgres 16+).

```bash
npm install
cp .env.example .env.local
npm run db:up        # Postgres in Docker on :5432
npm run db:migrate
npm run dev          # http://localhost:3000
```

Then open an account, approve KYC (sandbox button), get AED details, simulate a deposit, convert to USDC, issue a card and make a test purchase.

**Real USDC deposits.** Sign in with Privy, open Add money → Crypto, and send Base Sepolia USDC to the address shown (free test USDC: https://faucet.circle.com). While the app is open it scans the chain every 8 seconds and credits after 2 confirmations. To watch without the browser open: `npm run watch:deposits`.

```bash
npm test             # ledger + flow tests on in-memory Postgres (PGlite)
npm run typecheck
npm run lint
```

## How money moves

Every balance lives in the ledger. Providers only move money and report back by webhook.

- **Double-entry.** Each journal entry's postings sum to zero per currency. User accounts can never go negative.
- **Holds.** Conversions and card authorizations reserve funds first, then settle (possibly for less) or release.
- **Idempotency.** Entries are keyed by provider event id; webhooks are stored in `provider_events` with a unique `(provider, event_id)`, so replays never double-credit.
- **Minor units.** Amounts are integers: 2 decimals for fiat, 6 for stablecoins. FX rates are integers scaled by 1e8.

| Flow | Ledger effect |
| --- | --- |
| Bank deposit (`deposit.fiat.completed`) | `system:due:clearing` → `user:<id>:<fiat>` |
| Crypto deposit (`deposit.crypto.confirmed`) | `system:chain:clearing` → `user:<id>:USDC` |
| Convert | Hold source, then user → `system:fx:<from>`, `system:fx:<to>` → user |
| USDC sent to the user's wallet | Watcher sees the `Transfer` log → `system:chain:clearing` → `user:<id>:USDC` (keyed by tx hash + log index) |
| Card authorization | Amper checks the ledger and holds on `user:<id>:USDC` (USD cents × 10⁴) or declines, then sends the authorization to Lithic |
| Card clearing | Settle hold: user → `system:card:settlement:USDC` |
| Card reversal | Release hold |

## Code map

```
src/lib/ledger.ts          postEntry, placeHold, settleHold, releaseHold, getBalance
src/lib/money.ts           currencies, minor-unit parsing, conversion math
src/db/schema.ts           tables (users, ledger, holds, provider_events, cards, ...)
src/providers/             provider interfaces + mocks; real adapters go here
src/services/              onboarding, webhook event handling, convert, cards
src/app/api/               REST routes, /api/sandbox simulators, /api/webhooks/[provider]
src/app/dashboard.tsx      the single-page UI
tests/                     vitest suites
```

## Secrets

Never commit keys or paste them into chat. Locally they go in `.env.local` (git-ignored). For Claude sessions, add them as environment variables in the project's cloud environment. See `.env.example` for names and [docs/SIGNUPS.md](docs/SIGNUPS.md) for how to get each key.

## Not production

Without Privy keys there is no real auth (the user id is kept in the browser). Mock FX rates, mock provider data, and no licensing. See the stack research doc for the path to production.
