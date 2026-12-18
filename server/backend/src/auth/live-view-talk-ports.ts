/**
 * The two reads behind a notification live view's talk-back (planning#1298), wired to the hub's
 * own providers.
 *
 * Two-way audio is the `two-way-audio` feature tag the apps show the intercom button by. The right
 * to talk is the one that gates `intercom.startSession` for a signed-in user: an admin may, a
 * person needs a grant that covers THAT camera at `create` (`checkScopeAccess`), after the
 * ownership gate. A provider that is absent or a read that fails THROWS: the mint
 * withholds talk, names that cause in its log, and still mints the view. A definite "no" is `false`.
 */
import { hasIntercomBinding, normalizeTokenScopes } from '@dominevo/types'
import {
  checkScopeAccess,
  isOwnedDeviceVisible,
  type DeviceScopeLookup,
} from '@dominevo/server/system'
import type { LiveViewLinkDeps } from './live-view-link.js'

/** The method a talk-back session opens with: the authority every talk grant is judged by. */
const TALK_METHOD = 'intercom.startSession'

/** The slice of `device-manager` read here. */
export interface TalkDeviceManager {
  getBindings(input: {
    deviceId: number
  }): Promise<{ readonly entries: readonly { readonly capName: string }[] }>
}

/** The slice of `user-management` read here; `scopes` is the stored, still-unnormalised shape. */
export interface TalkUserDirectory {
  listUsers(): Promise<
    readonly {
      readonly id: string
      readonly isAdmin: boolean
      readonly disabled?: boolean | undefined
      readonly scopes?: unknown
    }[]
  >
}

export interface LiveViewTalkSources {
  readonly deviceManager: () => TalkDeviceManager | null
  readonly users: () => TalkUserDirectory | null
  readonly lookup: DeviceScopeLookup
}

export function createLiveViewTalkPorts(
  sources: LiveViewTalkSources,
): Pick<LiveViewLinkDeps, 'cameraHasTwoWayAudio' | 'subjectMayTalk'> {
  return {
    cameraHasTwoWayAudio: async (deviceId) => {
      const manager = sources.deviceManager()
      if (manager === null) throw new Error('device-manager is not available')
      // The talk plane's own truth (an `intercom` binding), never a feature flag: a mic the
      // grant offers must be one `talk-unsupported` will not refuse.
      const bindings = await manager.getBindings({ deviceId })
      return hasIntercomBinding(bindings.entries.map((e) => e.capName))
    },
    subjectMayTalk: async (userId, deviceId) => {
      const directory = sources.users()
      if (directory === null) throw new Error('user-management is not available')
      const user = (await directory.listUsers()).find((u) => u.id === userId)
      if (user === undefined || user.disabled === true) return false
      if (isOwnedDeviceVisible(userId, user.isAdmin, deviceId, sources.lookup) === false) {
        return false
      }
      if (user.isAdmin) return true
      return checkScopeAccess(
        normalizeTokenScopes(user.scopes),
        TALK_METHOD,
        { deviceId },
        sources.lookup,
      ).ok
    },
  }
}
