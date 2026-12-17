import type { Received } from "@meridio/core";
import { useLocation } from "wouter";
import { Ticket } from "../components/Ticket.tsx";
import { Button, EmptyState, ErrorNote, Skeleton } from "../components/ui.tsx";
import { drive, ownerSigner, useAction, useApp, useLive, useLoad } from "../lib/app.tsx";
import { visibleShares } from "../lib/drive-view.ts";
import { useExpiry } from "../lib/expiry.ts";
import { now } from "../lib/format.ts";

export function Shared() {
  const { me, changed } = useApp();
  const { data, error } = useLoad("received", drive.received);
  useLive([]);
  const { visible, next } = visibleShares(data ?? [], now());
  useExpiry(next, changed);
  return (
    <div className="flex flex-col gap-6">
      <h1>Shared with me</h1>
      <ErrorNote error={error} />
      {!data && !error && <Skeleton />}
      {data && visible.length === 0 && (
        <EmptyState title="Nothing shared with you yet">
          <p>Give people your name, <strong className="font-semibold text-ink">{me?.name}</strong>. What they share appears here by itself.</p>
        </EmptyState>
      )}
      <ul className="flex flex-col gap-3">{visible.map((item) => <li key={item.folder.id}><Item item={item} /></li>)}</ul>
    </div>
  );
}

function Item({ item: { folder, from, offered } }: { item: Received }) {
  const { busy, error, run } = useAction();
  const [, go] = useLocation();
  const accept = () => run(async () => (await drive.acceptOwnership(await ownerSigner(), folder.id), go(`/drive/${folder.id}`)));
  return (
    <div className="flex flex-col gap-2">
      <Ticket
        address={from.account}
        title={folder.name}
        subtitle={folder.role === "owner" ? "Yours now. Add it to My drive to finish." : offered ? `${from.name} wants to give you this` : folder.kind === "request" ? `${from.name} asked you for this. Open it to add your files.` : `From ${from.name}`}
        role={folder.role}
        until={folder.until}
        {...(folder.role && { href: `/drive/${folder.id}` })}
        actions={offered && <Button variant="primary" className="relative z-10" busy={busy} onClick={() => void accept()}>{folder.role === "owner" ? "Add to My drive" : "Accept"}</Button>}
      />
      <ErrorNote error={error} />
    </div>
  );
}
