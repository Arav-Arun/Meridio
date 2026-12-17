import { formatAmount, type ForSale } from "@meridio/core";
import { Bot, Check } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { CopyLink } from "../components/SendLink.tsx";
import { AccessReceipt } from "../components/AccessReceipt.tsx";
import { buttonClass, Button, ErrorNote, Skeleton, Wordmark } from "../components/ui.tsx";
import { agentLink, drive, ownerSigner, useAction, useApp, useLoad } from "../lib/app.tsx";
import { formatBytes, tokenName } from "../lib/format.ts";
import { agentOfferMatches, checkout, purchaseEnd } from "../lib/purchase.ts";

type Payment = { quote: ForSale; account: string; tx: string };

/** A shop page for one folder or file. Anyone can look. Buying needs an account. */
export function BuyPage({ params: { id } }: { params: { id: string } }) {
  const { me, changed } = useApp();
  const { data, error } = useLoad(me === undefined ? null : `sale:${id}:${me?.account}`, () => drive.forSale(id));
  const { data: balance, error: balanceError } = useLoad(data && !data.mine && me?.name ? `balance:${me.account}:${data.token}` : null, () => drive.balance(data!.token));
  const { busy, error: failed, run } = useAction();
  // The list of what this person owns updates a moment later, and nobody should be able to pay twice in between.
  const [paid, setPaid] = useState<Payment>();
  if (paid && paid.quote.id === id && paid.account === me?.account) return <Purchase key={paid.tx} {...paid} />;
  if (error) return <Frame><ErrorNote error={error} /><Button onClick={changed}>Try again</Button></Frame>;
  if (!data) return <Frame><Skeleton rows={4} /></Frame>;

  const { listing, price, token, days, seller, forAgents, mine, payouts } = data;
  const short = balance !== undefined && balance < price;
  return (
    <Frame>
      <div><h1 className="text-4xl font-bold tracking-[-0.045em]">{listing.title}</h1><p className="mt-2 text-muted">From {seller.name ?? seller.account}</p></div>
      {listing.about && <p className="whitespace-pre-line">{listing.about}</p>}
      <div className="ticket flex items-stretch">
        <div className="grid w-(--stub) place-items-center px-2 text-center text-sm font-semibold text-stamp">{listing.files === 1 ? "1 file" : `${listing.files} files`}<br />{formatBytes(listing.bytes)}</div>
        <div className="flex-1 p-5"><p className="text-3xl font-bold tracking-[-0.04em]">{formatAmount(price)} {tokenName(token)}</p><p className="text-sm text-muted">{days === 0 ? "No end date" : `Access for ${days} ${days === 1 ? "day" : "days"}`}</p></div>
      </div>
      {!mine && (payouts.length > 1 || payouts[0]?.to !== seller.account) && (
        <section className="border border-line bg-card px-4 py-3 text-sm">
          <h2 className="font-semibold">Payment recipients</h2>
          <dl className="divide-y divide-line">
            {payouts.map(({ to, amount }, i) => (
              <div key={i} className="flex items-center justify-between gap-4 py-2">
                <dt className="min-w-0">{to === seller.account && seller.name && <span>@{seller.name}</span>}<code className="block break-all text-xs text-muted">{to}</code></dt>
                <dd className="shrink-0 font-medium tabular-nums">{formatAmount(amount)} {tokenName(token)}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {mine ? (
        <Link href={`/drive/${id}`} className={buttonClass("primary", "min-h-12")}><Check size={17} aria-hidden />It’s yours. Open it</Link>
      ) : !me?.name ? (
        <Link href={`/start?next=/buy/${id}`} className={buttonClass("primary", "min-h-12")}>Sign in to buy</Link>
      ) : balanceError ? (
        <><ErrorNote error={balanceError} /><Button onClick={changed}>Retry balance check</Button></>
      ) : (
        <>
          <Button variant="primary" className="min-h-12 text-[15px]" busy={busy} disabled={balance === undefined || short} onClick={() => void run(async () => {
            try {
              const tx = await checkout(me.account, id, async () => drive.buy(await ownerSigner(), data));
              setPaid({ quote: data, tx, account: me.account });
            } catch (problem) {
              changed();
              throw problem;
            }
          })}>Pay {formatAmount(price)} {tokenName(token)}</Button>
          {short && <p className="flex flex-wrap items-center justify-between gap-3 text-sm">You have {formatAmount(balance)} {tokenName(token)}.<Button busy={busy} onClick={() => void run(async () => (await drive.topUp(), changed()))}>Add test money</Button></p>}
        </>
      )}
      {!mine && <ErrorNote error={failed} />}
      <p className="text-sm text-muted">Payment and access happen together on Stellar testnet. This checkout uses test funds.</p>
      {forAgents && <AgentCheckout sale={data} />}
    </Frame>
  );
}

function AgentCheckout({ sale }: { sale: ForSale }) {
  const [verified, setVerified] = useState<ForSale>();
  const url = agentLink(sale.id);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(url, { signal: controller.signal, cache: "no-store" })
      .then((response) => agentOfferMatches(response, sale))
      .then((matches) => {
        if (matches && !controller.signal.aborted) setVerified(sale);
      })
      .catch(() => undefined); // A shop outage shouldn't block regular checkout.
    return () => controller.abort();
  }, [url, sale]);
  if (verified !== sale) return null;
  return (
    <section className="flex flex-col gap-2.5 border-t border-line pt-5 text-sm">
      <h2 className="flex items-center gap-2 font-semibold"><Bot size={18} className="text-action" aria-hidden />Buying with an AI agent?</h2>
      <p className="text-muted">Give it this address. It pays the same price with <a href="https://x402.org" target="_blank" rel="noreferrer noopener" className="underline underline-offset-2 hover:text-ink">x402</a> and gets the files, without an account here.</p>
      <CopyLink url={url} label="Address for agents" />
    </section>
  );
}

function Purchase({ quote, tx, account }: Payment) {
  const { id, days, price, token, listing, seller } = quote;
  const [until, setUntil] = useState<number | null | undefined>(days === 0 ? null : undefined);
  const [retry, setRetry] = useState(0);
  const [delayed, setDelayed] = useState(false);
  useEffect(() => {
    if (days === 0) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    // Indexing can lag settlement. A missing timestamp must never reopen checkout.
    const read = async (attempt: number) => {
      const end = await drive.activity(id).then((history) => purchaseEnd(history, tx, account, price)).catch(() => undefined);
      if (stopped) return;
      if (end !== undefined) setUntil(end);
      else if (attempt < 5) timer = setTimeout(() => void read(attempt + 1), 1000 * (attempt + 1));
      else setDelayed(true);
    };
    void read(0);
    return () => { stopped = true; clearTimeout(timer); };
  }, [id, days, price, tx, account, retry]);
  return (
    <Frame>
      <h1 className="text-3xl font-semibold tracking-tight">Your files are ready</h1>
      <AccessReceipt name={listing.title} paid={`${formatAmount(price)} ${tokenName(token)}`} role="viewer" until={until}
        duration={`${days} ${days === 1 ? "day" : "days"} from purchase`}
        transactions={[{ recipient: seller.name ?? seller.account, tx }]} />
      {delayed && <p className="text-sm text-muted">The exact expiry is still syncing. <button type="button" className="text-action underline" onClick={() => { setDelayed(false); setRetry(retry + 1); }}>Check again</button></p>}
      <Link href={`/drive/${id}`} className={buttonClass("primary", "min-h-12")}>Open files</Link>
    </Frame>
  );
}

const Frame = ({ children }: { children: React.ReactNode }) => (
  <main className="mx-auto flex min-h-dvh w-full max-w-lg flex-col gap-6 px-5 py-8 [overflow-wrap:anywhere]"><Link href="/" className="mb-4 w-fit"><Wordmark /></Link>{children}</main>
);
