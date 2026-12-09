import { en } from "./en";
import { zh } from "./zh";
import type { LocaleCode, SiteLocale } from "./types";

export const LOCALES: Record<LocaleCode, SiteLocale> = {
  en,
  zh,
};

export function getLocale(code: LocaleCode): SiteLocale {
  return LOCALES[code];
}

export type { LocaleCode, SiteLocale };
