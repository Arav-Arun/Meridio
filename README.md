# Meridio

**The private drive you can just talk to.** Meridio encrypts files on your device and uses Stellar to enforce sharing rules, access deadlines and payments.

![Meridio's front page](docs/images/landing.webp)

Meridio's drive is a submission for Stellar Hacks: Full Orbit 2026. It runs on Stellar **testnet**. Use sample files and test money.

[Live demo](https://meridioapp.xyz) · [Stellar deployment and transactions](#on-testnet) · [Local setup](#how-to-run) · [Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail)

The contracts were published again on 16 December 2026 with fixes, so accounts and drives made before then start fresh.

## Try the demo

1. Open the live demo, choose **Get your drive**, and create a passkey and a Meridio name. Use a browser and passkey provider that support WebAuthn PRF, such as Chrome with Google Password Manager or Safari with iCloud Keychain.
2. Create a folder and upload a sample text file. Open **Share**, choose **Link**, and set **Access ends** to one hour. Open the link in a second browser profile. The recipient can view the file without an account.
3. Create a second account in that profile and select **Settings → Add test money**. In the first profile, use the file's menu to **Sell** it for 2 USDC. Open the sale link in the second profile, approve the test payment and open the file.
4. Let an AI agent buy the same file: `pnpm run agent <the sale link>`. It gets its own throwaway testnet account, pays with [x402](docs/x402.md) and downloads the file. This needs the [local setup](#how-to-run) up to `pnpm install`.
5. Ask your second account for a file with **Ask for a file** in My drive. It gets a folder to upload into, and what it adds shows up in your drive.
6. Try the drive's command bar with a request such as “Share my Samples folder with `your-second-name` for one hour.” Check the plan before approving it. Under **Activity**, open the Stellar transaction.

## Who it's for

People who send files that matter: a student sending marksheets and offer letters, a freelancer handing over work, a family sharing papers with a landlord or an accountant. Today those links stay open for years, and the drive company can read everything behind them.

With Meridio:

- **Access ends by itself.** Share for an hour, a week or until Friday. Nobody has to remember to switch it off.
- **Every link has a QR code and a Send button**, so you can show it to someone next to you or pass it to any app on your phone.
- **One page shows everyone who can open anything**, and one tap removes them all.
- **You can sell a file for $2.** The buyer pays and gets in, in one transaction, and the money goes straight to you.
- **AI agents can buy it too.** They pay at the same link with x402 and need no account here.
- **You can ask for a file instead of sending one.** The other person uploads it, and it arrives encrypted in your drive.
- **You hear about it before access ends**, and one tap gives them another week.
- **You can say it instead of clicking it.** "Share my semester 4 folder with Rahul until Friday."

There's no seed phrase, no coin to buy and no network fee. You sign in with your face or fingerprint, MetaMask or a Stellar wallet.

## Inside Meridio

<table>
  <tr>
    <td width="50%"><a href="apps/web/public/screenshots/share.webp"><img src="apps/web/public/screenshots/share.webp" width="100%" alt="Share dialog with a recipient, role and expiry" /></a><br><sub>Share with a person, team, or link</sub></td>
    <td width="50%"><a href="apps/web/public/screenshots/assistant.webp"><img src="apps/web/public/screenshots/assistant.webp" width="100%" alt="The assistant shows a plan for approval" /></a><br><sub>Review a plan before the assistant acts</sub></td>
  </tr>
  <tr>
    <td width="50%"><a href="apps/web/public/screenshots/access.webp"><img src="apps/web/public/screenshots/access.webp" width="100%" alt="Access panel with file permissions and expiry dates" /></a><br><sub>See roles and end dates</sub></td>
    <td width="50%"><a href="apps/web/public/screenshots/buy.webp"><img src="apps/web/public/screenshots/buy.webp" width="100%" alt="Checkout with a file priced at 2 test USDC" /></a><br><sub>Pay and unlock the file in one transaction</sub></td>
  </tr>
</table>

![Meridio on a phone](docs/images/phone.webp)

On a phone it runs in the browser, and "Add to Home Screen" gives it an icon of its own.

## How it works

```mermaid
flowchart LR
  A["Your device<br/>encrypts files and names"] -- scrambled blocks --> I[("Encrypted block store")]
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
- It can share, ask someone for a file, make links, extend or end access, sell, stop selling, move, rename, sort and delete. If it doesn’t understand a date, it asks.
- When you agree, it gets **a key of its own on Stellar**, limited to those actions, those folders, a few uses and ten minutes. The account contract refuses anything else.
- It can never spend money or give a folder away. Those always need your passkey or wallet.
- Search works by meaning: "how much did I pay the landlord" finds `Scan 0042.pdf`.

Everything it does can also be done by clicking.

### AI agents that pay

A sale link works for programs as well as people. An agent asks for it and gets the price back as `402 Payment Required`, signs one USDC transfer, and asks again. Our drive contract spends that signed transfer and lets the agent in, in the same transaction, so there's no moment when the money has moved and the access hasn't. Standard [x402](https://x402.org) clients work unchanged, and no facilitator sits in between. [How it works, and what our server can see](docs/x402.md)

## Why Stellar

| What we use | What it gives people |
| --- | --- |
| **Smart accounts with passkeys** (secp256r1 checked by the contract) | Sign in with your face. No seed phrase. MetaMask and Stellar wallets can own the same kind of account |
| **Permissions signed apart from the transaction**, bound to one account (CAP-71) | We pay every fee, and a signature can't be reused anywhere else |
| **Custom account rules** | Each device and each assistant job gets its own limited key |
| **Contract storage and ledger time** | End dates that work even when everybody is offline |
| **USDC and XLM as contracts** | Payment, splits between several people and access in one transaction |
| **x402 payments settled by our own contract** | AI agents buy a file from its sale link with one signed transfer and no account here |
| **ML-DSA signatures** (CAP-87, new in Protocol 30) | Optional quantum-safe approval before anyone new gets into a sensitive folder |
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
| Drive: folders, people, teams, rules, sales, ownership | [`CB7757FJ…4TVSUJG`](https://stellar.expert/explorer/testnet/contract/CB7757FJI57T6V7MSMEMPTEXBWECW3B7WSCVKSIA76WDVX4BK4TVSUJG) |
| Directory: names and public keys | [`CAX5SLRK…ECM2NGRSLN`](https://stellar.expert/explorer/testnet/contract/CAX5SLRKRRU2DMN3NVPNLCPO2IC6ADSM5K5PBL5BDE6VY3ECM2NGRSLN) |
| Account: each person has their own copy | code hash `f5ece282…96105b` |

Real transactions:
[let the assistant share, with a key of its own](https://stellar.expert/explorer/testnet/tx/0885d7fd8e4295a532a240dc15a39e669475241e8517e50f2967b12109a740de),
[share a folder](https://stellar.expert/explorer/testnet/tx/d43991740848f0eeda3d3f08eef3da203a2ae3da049ef78684b20ef565996403),
[share a folder with a team](https://stellar.expert/explorer/testnet/tx/0a173523b4191ee5832f296040af7025e44bd4f6c9af8d24c818dcee3858ba2d),
[pay 2 test USDC and get access](https://stellar.expert/explorer/testnet/tx/7d37d068eca44dff81d38c895252d90ede8910c4240e9b62c04d33021aeaf1dd),
[an AI agent pays 2 test USDC over x402 and gets access](https://stellar.expert/explorer/testnet/tx/b2a8b0167b51ce98223f19cb0ae250b58334f7613e1cf2e13f4415d864f69ea7),
[remove everyone](https://stellar.expert/explorer/testnet/tx/d6b771d0750c0d5b6763512ab5a037e5bf46cfe6fb4a897f4dc5f0240bc55fd6),
[turn on quantum-safe approval](https://stellar.expert/explorer/testnet/tx/46c963d020c2c7bc80a08018884f353d1c3631dfdad263eaa5813009d0dcc95f),
[take over a folder](https://stellar.expert/explorer/testnet/tx/4ea7dc54e5d0bcfd5939fb2671034daf47f021093109059d983f9ecc4af5640b).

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
pnpm --filter @meridio/api run live    # three whole stories with new people on testnet, about 15 minutes
pnpm run agent <sale link> [folder]    # an AI agent buys what a sale link sells
```

`live` needs the server from `pnpm dev` to be running. The first story has two people and checks direct links, typed assistant plans and their permission limits, device revocation, team membership, versions, file moves, the test USDC purchase, ownership transfer and history verification. The second has three people and checks that access really ends: after deleting or moving a folder, after a sale stops, and after a folder changes hands. In the third, an agent with an ordinary wallet buys two files over x402, and is refused whenever it should be.

GitHub runs the unit tests, the contract tests and the build on every push.

## Where things are

| Folder | What's inside |
| --- | --- |
| `contracts/drive` | Who may open what, until when, and for how much |
| `contracts/account` | Passkey, Ethereum and Stellar owners, device keys and assistant keys |
| `contracts/directory` | Names |
| `packages/core` | Encryption, folders, sharing and Stellar signing. The website and the tests use the same code |
| `packages/assistant` | Sentences to plans, and private search |
| `apps/api` | Pays fees, guards half B, stores encrypted blocks, sells to AI agents and follows the contract's events |
| `apps/web` | The website |

## What others can see

| Who | What |
| --- | --- |
| Anyone, on Stellar | Account addresses, Meridio names, who shared with whom, roles, end dates, prices and times. Never file names or contents |
| Anyone with a sale link | The public sale title and description, price, duration, file count and total size |
| Anyone who obtains a block | Encrypted data and its content address |
| Meridio's server | Half B of each key, and visitors' IP addresses. For things on sale it can open the files, and it does when an AI agent buys them |

### Limits worth knowing

- **Someone who already saved a copy or key keeps it.** Removing a person stops the key service from issuing keys to them and rotates the key used for later changes.
- **For things you sell or open by a rule, the key service holds the whole key**, so buyers can get in while you sleep. The app says so before you agree.
- **Files aren't on the blockchain.** The rules, payments and file hashes are. The encrypted files sit on our server, which is backed up every day.
- Reminders about access ending show up in the app. There are no emails or phone notifications.
- A sale split between several people can't be bought by an AI agent, because an x402 payment has one receiver.
- Our key service together with somebody you removed could work out later keys of that folder. Neither can alone.
- If the key service were gone, you could still open your own files, but people you shared with couldn't.
- Lose every copy of your passkey, and nobody can open your files.
- The two models come from Hugging Face the first time you use them, so Hugging Face sees that download and nothing else.
- The hosted demo takes files up to 256 MB, and 512 MB a day from one visitor.
- The contracts haven't been audited, and nobody can change them after they're published, including us. A new version means new addresses and a new, empty drive.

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

## License

[MIT](LICENSE)
