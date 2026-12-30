/** What the home is called: a place is told apart from the others by its name. */

/** The home of whoever says it without a name; the hub writes it in no language. */
export const HOME_STATE = 'home'

/**
 * A place is named once for the whole house, by somebody who may read another language than who is
 * looking: a place called "Casa" is the home for everybody. `translated` is the word in each language.
 */
export const homeWords = (translated: readonly string[]): readonly string[] => [
  ...new Set([HOME_STATE, ...translated]),
]

const plain = (name: string): string => name.trim().toLocaleLowerCase()

export const isNamed = (name: string, names: readonly string[]): boolean =>
  names.some((one) => plain(one) === plain(name))
