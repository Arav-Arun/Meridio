import { type AccessList, formatAmount, type Member } from "@meridio/core";
import { useState } from "react";
import { drive, useAction, useLoad } from "../lib/app.tsx";
import { tokenName } from "../lib/format.ts";
import { RulePicker } from "./RulePicker.tsx";
import { Ticket } from "./Ticket.tsx";
import { Button, Dialog, ErrorNote, Skeleton } from "./ui.tsx";

interface Props {
  id: string;
  name: string;
  canManage: boolean;
  /** Removing everyone at once, and letting strangers in, is up to the owner. */
  owns: boolean;
  onShare: () => void;
  onClose: () => void;
}

/** Everyone who can open something, and how they got in. */
export function AccessDialog({ id, name, canManage, owns, onShare, onClose }: Props) {
  const { data, error } = useLoad(`access:${id}`, () => drive.accessList(id));
  return (
    <Dialog title={`Who can open ${name}`} onClose={onClose}>
      {!data && !error && <Skeleton rows={2} />}
      <ErrorNote error={error} />
      {data && <People id={id} access={data} canManage={canManage} owns={owns} />}
      {data && owns && (
        <details className="border-t border-line pt-4 text-sm" open={data.rule.tag !== "Closed"}>
          <summary className="cursor-pointer font-medium text-muted hover:text-ink">Advanced</summary>
          <RulePicker id={id} rule={data.rule} />
        </details>
      )}
      <div className="flex justify-end gap-2">{canManage && <Button variant="primary" onClick={onShare}>Share with someone</Button>}</div>
    </Dialog>
  );
}

interface PeopleProps {
  id: string;
  access: AccessList;
  canManage: boolean;
  owns: boolean;
  /** Leaves out the owner and the folder above, where a list already shows both. */
  brief?: boolean;
}

export function People({ id, access, canManage, owns, brief = false }: PeopleProps) {
  const { busy, error, run } = useAction();
  const [removing, setRemoving] = useState<Member | "everyone">();
  const { owner, members, above, sale, nextOwner } = access;
  const fromAbove = above?.members.filter(({ state }) => state !== "ended") ?? [];
  const hasBuyers = members.some(({ kind, state }) => kind === "buyer" && state !== "ended");
  const removable = members.filter((member) => member.kind !== "buyer");
  const remove = () =>
    void run(async () => {
      await (removing === "everyone" ? drive.unshareEveryone(id) : drive.unshare(id, [removing!]));
      setRemoving(undefined);
    });
  return (
    <div className="flex flex-col gap-2.5">
      {!brief && <Ticket address={owner.account} title={owner.name ?? "The owner"} role="owner" until={null} />}
      {members.map((member) => (
        <Ticket key={member.id} address={member.id} title={member.label} role={member.role} until={member.until} state={member.state}
          {...(member.kind === "team" && { subtitle: "Everyone in this team" })}
          {...(member.kind === "shop" && { subtitle: "Sends files to AI agents that paid" })}
          {...(member.kind === "buyer" && { subtitle: member.until === null ? "Paid for it, so it stays theirs" : "Paid for this time" })}
          actions={canManage && member.kind !== "buyer" && <Button variant="quiet" className="px-2" onClick={() => setRemoving(member)} aria-label={`Remove ${member.label}`}>Remove</Button>} />
      ))}
      {!brief && fromAbove.length > 0 && <p className="pt-1 text-sm text-muted">These people can open the folder above, so they can open this too:</p>}
      {!brief && fromAbove.map((member) => <Ticket key={member.id} address={member.id} title={member.label} role={member.role} until={member.until} state={member.state} />)}
      {sale && <p className="text-sm">For sale for {formatAmount(sale.price)} {tokenName(sale.token)}. Anyone who pays gets in.</p>}
      {nextOwner && <p className="text-sm">Offered to {nextOwner.name ?? "somebody"}, who becomes the owner by accepting.</p>}
      {members.length === 0 && !sale && !nextOwner && fromAbove.length === 0 && <p className="text-sm text-muted">Nobody else, so far.</p>}
      {(removable.length > 1 || nextOwner) && owns && !removing && <Button variant="quiet" className="self-start text-danger" onClick={() => setRemoving("everyone")}>Remove everyone</Button>}
      {removing && (
        <div className="flex flex-col gap-3 rounded-xl border border-line bg-paper p-4 text-sm">
          <p>
            <strong className="font-semibold">Remove {removing === "everyone" ? "everyone" : removing.label}?</strong> The key changes at once, so they can’t open anything new here or load it again.
            Copies they already saved stay with them.
            {removing !== "everyone" && removing.kind === "shop" && " AI agents can’t buy this any more, and ones that paid can’t download it again."}
            {removing === "everyone" && (sale || nextOwner) && " Any sale or offer of ownership ends too."}
            {removing === "everyone" && hasBuyers && " People who paid keep what they bought."}
            {fromAbove.length > 0 && " Whoever can open the folder above can still open this. Remove them there."}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="quiet" onClick={() => setRemoving(undefined)}>Cancel</Button>
            <Button variant="danger" busy={busy} onClick={remove}>Remove</Button>
          </div>
        </div>
      )}
      <ErrorNote error={error} />
    </div>
  );
}
