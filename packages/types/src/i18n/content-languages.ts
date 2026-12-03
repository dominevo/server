/**
 * The CONTENT languages: the languages a server-provided text (library titles
 * and overviews, for one) can be fetched in. Distinct from the UI locales
 * (`SUPPORTED_LOCALES`, the languages the interface itself is translated to):
 * every UI locale is a content language, not the other way round.
 */
import { z } from 'zod'
import {
  DEFAULT_LOCALE,
  isLocale,
  LOCALE_DESCRIPTORS,
  SUPPORTED_LOCALES,
  type Locale,
} from './locales.js'

/** The content languages the UI is not translated into: ISO 639-1 code -> native name (endonym). */
const OTHER_LANGUAGE_NAMES = {
  de: 'Deutsch',
  fr: 'Français',
  es: 'Español',
  pt: 'Português',
  nl: 'Nederlands',
  sv: 'Svenska',
  da: 'Dansk',
  no: 'Norsk',
  fi: 'Suomi',
  pl: 'Polski',
  cs: 'Čeština',
  sk: 'Slovenčina',
  hu: 'Magyar',
  ro: 'Română',
  bg: 'Български',
  el: 'Ελληνικά',
  tr: 'Türkçe',
  ru: 'Русский',
  uk: 'Українська',
  he: 'עברית',
  ar: 'العربية',
  fa: 'فارسی',
  hi: 'हिन्दी',
  th: 'ไทย',
  vi: 'Tiếng Việt',
  id: 'Bahasa Indonesia',
  ms: 'Bahasa Melayu',
  ja: '日本語',
  ko: '한국어',
  zh: '中文',
  ca: 'Català',
  hr: 'Hrvatski',
  sr: 'Српски',
  sl: 'Slovenščina',
  lt: 'Lietuvių',
  lv: 'Latviešu',
  et: 'Eesti',
} as const

const OTHER_CODES = Object.keys(OTHER_LANGUAGE_NAMES) as readonly OtherContentLanguage[]
type OtherContentLanguage = keyof typeof OTHER_LANGUAGE_NAMES

/** Every UI locale first, then the rest: each is a language a server-provided text can be fetched in. */
export const ContentLanguageSchema = z.enum([...SUPPORTED_LOCALES, ...OTHER_CODES])
export type ContentLanguage = z.infer<typeof ContentLanguageSchema>

export const CONTENT_LANGUAGES: readonly ContentLanguage[] = ContentLanguageSchema.options

/** The language's name in that same language, for a picker. */
export function contentLanguageName(language: ContentLanguage): string {
  return isLocale(language)
    ? LOCALE_DESCRIPTORS[language].displayName
    : OTHER_LANGUAGE_NAMES[language]
}

export function isContentLanguage(value: unknown): value is ContentLanguage {
  return ContentLanguageSchema.safeParse(value).success
}

/** The UI locale a content language is shown in: itself when the UI ships it, else the default. */
export function uiLocaleFor(language: ContentLanguage): Locale {
  return isLocale(language) ? language : DEFAULT_LOCALE
}
