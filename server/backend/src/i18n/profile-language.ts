/**
 * The signed-in user's PROFILE language, for `resolveRequestLang` (i18n 2.5).
 * Asked on every request, so it is answered from the owner's in-memory mirror
 * (`UserLanguageAccess`); a missing provider or a failed read is "not chosen",
 * never an error - the request falls through to the next source.
 */
import type { Locale } from '@dominevo/types'
import { type UserManagementSource, userManagementInternal } from '../auth/hub-sessions.js'

export interface ProfileLanguageLogger {
  warn(message: string, options?: { readonly tags?: { readonly userId?: string } }): void
}

export async function profileLanguageOf(
  registry: () => UserManagementSource,
  userId: string | undefined,
  logger?: ProfileLanguageLogger | null,
): Promise<Locale | undefined> {
  if (userId === undefined || userId === '') return undefined
  try {
    return await userManagementInternal(registry())?.language.get(userId)
  } catch (error) {
    logger?.warn(
      `Profile language unreadable, treated as not chosen: ${error instanceof Error ? error.message : String(error)}`,
      { tags: { userId } },
    )
    return undefined
  }
}
