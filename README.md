# Meridio

**Meridio is an encrypted drive for freelancers and creators.** Share drafts for review, then deliver the final files as soon as your client pays. A single Stellar transaction transfers USDC to you and grants your client access.

[Try Meridio on testnet](https://meridioapp.xyz) · [See a client delivery](https://meridioapp.xyz/#delivery) · [Verify a 2 USDC purchase on Stellar](https://stellar.expert/explorer/testnet/tx/8c467d80f30b48b52bcbea7d8678cfe9dc10f90e2ef56c67bb5b65d2e3c5424d) · [Watch the demo on YouTube](https://youtu.be/DHGyK34aX0Q)

https://github.com/user-attachments/assets/71ccb88a-6424-4d3a-8a36-f6bea97b78f0

## From draft to delivery

1. **Share the drafts.** Give a client a week to review logo concepts. The share receipt shows who has access, what they can do and when access ends.
2. **Price the final files.** Keep the source artwork and exports in a separate folder. Set a price in USDC, choose a payment split if you have collaborators and send the checkout link.
3. **Get paid and deliver.** Your client pays and opens the files from their receipt, even if you’re offline. Both receipts include a copyable transaction hash and a **View on Stellar** link.

| | An ordinary drive | Meridio |
| --- | --- | --- |
| **When access ends** | When you remember to remove them, or the company's server does | The contract on Stellar says no from the minute you chose, even if you're offline |
| **Who decides who gets in** | The company, in its own database | A public contract that nobody can change, not even us |
| **Where your files are** | With one company. If it closes your account, they're gone | With two independent providers on Filecoin's test network. If our server is down, your browser gets them from there |
| **Who can read them** | Depends on the provider's encryption model | For direct shares, the owner and recipients. For sales and rule-based access, two key services together can also decrypt the folder |
| **Who knows your contacts** | The company keeps the list | When you share, Stellar only shows a one-time address, never who it belongs to. Buying is public: it shows the buyer's account |
| **Whether a file was changed** | You trust the company's log | The folder's fingerprint is on Stellar, so a swapped file doesn't match |
| **What an assistant can do** | Often anything in your account | One job, in the folders you agreed to, for ten minutes. The contract refuses the rest |
| **Selling a file** | The platform takes the money and pays out later | Payment, everyone's share and access are one transaction |

## What you can do

- **Share until a date** with a person, a team or a link. Nobody has to remember to switch it off.
- **Say it instead of clicking.** The assistant runs in your browser, shows its plan, and acts only after you agree.
- **Share in private.** Everyone gets in under a one-time address. Stellar shows that somebody has access, but not who. Buying a file or taking over a folder does show the account.
- **Sell a file for 2 USDC.** Paying and getting in are one transaction, and co-authors get their share in it.
- **Sell to AI agents.** Agents can pay through a single-seller link using x402 without a Meridio account.
- **Request a file.** Send a request to a Meridio username. Only that person can use the upload link to send a file to your encrypted drive.
- **See everyone who can open anything** on one page, and remove them with one tap.
- **Check a copy.** Drop in a file you got back, and Meridio says which version it is.
- **Sign in with your face,** MetaMask or a Stellar wallet. Link up to five to one account, so losing a phone isn't losing your drive.

There's no seed phrase, no coin to buy and no network fee.

<table>
  <tr>
    <td width="50%"><img src="apps/web/public/screenshots/share.webp" alt="Share dialog with a recipient, role and end date" /><br><sub>Share with a person, a team or a link</sub></td>
    <td width="50%"><img src="apps/web/public/screenshots/assistant.webp" alt="The assistant shows a plan for approval" /><br><sub>Check the plan before the assistant acts</sub></td>
  </tr>
  <tr>
    <td><img src="apps/web/public/screenshots/access.webp" alt="Access panel with roles and end dates" /><br><sub>See who can open it, and until when</sub></td>
    <td><img src="apps/web/public/screenshots/buy.webp" alt="Checkout for a file priced at 2 test USDC" /><br><sub>Pay and get in, in one transaction</sub></td>
  </tr>
</table>

## How it uses Stellar

| On Stellar | What it does in Meridio | Code |
| --- | --- | --- |
| **Smart accounts with passkeys** | Your face owns a Soroban account. The contract checks the passkey's secp256r1 signature. MetaMask and Stellar wallets can own the same account | [`account/owner.rs`](contracts/account/src/owner.rs) |
| **Limited keys for an AI assistant** | Each job gets a key of its own: only the agreed actions, only those folders, a few uses, ten minutes. It can never move money, and the contract refuses anything else | [`account/keys.rs`](contracts/account/src/keys.rs) |
| **Contract rules and ledger time** | Roles, teams and end dates are in the drive contract. When a date passes, the folder's key changes without anyone sending a transaction | [`drive/access.rs`](contracts/drive/src/access.rs) |
| **USDC in the same transaction** | The contract takes the payment, splits it between the sellers and lets the buyer in. All of it happens, or none | [`drive/lib.rs`](contracts/drive/src/lib.rs) |
| **x402 for AI agents** | Our contract spends the agent's signed payment itself, so no facilitator is needed. Standard x402 clients work unchanged | [`api/x402.ts`](apps/api/src/x402.ts), [how](docs/x402.md) |
| **Ordinary keys as one-time passes** | A share goes to a new Stellar address that only the recipient can work out and sign for | [`core/passes.ts`](packages/core/src/client/passes.ts) |
| **Post-quantum signatures** | A sensitive folder can ask for a second, ML-DSA signature before anyone new gets in | [`drive/guard.rs`](contracts/drive/src/guard.rs) |
| **Signatures apart from the transaction** | People sign what should happen, and our relayer submits it and pays the fee | [`api/relayer.ts`](apps/api/src/relayer.ts) |

## How it works

```mermaid
flowchart LR
  A["Your device<br/>encrypts files and names"] -- "encrypted blocks" --> I[("Meridio's server")]
  I -- "every block" --> F[("Two providers on<br/>Filecoin's test network")]
  A -- "hash of the folder, and the rules" --> S{{"Drive contract<br/>on Stellar"}}
  A -- "a one-time pass, with half the key" --> R["Lena's device"]
  K["Three key services,<br/>any two are enough"] -- "may this pass open it now?" --> S
  K -- "the other half, only if Stellar says yes" --> R
  I -- "encrypted blocks" --> R
  F -. "if our server is down" .-> R
```

1. **Your device encrypts** names and contents, and puts the folder's 32-byte hash on Stellar.
2. **Lena gets a pass** that holds half of the key. The other half is split between three key services.
3. **To open the folder,** her device asks them. Each asks the contract first, and any two are enough. They can't open a shared folder themselves, because the half in the pass is only with its owner and the people let in. **A folder that's for sale, or open to anyone who meets a rule, is different:** any two services together can open it, and today we run all three.
4. **When her time ends,** the services refuse her, and later versions use a new key.

## The hard parts, and how Meridio handles them

| What if… | What happens |
| --- | --- |
| **there are several people called Mehta?** | Everybody picks one name when they join, and a contract on Stellar keeps it theirs. "Dr Mehta" finds `dr-mehta`. People you already share with come first. If several match, the assistant asks which one, and it warns you about anyone you haven't shared with before |
| **he isn't on Meridio?** | The assistant says so and never guesses. You can send him a link that ends, and it opens without an account |
| **the assistant misunderstands me?** | It shows its plan before it does anything. Once you agree, it gets a key for that one job, in those folders, for ten minutes. The contract refuses everything else |
| **my time is up while everyone's asleep?** | Nothing has to run. Every opening asks the contract, and the contract looks at the date. From that minute on, the key services refuse |
| **they saved a copy first?** | Saved copies remain readable. For paid and token-based access, a saved key may also unlock updates until midnight UTC. See [key rotation limits](docs/security.md#known-and-accepted) |
| **Meridio's server is down?** | Your browser finds the encrypted pieces through IPFS's public index, gets them from a Filecoin provider, and checks them against the hash on Stellar |
| **a key service is down, or curious?** | Any two of the three are enough, and one alone can't open anything. We run all three for now, and [anyone can run one](docs/hosting.md#the-three-key-services) |
| **a payment fails halfway?** | It can't. Money, everyone's share and access are one transaction, so all of it happens or nothing does |
| **I lose my phone?** | Sign in with the same passkey on another device, or with any other passkey or wallet you linked |

The assistant uses fixed rules to turn commands into plans for approval.

[The design in detail](docs/design.md): passes, storage and what others can see.

## Try it

1. Open [meridioapp.xyz](https://meridioapp.xyz), choose **Get your drive** and make a passkey. Chrome with Google Password Manager and Safari with iCloud Keychain both work.
2. Create **Drafts** in My drive, upload a sample and make a link that ends in one hour. Check the share receipt, then try the link in a private window. It opens without an account.
3. Create **Final files** alongside **Drafts** and upload the finished work. In the command bar, type *“Sell Final files for 2 USDC for 30 days”*. Review the plan, approve it and copy the checkout link.
4. Open checkout with a second account. Choose **Add test money** if needed and pay 2 test USDC. Check the 30-day expiry, select **View on Stellar** to verify payment and choose **Open files**. Check the seller’s balance in Settings.
5. After installing dependencies, run `pnpm run agent <sale-link>` with the same single-seller link. The example agent uses test USDC and saves the files in `bought/`.

## Built with

Rust and Soroban for the Stellar contracts, React and TypeScript for the web app, and Filecoin for encrypted storage. Meridio uses WebAuthn passkeys for sign-in and x402 for agent payments. Whisper and MiniLM run in the browser for transcription and semantic search.

## On Stellar testnet

Meridio runs on Stellar testnet and Filecoin Calibration. The contracts have had an [internal security review](docs/security.md) and have yet to receive an independent audit.

### Contracts

- [Drive contract](https://stellar.expert/explorer/testnet/contract/CAQABUTZZNCF3I2EMG3LVDYWNO7D664YBHBOEVBCKDW426Y3B6MGTSST) for folders, access rules and sales
- [Directory contract](https://stellar.expert/explorer/testnet/contract/CBVE3ELRCCIDZRA2FXV2GL25GQAXJBT5ON5K7QVGGZA323AZMDRTVJLN) for usernames and public keys
- Account contract for each user's passkeys, wallets and limited keys (code hash `6a273c72…d62d07`)

### Transactions

- [Assistant shares a folder with a scoped key](https://stellar.expert/explorer/testnet/tx/5eb9072492cec697eae1a13b452786119ea41d374fef39bb0414a297c4c7069f)
- [AI agent buys access for 2 USDC via x402](https://stellar.expert/explorer/testnet/tx/c36db8dfb4e69737775bcbe8bcfa65f985fdd40b363340f81b9ce0f9edc22350)
- [User buys access for 2 USDC](https://stellar.expert/explorer/testnet/tx/21d070a9d2a2d7da4c5f98747efe29e2d39700e9732db00dff6817712675c6f5)
- [A folder is shared](https://stellar.expert/explorer/testnet/tx/763b00bc167e085e7b4f55fd53a2bb4f64e873178e7dc972e2c9e95d06a18a84)
- [A folder is shared with a team](https://stellar.expert/explorer/testnet/tx/afcd5d2a27c4bc1d4ec7c686bd9a42be462d54f37cb8f23bc0841f4f7d8e5cb1)
- [Everyone is removed](https://stellar.expert/explorer/testnet/tx/c76ae71232a7955f1dd08ac84b646750b38358cd52010fac774b604ec3fda788)
- [A folder gets a post-quantum guard](https://stellar.expert/explorer/testnet/tx/4604aeb26918ddc350dd2a6ec44be21df5087c44f5a5cb9db4fa125584fee1c6)
- [A folder changes hands](https://stellar.expert/explorer/testnet/tx/178db1fddd69899300f032a25b6a6331a7880610a4ad07fdf6571b3050427cff)
- [MetaMask joins an account made with a passkey](https://stellar.expert/explorer/testnet/tx/029341a82df3d76441d979715c3b8e09750034b2a9ad39d02be3a28f259d3850)
- [That MetaMask approves a payment of 1 USDC](https://stellar.expert/explorer/testnet/tx/7737c955f9652718f34b2c10dda2ea0b77fd0153941beb7eccb2a6de0b6aaa6a)

## Current limits

The demo works end to end on testnet. It isn't ready for real money or sensitive files yet:

- **Testnet only.** Payments use test USDC, and encrypted copies go to Filecoin's test network. Stellar resets its testnet from time to time, which would erase the contracts and everything on them.
- **No independent audit.** We [reviewed the contracts ourselves](docs/security.md) with an AI assistant.
- **We run all three key services.** Until other people run them, you trust us not to combine two of them to open folders that are for sale or open by a rule.
- **Ending access can't take back a copy.** Someone who saved a file keeps it. For paid and token-based access, a saved key may also open updates until midnight UTC.
- **Filecoin copies take time.** They go out about every ten minutes, and later if a provider is down. Until then, a new file is only on our server.

<a name="run-it"></a>

## How to run

You need Node 24 or newer and pnpm 11.

```bash
pnpm install
pnpm run setup   # once: makes throwaway testnet accounts and keys
pnpm dev         # http://localhost:5180
```

`pnpm run setup` fills in the local environment files with throwaway Stellar testnet credentials and key service secrets. The available settings are in the [API example](apps/api/.env.example) and [key service example](apps/keeper/.env.example).

`pnpm dev` starts the website, API and three key services using the deployed Stellar testnet contracts above. A local setup stores encrypted blocks on disk. The hosted demo also copies them to Filecoin Calibration. See [Filecoin setup](docs/hosting.md#storage-on-filecoin) to enable replication locally.

For contract verification, install Rust, the `wasm32v1-none` target and Stellar CLI 30. The demo uses the existing deployment. `pnpm run contracts` publishes a new deployment.

```bash
pnpm test && pnpm typecheck
(cd contracts && cargo test)
pnpm verify                          # the contracts on Stellar are this code, and the transactions above happened (needs Rust and Stellar CLI)
pnpm verify <folder id>              # a folder's document matches Stellar, and who serves it without us
pnpm --filter @meridio/api run live  # four whole stories with new people on testnet, about 15 minutes
```

## Where things are

| Folder | What's inside |
| --- | --- |
| [`contracts/drive`](contracts/drive/src) | Who may open what, until when and for how much |
| [`contracts/account`](contracts/account/src) | Owners, device keys and assistant keys |
| [`contracts/directory`](contracts/directory/src) | Names and public keys |
| [`packages/core`](packages/core/src) | Encryption, folders, sharing and signing, used by the website and the tests |
| [`packages/assistant`](packages/assistant/src) | Turns sentences into plans, and searches by meaning |
| [`apps/keeper`](apps/keeper/src) | One key service. It has a secret and asks Stellar, so anybody can run one |
| [`apps/api`](apps/api/src) | Pays fees, stores encrypted blocks, sends them to Filecoin, sells to AI agents |
| [`apps/web`](apps/web/src) | The website |

## License

[MIT](LICENSE)
