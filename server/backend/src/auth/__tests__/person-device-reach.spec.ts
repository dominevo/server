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

function rights(items: readonly GrantItem[] | null, isAdmin = false, deviceId = CAMERA) {
  const scopes: UserScope[] = items === null ? [] : [{ type: 'grants', items: [...items] }]
  const reach = personDeviceReachOf(lookup)({ userId: 'ann', isAdmin, scopes })
  return {
    sees: reach.sees(deviceId),
    command: reach.mayCommand(deviceId),
    watch: reach.mayWatch(deviceId),
    chart: reach.mayChart(deviceId),
  }
}

const NOTHING = { sees: false, command: false, watch: false, chart: false }

describe('personDeviceReachOf', () => {
  beforeEach(async () => {
    await installPolicy()
  })
  afterEach(removePolicy)

  it('a person with no grant reaches nothing, an administrator everything', () => {
    expect(rights(null)).toEqual(NOTHING)
    expect(rights([])).toEqual(NOTHING)
    expect(rights(null, true)).toEqual({ sees: true, command: true, watch: true, chart: true })
  })

  it('a device grant opens that device only', () => {
    const items: GrantItem[] = [{ kind: 'device', deviceId: CAMERA }]
    expect(rights(items)).toMatchObject({ sees: true, watch: true })
    expect(rights(items, false, OTHER)).toEqual(NOTHING)
  })

  it('the history is an administrator read today, so nobody else may chart', () => {
    expect(rights([{ kind: 'all-devices' }])).toMatchObject({ sees: true, chart: false })
  })
})
