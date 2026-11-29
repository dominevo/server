/**
 * Which language the admin UI shows: the signed-in user's profile language,
 * else the browser's when it is a shipped locale, else the default. Pure, so
 * the order is one thing to read and to test.
 */
import { DEFAULT_LOCALE, isLocale, type Locale } from '@dominevo/types'

export interface LanguageInputs {
  /** `auth.me` language; absent / `null` = the person has not chosen one. */
  readonly profile?: string | null
  /** `navigator.language` (or any BCP 47 tag, e.g. `it-IT`). */
  readonly browser?: string | null
}

/** `it-IT` -> `it`; anything that is not a shipped locale -> `null`. */
export function supportedLocaleOf(tag: string | null | undefined): Locale | null {
  if (typeof tag !== 'string') return null
  const primary = tag.trim().toLowerCase().split(/[-_]/)[0] ?? ''
  return isLocale(primary) ? primary : null
}

export function resolveUiLanguage({ profile, browser }: LanguageInputs): Locale {
  return supportedLocaleOf(profile) ?? supportedLocaleOf(browser) ?? DEFAULT_LOCALE
}

export function browserLanguage(): string | null {
  return typeof navigator === 'undefined' ? null : navigator.language
}
