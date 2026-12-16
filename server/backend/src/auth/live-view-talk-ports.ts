/**
 * The two reads behind a notification live view's talk-back (planning#1298), wired to the hub's
 * own providers.
 *
 * Two-way audio is the `two-way-audio` feature tag the apps show the intercom button by. The right
 * to talk is the one that gates `intercom.startSession` for a signed-in user: an admin may, a
 * person needs a grant that covers THAT camera at `create` (`checkScopeAccess`), after the
 * ownership gate. A read that fails answers `false`: no talk, never a refusal of the view.
 */
import {
  DeviceFeature,
  normalizeTokenScopes,
  type IDeviceManagerProvider,
  type IUserManagementProvider,
} from '@dominevo/types'
import {
  checkScopeAccess,
  isOwnedDeviceVisible,
  type DeviceScopeLookup,
} from '@dominevo/server/system'
import type { LiveViewLinkDeps } from './live-view-link.js'

/** The method a talk-back session opens with: the authority every talk grant is judged by. */
const TALK_METHOD = 'intercom.startSession'

export interface LiveViewTalkSources {
  readonly deviceManager: () => Pick<IDeviceManagerProvider, 'getDevice'> | null
  readonly users: () => Pick<IUserManagementProvider, 'listUsers'> | null
  readonly lookup: DeviceScopeLookup
}

export function createLiveViewTalkPorts(
  sources: LiveViewTalkSources,
): Pick<LiveViewLinkDeps, 'cameraHasTwoWayAudio' | 'subjectMayTalk'> {
  return {
    cameraHasTwoWayAudio: async (deviceId) => {
      const manager = sources.deviceManager()
      if (manager === null) return false
      const info = await manager.getDevice({ deviceId })
      return info?.features.includes(DeviceFeature.TwoWayAudio) === true
    },
    subjectMayTalk: async (userId, deviceId) => {
      const directory = sources.users()
      if (directory === null) return false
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
