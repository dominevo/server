/** What a person reaches on their own is the hub matcher's answer, never a copy of it (planning#765). */
import type { GrantItem, UserScope } from '@dominevo/types'
import type { DeviceScopeLookup } from '@dominevo/server/system'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installPolicy, removePolicy } from '../../__tests__/feature-policy-fixture.js'
import { personDeviceReachOf } from '../person-device-reach.js'

const CAMERA = 7
const OTHER = 8
const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: () => 'camera',
  getLocation: () => null,
}

function rights(
  items: readonly GrantItem[] | null,
  isAdmin = false,
  deviceId = CAMERA,
  over: Partial<DeviceScopeLookup> = {},
) {
  const scopes: UserScope[] = items === null ? [] : [{ type: 'grants', items: [...items] }]
  const reach = personDeviceReachOf({ ...lookup, ...over })({ userId: 'ann', isAdmin, scopes })
  return {
    sight: reach.sight(deviceId),
    command: reach.mayCommand(deviceId),
    watch: reach.mayWatch(deviceId),
    chart: reach.mayChart(deviceId),
  }
}

const NOTHING = { sight: 'hidden', command: false, watch: false, chart: false }

describe('personDeviceReachOf', () => {
  beforeEach(async () => {
    await installPolicy()
  })
  afterEach(removePolicy)

  it('a person with no grant reaches nothing, an administrator everything', () => {
    expect(rights(null)).toEqual(NOTHING)
    expect(rights([])).toEqual(NOTHING)
    expect(rights(null, true)).toEqual({
      sight: 'seen',
      command: true,
      watch: true,
      chart: true,
    })
  })

  it('a device grant opens that device only', () => {
    const items: GrantItem[] = [{ kind: 'device', deviceId: CAMERA }]
    expect(rights(items)).toMatchObject({ sight: 'seen', watch: true, chart: true })
    expect(rights(items, false, OTHER)).toEqual(NOTHING)
  })

  it('a chart follows the devices a person may view, each one judged alone', () => {
    expect(rights([{ kind: 'all-devices' }])).toMatchObject({ sight: 'seen', chart: true })
    const items: GrantItem[] = [{ kind: 'device', deviceId: CAMERA }]
    const charted = [CAMERA, OTHER].map((deviceId) => rights(items, false, deviceId).chart)
    expect(charted).toEqual([true, false])
  })

  it('a chart of a device of somebody else, or of one that does not exist, is refused', () => {
    const all: GrantItem[] = [{ kind: 'all-devices' }]
    expect(rights(all, false, CAMERA, { getOwner: () => 'bob' }).chart).toBe(false)
    const absent: Partial<DeviceScopeLookup> = { getType: () => null, getOwner: () => undefined }
    expect(rights(all, false, CAMERA, absent).chart).toBe(false)
    expect(rights([{ kind: 'device', deviceId: OTHER }], false, CAMERA, absent).chart).toBe(false)
  })

  it('a device the mirror does not know is unknown, never hidden, but for an administrator', () => {
    const all: GrantItem[] = [{ kind: 'all-devices' }]
    const PARENT = 70
    const cold: Partial<DeviceScopeLookup>[] = [
      { getType: () => null },
      { getOwner: () => undefined },
      // An accessory follows its camera: not knowing the camera is not knowing it.
      { getAncestors: () => [PARENT], getOwner: (id) => (id === PARENT ? undefined : null) },
    ]
    for (const over of cold) {
      expect(rights(all, false, CAMERA, over).sight).toBe('unknown')
      expect(rights([], false, CAMERA, over).sight).toBe('unknown')
      expect(rights(null, true, CAMERA, over).sight).toBe('seen')
    }
    // Asking is what has the device fetched, so it is asked even when its type is not known.
    const asked: number[] = []
    const getOwner = (id: number): undefined => void asked.push(id)
    const unread = { ...lookup, getType: () => null, getAncestors: () => [PARENT], getOwner }
    const scopes: UserScope[] = [{ type: 'grants', items: all }]
    personDeviceReachOf(unread)({ userId: 'ann', isAdmin: false, scopes }).sight(CAMERA)
    expect(asked).toEqual([CAMERA, PARENT])
    const owned: Partial<DeviceScopeLookup> = { getOwner: () => 'bob' }
    expect(rights(all, false, CAMERA, owned).sight).toBe('hidden')
  })

  it('a device confirmed absent, or under one that is, is hidden; an administrator still sees it', () => {
    const all: GrantItem[] = [{ kind: 'all-devices' }]
    const PARENT = 70
    const gone: Partial<DeviceScopeLookup>[] = [
      { getType: () => null, getOwner: () => undefined, isConfirmedAbsent: () => true },
      {
        getAncestors: () => [PARENT],
        getOwner: (id) => (id === PARENT ? undefined : null),
        isConfirmedAbsent: (id) => id === PARENT,
      },
    ]
    for (const over of gone) {
      expect(rights(all, false, CAMERA, over).sight).toBe('hidden')
      expect(rights(null, true, CAMERA, over).sight).toBe('seen')
      expect(rights(all, false, CAMERA, { ...over, isConfirmedAbsent: () => false }).sight).toBe(
        'unknown',
      )
    }
  })
})
