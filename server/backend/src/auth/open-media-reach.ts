/** What the person behind an open media session may play now, read from the user directory. */
import type { DeviceScopeLookup } from '@dominevo/server/system'
import type { UserScope } from '@dominevo/types'
import { agentOfUser, viewableDevicesOf } from '../api/trpc/device-access.js'
import type { PersonReachOf } from './open-media-review.js'

interface ListedUser {
  readonly id: string
  readonly username: string
  readonly isAdmin: boolean
  readonly disabled?: boolean
  readonly scopes: readonly UserScope[]
}

export interface PersonReachDeps {
  readonly users: () => { listUsers(): Promise<readonly ListedUser[]> } | null | undefined
  readonly fleet: () => readonly { readonly id: number }[]
  readonly lookup: DeviceScopeLookup
}

/** `null` while the directory or the fleet cannot be read: that is no answer about anybody. */
export function createPersonReach(deps: PersonReachDeps): PersonReachOf {
  return async (userId) => {
    const directory = deps.users()
    const devices = deps.fleet()
    if (directory === null || directory === undefined || devices.length === 0) return null
    const user = (await directory.listUsers()).find((u) => u.id === userId)
    const fleet = new Set(devices.map((device) => device.id))
    if (user === undefined || user.disabled === true) {
      return { fleet, viewable: new Set(), isAdmin: false }
    }
    const viewable = viewableDevicesOf(
      { user: agentOfUser(user), deviceFleet: () => devices, deviceScopeLookup: deps.lookup },
      'playback',
    )
    return { fleet, viewable: new Set(viewable), isAdmin: user.isAdmin }
  }
}
