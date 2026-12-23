// Bikram Sambat, the calendar of Nepal. Its month lengths follow no rule, so they are listed: days over 29, per month.
// shortcut: covers 2060 to 2090 (2003 to 2034), add rows before then.
const FIRST = 2060, START = "2003-04-14";
const ROWS = `223321101011 232321110012 132322010102 223222101011 223321101011 232321110012 222322011002 223222101011 223321101011 232321110012
222322011011 223222101011 232321101011 232321110012 222322101011 223222101011 232321110011 232321110102 222322101011 223222101011
232321110011 232321110102 223222101011 223222101011 223221110111 232312110111 132321110111 223222110111 123312110111 132321110111
132321110111`.split(/\s+/);
const MONTHS = ["Baisakh", "Jestha", "Asar", "Shrawan", "Bhadra", "Ashoj", "Kartik", "Mangsir", "Poush", "Magh", "Falgun", "Chaitra"];

const DAY = 86_400_000;
const daysIn = (year: number, month: number) => 29 + Number(ROWS[year - FIRST]?.[month - 1]);

/** 2026-12-23 to { year: 2083, month: 9, day: 8 }, or null outside the years listed. */
export function toBs(iso: string): { year: number; month: number; day: number } | null {
  let day = (Date.parse(iso) - Date.parse(START)) / DAY + 1;
  if (!(day >= 1)) return null;
  for (let year = FIRST; year < FIRST + ROWS.length; year++) {
    for (let month = 1; month <= 12; month++) {
      if (day <= daysIn(year, month)) return { year, month, day };
      day -= daysIn(year, month);
    }
  }
  return null;
}

/** The other way round, or null when there is no such day. */
export function fromBs(year: number, month: number, day: number): string | null {
  if (!(month >= 1 && month <= 12 && day >= 1 && day <= daysIn(year, month))) return null;
  let days = day - 1;
  for (let y = FIRST; y <= year; y++) for (let m = 1; m <= (y === year ? month - 1 : 12); m++) days += daysIn(y, m);
  return new Date(Date.parse(START) + days * DAY).toISOString().slice(0, 10);
}

/** "8 Poush 2083", or nothing outside the years listed. */
export function bsDate(iso: string, withYear = true): string {
  const d = toBs(iso);
  return d ? `${d.day} ${MONTHS[d.month - 1]}${withYear ? ` ${d.year}` : ""}` : "";
}

/** No date in this app is as late as 2060 in the common calendar, so a year from 2060 on is Bikram Sambat. */
export function anyDate(text: string): string {
  const [, year, month, day] = /^(20[6-9]\d)-(\d\d?)-(\d\d?)$/.exec(text) ?? [];
  return (year && fromBs(Number(year), Number(month), Number(day))) || text;
}

/** Rewrites the Bikram Sambat dates in a line of a bank statement: 2083-09-08, 2083/9/8, 08.09.2083. */
export const datesToCommon = (line: string) => line
  .replace(/(?<!\d)(20[6-9]\d)([-/.])(\d{1,2})\2(\d{1,2})(?!\d)/g, (all, y, _, m, d) => fromBs(+y, +m, +d) ?? all)
  .replace(/(?<!\d)(\d{1,2})([-/.])(\d{1,2})\2(20[6-9]\d)(?!\d)/g, (all, d, _, m, y) => fromBs(+y, +m, +d) ?? all);

