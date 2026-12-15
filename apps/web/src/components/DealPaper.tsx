import type { Deal } from "@meridio/core";
import { money, when } from "../lib/words.ts";

/** What happened to one part of the money. */
function stageState({ signed, deliveries }: Deal, stage: number): { text: string; tone: "paid" | "review" | "held" | "idle" } {
  if (!signed) return { text: "Held once signed", tone: "idle" };
  if (stage < signed.paid) return { text: "Paid", tone: "paid" };
  if (signed.held === 0n) return { text: "Ended early", tone: "idle" };
  if (stage === signed.paid && signed.reviewEnds) return { text: "Delivered", tone: "review" };
  const sentBack = stage === signed.paid && deliveries.some((d) => d.stage === stage && d.changes);
  return { text: sentBack ? "Changes asked" : "Held", tone: "held" };
}

/** The agreement itself, with the money and both signatures. */
export function DealPaper({ deal }: { deal: Deal }) {
  const { agreement, terms, signed } = deal;
  return (
    <article className="paper-sheet">
      <h1>{agreement.title}</h1>
      <p className="hint">Between {agreement.maker} and {agreement.client}</p>
      <p className="scope">{agreement.scope}</p>

      <ol className="money">
        {terms.deposit > 0n && (
          <li data-tone={signed ? "paid" : "idle"}>
            <span>Deposit</span><small>{signed ? "Paid" : "Paid at signing"}</small><strong>{money(terms.deposit)}</strong>
          </li>
        )}
        {terms.stages.map((amount, i) => {
          const { text, tone } = stageState(deal, i);
          return (
            <li key={i} data-tone={tone}>
              <span>{agreement.stages[i]}</span><small>{text}</small><strong>{money(amount)}</strong>
            </li>
          );
        })}
      </ol>
      <p className="hint">
        {signed ? `Work is due by ${when(signed.endsAt)}.` : `Work is due ${days(terms.lasts)} after signing.`} Each delivery gets an answer within {days(terms.review)}, or it counts as accepted.
      </p>

      <div className="signatures">
        <div data-signed="true"><span>{agreement.maker}</span><small>Signed with a passkey</small></div>
        <div data-signed={Boolean(signed)}><span>{signed ? agreement.client : ""}</span><small>{signed ? "Signed with a passkey" : `${agreement.client} hasn’t signed yet`}</small></div>
      </div>
    </article>
  );
}

const days = (seconds: number) => {
  const count = Math.round(seconds / 86_400);
  return count === 1 ? "1 day" : `${count} days`;
};
