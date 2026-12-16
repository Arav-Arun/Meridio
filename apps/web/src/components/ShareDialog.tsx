import { isDriveError, type Place, type ShareTerms } from "@meridio/core";
import { Check, LinkIcon, LoaderCircle, UserRound, Users } from "lucide-react";
import { type FormEvent, useDeferredValue, useState } from "react";
import { drive, useAction, useLoad } from "../lib/app.tsx";
import { cx } from "../lib/format.ts";
import { ROLE } from "../lib/words.ts";
import { useEndDate } from "./EndDate.tsx";
import { SendLink } from "./SendLink.tsx";
import { Button, Dialog, ErrorNote, Field, inputClass, Picker } from "./ui.tsx";

type To = "person" | "team" | "link";

const TABS = [["person", "Person", UserRound], ["team", "Team", Users], ["link", "Link", LinkIcon]] as const;
const ROLES = [["viewer", ROLE.viewer], ["editor", ROLE.editor]] as const;

interface Props {
  place: Place;
  name: string;
  onClose: () => void;
  /** Teams already take people, so they only offer the first tab. */
  peopleOnly?: boolean;
}

export function ShareDialog({ place, name, onClose, peopleOnly = false }: Props) {
  const [to, setTo] = useState<To>("person");
  const [who, setWho] = useState("");
  const [team, setTeam] = useState("");
  const [role, setRole] = useState<Exclude<ShareTerms["role"], "manager">>("viewer");
  const [result, setResult] = useState<{ link?: string; shared?: string }>();
  const { busy, error, run } = useAction();
  const endDate = useEndDate();
  const person = usePerson(to === "person" ? who : "");
  const { data: home } = useLoad(to === "team" ? `page:${drive.home}` : null, () => drive.page(drive.home));
  const teams = home?.folders.filter((folder) => folder.kind === "team") ?? [];
  const ready = endDate.valid && (to === "link" || (to === "person" ? Boolean(person.found) : team !== ""));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    void run(async () => {
      const terms: ShareTerms = { role: to === "link" || peopleOnly ? "viewer" : role, until: endDate.end() };
      if (to === "link") {
        setResult({ link: `${location.origin}/l#${await drive.shareByLink(place, terms)}` });
      } else if (to === "team") {
        await drive.shareWithTeam(place, team, terms);
        setResult({ shared: teams.find((folder) => folder.id === team)!.name });
      } else {
        await drive.share(place, person.found!, terms);
        setResult({ shared: person.found!.name ?? who });
      }
    });
  };

  if (result) {
    return (
      <Dialog title={result.link ? "Your link is ready" : "Shared"} onClose={onClose}>
        {result.link ? <SendLink url={result.link} title={name} /> : <p className="flex items-center gap-2 text-sm"><Check size={17} className="text-private" aria-hidden />{result.shared} can open {name} now.</p>}
        <Button variant="primary" className="self-end" onClick={onClose}>Done</Button>
      </Dialog>
    );
  }
  return (
    <Dialog title={peopleOnly ? `Add to ${name}` : `Share ${name}`} onClose={onClose}>
      <form className="flex flex-col gap-5" onSubmit={submit}>
        {!peopleOnly && (
          <div role="tablist" aria-label="Share with" className="grid grid-cols-3 gap-2">
            {TABS.map(([value, label, Icon]) => (
              <button key={value} type="button" role="tab" aria-selected={to === value} onClick={() => setTo(value)}
                className={cx("flex items-center justify-center gap-2 border border-ink px-3 py-2.5 text-sm font-semibold", to === value ? "bg-ink text-white" : "text-muted hover:text-ink")}>
                <Icon size={17} aria-hidden />{label}
              </button>
            ))}
          </div>
        )}
        {to === "person" && (
          <Field label="Their Meridio name" hint={<span aria-live="polite">{person.hint}</span>}>
            <input className={inputClass} value={who} onChange={(event) => setWho(event.target.value)} placeholder="rahul" autoComplete="off" autoCapitalize="none" spellCheck={false} autoFocus />
          </Field>
        )}
        {to === "team" && (
          <Field label="Team" hint={teams.length > 0 ? "People you add to the team later get in too." : "You don’t have a team yet. Make one under Teams."}>
            <select className={inputClass} value={team} onChange={(event) => setTeam(event.target.value)}>
              <option value="">Choose a team</option>
              {teams.map(({ id, name: label }) => <option key={id} value={id}>{label}</option>)}
            </select>
          </Field>
        )}
        {to === "link" && <p className="text-sm text-muted">Anyone with the link can open this, without an account. Its key stays after the # and is never sent to a server.</p>}
        {to !== "link" && !peopleOnly && (
          <Picker label="What they can do" value={role} options={ROLES} onPick={setRole} />
        )}
        {endDate.field}
        {to === "person" && <p className="text-[13px] text-muted">They get a one-time address on Stellar, so others can see that somebody has access and until when, but not who.</p>}
        <ErrorNote error={error} />
        <div className="flex justify-end gap-2">
          <Button variant="quiet" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy} disabled={!ready}>{to === "link" ? "Make link" : peopleOnly ? "Add" : "Share"}</Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Looks a name up on Stellar while it's being typed. */
export function usePerson(typed: string) {
  const current = typed.trim().toLowerCase().replace(/^@/, "");
  const name = useDeferredValue(current);
  const { data, error } = useLoad(name.length >= 3 ? `person:${name}` : null, () => drive.findPerson(name));
  if (current.length < 3) return { hint: "The name they chose when they signed up." };
  if (name !== current) return { hint: `Looking up ${current}` };
  if (error) {
    const missing = isDriveError(error) && error.code === "no-such-person";
    return { hint: <span className="text-danger">{missing ? `No Meridio account found for @${name}.` : `Couldn’t check @${name}. Please try again.`}</span> };
  }
  if (!data) return { hint: <span className="inline-flex items-center gap-1.5"><LoaderCircle size={13} className="animate-spin" aria-hidden />Looking up {name}</span> };
  return { found: data, hint: <span className="inline-flex items-center gap-1.5 text-private"><Check size={14} aria-hidden />Found {data.name}</span> };
}
