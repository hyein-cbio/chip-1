import { en, type Messages } from "./en.ts";
import { ko } from "./ko.ts";

export type { Messages } from "./en.ts";
export type Locale = "en" | "ko";
export const DEFAULT_LOCALE: Locale = "en";

const catalogs: Readonly<Record<Locale, Messages>> = { en, ko };

export function isLocale(value: unknown): value is Locale {
  return value === "en" || value === "ko";
}

export function getMessages(locale: Locale = DEFAULT_LOCALE): Messages {
  return catalogs[locale];
}
