# Hosting the Meridio testnet API

## Current release

The Vercel project is `meridio`. The primary hostname is `meridioapp.xyz`, and `www.meridioapp.xyz` redirects there with HTTP 308. Keep `meridio-kappa.vercel.app` available for accounts created on that hostname. The registrar should delegate the domain to `ns1.vercel-dns.com` and `ns2.vercel-dns.com`.

The API currently runs on a single Fly machine with the existing `meridio_data` volume. Preserve the secrets, volume and contract addresses when updating it. Run these commands from the repository root with the Vercel and Fly CLIs signed into the correct accounts. On a fresh checkout, link `apps/web` to the existing Meridio project before building.

## Deploy from GitHub

- Vercel also builds the second and third key service from `main`, in the projects `meridio-keeper-2` and `meridio-keeper-3`, with `apps/keeper` as the project root.
- Vercel builds the web app from `main`, with `apps/web` as the project root and access to the shared workspace packages enabled.
- GitHub Actions deploys the API to Fly when `main` changes API files, shared client code or build inputs. The workflow also supports a manual run on `main`. [API workflow](../.github/workflows/deploy-api.yml)
- The workflow reads the app-scoped `FLY_API_TOKEN` from GitHub Actions secrets. Renew it before its expiry with the Fly and GitHub CLIs signed in. Keep the server's encryption and relayer keys in Fly's app secrets.

```sh
set -o pipefail
flyctl tokens create deploy --app meridio-api --name meridio-github-actions --expiry 8760h |
  gh secret set FLY_API_TOKEN --repo Arav-Arun/Meridio
```

```sh
pnpm install --frozen-lockfile
pnpm typecheck && pnpm test
(cd contracts && cargo test --locked)
flyctl deploy . --app meridio-api --config apps/api/fly.toml --dockerfile apps/api/Dockerfile --remote-only --ha=false
(cd apps/web && vercel build --prod && vercel deploy --prebuilt --prod)
pnpm run check:deployment https://meridio-kappa.vercel.app
pnpm run check:deployment
```

The last command also checks the HTTPS redirect from `www`. Both checks read the app, its assets, browser policies, the API health endpoint and the live event stream. To check another release, pass the web origin and API origin as arguments.

## Backups

Fly copies the volume once a day and keeps each copy for 14 days. Take one by hand before a risky change, and check that it's there:

```sh
flyctl volumes list --app meridio-api
flyctl volumes snapshots create <volume id> --app meridio-api
flyctl volumes snapshots list <volume id> --app meridio-api
```

`flyctl volumes create meridio_data --snapshot-id <snapshot id> --size 3 --app meridio-api` makes a new volume from a copy. The blocks in it are encrypted. Keep the secrets somewhere else, because a snapshot doesn't contain them, and a new `SHOP_KEY` would close everything on sale to AI agents.

## The three key services

Each of them holds one secret and asks Stellar who may open what. It stores nothing else, so moving one means copying its secret. They belong in three places, best with three different people, because any two together can open what is for sale.

- **The first** is part of the API at `/keeper`. It runs when `KEEPER_KEY` is set.
- **The others** are [`apps/keeper`](../apps/keeper/src). `pnpm --filter @meridio/keeper run start` runs one on any machine with Node and reads `KEEPER_KEY`, `STELLAR_RPC_URL` and `PORT`. For platforms that run a function per request, `pnpm --filter @meridio/keeper run build` puts it in one file.

On Vercel, make a project with `apps/keeper` as its root directory, add `KEEPER_KEY` and a domain, and deploy. Use a separate project, with a separate secret, for each one.

Make each secret with `openssl rand -hex 32` and keep a copy somewhere safe. Losing one is fine while the other two last: folders use the new secret from the next time somebody loses access to them. Losing two locks out everyone but the owners.

Their addresses go in three places, always in the same order: `keepers` in [`networks.ts`](../packages/core/src/networks.ts) for the web app, `KEEPERS` for the API, and `connect-src` in `apps/web/vercel.json`.

## Optional VM deployment

The web app can stay on Vercel. The API needs one running Node process for live updates, transaction queues and the Stellar event indexer. It also needs persistent storage for the encrypted blocks and SQLite database.

[Oracle Cloud Always Free](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) can run this setup. Choose an eligible VM in your home region, for example an Ampere A1 with 1 OCPU, 4 GB of RAM and a 50 GB boot disk. Check the free allowance left across your account. Capacity varies and Oracle can reclaim idle instances. Keep backups off the VM. [Render's free web service](https://render.com/docs/free) has an ephemeral filesystem and would lose the local files on restart.

## Prepare the VM

1. Install Docker Engine with a recent Compose plugin. Copy this checkout to the VM, excluding secrets, local data, build output and dependencies. Run the commands below from the repository root.
2. Point a DNS record such as `api.example.com` directly at the VM. Allow inbound TCP 80 and 443 in both the cloud and host firewalls. Keep 8788 private. [Caddy handles HTTPS](https://caddyserver.com/docs/automatic-https) and replaces the visitor IP header used for rate limits.
3. Create a private `apps/api/.env.vm` with permissions `0600`. It needs `RELAYER_SECRETS`, `DEPLOYER_SECRET`, `SHOP_KEY`, the three addresses in `KEEPERS`, and `KEEPER_KEY` if this server is also one of the three. For a new installation, take these and the public `VITE_DEPLOYER` from the file generated by `pnpm run setup`. For a migration, use the existing deployment's values and follow the next section before startup.
4. Add these settings to that file, substituting your own hosts. Use exact web origins separated by commas, with no trailing slash.

```dotenv
API_HOST=api.example.com
WEB_ORIGINS=https://meridioapp.xyz,https://www.meridioapp.xyz,https://meridio-kappa.vercel.app
```

`compose.yaml` also sets `PUBLIC_URL` from `API_HOST`, because the API gives AI agents full addresses to [download what they bought](x402.md).

## Moving an existing drive from Fly

Keep the same contracts, deployer, shop key and key services. Generating new keys would change account addresses or prevent recipients from opening existing shares. In this checkout the Fly credentials are separate from the local development credentials.

1. Save the response from the old API's `/keeper` endpoint and the CID of a known encrypted block. Arrange a maintenance window and pause writes to the old API.
2. Take a consistent snapshot of the entire Fly `/data` volume while the app is stopped. Copy its contents to a private directory on the VM, including `blocks/`, `ipfs/` and all SQLite files. Keep the original volume for recovery. Stellar's recent events cannot recreate uploaded files.
3. Restore into an **empty** Compose volume before starting the server. Set `BACKUP` to the absolute path of the extracted data directory.

```sh
docker compose --env-file apps/api/.env.vm build api
docker compose --env-file apps/api/.env.vm run --rm --no-deps \
  -v "$BACKUP:/restore:ro" api sh -ec \
  'test -d /restore/blocks && test -z "$(ls -A /data)" && cp -a /restore/. /data/'
```

## Start and verify

```sh
docker compose --env-file apps/api/.env.vm config --quiet
docker compose --env-file apps/api/.env.vm up --build -d --wait
curl -fsS https://api.example.com/health
curl -fsS https://api.example.com/keeper
curl -i -H 'Origin: https://meridioapp.xyz' https://api.example.com/health
curl -i -H 'Origin: https://meridio-kappa.vercel.app' https://api.example.com/health
```

Look for `{"ok":true}` and the expected `Access-Control-Allow-Origin`. After migration, compare the keeper response with the saved one and verify the old block at `/blocks/<cid>` before switching clients. Resolve any discrepancy first.

## Connect Vercel

Keep the existing web hostname so returning users can use their passkeys. In the Vercel web project, set `VITE_API_URL` to the new HTTPS origin without a trailing slash. In `apps/web/vercel.json`, replace the Fly origin in `connect-src` with that same origin. For a new deployer, set `VITE_DEPLOYER` to its **public address** as well. Never put secrets into the web project.

Rebuild and deploy the web app. Check sign-in, opening an existing shared file, uploading a file and live updates in a second browser. Keep the old API offline to avoid splitting writes. If you roll back after any new uploads, reconcile the data first.

The Compose volume named `drive` survives container replacement. Keep the same Compose project name across releases and avoid `docker compose down -v`, which deletes volumes. Back up the keys separately from the volume. Public IPFS announcements are disabled here, so without the providers below, the VM holds the only copy of a block.

## Storage on Filecoin

With a wallet key, the server sends every block to each provider you name within about ten minutes, packed together, because each upload has a fee. What was stored earlier goes too. If a provider is down, the server logs it and tries again ten minutes later, without sending the others anything twice.

| Setting | On the test network | On the main network |
| --- | --- | --- |
| `FILECOIN_KEY` | A new wallet's secret key, starting with `0x` | The same, for a wallet that holds only what storage costs |
| `FILECOIN_NETWORK` | `calibration` | `mainnet` |
| `FILECOIN_PROVIDERS` | Numbers from Filecoin's registry, such as `56,62` | Such as `36,38` |

1. Make a wallet only for this. The server has its key, so never use one that holds anything else.
2. Fund it with FIL, for a few transactions, and USDFC, a dollar token, for storage. On the test network, `https://forest-explorer.chainsafe.dev/api/claim_token_all?address=<address>` gives both for free. On the main network, two providers set aside about $1.30 at the start and cost about $0.25 a month, plus about a cent for each upload.
3. Put the providers' web addresses in `connect-src` in `apps/web/vercel.json`, so that browsers may fetch from them.

When the wallet runs dry, providers stop keeping the files. `pnpm verify <folder id>` names every provider that serves a folder's document.
