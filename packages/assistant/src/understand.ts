// Turns a sentence into intents, on this device. It knows the ways people ask a drive for things, not all of English.
// When it doesn't understand, it says so instead of guessing, and the words are used as a search.

import type { ShareTerms } from "@meridio/core";
import { EVERYTHING, type Intent, THIS } from "./intent.ts";
import { takeEnding } from "./when.ts";

const POLITE = /^(?:(?:hey|ok|okay|hi)[ ,]+)?(?:meridio[ ,]+)?(?:(?:please|can you|could you|would you|will you|i want to|i want you to|i need to|i'd like to|let's|help me)[ ,]+)*/;
/** Verbs that can follow "and" and start a new request. */
const NEXT = /(?:,? and then |,? then |,? and |; |\. )(?=(?:find|share|send|give|let|revoke|remove|stop|unshare|organi[sz]e|sort|group|sell|check|show|create|make|delete|transfer)\b)/;
const PRONOUN = /^(?:it|them|that|these|those|this one|that one)$/;

export function understand(sentence: string, now = new Date()): Intent[] {
  const text = sentence.trim().toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").replace(/[?!.]+$/, "").replace(POLITE, "").replace(/,? please$/, "");
  const intents: Intent[] = [];
  for (const clause of text.split(NEXT)) {
    const intent = read(clause.trim(), now);
    if (!intent) return [];
    const last = intents.at(-1);
    // "Find my letter and share it": the letter is what gets shared, so finding it is part of sharing it.
    if (last && "what" in intent && PRONOUN.test(intent.what)) {
      intent.what = last.do === "create" ? last.name : last.what;
      if (last.do === "find") intents.pop();
    }
    intents.push(intent);
  }
  return intents;
}

type Reader = [RegExp, (match: RegExpExecArray, until: number | null) => Intent];

/** Tried in order, so the more exact ways of saying something come first. */
const READERS: Reader[] = [
  [/^(?:show(?: me)?|tell me|list|see|check)?\s*(?:everyone|everybody|people|all the people|who)(?: who| that)? (?:has|have|can|could) (?:access(?: to)?|open|see|read|view)\s*(.*)$/, ([, what]) => ({ do: "access", what: thing(what) })],
  [/^who (?:did i share|have i shared|is|are) (.+?)(?: shared)?(?: with)?$/, ([, what]) => ({ do: "access", what: thing(what) })],

  [/^(?:check|verify|see|tell me|prove|confirm)?\s*(?:whether|if|that|has|is|was|have)?\s*(.+?) (?:has been |have been |was |were |is |are |been |hasn't been |wasn't )?(?:modified|changed|tampered(?: with)?|altered|edited|genuine|authentic|original|untouched)$/, ([, what]) => ({ do: "check", what: thing(what) })],
  [/^(?:verify|check) (.+)$/, ([, what]) => ({ do: "check", what: thing(what) })],

  [/^sell (?:access to )?(.+?) (?:for|at) \$?(\d+(?:\.\d+)?)\s*(usdc|usd|dollars?|bucks|xlm|lumens?)?$/, ([, what, price, token]) => ({ do: "sell", what: thing(what), price: price!, token: /^(xlm|lumen)/.test(token ?? "") ? "XLM" : "USDC" })],

  [/^(?:stop sharing|unshare) (.+?) with (.+)$/, ([, what, who]) => ({ do: "revoke", what: thing(what), people: names(who) })],
  [/^(?:stop sharing|unshare|lock) (.+)$/, ([, what]) => ({ do: "revoke", what: thing(what), people: [] })],
  [/^(?:revoke|remove|end|cancel|take away|stop) (?:(?:all|every)(?: of the)? |the )?access (?:to|for|from) (.+?)(?: (?:for|from) (.+))?$/, ([, what, who]) => ({ do: "revoke", what: thing(what), people: names(who) })],
  [/^(?:revoke|remove|end|cancel|take away|stop) (.+?)(?:'s|s'|') access(?: (?:to|from) (.+))?$/, ([, who, what]) => ({ do: "revoke", what: thing(what ?? EVERYTHING), people: names(who) })],
  [/^(?:remove|kick) (.+?) (?:from|out of) (.+)$/, ([, who, what]) => ({ do: "revoke", what: thing(what), people: names(who) })],

  [/^(?:transfer|hand over|sign over|give) (?:the )?ownership of (.+) to (.+)$/, ([, what, who]) => ({ do: "give", what: thing(what), person: names(who)[0] ?? "" })],
  [/^(?:transfer|hand over|sign over) (.+) to (.+)$/, ([, what, who]) => ({ do: "give", what: thing(what), person: names(who)[0] ?? "" })],
  [/^make (.+) the owner of (.+)$/, ([, who, what]) => ({ do: "give", what: thing(what), person: names(who)[0] ?? "" })],

  [/^(?:create|make|get|copy|give me) (?:a |the )?(?:share |sharing |public )?link (?:to|for|of) (.+)$/, ([, what], until) => ({ do: "link", what: thing(what), until })],
  [/^share (.+?) (?:by|with|through|as|using) (?:a )?(?:public )?link$/, ([, what], until) => ({ do: "link", what: thing(what), until })],
  [/^(?:let|allow) (.+?) (?:to )?(see|view|open|read|edit|change|add to|manage) (.+)$/, ([, who, verb, what], until) => ({ do: "share", what: thing(what), people: names(who), role: roleOf(verb), until })],
  [/^give (.+?) (?:(view|read|edit|editor|write|manager?|full) )?access to (.+)$/, ([, who, verb, what], until) => ({ do: "share", what: thing(what), people: names(who), role: roleOf(verb), until })],
  [/^(?:share|send|give) (.+) (?:with|to) (.+?)(?: (?:as|so (?:they|he|she) can|and let them|to) (?:an? )?(view|viewer|read|edit|editors?|change|manage|managers?|viewers?))?$/, ([, what, who, verb], until) => ({ do: "share", what: thing(what), people: names(who), role: roleOf(verb), until })],

  [/^(?:organi[sz]e|sort|group|arrange|tidy(?: up)?|file) (.+?)(?: into folders)? (?:by|into) (?:the )?(.+?)s?(?: folders?)?$/, ([, what, by]) => ({ do: "organize", what: thing(what), by: by! })],
  [/^(?:create|make|add|new)(?: me)?(?: a| an)?(?: new)? folder (?:called |named |for )?["']?(.+?)["']?$/, ([, name]) => ({ do: "create", name: capital(name!) })],
  [/^(?:delete|remove|trash|erase|get rid of) (.+)$/, ([, what]) => ({ do: "delete", what: thing(what) })],
  [/^(?:find|search(?: for)?|look for|where(?:'s| is| are| did i put)|open|show(?: me)?|get) (.+)$/, ([, what]) => ({ do: "find", what: thing(what) })],
];

function read(clause: string, now: Date): Intent | undefined {
  const { rest, until } = takeEnding(clause, now);
  for (const [pattern, make] of READERS) {
    const match = pattern.exec(rest);
    if (match) return make(match, until);
  }
  return undefined;
}

function thing(words = ""): string {
  const what = words.trim().replace(/^(?:all of |all )?(?:my |the |our |an? )?(?:own )?/, "").replace(/["']/g, "");
  if (what === "" || /^(?:this|here|current)(?: (?:file|folder|document|one|page))?$/.test(what)) return THIS;
  if (/^(?:everything|anything|drive|(?:personal )?(?:files|documents|stuff|things)|all)$/.test(what)) return EVERYTHING;
  return what;
}

const names = (words = ""): string[] =>
  words.split(/,\s*(?:and )?| and | & /).map((name) => name.trim().replace(/^@/, "").replace(/^(?:my|our) /, "the ")).filter((name) => name !== "" && !/^(?:everyone|everybody|anyone|all|other people|people)$/.test(name));

function roleOf(word = ""): ShareTerms["role"] {
  if (/^(?:edit|change|write|add)/.test(word)) return "editor";
  return /^(?:manage|full)/.test(word) ? "manager" : "viewer";
}

const capital = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1);
