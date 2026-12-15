# Meridio

**The contract that pays you.** Send a deal as a link. When your client signs, the deposit reaches you and the rest is set aside. Your files unlock the moment they're paid for.

Built for Stellar Hacks: Full Orbit. It runs on Stellar's **test network**, so the money is play money.

## Who it's for

Freelancers and small studios whose clients are in another city or country. Today someone has to go first: you send the work and hope to be paid, or they pay and hope for the work. A signed PDF doesn't move money, and a payment link doesn't hold a client to the terms.

## How a deal runs

1. **Write it.** The maker sets the terms, a deposit and the price of each stage, signs with a passkey and sends the link.
2. **They sign.** One transaction checks both signatures, pays the deposit and holds the rest. If either is missing, nothing happens.
3. **Deliver.** Files arrive locked. The client sees names, sizes and a note.
4. **Accept.** One transaction pays the maker and reveals the key. Neither side can end up with both the files and the money.

| If | Then |
| --- | --- |
| The client goes quiet after a delivery | It counts as accepted when the review time ends |
| The work never arrives | The client gets back what's still held |
| It isn't right yet | The client sends it back with a note. The files stay locked |
| Both want to stop | They sign for how to divide what's left |

You can also send a private file without a deal, under **Send files**.

## Why Stellar

- **Two people sign one transaction, at different times.** The maker's signature waits with the offer. It covers the exact terms and nothing else, and needs no earlier transaction.
- **No wallet and no fees to think about.** Accounts are contracts controlled by a passkey (secp256r1), and a relayer pays the network fees.
- **Address-bound permissions (CAP-71).** A signature for one account is useless for another.
- **Fast enough to wait for.** On testnet, signing, delivering and accepting each confirmed in about 5 to 8 seconds.

## What others can see

| Who | What |
| --- | --- |
| Anyone, on Stellar | Both account addresses, amounts, dates, and fingerprints of the agreement and files |
| Meridio's server | Encrypted agreements and files, half of each file key, and visitors' IP addresses |
| People with the link | Names, terms, notes, file names, and files that have been paid for |

Each file key has two halves. Half A comes from the part of the link after `#`, which browsers never send. The server keeps Half B and gives it up only inside the transaction that pays for the file. After that Half B is public, and useless without the link.

### Limits worth knowing

- The client can't check inside a locked file before paying. They can ask for changes, but not open it first.
- A client could refuse good work until the deadline. They'd get back the money still held, but never the files. The deposit is the maker's protection.
- If our server lost a key, that delivery couldn't be released. The client can be refunded 3 days after the review ends.
- The names on a deal are typed in. A passkey proves the same person signed, not who they are.
- The contracts haven't been audited.

## On testnet

| Contract | Address |
| --- | --- |
| Deals | `CD7VJEI2B5QL4EGFL6FY2YAXDSCJZZKBM2BKLSDIVNT7KB4SIZPL7SY2` |
| File passes | `CA3PIAIII2QA7M7PTVTEPUHJRGEYNTYVGLM27W2CNNYQU4Q66J6JX6UT` |

Real transactions: [both sign, the deposit is paid](https://stellar.expert/explorer/testnet/tx/81c2359a74cd4dd1d65183c17cfa2b966ff731498e5d369521231d00de20a332) · [accept, pay and unlock](https://stellar.expert/explorer/testnet/tx/91feb4c56487988534d91527ca61ec8b4fe473b2f3bad86e26f717abdae2ad15)

## How to run

You need Node 24 or newer and pnpm 11.

```bash
pnpm install
pnpm --filter @meridio/api run setup   # makes throwaway testnet accounts in apps/api/.env
pnpm dev                               # http://localhost:5180
```

To try both sides on one computer, open the link in a second browser.

Changing the contracts also needs Rust with the `wasm32v1-none` target and `stellar-cli` 30. `pnpm --filter @meridio/api run deploy deal` puts a new deal contract on testnet.

## Check it

```bash
(cd contracts && cargo test)
pnpm test
pnpm --filter @meridio/api run live    # runs whole deals with real testnet transactions, about 4 minutes
```

## Where things are

| Folder | What's inside |
| --- | --- |
| `contracts/deal` | Signing, deliveries, payment, refunds and splits |
| `contracts/pass` | Rules for files sent without a deal |
| `contracts/account` | The passkey account |
| `packages/core` | Encryption, terms and Stellar signing, shared by every app |
| `apps/api` | Storage, the keeper and the fee relayer |
| `apps/web` | The website |
