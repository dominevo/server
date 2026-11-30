/**
 * The hero as the BUILDER writes it (D1112): every text is a `Phrase` that names
 * its catalog entry (`vocab:hero.<identity>`) and carries its English.
 *
 * Values (a count, a temperature, a name) travel in `params`, filled into the
 * catalog text of each language, never glued into an English sentence and then
 * translated. `resolveHeroModel` (`hero-resolve.ts`) turns a draft into the wire
 * model (`HeroText` per locale) at the one place that knows the catalogs.
 */
import { englishLookup, phraseText, type Phrase } from '../../i18n/phrase.js'
import type { HeroText } from './hero-text.js'

/** The catalog namespace and prefix every hero phrase lives under. */
export const HERO_PHRASE_PREFIX = 'vocab:hero.'

/** A hero text in the builder: the catalog reference plus its English. */
export type HeroPhrase = Phrase

/**
 * `T` as a builder writes it: every wire {@link HeroText} replaced by a {@link Phrase}.
 * The mapped type keeps optionality and readonly, so a draft is the model's own shape.
 */
export type Draft<T> = T extends HeroText
  ? Phrase
  : T extends readonly (infer U)[]
    ? readonly Draft<U>[]
    : T extends object
      ? { [K in keyof T]: Draft<T[K]> }
      : T

/** A text with its own catalog entry; `params` fills the `{name}` placeholders. */
export function heroPhrase(
  key: string,
  en: string,
  params?: Readonly<Record<string, Phrase | string>>,
): Phrase {
  return params === undefined
    ? { key: `${HERO_PHRASE_PREFIX}${key}`, en }
    : { key: `${HERO_PHRASE_PREFIX}${key}`, en, params }
}

/** The key of {@link heroValue}: a text that reads the same in every language. */
export const HERO_VALUE_KEY = `${HERO_PHRASE_PREFIX}value`

/** A text that is the same in every language (a number with its unit, a name): the catalog entry is just `{value}`. */
export function heroValue(text: string): Phrase {
  return { key: HERO_VALUE_KEY, en: '{value}', params: { value: text } }
}

/** What a device that has not reported says in place of its value ({@link NOT_REPORTED}, as a phrase). */
export const NOT_REPORTED_PHRASE: Phrase = heroValue('—')

/** The phrase in English: what the builder compares and logs, whatever language the reader has. */
export function heroEnglish(p: Phrase): string {
  return phraseText(p, englishLookup)
}

/** Whether `p` is {@link NOT_REPORTED_PHRASE}. */
export function isNotReportedPhrase(p: Phrase): boolean {
  return heroEnglish(p) === heroEnglish(NOT_REPORTED_PHRASE)
}
