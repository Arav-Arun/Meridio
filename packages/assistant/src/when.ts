const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const HOURS = { hour: 1, day: 24, week: 24 * 7 } as const;

const LASTING = /\s*\bfor (?:the next )?(\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten) (hour|day|week|month|year)s?\b/;
const UNTIL = /\s*\b(?:until|till|til|up to|ending|ends?)(?: on)? (.+)$/;

export interface Ending {
  /** The sentence without the part about time. */
  rest: string;
  /** Unix time in seconds, or `null` when nothing was said. */
  until: number | null;
}

/** Takes "until Friday" or "for two weeks" out of a sentence. A day means the end of that day. */
export function takeEnding(text: string, now: Date): Ending {
  const lasting = LASTING.exec(text);
  if (lasting) {
    const count = NUMBERS[lasting[1]!] ?? Number(lasting[1]);
    const unit = lasting[2]!;
    const end = new Date(now);
    if (unit === "month") end.setMonth(end.getMonth() + count);
    else if (unit === "year") end.setFullYear(end.getFullYear() + count);
    else end.setTime(end.getTime() + count * HOURS[unit as keyof typeof HOURS] * 3_600_000);
    return { rest: cut(text, lasting), until: seconds(end) };
  }
  const until = UNTIL.exec(text);
  const day = until && readDay(until[1]!, now);
  if (!until || !day) return { rest: text, until: null };
  day.setHours(23, 59, 0, 0);
  return { rest: cut(text, until), until: seconds(day) };
}

function readDay(text: string, now: Date): Date | undefined {
  const day = new Date(now);
  const words = text.replace(/^(the|this|next) /, "");
  if (/^(today|tonight)\b/.test(words)) return day;
  if (/^tomorrow\b/.test(words)) return plusDays(day, 1);
  if (/^end of (the|this) week\b/.test(words)) return plusDays(day, (7 - day.getDay()) % 7);
  if (/^end of (the|this) month\b/.test(words)) return new Date(day.getFullYear(), day.getMonth() + 1, 0);
  const weekday = DAYS.findIndex((name) => new RegExp(`^${name.slice(0, 3)}(${name.slice(3)})?\\b`).test(words));
  // "Until Friday", said on a Friday, means the one after.
  if (weekday >= 0) return plusDays(day, (weekday - day.getDay() + 7) % 7 || 7);
  const date = /^(\d{1,2})(?:st|nd|rd|th)?(?: of)? ([a-z]{3})[a-z]*(?:,? (\d{4}))?/.exec(words) ?? flip(/^([a-z]{3})[a-z]* (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?/.exec(words));
  const month = date ? MONTHS.indexOf(date[2]!) : -1;
  if (!date || month < 0) return undefined;
  const found = new Date(date[3] ? Number(date[3]) : day.getFullYear(), month, Number(date[1]));
  if (!date[3] && found < now && found.toDateString() !== now.toDateString()) found.setFullYear(found.getFullYear() + 1);
  return found;
}

const flip = (match: RegExpExecArray | null) => match && [match[0], match[2], match[1], match[3]];
const cut = (text: string, match: RegExpExecArray) => (text.slice(0, match.index) + text.slice(match.index + match[0].length)).trim();
const seconds = (date: Date) => Math.floor(date.getTime() / 1000);

function plusDays(date: Date, days: number): Date {
  date.setDate(date.getDate() + days);
  return date;
}
