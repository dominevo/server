/** What the home is called, in every language of the interface. */
import { SUPPORTED_LOCALES } from '@dominevo/types'
import type { i18n as I18n } from 'i18next'

/** The home of whoever says it without a name; the hub writes it in no language. */
export const HOME_STATE = 'home'

/**
 * A place is named once for the whole house, by somebody who may read another language than who is
 * looking: a place called "Casa" is the home for everybody.
 */
export const homeWords = (i18n: I18n): readonly string[] => [
  ...new Set([
    HOME_STATE,
    ...SUPPORTED_LOCALES.map((locale) => i18n.getFixedT(locale)('dashboards.people.homeWord')),
  ]),
]

const plain = (name: string): string => name.trim().toLocaleLowerCase()

export const isNamed = (name: string, names: readonly string[]): boolean =>
  names.some((one) => plain(one) === plain(name))
