import { en } from "./en";
import { zh } from "./zh";
import type { Locale, LocaleInfo, SiteCopy } from "./types";

export type { Locale, LocaleInfo, SiteCopy };

export const LOCALES: readonly LocaleInfo[] = [
  { code: "en", htmlLang: "en", hreflang: "en", ogLocale: "en_US", label: "English", homePath: "/" },
  { code: "zh", htmlLang: "zh-Hans", hreflang: "zh-Hans", ogLocale: "zh_CN", label: "简体中文", homePath: "/zh/" },
];

export const COPY: Record<Locale, SiteCopy> = { en, zh };

export function getCopy(locale: Locale): SiteCopy {
  return COPY[locale];
}
