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
  onShare: () => void;
  onClose: () => void;
}

/** Everyone who can open something, and how they got in. */
export function AccessDialog({ id, name, canManage, onShare, onClose }: Props) {
  const { data, error } = useLoad(`access:${id}`, () => drive.accessList(id));
  return (
    <Dialog title={`Who can open ${name}`} onClose={onClose}>
      {!data && !error && <Skeleton rows={2} />}
      <ErrorNote error={error} />
      {data && <People id={id} access={data} canManage={canManage} />}
      {data && canManage && (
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
  /** Left out where everything listed is the reader's own. */
  showOwner?: boolean;
}

export function People({ id, access, canManage, showOwner = true }: PeopleProps) {
  const { busy, error, run } = useAction();
  const [removing, setRemoving] = useState<Member | "everyone">();
  const { owner, members, above, sale } = access;
  const removable = members.filter((member) => member.kind !== "buyer");
  const remove = () =>
    void run(async () => {
      await (removing === "everyone" ? drive.unshareEveryone(id) : drive.unshare(id, [removing!]));
      setRemoving(undefined);
    });
  return (
    <div className="flex flex-col gap-2.5">
      {showOwner && <Ticket address={owner.account} title={owner.name ?? "The owner"} role="owner" until={null} />}
      {members.map((member) => (
        <Ticket key={member.id} address={member.id} title={member.label} role={member.role} until={member.until} state={member.state}
          {...(member.kind === "team" && { subtitle: "Everyone in this team" })}
          {...(member.kind === "buyer" && { subtitle: "Paid for it, so it stays theirs" })}
          actions={canManage && member.kind !== "buyer" && <Button variant="quiet" className="px-2" onClick={() => setRemoving(member)} aria-label={`Remove ${member.label}`}>Remove</Button>} />
      ))}
      {above && above.members.length > 0 && <p className="pt-1 text-sm text-muted">These people can open the folder above, so they can open this too:</p>}
      {above?.members.map((member) => <Ticket key={member.id} address={member.id} title={member.label} role={member.role} until={member.until} state={member.state} />)}
      {sale && <p className="text-sm">For sale for {formatAmount(sale.price)} {tokenName(sale.token)}. Anyone who pays gets in.</p>}
      {members.length === 0 && !sale && !above?.members.length && <p className="text-sm text-muted">Nobody else, so far.</p>}
      {removable.length > 1 && canManage && !removing && <Button variant="quiet" className="self-start text-danger" onClick={() => setRemoving("everyone")}>Remove everyone</Button>}
      {removing && (
        <div className="flex flex-col gap-3 rounded-xl border border-line bg-paper p-4 text-sm">
          <p>
            <strong className="font-semibold">Remove {removing === "everyone" ? "everyone" : removing.label}?</strong> The key changes at once, so they can’t open anything new here or load it again.
            Copies they already saved stay with them.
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
