/**
 * The reads behind a notification live view's talk-back (planning#1298), over the REAL
 * `checkScopeAccess` / `isOwnedDeviceVisible`; only the provider singletons are fakes.
 *
 * Disarm (each makes a case below fail): drop the disabled check, the ownership gate, the scope
 * check, or the two-way-audio feature test.
 */
import { DeviceFeature, type UserScope } from '@dominevo/types'
import type { DeviceScopeLookup } from '@dominevo/server/system'
import { describe, expect, it } from 'vitest'
import { createLiveViewTalkPorts } from '../live-view-talk-ports.js'

const CAMERA = 10
const OTHER_CAMERA = 11
const OWNED_CAMERA = 12

const talkOn = (...ids: number[]): UserScope => ({
  type: 'device',
  selector: { kind: 'ids', ids },
  access: ['view', 'create'],
})

interface UserRow {
  readonly id: string
  readonly username: string
  readonly isAdmin: boolean
  readonly disabled?: boolean
  readonly scopes: readonly UserScope[]
}

const USERS: readonly UserRow[] = [
  { id: 'admin', username: 'root', isAdmin: true, scopes: [] },
  { id: 'talker', username: 'ann', isAdmin: false, scopes: [talkOn(CAMERA, OWNED_CAMERA)] },
  { id: 'viewer', username: 'bob', isAdmin: false, scopes: [talkOn(OTHER_CAMERA)] },
  { id: 'off', username: 'zed', isAdmin: false, disabled: true, scopes: [talkOn(CAMERA)] },
]

const LOOKUP: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: () => 'device',
  getLocation: () => null,
  getOwner: (id) => (id === OWNED_CAMERA ? 'someone-else' : null),
  getGrantees: () => [],
}

function ports(over: { caps?: readonly string[]; noManager?: boolean; noUsers?: boolean } = {}) {
  const caps = over.caps === undefined ? ['intercom'] : over.caps
  return createLiveViewTalkPorts({
    deviceManager: () =>
      over.noManager === true
        ? null
        : {
            getBindings: async () => ({ entries: caps.map((capName) => ({ capName })) }),
          },
    users: () => (over.noUsers === true ? null : { listUsers: async () => USERS }),
    lookup: LOOKUP,
  })
}

describe('live-view talk ports: cameraHasTwoWayAudio', () => {
  it('is true for a camera bound to intercom — what the talk plane accepts', async () => {
    expect(await ports().cameraHasTwoWayAudio(CAMERA)).toBe(true)
  })
  it('is false for a camera without an intercom binding', async () => {
    expect(await ports({ caps: ['ptz'] }).cameraHasTwoWayAudio(CAMERA)).toBe(false)
  })
  it('reads the binding, not the two-way-audio feature flag: a stale flag cannot offer a mic talk refuses', async () => {
    const manager = {
      getBindings: async () => ({ entries: [{ capName: 'ptz' }] }),
      getDevice: async () => ({ features: [DeviceFeature.TwoWayAudio] }),
    }
    const p = createLiveViewTalkPorts({
      deviceManager: () => manager,
      users: () => ({ listUsers: async () => USERS }),
      lookup: LOOKUP,
    })
    expect(await p.cameraHasTwoWayAudio(CAMERA)).toBe(false)
  })
  it('names an absent device-manager by throwing', async () => {
    await expect(ports({ noManager: true }).cameraHasTwoWayAudio(CAMERA)).rejects.toThrow(
      'device-manager',
    )
  })
})

describe('live-view talk ports: subjectMayTalk', () => {
  it('an admin may', async () => {
    expect(await ports().subjectMayTalk('admin', CAMERA)).toBe(true)
  })
  it('a user with an intercom grant covering the camera may', async () => {
    expect(await ports().subjectMayTalk('talker', CAMERA)).toBe(true)
  })
  it('a user whose grant covers another camera may not', async () => {
    expect(await ports().subjectMayTalk('viewer', CAMERA)).toBe(false)
  })
  it('a user the ownership gate hides the camera from may not, grant or not', async () => {
    expect(await ports().subjectMayTalk('talker', OWNED_CAMERA)).toBe(false)
  })
  it('an unknown user may not', async () => {
    expect(await ports().subjectMayTalk('ghost', CAMERA)).toBe(false)
  })
  it('a disabled user may not', async () => {
    expect(await ports().subjectMayTalk('off', CAMERA)).toBe(false)
  })
  it('names an absent user-management by throwing', async () => {
    await expect(ports({ noUsers: true }).subjectMayTalk('admin', CAMERA)).rejects.toThrow(
      'user-management',
    )
  })
})
