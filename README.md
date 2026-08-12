# HoodBirds public mint

A **production mint site** for [HoodBirds](https://opensea.io/collection/hoodbirdss) on Robinhood Chain.

This is **not** the local sniper desk. A hosted site cannot hold 100 collectors’ private keys. Here each person connects **their own wallet** and signs the SeaDrop `mintPublic` transaction. The server only serves the page and cached chain reads.

That is how you survive a 100+ person public open: 100 wallets submit 100 transactions. No shared bot process.

## What it does

- Live countdown, supply, and price from chain
- Connect injected wallets (MetaMask, Rabby, Robinhood Wallet, etc.)
- Switch to Robinhood Chain (`4663`)
- Mint 1 (on-chain cap)
- Alchemy RPC **proxied** at `/api/rpc` so the key is not in the browser
- Read-only RPC proxy (wallets send their own txs)
- Per-IP rate limit on the API

The operator sniper (many keys on one machine) is still [opensea-mint-bot](https://github.com/reallyshadydev/opensea-mint-bot) / [opensea-mint-ui](https://github.com/reallyshadydev/opensea-mint-ui). Run that locally if *you* want to mint from several wallets you own.

## Run locally

```bash
cp .env.example .env
# set ALCHEMY_API_KEY
npm install
npm run dev
```

Open **http://127.0.0.1:5174** (API on :3000).

## Production (100+ users)

Put it on a small VPS or any Node host. Use a **paid Alchemy** app on Robinhood Chain.

```bash
cp .env.example .env
# ALCHEMY_API_KEY=...
npm ci
npm run build
NODE_ENV=production HOST=0.0.0.0 PORT=3000 npm start
```

Docker:

```bash
docker build -t hoodbirds-mint .
docker run -p 3000:3000 --env-file .env hoodbirds-mint
```

Put nginx or Caddy in front for TLS. Example Caddy:

```
mint.hoodbirds.xyz {
  reverse_proxy 127.0.0.1:3000
}
```

## Env

| Variable | Purpose |
|---|---|
| `ALCHEMY_API_KEY` | Server RPC (never `VITE_*`) |
| `RPC_URL` | Optional full URL instead of Alchemy |
| `HOST` / `PORT` | Bind address (prod: `0.0.0.0` / `3000`) |

## Capacity notes

- Static assets can sit on a CDN; the Node process is cheap.
- Drop JSON is cached for 2s so 100 tabs do not each hammer Alchemy.
- Mint transactions go wallet → chain, not through this server.
- If Alchemy 429s, upgrade the app plan — do not put the key in frontend code.

## Contract

- NFT `0x14a247e9e3accbc941a705c984a49e291468bc29`
- SeaDrop `0x00005EA00Ac477B1030CE78506496e8C2dE24bf5`
- Public **0.001 ETH**, **1 / wallet**
