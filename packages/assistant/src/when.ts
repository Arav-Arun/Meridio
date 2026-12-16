const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const NUMBERS: Record<string, number> = { half: 0.5, a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, "forty-five": 45, sixty: 60, ninety: 90 };
const SECONDS: Record<string, number> = { minute: 60, min: 60, hour: 3_600, hr: 3_600, day: 86_400, week: 7 * 86_400 };
const DAY = 86_400;

const COUNT = `(\\d+(?:\\.\\d+)?|${Object.keys(NUMBERS).join("|")})(?: an?)?`;
const LASTING = new RegExp(`\\s*\\b(for|by)( another| the next)? ?${COUNT}( more)? (minute|min|hour|hr|day|week|month|year)s?( more| longer)?\\b`);
const ANOTHER = new RegExp(`\\s*\\b(for|by)( another) (minute|hour|day|week|month|year)\\b`);
const UNCLEAR_DURATION = /(?:^|\s)(?:for|by) (?:(?!(?:for|by) )[\w.-]+ ){1,4}(?:minute|min|hour|hr|day|week|month|year)s?$/;
const UNTIL = /\s*\b(?:until|till|til|up to|ending|ends?)(?: on| at)? (.+)$/;
const CLOCK = /\b(?:at |by )?(?:(\d{1,2})(?:[:.](\d{2}))? ?(am|pm|a\.m\.?|p\.m\.?)|(\d{1,2}):(\d{2})|(noon|midday|midnight))$/;

export interface Ending {
  /** The sentence without the part about time. */
  rest: string;
  /** Unix time in seconds, or `null` when nothing was said. */
  until: number | null;
  /** Said as an addition, such as "by a week" or "for another hour". */
  more: boolean;
  /** Paid access lasts a whole number of days from each purchase. */
  durationDays?: number;
  /** Words that stand where a time should, but that nobody could turn into one. */
  unclear?: string;
}

/** Takes "until Friday at 5pm" or "for two weeks" out of a sentence. A day on its own means the end of that day. */
export function takeEnding(text: string, now: Date): Ending {
  const lasting = LASTING.exec(text) ?? spread(ANOTHER.exec(text));
  if (lasting) {
    const [, by, another, count, more, unit, longer] = lasting;
    const amount = NUMBERS[count!] ?? Number(count);
    const end = later(now, amount, unit!);
    const elapsed = (end.getTime() - now.getTime()) / 1000 / DAY;
    // Calendar months and years can straddle a daylight saving change.
    const durationDays = unit === "month" || unit === "year" ? Math.round(elapsed) : elapsed;
    const rest = cut(text, lasting);
    if (!Number.isFinite(elapsed) || elapsed <= 0) return { rest, until: null, more: false, unclear: lasting[0].trim() };
    return { rest, until: seconds(end), more: by === "by" || Boolean(another?.includes("another") || more || longer), durationDays };
  }
  // An unrecognized duration must not silently turn into an open-ended share.
  const unclear = UNCLEAR_DURATION.exec(text);
  if (unclear) return { rest: cut(text, unclear), until: null, more: false, unclear: unclear[0].trim() };
  const until = UNTIL.exec(text);
  if (!until) return { rest: text, until: null, more: false };
  const end = readTime(until[1]!, now);
  return { rest: cut(text, until), until: end ? seconds(end) : null, more: false, ...(!end && { unclear: until[1]! }) };
}

/** "For another week" has no number, so it's read as "for another one week". */
const spread = (match: RegExpExecArray | null) => match && (Object.assign([match[0], match[1], match[2], "one", undefined, match[3], undefined], { index: match.index }) as unknown as RegExpExecArray);

function later(now: Date, count: number, unit: string): Date {
  const end = new Date(now);
  if (unit === "month" || unit === "year") {
    const months = unit === "year" ? count * 12 : count;
    if (!Number.isInteger(months)) return new Date(NaN);
    end.setMonth(end.getMonth() + months + 1, 0);
    end.setDate(Math.min(now.getDate(), end.getDate()));
  } else end.setTime(end.getTime() + count * SECONDS[unit]! * 1_000);
  return end;
}

function readTime(text: string, now: Date): Date | undefined {
  const clock = CLOCK.exec(text);
  const dayWords = clock ? text.slice(0, clock.index).replace(/[, ]+$/, "").replace(/ at$/, "") : text;
  const day = clock && dayWords === "" ? new Date(now) : readDay(dayWords, now);
  if (!day) return undefined;
  if (!clock) {
    day.setHours(23, 59, 0, 0);
    return day;
  }
  const time = readClock(clock);
  if (!time) return undefined;
  day.setHours(time.hours, time.minutes, 0, 0);
  // "Until 5pm", said at six, means tomorrow. So does "until midnight", which starts the next day.
  if (dayWords === "" && day <= now) plusDays(day, 1);
  else if (clock[6] === "midnight" && dayWords !== "") plusDays(day, 1);
  return day;
}

function readClock([, hour, minute, half, hour24, minute24, word]: RegExpExecArray): { hours: number; minutes: number } | undefined {
  if (word) return { hours: word === "midnight" ? 0 : 12, minutes: 0 };
  const hours = half ? (Number(hour) % 12) + (half.startsWith("p") ? 12 : 0) : Number(hour24);
  const minutes = Number(minute ?? minute24 ?? 0);
  return hours < 24 && minutes < 60 && (!half || (Number(hour) >= 1 && Number(hour) <= 12)) ? { hours, minutes } : undefined;
}

function readDay(text: string, now: Date): Date | undefined {
  const day = new Date(now);
  const words = text.replace(/^(?:the|this|next) (?!week$|month$)/, "");
  if (/^(?:today|tonight)$/.test(words)) return day;
  if (/^tomorrow(?: night| evening)?$/.test(words)) return plusDays(day, 1);
  if (/^next week$/.test(words)) return plusDays(day, 7);
  if (/^next month$/.test(words)) return later(day, 1, "month");
  if (/^(?:end of (?:the |this )?)week$/.test(words)) return plusDays(day, (7 - day.getDay()) % 7);
  if (/^(?:end of (?:the |this )?)month$/.test(words)) return new Date(day.getFullYear(), day.getMonth() + 1, 0);
  if (/^(?:end of (?:the |this )?)year$/.test(words)) return new Date(day.getFullYear(), 11, 31);
  const weekday = DAYS.findIndex((name) => words === name || words === name.slice(0, 3));
  // "Until Friday", said on a Friday, means the one after.
  if (weekday >= 0) return plusDays(day, (weekday - day.getDay() + 7) % 7 || 7);
  return readDate(words, now);
}

function readDate(words: string, now: Date): Date | undefined {
  const named = /^(\d{1,2})(?:st|nd|rd|th)?(?: of)? ([a-z]{3})[a-z]*(?:,? (\d{4}))?$/.exec(words) ?? flip(/^([a-z]{3})[a-z]* (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?$/.exec(words));
  if (named) return dated(Number(named[1]), MONTHS.indexOf(named[2]!), named[3], now);
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(words);
  if (iso) return dated(Number(iso[3]), Number(iso[2]) - 1, iso[1], now);
  const numbers = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2}|\d{4}))?$/.exec(words);
  if (!numbers) return undefined;
  const [first, second] = [Number(numbers[1]), Number(numbers[2])];
  const monthFirst = second > 12 || (first <= 12 && writesMonthFirst());
  const year = numbers[3] && (numbers[3].length === 2 ? `20${numbers[3]}` : numbers[3]);
  return monthFirst ? dated(second, first - 1, year, now) : dated(first, second - 1, year, now);
}

/** Without a year, a date that has passed means next year's. Days that don't exist, such as 31 June, aren't dates. */
function dated(day: number, month: number, year: string | undefined, now: Date): Date | undefined {
  const found = new Date(year ? Number(year) : now.getFullYear(), month, day);
  if (month < 0 || found.getMonth() !== month || found.getDate() !== day) return undefined;
  if (!year && found < now && found.toDateString() !== now.toDateString()) found.setFullYear(found.getFullYear() + 1);
  return found;
}

/** Whether this device writes 12/20 or 20/12 for the twentieth of December. */
const writesMonthFirst = (): boolean => new Intl.DateTimeFormat().formatToParts().find(({ type }) => type === "day" || type === "month")?.type === "month";

const flip = (match: RegExpExecArray | null) => match && [match[0], match[2], match[1], match[3]];
const cut = (text: string, match: RegExpExecArray) => (text.slice(0, match.index) + text.slice(match.index + match[0].length)).trim();
const seconds = (date: Date) => Math.floor(date.getTime() / 1000);

function plusDays(date: Date, days: number): Date {
  date.setDate(date.getDate() + days);
  return date;
}
