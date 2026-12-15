import { Stellar } from "./Stellar.tsx";
import { meridio } from "../lib/meridio.ts";
import { canUsePasskeys, type MyAccount } from "../lib/passkey.ts";
import type { UseAccount } from "../lib/useAccount.ts";
import { money } from "../lib/words.ts";
import { GetBalance } from "./GetBalance.tsx";

interface Props {
  price: bigint;
  paying: boolean;
  mine: UseAccount;
  onPay: (account: MyAccount) => void;
}

/** One step at a time: get a balance, fill it, pay. */
export function Pay({ price, paying, mine, onPay }: Props) {
  const { account, busy, problem, run, setBalance } = mine;
  if (!canUsePasskeys()) return <p>This file costs {money(price)}. Open the link in a browser that supports passkeys to buy it.</p>;

  return (
    <div className="pay">
      <p className="price">{money(price)}</p>
      <p className="test"><Stellar /> Testnet</p>
      <p className="hint">Only pay senders you trust. Meridio can’t verify the contents.</p>
      {account === undefined && !problem && <p role="status">Checking balance…</p>}
      {account === null && <GetBalance mine={mine} />}
      {account && account.balance < price && (
        <>
          <p className="hint">You have {money(account.balance)}. Test XLM is free.</p>
          <div className="actions">
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() => run(async () => setBalance(await meridio.topUp(account.address)))}
            >
              {busy ? "Adding" : "Add test XLM"}
            </button>
          </div>
        </>
      )}
      {account && account.balance >= price && (
        <>
          <p className="hint">If it can’t be unlocked, your money comes back.</p>
          <div className="actions">
            <button type="button" className="button" disabled={paying} onClick={() => onPay(account)}>
              {paying ? "Paying and unlocking" : "Pay and open"}
            </button>
          </div>
        </>
      )}
      {problem && <p role="alert">{problem}</p>}
    </div>
  );
}
