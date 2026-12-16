import type { Folder } from "@meridio/core";
import { useState } from "react";
import { drive, useLoad } from "../lib/app.tsx";
import { formatDate } from "../lib/format.ts";
import { useEndDate } from "./EndDate.tsx";
import { SendLink } from "./SendLink.tsx";
import { usePerson } from "./ShareDialog.tsx";
import { FormDialog } from "./small-dialogs.tsx";
import { ErrorNote, Field, inputClass } from "./ui.tsx";

/** Asks one person for something. They add it to a folder that only the two can open. */
export function RequestDialog({ onMade, onClose }: { onMade: (made: Folder) => void; onClose: () => void }) {
  const [what, setWhat] = useState("");
  const [who, setWho] = useState("");
  const person = usePerson(who);
  const endDate = useEndDate();
  return (
    <FormDialog title="Ask for a file" action="Ask" ready={what.trim() !== "" && Boolean(person.found) && endDate.valid} onClose={onClose}
      onSubmit={async () => onMade(await drive.request(what.trim(), person.found!, endDate.end()))}>
      <Field label="What do you need?" hint="Encrypted. Only the two of you see it."><input className={inputClass} value={what} onChange={(event) => setWhat(event.target.value)} maxLength={80} placeholder="Photo ID" autoFocus /></Field>
      <Field label="Their Meridio name" hint={<span aria-live="polite">{person.hint}</span>}><input className={inputClass} value={who} onChange={(event) => setWho(event.target.value)} placeholder="rahul" autoComplete="off" autoCapitalize="none" spellCheck={false} /></Field>
      {endDate.field}
    </FormDialog>
  );
}

/** Says on both sides what the folder is waiting for. */
export function RequestNote({ folder: { id, name, role, owner, until }, answered }: { folder: Folder; answered: boolean }) {
  const asked = role === "owner";
  const { data: access, error } = useLoad(asked ? `access:${id}` : null, () => drive.accessList(id));
  const { data: from } = useLoad(asked ? null : `person:${owner}`, () => drive.findPerson(owner));
  if (!asked) {
    return (
      <div className="rounded-2xl bg-action-soft px-5 py-4">
        <p className="font-semibold">{from?.name ?? "Somebody"} asked you for {name}</p>
        <p className="mt-1 text-sm text-ink/75">{role === "viewer" ? "You can only look at it." : `Upload it here${until === null ? "" : ` by ${formatDate(until)}`}. It’s encrypted on this device before it goes anywhere.`}</p>
      </div>
    );
  }
  const waitingFor = access?.members.filter(({ state }) => state !== "ended") ?? [];
  if (answered || !access) return <ErrorNote error={error} />;
  if (waitingFor.length === 0) return <p className="rounded-2xl bg-action-soft px-5 py-4 text-sm">Nobody can add files here any more. Share it with them again to give them more time.</p>;
  return (
    <div className="flex flex-col gap-4 rounded-2xl bg-action-soft px-5 py-4">
      <div>
        <p className="font-semibold">Waiting for {waitingFor.map(({ label }) => label).join(", ")}</p>
        <p className="mt-1 text-sm text-ink/75">They see this under Shared with me. You can also send them the link. It opens only for them.</p>
      </div>
      <SendLink url={`${location.origin}/drive/${id}`} title={name} />
    </div>
  );
}
