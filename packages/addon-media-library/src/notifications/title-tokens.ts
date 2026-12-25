/**
 * What a title is called in the rules this addon hands out. The key it is stored under is its TMDB id,
 * which names it to anybody who looks it up, and the front door does not say who is reading. So every
 * title leaves as a keyed digest, and only the form, made for one person, says which title it is.
 */
import { createHmac } from 'node:crypto'

/** The keychain entry of the key. */
export const TITLE_SECRET_KEY = 'mediaRuleTitleSecret'

export type TokenOf = (titleKey: string) => string

/** A throw: the key cannot be read now, and nothing is handed out under another one. */
export async function titleTokens(secret: () => Promise<string | null>): Promise<TokenOf> {
  const key = await secret()
  if (key === null || key === '')
    throw new Error('the names of the titles in a rule cannot be made')
  return (titleKey) => `t:${createHmac('sha256', key).update(titleKey).digest('hex').slice(0, 32)}`
}
