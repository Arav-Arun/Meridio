import { ArrowUpRight, Plus, Wallet } from "lucide-react";
import { Stellar } from "../components/Stellar.tsx";
import { decodeAddress } from "@meridio/core";
import { type FormEvent, useState } from "react";
import { GetBalance } from "../components/GetBalance.tsx";
import { accountUrl, meridio } from "../lib/meridio.ts";
import { canUsePasskeys, type MyAccount } from "../lib/passkey.ts";
import { useAccount, type UseAccount } from "../lib/useAccount.ts";
import { money, readMoney } from "../lib/words.ts";

export function Balance() {
  const mine = useAccount();
  const { account, problem, busy, run, setBalance } = mine;
  return (
    <main className="sky"><section className="panel balance">
      <div className="symbol"><Wallet /></div>
      <h1>{account ? money(account.balance) : "Balance"}</h1>
      <p className="test"><Stellar /> Testnet</p>
      <p className="hint">Buy and sell files with test XLM. Test tokens have no real-world value.</p>
      {account === undefined && !problem && <p role="status">Checking balance…</p>}
      {problem && <p role="alert">{problem}</p>}
      {!canUsePasskeys() && <p>This browser doesn’t support passkeys, which a balance needs. Sharing for free still works.</p>}
      {canUsePasskeys() && account === null && <div className="empty"><GetBalance mine={mine} /></div>}
      {account && (
        <>
          <div className="actions">
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() => run(async () => setBalance(await meridio.topUp(account.address)))}
            >
              <Plus size={17} />Add test XLM
            </button>
            <a className="button quiet" href={accountUrl(account.address)} target="_blank" rel="noreferrer">View account <ArrowUpRight size={16}/></a>
          </div>
          <SendOut mine={mine} account={account} />
        </>
      )}
    </section></main>
  );
}

function isAddress(text: string): boolean {
  try {
    return decodeAddress(text).length > 0;
  } catch {
    return false;
  }
}

function SendOut({ mine: { busy, run, setBalance }, account }: { mine: UseAccount; account: MyAccount }) {
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [message, setMessage] = useState<string>();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setMessage(undefined);
    const stroops = readMoney(amount);
    if (!stroops) return setMessage("Enter an amount such as 2.5.");
    if (!isAddress(to.trim())) return setMessage("That isn’t a full Stellar address. Copy it again.");
    const after = await run(() => meridio.sendMoney(account.payer, to.trim(), stroops));
    if (after === undefined) return;
    setBalance(after);
    setMessage(`Sent ${money(stroops)}.`);
    setAmount("");
  };

  return (
    <form className="send-out" onSubmit={submit}>
      <h2>Send test XLM</h2>
      <label className="field">
        Stellar address
        <input value={to} required autoComplete="off" spellCheck={false} placeholder="Starts with G or C" onChange={(e) => setTo(e.target.value)} />
      </label>
      <label className="field">
        Amount in XLM
        <input placeholder="0.00" value={amount} required inputMode="decimal" onChange={(e) => setAmount(e.target.value)} />
      </label>
      <div className="actions">
        <button type="submit" className="button" disabled={busy}>{busy ? "Working" : "Send XLM"}</button>
      </div>
      <p className="hint" role="status">{message}</p>
    </form>
  );
}
