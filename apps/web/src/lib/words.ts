import { type Action, formatAmount, type RoleName, type Rule, shortAddress } from "@meridio/core";
import { formatDate, tokenName } from "./format.ts";

export const ROLE: Record<RoleName, string> = { viewer: "Can view", editor: "Can edit", manager: "Can manage", owner: "Owner" };

const until = (end: bigint | null) => (end === null ? "with no end date" : `until ${formatDate(Number(end))}`);

/** One line of a folder's history. `name` turns an account into what people call it. */
export function describe(action: Action, name: (account: string) => string): string {
  switch (action.tag) {
    case "Created":
      return "made this folder";
    case "Changed":
      return `saved version ${action.values[0]}`;
    case "Shared": {
      const [who, grant] = action.values;
      return `${who.startsWith("G") ? "made a link" : `shared with ${name(who)}`} ${until(grant.until)}`;
    }
    case "SharedWithTeam":
      return `shared with a team ${until(action.values[1].until)}`;
    case "Removed": {
      const people = action.values[0].map((who) => (who.startsWith("G") ? "a link" : name(who)));
      const teams = action.values[1].length;
      return `removed ${[...people, ...(teams ? [teams === 1 ? "a team" : `${teams} teams`] : [])].join(", ")}`;
    }
    case "Moved":
      return "moved it to another folder";
    case "Locked":
      return "removed everyone";
    case "RuleSet":
      return describeRule(action.values[0]);
    case "OfferSet":
      return `put it up for sale for ${formatAmount(action.values[0].price)} ${tokenName(action.values[0].token)}`;
    case "OfferEnded":
      return "stopped selling it";
    case "Bought":
      return `paid ${formatAmount(action.values[0])} for it`;
    case "OwnershipOffered":
      return `offered it to ${name(action.values[0])}`;
    case "OwnershipTaken":
      return "became the owner";
    case "Guarded":
      return "turned on extra protection";
    case "Unguarded":
      return "turned off extra protection";
  }
}

function describeRule(rule: Rule): string {
  switch (rule.tag) {
    case "Closed":
      return "limited it to people who were invited";
    case "Holds":
      return `opened it to anyone holding ${formatAmount(rule.values[1])} ${tokenName(rule.values[0])}`;
    case "Asks":
      return `let the contract ${shortAddress(rule.values[0])} decide who gets in`;
  }
}
