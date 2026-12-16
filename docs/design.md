# How Meridio is designed

The [README](../README.md) has the short version. This is how the parts work, what others can see, and where the limits are.

## One-time passes

A list of who shares with whom says a lot about people, even when the files are encrypted. So Meridio doesn't put it on Stellar.

1. Sharing makes a random seed. Added to the public key Rahul has in the directory, it gives an ordinary Stellar address that nobody has seen before. The contract lets **that address** in. This is the idea behind stealth addresses, used for access instead of payments.
2. The seed is locked for Rahul and stored in a note, together with half A of the folder's key. The note's hash goes on Stellar with the grant. A note has the same size and shape whether it's for a person, a link or the shop that sells to AI agents.
3. Rahul's device reads **all** new notes and tries its own key on each. It never asks "what is there for Rahul?", so nobody learns that he looked.
4. Opening the folder takes a signature made with the seed **and** Rahul's private key. You know the seed, and still can't act as him.
5. Only you, and whoever shared it for you, see his name next to the pass.

## Keys

- Half A of a folder's key comes with the pass. The rest is split between three key services, and any two are enough. Each asks the contract every time, and only gives its part of the key that is in use right now.
- The contract works out the key's name from the rules and the clock. When an end date passes, the name changes by itself, and so does the key for the next version.
- The owner keeps a sealed copy of every key and can open their own files without any key service.
- **Settings → Keep your own copy** saves everything in one encrypted file. `pnpm rescue <backup.car>` opens it without our server.

## Files

A blockchain is the wrong place for a file, because every node would have to keep it forever. So the rules are on Stellar, and the encrypted files are with companies that store things.

1. Our server takes in an encrypted block and answers at once. Every ten minutes it packs the new ones together and sends them to two providers on Filecoin, run by different people.
2. A contract on Filecoin asks each provider every day to prove that it still has the data. One that can't doesn't get paid.
3. Each block is named by its IPFS address, which is its hash. A folder's hash on Stellar is therefore enough to find its document in IPFS's public index, fetch it and check it. Your browser does that when our server doesn't answer.

## Accounts

- A passkey, a MetaMask address or a Stellar wallet owns a Soroban account. Up to five can own the same one. A new one signs that it wants to join, and one that already owns the account approves.
- Signing in adds a device key with limited rights, so everyday work needs no prompt. Spending money and giving a folder away always need an owner.
- Removing an owner also signs out the other devices.
- We wrote the account contract ourselves, about 500 lines, because we needed one narrow thing: a key that works for these actions, in these folders, this many times, for ten minutes, and that can never move money. For real money we would move the rules into an audited framework, such as OpenZeppelin's, or have this one audited.

## The assistant

- Understanding, search and speech run in the browser. Plain rules read the commands, and two small open models do search and speech.
- It asks when it doesn't understand a date, and shows its plan before doing anything.
- It can share, ask for a file, make links, extend or end access, sell, move, rename, sort and delete. Everything can also be done by clicking.
- Search works by meaning: "how much did I pay the landlord" finds `Scan 0042.pdf`.

## What others can see

| Who | What |
| --- | --- |
| Anyone, on Stellar | Account addresses, Meridio names, which wallets are linked to an account, who owns and who buys a folder, and for each share a one-time address, its role and end date. Never who that address belongs to, and never file names or contents |
| Anyone with a sale link | The sale's title, description, price and duration, the number of files and their total size |
| Anyone who gets a block | Encrypted data and its address |
| Each key service | Its own part of each key, which opens nothing alone, and the one-time address that asks for it |
| The providers on Filecoin | Encrypted blocks, and which ones arrived together. Your IP address only if your browser has to fetch from them, and then the public index sees which block it looked for |
| Meridio's server | Encrypted blocks and visitors' IP addresses. It can open what is on sale to AI agents, through a pass that the owner can see and take away |
| The Stellar server your browser asks | Which folders and addresses your browser looks up, and your IP address |

## Limits

**Access**

- Someone who saved a copy or a key keeps it. Removing them stops the key services, and later versions use another key.
- Any two key services together can open what you sell or open by a rule, so that buyers get in while you sleep. The app says so before you agree.
- The key services protect you from us only when different people run them. Today we run all three. [Running one](hosting.md#the-three-key-services)
- If two of them were gone, you could still open your own files, but people you shared with couldn't. Two of them working with somebody you removed could work out that folder's later keys.
- Buying and taking over a folder are public, because money or ownership moves between accounts.
- Somebody who watches closely can guess from timing who a new pass is for.

**Accounts**

- Every linked passkey and wallet has full control, so an account is as safe as the weakest one.
- A wallet that has its own drive can't be linked to another one.
- Lose every linked passkey and wallet, and the account is gone. A backup and its recovery key still open the files.
- Nobody can change the contracts after they're published. A new version means new addresses and an empty drive.

**Storage**

- Providers keep files for as long as our wallet pays them. On Filecoin's test network they promise nothing. Moving to the main network is a change of settings.
- A block from the last ten minutes may only be on our server, and the public index can take an hour more to list it.
- The hosted app takes files up to 256 MB, and 512 MB a day from one visitor.

**The app**

- The assistant works only in folders you own. Inside somebody else's, Stellar couldn't hold it to the plan.
- Reminders show up in the app. There are no emails or phone notifications.
- An AI agent can't buy a sale that is split between several people, because an x402 payment has one receiver.
- The two models come from Hugging Face the first time you use them, so Hugging Face sees that download and nothing else.
