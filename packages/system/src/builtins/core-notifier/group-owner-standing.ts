/**
 * What the user directory says about a group's owner. Both reads answer `null` when the list could
 * not be read: a failed read changes nothing and never disables a group (D49).
 */
import type { IScopedLogger } from '@dominevo/types'

/** The directory fields these reads use. */
export interface DirectoryUser {
  readonly id: string
  readonly isAdmin: boolean
  readonly disabled?: boolean | undefined
}

export type ListDirectoryUsers = () => Promise<readonly DirectoryUser[]>

export interface OwnerStanding {
  /** A user who is in the directory and not disabled; `false` for a deleted or disabled one. */
  readonly isActive: (userId: string) => Promise<boolean | null>
  /** An administrator in the directory; `null` when unknown. */
  readonly isAdministrator: (userId: string) => Promise<boolean | null>
}

export function ownerStandingFrom(list: ListDirectoryUsers, logger: IScopedLogger): OwnerStanding {
  const read = async (): Promise<readonly DirectoryUser[] | null> => {
    try {
      return await list()
    } catch (err: unknown) {
      logger.warn('group owner check: the user list could not be read', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      return null
    }
  }
  return {
    isActive: async (userId) => {
      const users = await read()
      if (users === null) return null
      const user = users.find((u) => u.id === userId)
      return user !== undefined && user.disabled !== true
    },
    isAdministrator: async (userId) => {
      const users = await read()
      const user = users?.find((u) => u.id === userId)
      return user === undefined ? null : user.isAdmin
    },
  }
}
