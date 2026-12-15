import type { Entry } from "./library.ts";

const MONTH = /\b(january|february|march|april|may|june|july|august|september|october|november|december)\b/i;
const ROMAN: Record<string, string> = { i: "1", ii: "2", iii: "3", iv: "4", v: "5", vi: "6", vii: "7", viii: "8" };
const ORDINAL = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth"];
const KINDS: [RegExp, string][] = [
  [/^image\//, "Pictures"],
  [/^video\//, "Videos"],
  [/^audio\//, "Audio"],
  [/pdf$/, "PDFs"],
  [/sheet|excel|csv/, "Spreadsheets"],
  [/presentation|powerpoint/, "Slides"],
  [/^text\/|word|document|json/, "Text documents"],
  [/zip|tar|compressed/, "Archives"],
];

/** Which folder a file belongs in, or nothing when the file doesn't say. A file's name counts before its contents. */
export function labelFor({ file, name, text }: Entry, by: string): string | undefined {
  if (!file) return undefined;
  const words = name.replace(/[_.-]+/g, " ");
  const added = new Date(file.at * 1000);
  switch (by) {
    case "type":
    case "kind":
    case "format":
      return KINDS.find(([pattern]) => pattern.test(file.type))?.[1] ?? "Other";
    case "year":
      return /\b(?:19|20)\d{2}\b/.exec(words)?.[0] ?? /\b(?:19|20)\d{2}\b/.exec(text)?.[0] ?? String(added.getFullYear());
    case "month":
      return capital(MONTH.exec(words)?.[0] ?? added.toLocaleString("en", { month: "long" }));
    default:
      return named(by, words) ?? named(by, text);
  }
}

/** "by semester" looks for "Semester 3", "sem-3", "3rd semester" or "Semester III". */
function named(by: string, text: string): string | undefined {
  const word = by.length > 4 ? `${escape(by.slice(0, 3))}(?:${escape(by.slice(3))})?` : escape(by);
  const after = new RegExp(`\\b${word}s?\\s*[:#]?\\s*(\\d{1,4}|[ivx]{1,4}|[a-z][\\w]{2,20})\\b`, "i").exec(text)?.[1];
  const before = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)\\s+${word}\\b|\\b(${ORDINAL.join("|")})\\s+${word}\\b`, "i").exec(text);
  const value = before ? (before[1] ?? String(ORDINAL.indexOf(before[2]!.toLowerCase()) + 1)) : after && (ROMAN[after.toLowerCase()] ?? capital(after));
  return value && `${capital(by)} ${value}`;
}

const escape = (text: string) => text.replace(/[^a-z0-9]/gi, "\\$&");
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
