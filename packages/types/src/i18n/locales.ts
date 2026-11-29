/**
 * The ONE locale registry (i18n plan 2.5). A locale is SHIPPED when it is
 * listed here; the page, catalog and profile language schemas all derive from
 * this list instead of repeating it.
 */
import { z } from 'zod'

export const SUPPORTED_LOCALES = ['en', 'it'] as const

export const LocaleSchema = z.enum(SUPPORTED_LOCALES)
export type Locale = z.infer<typeof LocaleSchema>

/** English is the mandatory base: every text has it beside the key. */
export const DEFAULT_LOCALE: Locale = 'en'

export type TextDirection = 'ltr' | 'rtl'

export interface LocaleDescriptor {
  /** The language's name in that same language, for a picker. */
  readonly displayName: string
  readonly direction: TextDirection
}

export const LOCALE_DESCRIPTORS: Readonly<Record<Locale, LocaleDescriptor>> = {
  en: { displayName: 'English', direction: 'ltr' },
  it: { displayName: 'Italiano', direction: 'ltr' },
}

export function isLocale(value: unknown): value is Locale {
  return LocaleSchema.safeParse(value).success
}

export function localeDirection(locale: Locale): TextDirection {
  return LOCALE_DESCRIPTORS[locale].direction
}
