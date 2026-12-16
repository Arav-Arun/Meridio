// Turns a sentence into intents, on this device. It knows the ways people ask a drive for things, not all of English.
// When it doesn't understand, it says so instead of guessing, and the words are used as a search.

import type { ShareTerms } from "@meridio/core";
import { EVERYTHING, type Intent, THIS } from "./intent.ts";
import { type Ending, takeEnding } from "./when.ts";

const POLITE = /^(?:(?:hey|ok|okay|hi)[ ,]+)?(?:meridio[ ,]+)?(?:(?:please|can you|could you|would you|will you|i want to|i want you to|i need to|i'd like to|let's|help me)[ ,]+)*/;
/** Verbs that can follow "and" and start a new request. */
const NEXT = /(?:,? and then |,? then |,? and |; |\. )(?=(?:find|share|send|give|let|revoke|remove|stop|unshare|organi[sz]e|sort|group|sell|check|show|create|make|delete|transfer|rename|move|put|extend|ask|request)\b)/;
const PRONOUN = /^(?:it|them|that|these|those|this one|that one)$/;

export function understand(sentence: string, now = new Date()): Intent[] {
  const said = sentence.trim().replace(/[’‘]/g, "'").replace(/\s+/g, " ").replace(/[?!.]+$/, "");
  const text = said.toLowerCase().replace(POLITE, "").replace(/,? please$/, "");
  const intents: Intent[] = [];
  for (const clause of text.split(NEXT)) {
    const intent = read(clause.trim(), now);
    if (!intent) return [];
    if ("name" in intent) intent.name = asWritten(intent.name, said);
    const last = intents.at(-1);
    // "Find my letter and share it": the letter is what gets shared, so finding it is part of sharing it.
    if (last && "what" in intent && PRONOUN.test(intent.what)) {
      const subject = last.do === "create" || last.do === "rename" ? last.name : "what" in last ? last.what : THIS;
      intent.what = subject;
      if (last.do === "find") intents.pop();
    }
    intents.push(intent);
  }
  return intents;
}

interface Said extends Ending {
  days: number | null;
}
type Reader = [RegExp, (match: RegExpExecArray, ending: Said) => Intent];

const timed = ({ until, unclear }: Ending) => ({ until, ...(unclear && { unclear }) });

/** Tried in order, so the more exact ways of saying something come first. */
const READERS: Reader[] = [
  [/^(?:help|what can (?:you|i|meridio) (?:do|say|ask)(?: here| for me)?|what do you do|how does this work|commands|examples)$/, () => ({ do: "help", about: "everything" })],
  [/^(?:undo|undo (?:that|it|this|the last (?:one|thing|change|step))|go back|reverse that|revert that)$/, () => ({ do: "help", about: "undo" })],
  [/^(?:upload|add|import)(?: (?:a|an|some|my|new))*(?: (?:files?|documents?|photos?|pictures?|something|pdfs?))?(?: (?:here|to .+))?$/, () => ({ do: "help", about: "upload" })],
  [/^(?:how (?:many|much)|count)(?: my)? (?:files?|folders?|documents?|things|stuff)(?: (?:do i have|are there|have i got|are in (?:here|my drive)|is there))?$/, () => ({ do: "count" })],

  [/^(?:show(?: me)?|tell me|list|see|check)?\s*(?:everyone|everybody|people|all the people|who)(?: who| that)? (?:has|have|can|could) (?:access(?: to)?|open|see|read|view)\s*(.*)$/, ([, what]) => ({ do: "access", what: thing(what) })],
  [/^who (?:did i share|have i shared|is|are) (.+?)(?: shared)?(?: with)?$/, ([, what]) => ({ do: "access", what: thing(what) })],
  [/^what (?:have i shared|am i sharing|did i share|is shared)$/, () => ({ do: "access", what: EVERYTHING })],

  [/^(?:check (?:if|whether) )?(?:has|have|did) (?:anyone|anybody|someone|somebody|any ?one else|a person) (?:ever )?(?:changed?|modif(?:y|ied)|edit(?:ed)?|touch(?:ed)?|alter(?:ed)?|updated?|tamper(?:ed)? with|mess(?:ed)? with) (.+)$/, ([, what]) => ({ do: "check", what: thing(what) })],
  [/^(?:check (?:if|whether) )?(?:anyone|anybody|someone|somebody) (?:has )?(?:changed|modified|edited|touched|altered|updated|tampered with) (.+)$/, ([, what]) => ({ do: "check", what: thing(what) })],
  [/^who (?:has |last )?(?:changed|modified|edited|touched|altered|updated) (.+?)(?: last)?$/, ([, what]) => ({ do: "check", what: thing(what) })],
  [/^when (?:was|were|did) (.+?) (?:last )?(?:changed?|modified|edited|altered|updated)$/, ([, what]) => ({ do: "check", what: thing(what) })],
  [/^(?:check|verify|see|tell me|prove|confirm)?\s*(?:whether|if|that|has|is|was|have)?\s*(.+?) (?:has been |have been |was |were |is |are |been |hasn't been |wasn't )?(?:modified|changed|tampered(?: with)?|altered|edited|genuine|authentic|original|untouched)$/, ([, what]) => ({ do: "check", what: thing(what) })],
  [/^(?:verify|check) (.+)$/, ([, what]) => ({ do: "check", what: thing(what) })],

  [/^(?:stop|end|cancel) (?:selling|the sale of) (.+)$/, ([, what]) => ({ do: "unsell", what: thing(what) })],
  [/^take (.+) off (?:the )?(?:sale|market)$/, ([, what]) => ({ do: "unsell", what: thing(what) })],
  [/^(?:sell (?:access to )?|put )(.+?) (?:up for sale |on sale )?(?:for|at) \$?(\d+(?:\.\d+)?)\s*(usdc|usd|dollars?|bucks|xlm|lumens?)?$/, ([, what, price, token], { days }) => ({ do: "sell", what: thing(what), price: price!, token: /^(xlm|lumen)/.test(token ?? "") ? "XLM" : "USDC", days })],

  [/^(?:extend|renew|prolong) (?:the )?access (?:for|of) (.+?)(?: (?:to|on) (.+))?$/, ([, who, what], ending) => ({ do: "extend", what: thing(what ?? EVERYTHING), people: names(who), more: ending.more, ...timed(ending) })],
  [/^(?:extend|renew|prolong) (.+?)'s? (?:access|time)(?: (?:to|on) (.+))?$/, ([, who, what], ending) => ({ do: "extend", what: thing(what ?? EVERYTHING), people: names(who), more: ending.more, ...timed(ending) })],
  [/^(?:extend|renew|prolong) (?:the )?access to (.+)$/, ([, what], ending) => ({ do: "extend", what: thing(what), people: [], more: ending.more, ...timed(ending) })],

  [/^(?:stop sharing|unshare) (.+?) with (.+)$/, ([, what, who]) => ({ do: "revoke", what: thing(what), people: names(who) })],
  [/^(?:stop sharing|unshare|lock) (.+)$/, ([, what]) => ({ do: "revoke", what: thing(what), people: [] })],
  [/^(?:revoke|remove|end|cancel|take away|stop) (?:(?:all|every)(?: of the)? |the )?access (?:for|from) (.+?)(?: (?:to|on) (.+))?$/, ([, who, what]) => ({ do: "revoke", what: thing(what ?? EVERYTHING), people: names(who) })],
  [/^(?:revoke|remove|end|cancel|take away|stop) (?:(?:all|every)(?: of the)? |the )?access to (.+?)(?: (?:for|from) (.+))?$/, ([, what, who]) => ({ do: "revoke", what: thing(what), people: names(who) })],
  [/^(?:revoke|remove|end|cancel|take away|stop) (.+?)'s? access(?: (?:to|from) (.+))?$/, ([, who, what]) => ({ do: "revoke", what: thing(what ?? EVERYTHING), people: names(who) })],
  [/^(?:remove|revoke|kick) (@[a-z0-9-]+)$/, ([, who]) => ({ do: "revoke", what: EVERYTHING, people: names(who) })],
  [/^(?:remove|revoke|kick) (.+?) (?:from|out of) (.+)$/, ([, who, what]) => ({ do: "revoke", what: thing(what), people: names(who) })],

  [/^(?:ask (.+?) for|(?:ask|get) (.+?) to (?:send|give|share|upload|add)(?: me| us)?) (.+)$/, ([, who, sender, what], ending) => ({ do: "request", name: thing(what), person: names(who ?? sender)[0] ?? "", ...timed(ending) })],
  [/^(?:request|collect) (.+) from (.+)$/, ([, what, who], ending) => ({ do: "request", name: thing(what), person: names(who)[0] ?? "", ...timed(ending) })],

  [/^(?:transfer|hand over|sign over|give) (?:the )?ownership of (.+) to (.+)$/, ([, what, who]) => ({ do: "give", what: thing(what), person: names(who)[0] ?? "" })],
  [/^(?:transfer|hand over|sign over) (.+) to (.+)$/, ([, what, who]) => ({ do: "give", what: thing(what), person: names(who)[0] ?? "" })],
  [/^make (.+) the owner of (.+)$/, ([, who, what]) => ({ do: "give", what: thing(what), person: names(who)[0] ?? "" })],

  [/^(?:create|make|get|copy|give me) (?:a |the )?(?:share |sharing |public )?link (?:to|for|of) (.+)$/, ([, what], ending) => ({ do: "link", what: thing(what), ...timed(ending) })],
  [/^share (.+?) (?:by|with|through|as|using) (?:a )?(?:public )?link$/, ([, what], ending) => ({ do: "link", what: thing(what), ...timed(ending) })],
  [/^(?:let|allow) (.+?) (?:to )?(see|view|open|read|edit|change|add to|manage) (.+)$/, ([, who, verb, what], ending) => ({ do: "share", what: thing(what), people: names(who), role: roleOf(verb), ...timed(ending) })],
  [/^give (.+?) (?:(view|read|edit|editor|write|manager?|full) )?access to (.+)$/, ([, who, verb, what], ending) => ({ do: "share", what: thing(what), people: names(who), role: roleOf(verb), ...timed(ending) })],
  [/^(?:share|send|give) (.+) (?:with|to) (.+?)(?: (?:as|so (?:they|he|she) can|and let them|to) (?:an? )?(view|viewer|read|edit|editors?|change|manage|managers?|viewers?))?$/, ([, what, who, verb], ending) => ({ do: "share", what: thing(what), people: names(who), role: roleOf(verb), ...timed(ending) })],
  // Recipient first, as in “send Raju the logo” or “send @raju logo.png”.
  [/^send (@?[a-z0-9]+(?:-[a-z0-9]+)*) ((?:the|my|our|an?) .+|this|it|\S+\.[a-z0-9]+)$/, ([, who, what], ending) => ({ do: "share", what: thing(what), people: names(who), role: "viewer", ...timed(ending) })],

  [/^rename (.+?) (?:to|as) ["']?(.+?)["']?$/, ([, what, name]) => ({ do: "rename", what: thing(what), name: name! })],
  [/^change the name of (.+?) to ["']?(.+?)["']?$/, ([, what, name]) => ({ do: "rename", what: thing(what), name: name! })],
  [/^(?:move|put) (.+) (?:in|into|to|inside|under) (.+)$/, ([, what, to]) => ({ do: "move", what: thing(what), to: thing(to) })],
  [/^(?:organi[sz]e|sort|group|arrange|tidy(?: up)?|file) (.+?)(?: into folders)? (?:by|into) (?:the )?(.+?)s?(?: folders?)?$/, ([, what, by]) => ({ do: "organize", what: thing(what), by: by! })],
  [/^(?:create|make|add|new)(?: me)?(?: a| an)?(?: new)? folder (?:called |named |for )?["']?(.+?)["']?$/, ([, name]) => ({ do: "create", name: name! })],
  [/^(remove|kick(?: out)?) (.+)$/, ([, , what]) => ({ do: "delete", what: thing(what), person: true })],
  [/^(?:delete|trash|erase|get rid of) (.+)$/, ([, what]) => ({ do: "delete", what: thing(what) })],
  [/^(?:find|search(?: for)?|look for|where(?:'s| is| are| did i put)|open|show(?: me)?|get) (.+)$/, ([, what]) => ({ do: "find", what: thing(what) })],
];

function read(clause: string, now: Date): Intent | undefined {
  // The command bar suggests “Share <file> until Friday with …”.
  const ordered = clause.replace(/^(share .+?) (until .+?) with (.+)$/, "$1 with $3 $2");
  // "Ask Rahul for his ID by Friday": only there does "by" name the end.
  const ending = takeEnding(/^(?:ask|request|collect|get) /.test(ordered) ? ordered.replace(/ (?:by|before) (?!.* (?:by|before) )/, " until ") : ordered, now);
  const days = ending.rest === ordered ? 0 : ending.durationDays ?? null;
  const intent = match(ending.rest, { ...ending, days: Number.isInteger(days) ? days : null });
  // Only some requests can end. In a search, "until" is just another word to look for.
  return intent?.do === "find" ? match(clause, { rest: clause, until: null, more: false, days: 0 }) : intent;
}

function match(text: string, ending: Said): Intent | undefined {
  for (const [pattern, make] of READERS) {
    const found = pattern.exec(text);
    if (found) return make(found, ending);
  }
  return undefined;
}

function thing(words = ""): string {
  const what = words.trim().replace(/^(?:all of |all )?(?:my |the |our |his |her |their |an? )?(?:own )?/, "").replace(/["']/g, "");
  if (what === "" || /^(?:this|here|current)(?: (?:file|folder|document|one|page))?$/.test(what)) return THIS;
  if (/^(?:everything|anything|drive|(?:personal )?(?:files|documents|stuff|things)|all)$/.test(what)) return EVERYTHING;
  return what;
}

const EVERYONE = /^(?:everyone|everybody|anyone|all|other people|people)$/;
const names = (words = ""): string[] =>
  words.split(/,\s*(?:and )?| and | & /)
    .map((name) => name.trim().replace(/^(?:my|our) /, "the "))
    .filter((name) => name !== "" && !EVERYONE.test(name))
    // Keep the distinction between “everyone” and an account called @everyone.
    .map((name) => {
      const username = name.replace(/^@/, "");
      return username === "team" || EVERYONE.test(username) ? name : username;
    });

function roleOf(word = ""): ShareTerms["role"] {
  if (/^(?:edit|change|write|add)/.test(word)) return "editor";
  return /^(?:manage|full)/.test(word) ? "manager" : "viewer";
}

/** A name the way the person typed it, starting with a capital. */
function asWritten(name: string, said: string): string {
  const words = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Whole words only, or the "id" in "my ID by Friday" would be found in "Friday".
  const typed = [...said.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${words}(?![\\p{L}\\p{N}])`, "giu"))].at(-1)?.[0] ?? name;
  // "photo ID" starts with a capital too, but names such as "iPhone" keep theirs.
  return /^\p{Ll}+(?!\p{L})/u.test(typed) ? typed.charAt(0).toUpperCase() + typed.slice(1) : typed;
}
