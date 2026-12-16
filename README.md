# Meridio

**The private drive you can just talk to.** Meridio encrypts files on your device. Stellar enforces who can open them, until when and for how much, and independent providers on Filecoin keep the encrypted copies.

![Meridio's front page](docs/images/landing.webp)

Meridio's drive is a submission for Stellar Hacks: Full Orbit 2026. It runs on Stellar **testnet**. Use sample files and test money.

[Live demo](https://meridioapp.xyz) · [Stellar deployment and transactions](#on-testnet) · [Local setup](#how-to-run) · [Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail)

The contracts were last published on 17 December 2026, so accounts and drives made before then start fresh.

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
- **Others can't see who you share with.** Everyone gets in under a one-time address, so Stellar shows that somebody has access and until when, but not who.
- **One page shows everyone who can open anything**, and one tap removes them all.
- **You can sell a file for $2.** The buyer pays and gets in, in one transaction, and the money goes straight to you.
- **AI agents can buy it too.** They pay at the same link with x402 and need no account here.
- **You can ask for a file instead of sending one.** The other person uploads it, and it arrives encrypted in your drive.
- **You hear about it before access ends**, and one tap gives them another week.
- **You can say it instead of clicking it.** "Share my semester 4 folder with Rahul until Friday."
- **Losing a phone isn't losing your drive.** Link a passkey, MetaMask and a Stellar wallet to one account, and any of them opens it.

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
  A["Your device<br/>encrypts files and names"] -- scrambled blocks --> I[("Meridio's server")]
  I -- every block --> F[("Two providers on Filecoin,<br/>which prove daily that they have it")]
  A -- "hash of the folder, and who may open it" --> S{{"Drive contract<br/>on Stellar"}}
  A -- "a one-time pass only Rahul can find, with half A" --> R["Rahul's device"]
  K["Three key services<br/>any two are enough"] -- "may this pass open the folder now?" --> S
  K -- "their parts, only if Stellar says yes" --> R
  I -- scrambled blocks --> R
  F -- if our server is down --> R
```

1. **Your device encrypts file contents and private names.** Each encrypted block is named by its IPFS address. Meridio's server takes it in, and within about ten minutes passes it on to [two independent storage providers on Filecoin](#where-the-files-are). Sale titles and descriptions are public to people with the sale link.
2. **Each change puts 32 bytes on Stellar.** They are the hash of the folder's encrypted document and also its IPFS address, so the chain alone is enough to find it and to notice if it was changed.
3. **Whoever you share with gets a one-time pass.** Its address is made from their public key and a random number, so only they can work out its signing key, and nobody else can tell it's them. [How passes work](#who-you-share-with-stays-private)
4. **Opening a folder takes three parts.** Half A comes with the pass. The rest is split between three key services, and any two of them are enough. Each asks the contract every time before handing over its part, only does so for the key in use right now, and none of them alone, nor our server, can open anything.
5. **When access ends, the key changes.** The contract works out the key's name from the current rules and the clock. An end date that passes changes the key without anyone sending a transaction.
6. **You keep a sealed copy of every key**, so you can open your own files without any key service. **Settings → Keep your own copy** saves everything in one encrypted file that opens without Meridio.

### Who you share with stays private

A list of who shares with whom says a lot about people, even when the files are encrypted. So Meridio doesn't put it on Stellar.

1. Sharing makes a random seed. Added to the public key Rahul already has in the directory, it gives an ordinary Stellar address that nobody has seen before. The contract lets **that address** in. This is the idea behind stealth addresses, applied to access instead of payments.
2. The seed is locked for Rahul and stored with the folder's half A in a note. Its hash goes on Stellar with the grant. A note has the same size and shape whether it's for a person, a link or the shop.
3. Rahul's device reads **all** new notes and tries its own key on each. Nobody is ever asked "what is there for Rahul?", so nobody learns that he looked. Live updates work the same way: every browser hears about every change and picks out its own.
4. Opening it takes a signature made with the seed **and** Rahul's private key. You know the seed, and still can't act as him.
5. Only you, and whoever shared it for you, can see his name next to the pass.

The contract didn't have to change for this. It checks addresses, and doesn't care whose they are.

### Where the files are

A blockchain is the wrong place for a file: every node would have to keep it forever. So the rules are on Stellar, and the encrypted files are with people whose job is storage, held to it by another chain.

1. Our server takes in a block and answers in a moment. Every few minutes it packs the new ones together and sends them to two storage providers on Filecoin, run by different people in different countries.
2. A contract on Filecoin asks each provider for a random piece of the data every day. A provider that can't prove it still has it doesn't get paid.
3. Each block keeps its own address, which is the hash on Stellar. So anybody who may see a folder can ask IPFS's public index who has the block, fetch it from there and check it, without us. Your browser does exactly that when our server doesn't answer.

`pnpm verify <folder id>` shows it: it reads the hash from Stellar, asks the index, and names every provider that serves the document.

### What Stellar verifies

| On Stellar | Off-chain |
| --- | --- |
| Smart-account ownership and device or assistant key permissions | Private signing and decryption keys stay on the user's device, with encrypted key envelopes and the three key services described above |
| Folder content hash, access grants, team membership, time limits and ownership | Encrypted file blocks and folder documents come from Meridio's server, or from the providers on Filecoin. Either way they have to match their hash |
| Token balances, transfers, sale terms and the purchase that grants access | The index helps the browser discover shares and read history. It grants zero permissions |

Stellar is a public ledger. Meridio keeps filenames and file contents out of ledger state and checks downloaded blocks against their content hashes. Account names, addresses, owners and buyers are visible on-chain. Who a folder was shared with is not.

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
| **Ordinary Stellar keys as one-time passes** (Ed25519, the same curve as our box keys) | Share with somebody without telling the world who. They can even edit, and Stellar checks the signature like any other |
| **Sponsored transactions** | Meridio's relayer covers the network fee |

### Accounts, signatures and test funds

- **Passkey.** Your device creates a WebAuthn credential. The relayer deploys a Soroban account with that credential's public key as owner. Face ID, a fingerprint or a device PIN unlocks the credential locally.
- **MetaMask or a Stellar wallet.** You can instead create a Soroban account owned by the connected wallet's address. MetaMask approves Stellar authorization requests by signing messages.
- **Several owners.** In **Settings → Ways to sign in** you can link up to five passkeys and wallets to one account. The new one signs that it wants to join, and one that already owns the account approves. Each can do everything alone, and removing a lost one also signs out your other devices.
- **Fewer prompts.** Sign-in installs a limited device key on-chain. The browser uses it to sign everyday drive operations. Spending tokens or transferring ownership requires the owner credential. Stellar verifies the signatures, and the relayer submits the transaction and pays the fee.
- **Device control.** Settings lists active device keys read from the smart contract. Approve with your owner credential to revoke another device's right to sign drive actions. A browser with a revoked device key must sign in again to resume a saved session.
- **Funding.** Find your Soroban account address in **Settings**. Choose **Add test money** to fund that address with test tokens, and **Send** to pay a Meridio name or any Stellar address. The balance belongs to the Stellar smart account, so it may not appear in the connected wallet's balance display.

### Why we wrote our own account contract

OpenZeppelin has a general smart account framework for Stellar, with signers and policies to combine. We needed one narrow thing: a key that works for these actions, in these folders, this many times, for ten minutes, and that can never move money. Written for only that, the whole account is about 500 lines, owned by any mix of passkeys, Ethereum wallets and Stellar wallets. It has its own tests, and [our own review](docs/security.md), but nobody independent has audited it. For real money we would move the rules into an audited framework or have this one audited.

## On testnet

| Contract | Address |
| --- | --- |
| Drive: folders, people, teams, rules, sales, ownership | [`CAQABUTZ…B6MGTSST`](https://stellar.expert/explorer/testnet/contract/CAQABUTZZNCF3I2EMG3LVDYWNO7D664YBHBOEVBCKDW426Y3B6MGTSST) |
| Directory: names and public keys | [`CBVE3ELR…MDRTVJLN`](https://stellar.expert/explorer/testnet/contract/CBVE3ELRCCIDZRA2FXV2GL25GQAXJBT5ON5K7QVGGZA323AZMDRTVJLN) |
| Account: each person has their own copy | code hash `6a273c72…d62d07` |

Real transactions:
[let the assistant share, with a key of its own](https://stellar.expert/explorer/testnet/tx/5eb9072492cec697eae1a13b452786119ea41d374fef39bb0414a297c4c7069f),
[share a folder](https://stellar.expert/explorer/testnet/tx/763b00bc167e085e7b4f55fd53a2bb4f64e873178e7dc972e2c9e95d06a18a84),
[share a folder with a team](https://stellar.expert/explorer/testnet/tx/afcd5d2a27c4bc1d4ec7c686bd9a42be462d54f37cb8f23bc0841f4f7d8e5cb1),
[pay 2 test USDC and get access](https://stellar.expert/explorer/testnet/tx/21d070a9d2a2d7da4c5f98747efe29e2d39700e9732db00dff6817712675c6f5),
[an AI agent pays 2 test USDC over x402 and gets access](https://stellar.expert/explorer/testnet/tx/c36db8dfb4e69737775bcbe8bcfa65f985fdd40b363340f81b9ce0f9edc22350),
[remove everyone](https://stellar.expert/explorer/testnet/tx/c76ae71232a7955f1dd08ac84b646750b38358cd52010fac774b604ec3fda788),
[turn on quantum-safe approval](https://stellar.expert/explorer/testnet/tx/4604aeb26918ddc350dd2a6ec44be21df5087c44f5a5cb9db4fa125584fee1c6),
[take over a folder](https://stellar.expert/explorer/testnet/tx/178db1fddd69899300f032a25b6a6331a7880610a4ad07fdf6571b3050427cff),
[link MetaMask to an account made with a passkey](https://stellar.expert/explorer/testnet/tx/029341a82df3d76441d979715c3b8e09750034b2a9ad39d02be3a28f259d3850),
[send 1 test USDC, approved with that MetaMask](https://stellar.expert/explorer/testnet/tx/7737c955f9652718f34b2c10dda2ea0b77fd0153941beb7eccb2a6de0b6aaa6a).

## How to run

You need Node 24 or newer and pnpm 11.

```bash
pnpm install --frozen-lockfile
pnpm run setup   # once: makes throwaway testnet accounts and keys
pnpm dev         # http://localhost:5180
```

Setup uses Stellar Friendbot and generates the local API's `RELAYER_SECRETS`, `DEPLOYER_SECRET`, `SHOP_KEY` and public `VITE_DEPLOYER` in `apps/api/.env`, and the secrets of three key services in `apps/keeper/.env`. The [environment template](apps/api/.env.example) lists optional settings. Keep the generated files private. `pnpm dev` starts the web app, the API and all three key services. A clean checkout uses the published testnet contracts with its own deployer, accounts and stored blocks.

Changing the contracts also needs Rust with the `wasm32v1-none` target and `stellar-cli` 30. `pnpm run contracts` publishes them and updates the addresses.

### Check it

```bash
pnpm test                              # encryption, passes, the assistant, the key services and the fee rules
pnpm typecheck
pnpm verify                            # the contracts on Stellar are this code, and the transactions above happened
pnpm verify <folder id>                # what Stellar has for one folder, and that its document matches
pnpm run check:deployment              # read-only checks of the public site and API
(cd contracts && cargo test)
pnpm --filter @meridio/api run live    # four whole stories with new people on testnet, about 15 minutes
pnpm run agent <sale link> [folder]    # an AI agent buys what a sale link sells
pnpm rescue <backup.car> [folder]      # opens a backup with the recovery key, without our server
```

`verify` builds the contracts here and compares them byte for byte with what runs on Stellar, so it needs Rust and `stellar-cli`. `live` needs the server from `pnpm dev` to be running. The first story has two people and checks direct links, typed assistant plans and their permission limits, device revocation, team membership, versions, file moves, the test USDC purchase, ownership transfer, history verification, that Stellar doesn't show who was let in, and that a backup opens by itself. The second has three people. It turns off each key service in turn, and checks that access really ends: after deleting or moving a folder, after a sale stops, and after a folder changes hands. In the third, a passkey and MetaMask join an account made with a Stellar wallet, each opens its files on a new device, a lost one is removed, and money is sent. In the fourth, an agent with an ordinary wallet buys two files over x402, and is refused whenever it should be.

GitHub runs the unit tests, the contract tests and the build on every push.

## Security

[Our review](docs/security.md) lists eleven problems we found in our own contracts and services, how each was fixed and which test proves it, along with what we knowingly left. One of those tests tries random shares, teams, moves, sales and owners, and checks after every step that nobody without access has ever seen the folder's current key.

## Where things are

| Folder | What's inside |
| --- | --- |
| `contracts/drive` | Who may open what, until when, and for how much |
| `contracts/account` | Passkey, Ethereum and Stellar owners, device keys and assistant keys |
| `contracts/directory` | Names |
| `packages/core` | Encryption, folders, sharing and Stellar signing. The website and the tests use the same code |
| `packages/assistant` | Sentences to plans, and private search |
| `apps/keeper` | One key service. It has a secret and asks Stellar, and that's all, so anybody can run one |
| `apps/api` | Pays fees, takes in encrypted blocks and passes them on to Filecoin, sells to AI agents, renews folders before Stellar archives them, and follows the contract's events |
| `apps/web` | The website |

## What others can see

| Who | What |
| --- | --- |
| Anyone, on Stellar | Account addresses, Meridio names, which wallets are linked to an account, who owns and who buys a folder, and for each share a one-time address, its role and end date. Never who that address belongs to, and never file names or contents |
| Anyone with a sale link | The public sale title and description, price, duration, file count and total size |
| Anyone who obtains a block | Encrypted data and its content address |
| Each key service | Its own part of each key, which opens nothing alone, and the one-time address that asks for it |
| The storage providers on Filecoin, and whoever asks them | Encrypted blocks and which were stored in the same few minutes. Your IP address only if your browser has to fetch from there, and then IPFS's public index sees which block it looked for |
| Meridio's server | Encrypted blocks and visitors' IP addresses. It can open things on sale to AI agents, through a pass that the owner can see and take away |
| The Stellar server your browser asks | Which folders and addresses your browser looks up, and your IP address |

### Limits worth knowing

- **Someone who already saved a copy or key keeps it.** Removing a person stops the key services from giving them anything and changes the key used for later versions.
- **For things you sell or open by a rule, any two key services together can open it**, so buyers can get in while you sleep. The app says so before you agree.
- **The three key services protect you from us only if different people run them.** One needs a secret and a Stellar server, so a partner or a university could. Today we run all three. [Running one](docs/hosting.md#the-three-key-services)
- **Files aren't on the blockchain.** The rules, payments and file hashes are on Stellar, and the daily storage proofs are on Filecoin. The encrypted files are with the providers and on our server.
- **Storage is rented.** The providers keep files for as long as our wallet pays them. Like our contracts, this demo uses a test network, where providers are run by volunteers and promise nothing. Moving to Filecoin's main network is a change of settings. You can save the same encrypted blocks yourself.
- **Buying and taking over a folder are public.** Money moves between accounts that anyone can see.
- Somebody who watches closely can guess from timing. If you share a folder a second after Rahul takes a name, that's a hint.
- A person who edits your folder needs an ordinary Stellar account for their pass. We pay the 1 XLM that it takes.
- The assistant works only in folders you own. Inside somebody else's, Stellar couldn't hold it to the plan.
- Reminders about access ending show up in the app. There are no emails or phone notifications.
- A sale split between several people can't be bought by an AI agent, because an x402 payment has one receiver.
- Two key services working together with somebody you removed could work out later keys of that folder. One can't.
- If two of the three were gone, you could still open your own files, but people you shared with couldn't. One can be gone without anybody noticing.
- Lose every passkey and wallet linked to your account, and it's gone: its name, its folders and its test money. A saved backup and recovery key still open your files, but don't bring the account back.
- **Every linked passkey and wallet has full control**, so the account is as safe as the weakest one. Whoever takes one can read your files, and removing it doesn't undo what they already copied.
- A wallet that already has its own drive can't be linked to another one.
- The two models come from Hugging Face the first time you use them, so Hugging Face sees that download and nothing else.
- The hosted demo takes files up to 256 MB, and 512 MB a day from one visitor.
- We [reviewed the contracts ourselves](docs/security.md) and fixed what we found. Nobody independent has audited them. Nobody can change them after they're published either, including us, so a new version means new addresses and a new, empty drive.

### Not finished

- MetaMask and Stellar wallet sign-in have been tested with keys in code, not yet with the real browser extensions.
- A block uploaded in the last ten minutes may only be on our server, and the public index can take up to an hour more to list it.

## Where it came from

Meridio grew out of Haven, my earlier encrypted file app on Ethereum. The split-key design, the idea of one-time addresses for sharing and parts of the interface build on that work. Meridio also had an earlier Stellar deals prototype. For Full Orbit, the new private drive combines three Stellar workflows.

- **Delegate a single job.** A reviewed command can grant the assistant permission for specific actions and folders, limited by an expiry and use count enforced by the account contract.
- **Buy access in one transaction.** The drive contract splits payment among collaborators and grants access in the same Stellar transaction.
- **Manage the device that signs.** A passkey or wallet owns the Soroban account. On-chain device keys handle routine work and the owner can revoke them from Settings.

[Haven](https://github.com/Arav-Arun/Haven) · [Earlier Meridio prototype](https://github.com/Arav-Arun/Meridio/commit/fb80b86a)

The marks on the front page come from [Simple Icons](https://simpleicons.org) and [cryptocurrency-icons](https://github.com/spothq/cryptocurrency-icons), and belong to their owners. The pictures of the gold folder were made with an image generator.

## License

[MIT](LICENSE)
