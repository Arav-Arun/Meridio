import { type Deal, total } from "@meridio/core";
import { Check, Link2Off, LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Deliver, EndEarly, PaidFiles, Review, ShareOffer, SignOffer } from "../components/DealActions.tsx";
import { DealPaper } from "../components/DealPaper.tsx";
import { Proof } from "../components/Stellar.tsx";
import { meridio } from "../lib/meridio.ts";
import type { MyAccount } from "../lib/passkey.ts";
import { shelf } from "../lib/shelf.ts";
import { type UseAccount, useAccount } from "../lib/useAccount.ts";
import { useDeal } from "../lib/useDeal.ts";
import { useHash } from "../lib/useHash.ts";
import { when } from "../lib/words.ts";

export function DealPage() {
  const secret = useHash();
  const { deal, problem } = useDeal(secret);
  const mine = useAccount();

  if (!deal) {
    return (
      <main className="sky"><section className="panel" aria-live="polite">
        <div className="symbol">{problem ? <Link2Off /> : <LoaderCircle className="spin" />}</div>
        <h1>{problem ? "Deal unavailable" : "Opening the deal"}</h1>
        {problem && <><p>{problem}</p><div className="actions"><Link href="/" className="button">Go to Meridio</Link></div></>}
      </section></main>
    );
  }
  return <FoundDeal deal={deal} secret={secret} mine={mine} problem={mine.problem ?? problem} />;
}

function FoundDeal({ deal, secret, mine, problem }: { deal: Deal; secret: string; mine: UseAccount; problem: string | undefined }) {
  const [tx, setTx] = useState<string>();
  const { account, busy, run, setBalance } = mine;
  const { agreement, signed, terms } = deal;
  const side = account && (account.address === terms.maker ? "maker" : account.address === signed?.client ? "client" : undefined);

  useEffect(() => {
    if (side !== "client") return;
    void shelf.save({ kind: "deal", secret, title: agreement.title, other: agreement.maker, amount: total(terms), at: Date.now() });
  }, [side, secret]);

  const act = async (work: () => Promise<{ tx?: string }>) => {
    await run(async () => {
      const done = await work();
      setTx(done.tx);
      if (account) setBalance(await meridio.balance(account.address));
    });
  };
  const open = signed && signed.held > 0n;

  return (
    <main className="desk deal">
      <DealPaper deal={deal} />
      <div className="side" aria-live="polite">
        <section className="panel">
          {account === undefined ? <p className="hint">Checking your passkey…</p> : <NextStep deal={deal} side={side} mine={mine} act={act} />}
          {problem && <p role="alert">{problem}</p>}
          {tx && <Proof tx={tx} />}
        </section>
        {side && <PaidFiles deal={deal} run={run} busy={busy} />}
        {open && side && account && <EndEarly deal={deal} account={account} busy={busy} act={act} />}
      </div>
    </main>
  );
}

interface NextStepProps {
  deal: Deal;
  side: "maker" | "client" | null | undefined;
  mine: UseAccount;
  act: (work: () => Promise<{ tx?: string }>) => Promise<void>;
}

/** The one thing this person can do now, or what they are waiting for. */
function NextStep({ deal, side, mine, act }: NextStepProps) {
  const { agreement, deliveries, signed, terms } = deal;
  const { busy } = mine;
  const account = mine.account as MyAccount;
  const step = { deal, account, busy, act };

  if (!signed) {
    if (side === "maker") return <ShareOffer {...step} />;
    if (terms.signBy * 1000 <= Date.now()) return <Waiting title="This offer has ended" text={`Ask ${agreement.maker} for a new one.`} />;
    return <SignOffer deal={deal} mine={mine} act={act} />;
  }
  if (!side) {
    return (
      <>
        <Waiting title="Already signed" text={`Only ${agreement.maker} and ${agreement.client} can act on this deal. If that’s you, use the passkey you signed with.`} />
        <div className="actions"><button type="button" className="button quiet" disabled={busy} onClick={mine.find}>Use my passkey</button></div>
      </>
    );
  }
  if (signed.held === 0n) {
    const finished = signed.paid === terms.stages.length;
    return (
      <>
        <div className="symbol success"><Check /></div>
        <Waiting title={finished ? "All done" : "This deal has ended"} text={finished ? "Every stage was delivered and paid for." : "What was left has been paid back or divided as agreed."} />
      </>
    );
  }
  const stage = agreement.stages[signed.paid];
  if (signed.reviewEnds) {
    const delivery = deliveries.at(-1);
    if (side === "client" && delivery) return <Review {...step} delivery={delivery} />;
    return <Waiting title={`${stage} delivered`} text={`${agreement.client} has until ${when(signed.reviewEnds)} to answer. If they don’t, you’re paid automatically.`} />;
  }
  if (side === "maker") return <Deliver key={signed.paid} {...step} />;
  return <Waiting title={`Waiting for ${stage}`} text={`${agreement.maker} has until ${when(signed.endsAt)}. If it doesn’t arrive, the money still held comes back to you.`} />;
}

const Waiting = ({ title, text }: { title: string; text: string }) => <><h2>{title}</h2><p className="hint">{text}</p></>;
