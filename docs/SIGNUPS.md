# Provider signups

Do these in order. Each one is free in sandbox. Keep every key out of chat and out of git.

**Where keys go**
- On your laptop: `.env.local` (git-ignored), using the variable names below.
- For Claude: Project settings → Cloud environment → Add cloud environment → environment variables, same names. New sessions pick them up.

| # | Provider | What it's for | Sign up | Variables |
| --- | --- | --- | --- | --- |
| 1 | Privy | Login + embedded wallets | [dashboard.privy.io](https://dashboard.privy.io) | `NEXT_PUBLIC_PRIVY_APP_ID`, `PRIVY_APP_SECRET` |
| 2 | Lithic | Virtual cards | [app.lithic.com/signup](https://app.lithic.com/signup) | `LITHIC_API_KEY` |
| 3 | Due | AED/USD/EUR accounts, KYC, ramps | [app.due.network/auth/signup](https://app.due.network/auth/signup) | `DUE_API_KEY` |
| 4 | Transak | Buy crypto with a card | [dashboard.transak.com](https://dashboard.transak.com) | `TRANSAK_API_KEY`, `TRANSAK_API_SECRET` |
| 5 | Bridge (backup) | USD rails, stablecoin cards | Email support@bridge.xyz | `BRIDGE_API_KEY` |

## 1. Privy
1. Sign up at dashboard.privy.io and create an app named **Amper**.
2. Configuration → App settings → Basics: copy the **App ID**.
3. Create an **App secret** (full access). Privy shows it once, so save it straight into `.env.local`.
4. Login methods: turn on **Email**. Embedded wallets: create on login for users without a wallet; Ethereum.
5. Allowed domains: add `http://localhost:3000`.

## 2. Lithic
1. Sign up at app.lithic.com/signup. The account starts in sandbox.
2. Settings (app.lithic.com/settings): copy the **Sandbox API key**.
3. Optional: ask support to enable **stablecoin funding** in sandbox so cards can draw on USDC directly.

## 3. Due
1. Sign up at app.due.network/auth/signup as a business ("Amper", sandbox/testing).
2. Ask support (help.due.network) for **sandbox API access** and say you need AED, USD and EUR virtual accounts plus USDC on/off-ramp.
3. Once enabled: sandbox dashboard (platform.sandbox.due.network) → Developers → API keys. Copy the key (starts with `dk_`).
4. Ask them to confirm that AED and USD pay-ins can be simulated in sandbox. Their docs only show EUR.

## 4. Transak
1. Sign up at dashboard.transak.com (they ask for a company email; a personal one may need a support message).
2. Switch the Environment dropdown to **Staging** → Developers → copy **API Key** and **API Secret**.
3. No KYB needed until production.

## 5. Bridge (backup, optional)
Email support@bridge.xyz asking for a developer sandbox account for a stablecoin neobank prototype (USD/EUR accounts, USDC, cards). Once approved, create a sandbox key under API Keys.
