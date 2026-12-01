/**
 * A hero text on the WIRE: the text in every shipped language (D1112).
 *
 * Builders never write one: they write a `Phrase` (`hero-draft.ts`), and the hub
 * resolves each phrase for every locale of the registry just before the model
 * leaves it. The shape `{ en, it }` is what the viewer parses, so it stays.
 */
import { z } from 'zod'
import { LocaleSchema, SUPPORTED_LOCALES, type Locale } from '../../i18n/locales.js'

/** One string per shipped locale, built from the registry: a new language is one more key here. */
export const HeroTextSchema = z.record(LocaleSchema, z.string())
export type HeroText = z.infer<typeof HeroTextSchema>

/**
 * A wire text in one language. A locale missing from the wire (a sender older
 * than a shipped language) reads English; an empty string is a text and is
 * returned as it is.
 */
export function heroTextIn(text: HeroText, locale: Locale): string {
  return text[locale] ?? text.en
}

/** The same text in every shipped language (a number, a unit, a name). */
export function sameInEveryLocale(text: string): HeroText {
  return HeroTextSchema.parse(Object.fromEntries(SUPPORTED_LOCALES.map((locale) => [locale, text])))
}

/**
 * What a device that has not reported says in place of its value: an empty "—",
 * never a word like "Unknown" and never a 0 (D393). The card stays its normal
 * self; only the value is empty.
 */
export const NOT_REPORTED: HeroText = sameInEveryLocale('—')

/** Whether `text` is {@link NOT_REPORTED}: a client may leave such a slot out instead of painting a dash twice. */
export function isNotReported(text: HeroText): boolean {
  return SUPPORTED_LOCALES.every((locale) => text[locale] === NOT_REPORTED[locale])
}
