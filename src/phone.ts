import { isDate } from "./organise.ts";
import { isoDate } from "./finance.ts";

/**
 * The day something was written on the phone: the one its file is named after, as the shortcut does it, or else the day it was saved.
 * A phone can count years in another calendar, so a date that is not from the last year is not believed. Never later than today.
 */
export function sentOn(name: string, modified: number, now: Date): string {
  const today = isoDate(now), yearAgo = isoDate(new Date(now.getFullYear() - 1, now.getMonth(), now.getDate()));
  return [name.slice(0, 10), isoDate(new Date(modified))].find((d) => isDate(d) && d <= today && d >= yearAgo) ?? today;
}
