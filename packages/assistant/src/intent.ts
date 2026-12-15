import type { ShareTerms } from "@meridio/core";

/** Stands for whatever is open on screen. */
export const THIS = "this";
/** Stands for the whole drive. */
export const EVERYTHING = "everything";

/**
 * One thing a person asked for, before anybody looks at their files. `what` is in their own words. Both the planner on
 * this device and the optional one in the cloud produce only these, so neither can ask for anything that isn't here.
 */
export type Intent =
  | { do: "find"; what: string }
  | { do: "share"; what: string; people: string[]; role: ShareTerms["role"]; until: number | null }
  | { do: "link"; what: string; until: number | null }
  /** No people means everyone. */
  | { do: "revoke"; what: string; people: string[] }
  | { do: "organize"; what: string; by: string }
  | { do: "sell"; what: string; price: string; token: "USDC" | "XLM" }
  | { do: "check"; what: string }
  | { do: "access"; what: string }
  | { do: "create"; name: string }
  | { do: "delete"; what: string }
  | { do: "give"; what: string; person: string };
