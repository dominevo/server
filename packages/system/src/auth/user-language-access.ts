/**
 * Read and write of a user's PROFILE language for the hub (i18n plan 2.5).
 *
 * `get` runs on every request (the request language is resolved from it), so
 * it answers from memory after the first read. This is the only writer of the
 * field after boot, so a write refreshes the entry and the mirror cannot fall
 * behind the stored account.
 */
import type { Locale } from '@dominevo/types'

export interface UserLanguageSource {
  findById(id: string): Promise<{ readonly language?: Locale | undefined } | null>
  setLanguage(id: string, language: Locale | null): Promise<void>
}

export interface UserLanguageAccess {
  /** The chosen language, or `undefined` for "not chosen" and for an unknown user. */
  get(userId: string): Promise<Locale | undefined>
  /** Stores the choice (`null` clears it); throws for an unknown user. */
  set(userId: string, language: Locale | null): Promise<void>
}

export function createUserLanguageAccess(source: UserLanguageSource): UserLanguageAccess {
  const known = new Map<string, Locale | undefined>()
  return {
    async get(userId) {
      if (known.has(userId)) return known.get(userId)
      const user = await source.findById(userId)
      // An unknown (deleted) user is cached too: its token must not cost a read per request.
      const language = user?.language
      known.set(userId, language)
      return language
    },
    async set(userId, language) {
      await source.setLanguage(userId, language)
      known.set(userId, language ?? undefined)
    },
  }
}
