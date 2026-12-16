# Hosting

| Part | Where it runs |
| --- | --- |
| Website | Vercel, project `meridio`, root `apps/web`, at `meridioapp.xyz` |
| API, and the first key service at `/keeper` | Fly, app `meridio-api`, one machine with a volume |
| Second and third key service | Vercel, projects `meridio-keeper-2` and `meridio-keeper-3`, root `apps/keeper` |

A push to `main` deploys all of them: Vercel builds its three projects, and [a workflow](../.github/workflows/deploy-api.yml) deploys the API with the `FLY_API_TOKEN` from GitHub's secrets. Then check the result:

```sh
pnpm run check:deployment
```

It reads the website, its browser policies, the API, the live updates and all three key services.

## Settings

[`apps/api/.env.example`](../apps/api/.env.example) lists what the API reads. `pnpm run setup` makes the secrets for a local copy. For Fly, set `RELAYER_SECRETS`, `DEPLOYER_SECRET`, `SHOP_KEY`, `KEEPER_KEY` and the three `FILECOIN_` ones with `fly secrets set`, and everything else in [`fly.toml`](../apps/api/fly.toml).

- Keep a copy of the secrets. A new `DEPLOYER_SECRET` loses track of every account, and a new `SHOP_KEY` closes everything on sale to AI agents.
- Local and hosted servers need different `RELAYER_SECRETS`, because two servers sending from one account get in each other's way.
- Run one API machine only. Limits and live updates are in its memory.
- To host under other addresses, set `VITE_API_URL` and `VITE_DEPLOYER` (the public address) for the website, and change `connect-src` in [`apps/web/vercel.json`](../apps/web/vercel.json). Passkeys belong to a web address, so people can't take theirs to another one.

## Backups

Fly copies the volume once a day and keeps each copy for 14 days. Before a risky change, make one by hand:

```sh
flyctl volumes list --app meridio-api
flyctl volumes snapshots create <volume id> --app meridio-api
```

`flyctl volumes create meridio_data --snapshot-id <snapshot id> --size 3 --app meridio-api` makes a new volume from a copy. It has the encrypted blocks, not the secrets.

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
