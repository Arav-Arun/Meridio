# Meridio

**The private drive you can just talk to.** Meridio encrypts files on your device and uses Stellar to enforce sharing rules, access deadlines and payments.

![Meridio's front page](docs/images/landing.webp)

Meridio's drive is a submission for Stellar Hacks: Full Orbit 2026. It runs on Stellar **testnet**. Use sample files and test money.

[Live demo](https://meridioapp.xyz) · [Stellar deployment and transactions](#on-testnet) · [Local setup](#how-to-run) · [Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail)

Returning testers can sign in at the hostname they originally used. Passkeys and wallet-based encryption keys depend on that hostname. [Original Vercel site](https://meridio-kappa.vercel.app)

## Try the demo

1. Open the live demo, choose **Get your drive**, and create a passkey and a Meridio name. Use a browser and passkey provider that support WebAuthn PRF, such as Chrome with Google Password Manager or Safari with iCloud Keychain.
2. Create a folder and upload a sample text file. Open **Share**, choose **Link**, and set **Access ends** to one hour. Open the link in a second browser profile. The recipient can view the file without an account.
3. Create a second account in that profile and select **Settings → Add test money**. In the first profile, use the file's menu to **Sell** it for 2 USDC. Open the sale link in the second profile, approve the test payment and open the file.
4. Try the drive's command bar with a request such as “Share my Samples folder with `your-second-name` for one hour.” Check the plan before approving it. Under **Activity**, open the Stellar transaction.

## Who it's for

People who send files that matter: a student sending marksheets and offer letters, a freelancer handing over work, a family sharing papers with a landlord or an accountant. Today those links stay open for years, and the drive company can read everything behind them.

With Meridio:

- **Access ends by itself.** Share for an hour, a week or until Friday. Nobody has to remember to switch it off.
- **One page shows everyone who can open anything**, and one tap removes them all.
- **You can sell a file for $2.** The buyer pays and gets in, in one transaction, and the money goes straight to you.
- **You can say it instead of clicking it.** "Share my semester 4 folder with Rahul until Friday."

There's no seed phrase, no coin to buy and no network fee. You sign in with your face or fingerprint, MetaMask or a Stellar wallet.

## What it looks like

| | |
| --- | --- |
| ![The assistant shows its plan and waits for a yes](docs/images/assistant.webp) **Say it.** The assistant shows its plan and waits for your yes. | ![Who has access](docs/images/access.webp) **See it.** Everyone who can open something, with an end date and a Remove button. |
| ![Sharing one file](docs/images/share.webp) **Share it.** By name, with a team or with a link. | ![Buying a file](docs/images/buy.webp) **Sell it.** Payment and access happen in one step. |

![Meridio on a phone](docs/images/phone.webp)

On a phone it runs in the browser, and "Add to Home Screen" gives it an icon of its own.

## How it works

```mermaid
flowchart LR
  A["Your device<br/>encrypts files and names"] -- scrambled blocks --> I[("IPFS")]
  A -- "hash of the folder, and who may open it" --> S{{"Drive contract<br/>on Stellar"}}
  A -- "half A, sealed to Rahul" --> R["Rahul's device"]
  K["Key service<br/>guards half B"] -- "may Rahul open this now?" --> S
  K -- "half B, only if Stellar says yes" --> R
  I -- scrambled blocks --> R
```

1. **Your device encrypts file contents and private names.** The hosted demo stores content-addressed encrypted blocks in an IPFS-compatible blockstore. Sale titles and descriptions are public to people with the sale link.
2. **Each change puts 32 bytes on Stellar.** They are the hash of the folder's encrypted document and also its IPFS address, so the chain alone is enough to find it and to notice if it was changed.
3. **A folder's key has two halves.** Half A is sealed to each person you share with. Half B stays with the key service, which asks the contract every time before handing it over.
4. **When access ends, the key changes.** The contract works out the key's name from the current rules and the clock. An end date that passes changes the key without anyone sending a transaction.
5. **You keep a sealed copy of every key**, so you can open your own files without the key service.

### What Stellar verifies

| On Stellar | Off-chain |
| --- | --- |
| Smart-account ownership and device or assistant key permissions | Private signing and decryption keys stay on the user's device, with encrypted key envelopes and the key service described below |
| Folder content hash, access grants, team membership, time limits and ownership | Encrypted file blocks and folder documents are served from Meridio's blockstore |
| Token balances, transfers, sale terms and the purchase that grants access | The index helps the browser discover shares and read history. It grants zero permissions |

Stellar is a public ledger. Meridio keeps filenames and file contents out of ledger state and checks downloaded blocks against their content hashes. Public account names, addresses and access relationships are visible on-chain.

### The assistant

The assistant turns requests to share, find or organize files into a plan you can review.

- Understanding, search and speech all run **in your browser**. Commands are read by plain rules, and search and speech use two small open models. Nothing you say or search for leaves the device.
- When you agree, it gets **a key of its own on Stellar**, limited to those actions, those folders, a few uses and ten minutes. The account contract refuses anything else.
- It can never spend money or give a folder away. Those always need your passkey or wallet.
- Search works by meaning: "how much did I pay the landlord" finds `Scan 0042.pdf`.

Everything it does can also be done by clicking.

## Why Stellar

| What we use | What it gives people |
| --- | --- |
| **Smart accounts with passkeys** (secp256r1 checked by the contract) | Sign in with your face. No seed phrase. MetaMask and Stellar wallets can own the same kind of account |
| **Permissions signed apart from the transaction**, bound to one account (CAP-71) | We pay every fee, and a signature can't be reused anywhere else |
| **Custom account rules** | Each device and each assistant job gets its own limited key |
| **Contract storage and ledger time** | End dates that work even when everybody is offline |
| **USDC and XLM as contracts** | Payment, splits between several people and access in one transaction |
| **ML-DSA signatures** (Protocol 30) | Optional quantum-safe approval before anyone new gets into a sensitive folder |
| **Sponsored transactions** | Meridio's relayer covers the network fee |

### Accounts, signatures and test funds

- **Passkey.** Your device creates a WebAuthn credential. The relayer deploys a Soroban account with that credential's public key as owner. Face ID, a fingerprint or a device PIN unlocks the credential locally.
- **MetaMask or a Stellar wallet.** You can instead create a Soroban account owned by the connected wallet's address. MetaMask approves Stellar authorization requests by signing messages. A passkey and MetaMask currently create separate accounts.
- **Fewer prompts.** Sign-in installs a limited device key on-chain. The browser uses it to sign everyday drive operations. Spending tokens or transferring ownership requires the owner credential. Stellar verifies the signatures, and the relayer submits the transaction and pays the fee.
- **Device control.** Settings lists active device keys read from the smart contract. Approve with your owner credential to revoke another device's right to sign drive actions. A browser with a revoked device key must sign in again to resume a saved session.
- **Funding.** Find your Soroban account address in **Settings**. Choose **Add test money** to fund that address with test tokens. The balance belongs to the Stellar smart account, so it may not appear in the connected wallet's balance display.

## On testnet

| Contract | Address |
| --- | --- |
| Drive: folders, people, teams, rules, sales, ownership | [`CCIMYGCT…ZDCJAW`](https://stellar.expert/explorer/testnet/contract/CCIMYGCTTIZIBVVU6HZH42G4HEUZO46573F4VWAY6KIBQLQNFXZDCJAW) |
| Directory: names and public keys | [`CC2RUO4T…IENNCJA`](https://stellar.expert/explorer/testnet/contract/CC2RUO4TLXJFDO3EGAYRZZPRXK63EJRN4JD6NJQBKVY3K62VQIENNCJA) |
| Account: each person has their own copy | code hash `91703d5a…ddaf3a` |

Real transactions:
[share a folder](https://stellar.expert/explorer/testnet/tx/3f45a3b71644b445e74f9b27928745058702049da5f7e97b742e84b54f72e5b5),
[share a folder with a team](https://stellar.expert/explorer/testnet/tx/8f1f318031da8507e495ab5a4e6fc63c9752a2ae3d9bb0b3b6197e4f80c1f37a),
[pay 2 test USDC and get access](https://stellar.expert/explorer/testnet/tx/74d81edb6629479adaed4283169400cfa738a19ccc2af324670dd7c23a56f63e),
[remove everyone](https://stellar.expert/explorer/testnet/tx/3ebb77e98691c921b082e9e6d4d2d1b56b0e0f7cdce6c337d30cf16f761cae0c),
[turn on quantum-safe approval](https://stellar.expert/explorer/testnet/tx/64ebaf3d4ab36b7a529f09bb0401582f6537cf4024e8ae96ca65785807e1b2e7),
[take over a folder](https://stellar.expert/explorer/testnet/tx/deccc44c059cce0043f60699881b3d75f80f4ab1db81abeee637ad1d21cfd7fe).

## How to run

You need Node 24 or newer and pnpm 11.

```bash
pnpm install --frozen-lockfile
pnpm run setup   # once: makes throwaway testnet accounts in apps/api/.env
pnpm dev         # http://localhost:5180
```

Setup uses Stellar Friendbot and generates the local API's `RELAYER_SECRETS`, `DEPLOYER_SECRET`, `KEEPER_KEY` and public `VITE_DEPLOYER` in `apps/api/.env`. The [environment template](apps/api/.env.example) lists optional settings. Keep the generated file private. `pnpm dev` starts both the web app and the API. A clean checkout uses the published testnet contracts with its own deployer, accounts and stored blocks.

Changing the contracts also needs Rust with the `wasm32v1-none` target and `stellar-cli` 30. `pnpm run contracts` publishes them and updates the addresses.

### Check it

```bash
pnpm test                              # encryption, the assistant, the key service and the fee rules
pnpm typecheck
pnpm run check:deployment              # read-only checks of the public site and API
(cd contracts && cargo test)
pnpm --filter @meridio/api run live    # a whole story with two new people on testnet, about 4 minutes
```

`live` needs the server from `pnpm dev` to be running. It creates two accounts and checks direct links, typed assistant plans and their permission limits, device revocation, team membership, versions, file moves, the test USDC purchase, ownership transfer and history verification.

## Where things are

| Folder | What's inside |
| --- | --- |
| `contracts/drive` | Who may open what, until when, and for how much |
| `contracts/account` | Passkey, Ethereum and Stellar owners, device keys and assistant keys |
| `contracts/directory` | Names |
| `packages/core` | Encryption, folders, sharing and Stellar signing. The website and the tests use the same code |
| `packages/assistant` | Sentences to plans, and private search |
| `apps/api` | Pays fees, guards half B, runs our IPFS node and follows the contract's events |
| `apps/web` | The website |

## What others can see

| Who | What |
| --- | --- |
| Anyone, on Stellar | Account addresses, Meridio names, who shared with whom, roles, end dates, prices and times. Never file names or contents |
| Anyone with a sale link | The public sale title and description, price, duration, file count and total size |
| Anyone who obtains a block | Encrypted data and its content address |
| Meridio's server | Half B of each key, and visitors' IP addresses |

### Limits worth knowing

- **Someone who already saved a copy or key keeps it.** Removing a person stops the key service from issuing keys to them and rotates the key used for later changes.
- **For things you sell or open by a rule, the key service holds the whole key**, so buyers can get in while you sleep. The app says so before you agree.
- Our key service together with somebody you removed could work out later keys of that folder. Neither can alone.
- If the key service were gone, you could still open your own files, but people you shared with couldn't.
- Lose every copy of your passkey, and nobody can open your files.
- The two models come from Hugging Face the first time you use them, so Hugging Face sees that download and nothing else.
- The contracts haven't been audited.

### Not finished

- Zero-knowledge guests, who prove they're on a list without saying who they are, are planned and **not built**.
- MetaMask and Stellar wallet sign-in have been tested with keys in code, not yet with the real browser extensions.
- The hosted API stores blocks locally with public IPFS announcements off. The app tries two public gateways if the server is unavailable, but they may have no copy.

## Where it came from

Meridio grew out of Haven, my earlier encrypted file app on Ethereum. The split-key design and parts of the interface build on that work. Meridio also had an earlier Stellar deals prototype. For Full Orbit, the new private drive combines three Stellar workflows.

- **Delegate a single job.** A reviewed command can grant the assistant permission for specific actions and folders, limited by an expiry and use count enforced by the account contract.
- **Buy access in one transaction.** The drive contract splits payment among collaborators and grants access in the same Stellar transaction.
- **Manage the device that signs.** A passkey or wallet owns the Soroban account. On-chain device keys handle routine work and the owner can revoke them from Settings.

[Haven](https://github.com/Arav-Arun/Haven) · [Earlier Meridio prototype](https://github.com/Arav-Arun/Meridio/commit/fb80b86a)

The marks on the front page are from [Simple Icons](https://simpleicons.org) and belong to their owners. The pictures of the gold folder were made with an image generator.
