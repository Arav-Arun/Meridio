# Security review

We reviewed our own three contracts, the key service and how accounts are made on 16 and 17 December 2026, with an AI assistant doing the work. **This isn't an independent audit**, and nobody outside the project has checked it. It's written down so you can check it yourself: every finding has a test, and taking its fix away makes that test fail.

## What was checked

- All contract code in `contracts/` (about 1,500 lines without tests), and how the key service and the app use it.
- The newest part, several owners for one account, twice: once while building it and once from the start again.
- Who can call what, signatures and replays, payments, time limits, ownership, storage lifetimes, limits and arithmetic.
- **A randomized test.** It makes random folders, shares, teams, moves, sales and ownership changes. After every step it checks that nobody without access has ever seen the folder's current key. The fixed contract passed 1,500 stories of 70 steps each. A shorter run is part of `cargo test`.
- Every npm package the app and the server use, with `pnpm audit --prod`. It listed nothing on 30 December 2026, after we moved `axios`, which the Stellar SDK brings in, to a version without its two known advisories.
- All 228 Rust packages the contracts are built and tested with, against the [OSV](https://osv.dev) database. See [Dependencies](#dependencies).

Not done: formal verification, a Soroban-specific scanner, and a review by somebody else.

## Found and fixed

| # | Severity | Problem | Fix | Test |
| --- | --- | --- | --- | --- |
| 1 | High | Key services gave their part for **any** key name to anybody with access. Names of later keys can be worked out early, so a buyer or guest could collect them and keep reading after their access ended | The contract records which key locks the current document. Key services only give that one and the one the next document needs | `gives nobody a key the folder doesn't use yet, or doesn't use any more` |
| 2 | Medium | A save that was on its way while somebody was removed could still be locked with a key they had | `commit` names its key, and the contract refuses any but today's | `a_document_has_to_be_locked_with_todays_key` |
| 3 | Medium | After a folder changed hands, separately shared folders and teams inside it kept their key, which the earlier owner knew | A folder's key also depends on the folder at the very top | `an_earlier_owner_cannot_know_the_key_of_folders_inside` |
| 4 | Medium | The quantum-safe guard could be walked around, by adding somebody to a team that was already in, or by accepting an ownership offer from before the guard | Guarded folders only take teams with the same guard, and an offer counts only under the guard it was made with | `a_guard_cannot_be_walked_around` |
| 5 | Medium | Assistant keys added by a lost device kept working after that device was removed, for up to 30 days | They are removed together | `removing_a_device_removes_the_assistants_it_added` |
| 6 | Low | When all purchases had run out and somebody bought again the same day, the key went back to one that earlier buyers had | That purchase changes the key | `a_new_purchase_never_brings_back_a_past_buyers_key` |
| 7 | Low | A guard's signature didn't name its folder. Two folders made by the same person at the same moment with the same contents could share one | A folder's history starts from its id | `two_folders_never_share_a_history` |
| 8 | Medium | Anybody could have a passkey account made at the address that a wallet was going to get, and keep its owner out | The kind of owner is part of the address | `a passkey's account belongs to one drive, and can't take a wallet's address` |
| 9 | Medium | Where a linked wallet leads is stored under a name that becomes public when the wallet is removed. Anybody could take that name first, and the wallet could never sign in or be linked again | The name is a public key, and only its owner can sign where it leads | `nobody_can_lead_an_owner_elsewhere` |
| 10 | Medium | Whoever runs the server could make a wallet's account ahead of time, with a device key of their own in it | A wallet's account starts without keys. A new passkey's can have one, and the app refuses any but its own. The app also checks the account's code | `a_wallets_account_never_starts_with_a_key` |
| 11 | Low | The assistant could put a new folder inside one that wasn't agreed to | The account contract checks where it goes | `an_assistant_makes_folders_only_inside_agreed_ones` |

## Known and accepted

- **Every linked passkey and wallet has full control.** The account is as safe as the weakest one. Removing one signs out the other devices, but it may already have copied the secret that the files depend on, and that secret can't be changed.
- **Links are public.** Anyone can see which wallets and passkeys belong to one account. The app says so before linking.
- **The storage wallet's key is on our server.** Whoever takes the server could spend what's in it. So it pays for Filecoin storage and holds nothing else.
- **Up to a day of overlap.** Nothing tells the contract that one buyer's time ran out or that somebody sold a token, so those keys change once a day. The key services still refuse them at once. A buyer who kept the key could read what's saved until midnight UTC.
- **A device key can change a sale**, including who gets paid, because selling is everyday work. Somebody with your unlocked device could do that. Removing the device ends it.
- **Teams that were in a folder before its guard was turned on** can still add members without the second signature.
- **An x402 payment doesn't name the folder.** If one seller has two folders at the same price and length, whoever sends the payment could use it for the other one. The money still goes to that seller. The standard has no place for a folder name.
- **An owner can nest folders deeper than six** by moving a folder that already has others in it. The app checks for that. It only affects the owner's own folders.
- **Ownership offers don't end by themselves.** Locking the folder or making another offer replaces them.
- **The contracts can't be changed after publishing.** Nobody can tamper with them, and a fix means publishing new ones.

## Dependencies

OSV lists four: `curve25519-dalek` 4.1.3 (wrong results on AVX-512 processors), `crypto-bigint` 0.5.5 (timing differences), and `chrono` and `paste` (no longer maintained). All of them come with the Soroban SDK's test tools. `cargo tree --target wasm32v1-none` shows that none is in the published contracts.
