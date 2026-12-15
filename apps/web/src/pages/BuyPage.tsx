import { formatAmount } from "@meridio/core";
import { Check } from "lucide-react";
import { Link } from "wouter";
import { buttonClass, Button, ErrorNote, Skeleton, Wordmark } from "../components/ui.tsx";
import { drive, ownerSigner, useAction, useApp, useLoad } from "../lib/app.tsx";
import { formatBytes, tokenName } from "../lib/format.ts";

/** A shop page for one folder or file. Anyone can look. Buying needs an account. */
export function BuyPage({ params: { id } }: { params: { id: string } }) {
  const { me, changed } = useApp();
  const { data, error } = useLoad(me === undefined ? null : `sale:${id}:${me?.account}`, () => drive.forSale(id));
  const { data: balance, error: balanceError } = useLoad(data && !data.mine && me?.name ? `balance:${me.account}:${data.token}` : null, () => drive.balance(data!.token));
  const { busy, error: failed, run } = useAction();
  if (error) return <Frame><ErrorNote error={error} /><Button onClick={changed}>Try again</Button></Frame>;
  if (!data) return <Frame><Skeleton rows={4} /></Frame>;

  const { listing, price, token, days, seller, mine } = data;
  const short = balance !== undefined && balance < price;
  return (
    <Frame>
      <div><h1 className="text-4xl font-bold tracking-[-0.045em]">{listing.title}</h1><p className="mt-2 text-muted">From {seller.name}</p></div>
      {listing.about && <p className="whitespace-pre-line">{listing.about}</p>}
      <div className="ticket flex items-stretch">
        <div className="grid w-(--stub) place-items-center px-2 text-center text-sm font-semibold text-stamp">{listing.files === 1 ? "1 file" : `${listing.files} files`}<br />{formatBytes(listing.bytes)}</div>
        <div className="flex-1 p-5"><p className="text-3xl font-bold tracking-[-0.04em]">{formatAmount(price)} {tokenName(token)}</p><p className="text-sm text-muted">{days === 0 ? "Yours to open forever" : `Yours to open for ${days} days`}</p></div>
      </div>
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
              await drive.buy(await ownerSigner(), data);
            } catch (problem) {
              changed();
              throw problem;
            }
          })}>Pay {formatAmount(price)} {tokenName(token)}</Button>
          {short && <p className="flex flex-wrap items-center justify-between gap-3 text-sm">You have {formatAmount(balance)} {tokenName(token)}.<Button busy={busy} onClick={() => void run(async () => (await drive.topUp(), changed()))}>Add test money</Button></p>}
        </>
      )}
      <ErrorNote error={failed} />
      <p className="text-sm text-muted">Payment and access happen in one step on Stellar. If either fails, no money moves.</p>
    </Frame>
  );
}

const Frame = ({ children }: { children: React.ReactNode }) => (
  <main className="mx-auto flex min-h-dvh w-full max-w-lg flex-col gap-6 px-5 py-8 [overflow-wrap:anywhere]"><Link href="/" className="mb-4 w-fit"><Wordmark /></Link>{children}</main>
);
