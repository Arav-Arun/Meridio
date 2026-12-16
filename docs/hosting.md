# Running it yourself

Meridio has three parts: a website, an API, and three key services. The website is static files, so any host works. The API needs one machine with a disk, and [`fly.toml`](../apps/api/fly.toml) and the [Dockerfile](../apps/api/Dockerfile) describe ours.

## Settings

[`apps/api/.env.example`](../apps/api/.env.example) lists what the API reads, and `pnpm run setup` makes the secrets.

- Keep a copy of the secrets. A new `DEPLOYER_SECRET` loses track of every account, and a new `SHOP_KEY` closes everything on sale to AI agents.
- Give each server its own `RELAYER_SECRETS`, because two servers sending from one account get in each other's way.
- Run one API machine only. Limits and live updates are in its memory.
- For other addresses, set `VITE_API_URL` and `VITE_DEPLOYER` (the public address) for the website, and change `connect-src` in [`apps/web/vercel.json`](../apps/web/vercel.json). Passkeys belong to a web address, so people can't take theirs to another one.

`pnpm run check:deployment <website> <API>` checks the result without an account.

## The three key services

Each holds one secret and asks Stellar who may open what. It stores nothing else, so moving one means copying its secret. They belong with three different people, because any two together can open what is for sale or open by a rule.

`pnpm --filter @meridio/keeper run start` runs one on any machine with Node, and reads `KEEPER_KEY`, `STELLAR_RPC_URL` and `PORT`. On Vercel, make a project with `apps/keeper` as its root, add `KEEPER_KEY` and a domain, and deploy.

Make each secret with `openssl rand -hex 32`. Losing one is fine while the other two last: folders use the new secret from the next time somebody loses access to them. Losing two locks out everyone but the owners.

Their addresses go in three places, always in the same order: `keepers` in [`networks.ts`](../packages/core/src/networks.ts) for the website, `KEEPERS` for the API, and `connect-src` in [`apps/web/vercel.json`](../apps/web/vercel.json).

## Storage on Filecoin

With a wallet key, the server sends every block to each provider within about ten minutes, packed together, because each upload has a fee. If a provider is down, it tries again ten minutes later, and sends nobody anything twice.

| Setting | On the test network | On the main network |
| --- | --- | --- |
| `FILECOIN_KEY` | A new wallet's secret key, starting with `0x` | The same, for a wallet that holds only what storage costs |
| `FILECOIN_NETWORK` | `calibration` | `mainnet` |
| `FILECOIN_PROVIDERS` | Numbers from Filecoin's registry, such as `56,62` | Such as `36,38` |

1. Make a wallet only for this, because the server has its key.
2. Fund it with FIL for transactions and USDFC, a dollar token, for storage. On the test network, `https://forest-explorer.chainsafe.dev/api/claim_token_all?address=<address>` gives both for free.
3. Put the providers' web addresses in `connect-src` in [`apps/web/vercel.json`](../apps/web/vercel.json), so that browsers may fetch from them.

When the wallet runs dry, providers stop keeping the files. `pnpm verify <folder id>` names every provider that serves a folder's document.
