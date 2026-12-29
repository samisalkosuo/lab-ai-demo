/**
 * Locale registry. To add a language, add one entry here and a matching
 * `messages/<code>.json` file.
 */
export const locales = [
  { code: "en", nativeName: "English" },
  { code: "fi", nativeName: "Suomi" },
  { code: "sv", nativeName: "Svenska" },
  { code: "no", nativeName: "Norsk" },
  { code: "da", nativeName: "Dansk" },
] as const;

export type Locale = (typeof locales)[number]["code"];

export const defaultLocale: Locale = "en";

export const LOCALE_COOKIE = "NEXT_LOCALE";

/** Cookie lifetime: 1 year, in seconds. */
export const LOCALE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export function isLocale(value: unknown): value is Locale {
  return locales.some((l) => l.code === value);
}

const LOCALE_ENGLISH_NAMES: Record<string, string> = {
  en: "English",
  fi: "Finnish",
  sv: "Swedish",
  no: "Norwegian",
  da: "Danish",
  de: "German",
  fr: "French",
  es: "Spanish",
  it: "Italian",
  pt: "Portuguese",
  nl: "Dutch",
  ja: "Japanese",
  zh: "Chinese",
};

export function getLocaleEnglishName(codeOrName: string): string {
  return LOCALE_ENGLISH_NAMES[codeOrName.toLowerCase()] ?? codeOrName;
}
