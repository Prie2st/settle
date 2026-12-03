# Settle

**Charge in your currency. Get paid in USDC. Your customer pays with any token.**

Settle turns a bill in naira, shillings, pesos, euros or dollars into a payment link and QR code. The customer opens it, connects any Solana wallet and pays with whatever they hold: SOL, JUP, BONK, USDT, USDC. The merchant receives USDC (digital dollars), or for naira bills can choose **cNGN (digital naira)**, straight into their own wallet, and their screen turns green when it lands.

No sign-up, no database, no fees from us. The whole payment request lives in the link.

Built for the [Long Tail hackathon](https://superteam.fun/earn/hackathon/long-tail) (Consumer Apps track).

- **Live app:** _add link after deploying_
- **Demo video:** _add link_

<!-- Add 2–4 screenshots or GIFs: create page, merchant QR screen, pay page with quote, success screen. -->

## How it works

1. **The merchant creates a link.** Amount in their own currency, an optional note and business name, and the Solana wallet that should receive USDC. Settle converts the bill to USDC at CoinGecko's live rate and shows a QR code and a shareable link.
2. **The customer opens it and connects a wallet.** Settle lists what they hold, valued in dollars, and greys out tokens that can't cover the bill or trade too thinly to pay with.
3. **They pick a token and see the exact cost.** For example "You pay 0.0549 SOL. The shop receives at least 3.70 USDC. Market value $3.73 (+1.0%)."
4. **They approve it in their wallet.** Jupiter swaps the token and delivers USDC directly to the merchant in the same transaction. If they pay in USDC, it's a plain transfer.
5. **Both sides see it's done.** The customer instantly; the merchant within about a minute.

### Making sure the merchant gets the full amount

Jupiter quotes swaps by input ("put in X, get about Y"), but a bill needs the reverse. Settle makes a first guess from CoinGecko's market price, asks Jupiter for a quote, then scales the input until the **minimum** the merchant can receive (after a tight 0.5% slippage limit) still covers the bill. The merchant is guaranteed at least the bill; any unused slippage ends up with them.

### Protecting the customer

- **Fair price check:** every quote is compared with CoinGecko's live market price, and the customer sees how much more than the bill they're paying. Over 3% shows a warning; over 15% is blocked with a suggestion to pick a more traded token.
- **Liquidity filter:** tokens with less than $20k of pool liquidity can't be chosen.
- **Honeypot check:** tokens CoinGecko flags as honeypots (can't be sold) are refused.
- **Clear costs:** a one-time cost to open the merchant's USDC account (about $0.11–0.20 in SOL) is shown before paying.
- **The wallet always shows what's being signed.** Settle never holds funds or keys.

### Settling in naira with cNGN

For bills in naira, the merchant can choose to receive **cNGN**, the Compliant Naira stablecoin (official Solana mint `3jiqwBQVRC5zRwHyqvnkQurebJ5RNxg3F5fXMwaxgkv8`, as listed on CoinGecko).

- **Market value, not face value.** On Solana, cNGN trades a little below ₦1 (about ₦0.92 at the time of writing). Settle converts the bill at market value: ₦5,000 → its dollar value via CoinGecko's NGN rate → that many dollars' worth of cNGN at cNGN's live onchain price (about 5,425 cNGN). The merchant receives enough cNGN to be worth the full bill if they sell it onchain, and more if they redeem it at par through a cNGN partner.
- **Liquidity is checked live.** cNGN has far less trading on Solana than USDC. Every quote is compared with CoinGecko's market price; if converting into cNGN would cost the customer too much, Settle warns or blocks and suggests a USDC link instead.
- **Payment confirmation** uses a slightly wider amount band for cNGN (−4% to +6%), because its price moves more than USDC's.

## How CoinGecko API is used

| What | Endpoint |
|---|---|
| Convert the bill to USDC in 15 local currencies | `GET /simple/price?ids=usd-coin&vs_currencies=…` |
| cNGN's live price for naira settlement | `GET /onchain/simple/networks/solana/token_price/{cNGN}` |
| List what the customer holds, valued in USD, with liquidity per token | `GET /onchain/wallets/{address}/balances?networks=solana` (Analyst) |
| Token logos | `GET /onchain/networks/solana/tokens/multi/{addresses}` |
| Market price for the first guess and the fair-price check | `GET /onchain/simple/networks/solana/token_price/{addresses}` |
| Honeypot check | `GET /onchain/networks/solana/tokens/{address}/info` |
| Confirm the merchant has been paid | `GET /onchain/networks/solana/wallets/{address}/transfers?token={USDC or cNGN}&direction=in` (Analyst) |

The key stays on the server. "Data by CoinGecko API" is shown on every page.

## How Solana is used

- **Wallets:** any Wallet Standard wallet (Phantom, Solflare, Backpack) connects and signs. The merchant can also connect to fill in their receiving address.
- **Swaps:** Jupiter Swap API v2 builds one transaction that swaps the customer's token and sends USDC or cNGN to the merchant (`receiver`), creating the merchant's token account if needed. Jupiter lands it.
- **Direct payments:** if the customer already holds what the merchant wants (USDC, or cNGN), it's an SPL `transferChecked` plus an idempotent create-account instruction for the merchant, built with `@solana/web3.js` and sent through a Solana RPC.
- **Receipts:** every payment links to its transaction on Solscan.

## Run it yourself

You need [Node.js](https://nodejs.org) 20+ and a CoinGecko API key with Analyst access or above.

```bash
git clone <this repo>
cd settle
npm install
cp .env.example .env.local   # then paste your key into .env.local
npm run dev
```

Open http://localhost:3000.

## Project layout

```
src/lib/payment.ts        Payment links, currencies, shared types
src/lib/coingecko.ts      CoinGecko client: rates, balances, prices, token info, transfers
src/lib/jupiter.ts        Jupiter Swap API v2: /order and /execute
src/lib/quote.ts          Works out how much of a token pays the bill, plus price checks
src/lib/solana.ts         Direct USDC/cNGN transfers and sending signed transactions
src/lib/wallet.ts         Wallet Standard connect and sign
src/app/page.tsx          Merchant: create a payment
src/app/r/page.tsx        Merchant: QR code, share link, live "paid" status
src/app/pay/page.tsx      Customer: choose a token, see the price, pay
src/app/api/*             Server routes: bill, rate, holdings, quote, execute, send, status
```

## Built during the hackathon

Everything in this repository was built from 1 December 2026 onwards.
