import type { ShareTerms } from "@meridio/core";

/** Stands for whatever is open on screen. */
export const THIS = "this";
/** Stands for the whole drive. */
export const EVERYTHING = "everything";

/** `unclear` holds words about time that nobody could read, so the person is asked instead of sharing forever. */
interface Until {
  until: number | null;
  unclear?: string;
}

/**
 * One thing a person asked for, before anybody looks at their files. `what` is in their own words. The planner can act
 * only on these, so nothing can be asked for that isn't here.
 */
export type Intent =
  | { do: "find"; what: string }
  | ({ do: "share"; what: string; people: string[]; role: ShareTerms["role"] } & Until)
  | ({ do: "link"; what: string } & Until)
  /** Gives people who are already in another end date. `more` adds to the time they have. */
  | ({ do: "extend"; what: string; people: string[]; more: boolean } & Until)
  /** No people means everyone. */
  | { do: "revoke"; what: string; people: string[] }
  | { do: "organize"; what: string; by: string }
  /** Zero means forever. A null duration needs clarification before listing. */
  | { do: "sell"; what: string; price: string; token: "USDC" | "XLM"; days: number | null }
  | { do: "unsell"; what: string }
  | { do: "check"; what: string }
  | { do: "access"; what: string }
  | { do: "create"; name: string }
  /** Somebody is asked to add files called `name`. */
  | ({ do: "request"; name: string; person: string } & Until)
  | { do: "rename"; what: string; name: string }
  | { do: "move"; what: string; to: string }
  /** `person` when it was said in a way that could also mean taking a person out, such as "remove rahul". */
  | { do: "delete"; what: string; person?: true }
  | { do: "give"; what: string; person: string }
  | { do: "count" }
  | { do: "help"; about: "everything" | "upload" | "undo" };
