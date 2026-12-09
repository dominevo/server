/**
 * What a domain target covers in the action picker: its type and its area, the
 * area including every area inside it. It must agree with the server's
 * resolution (`action-target.ts`): an unknown area or a legacy room label
 * covers nothing, never everything.
 */
import { type Area, DeviceType } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { AutomationDevice } from '../../automation/automation-data'
import { domainDeviceIds } from '../../../../components/device-do-action/action-picker-model'

const area = (id: string, parentId: string | null): Area => ({ id, name: id, parentId })
const AREAS: readonly Area[] = [area('home', null), area('kitchen', 'home'), area('garden', null)]

const device = (id: number, type: string, areaId: string | null): AutomationDevice => ({
  id,
  name: `d${id}`,
  stableId: `s${id}`,
  type,
  areaId,
})

const FLEET: readonly AutomationDevice[] = [
  device(1, DeviceType.Camera, 'home'),
  device(2, DeviceType.Camera, 'kitchen'),
  device(3, DeviceType.Camera, 'garden'),
  device(4, DeviceType.Camera, null),
  device(5, 'sensor', 'kitchen'),
]

describe('domainDeviceIds', () => {
  it('narrows by area, and an area includes the areas inside it', () => {
    expect(domainDeviceIds(FLEET, AREAS, { kind: 'domain', areaId: 'home' })).toEqual([1, 2, 5])
    expect(domainDeviceIds(FLEET, AREAS, { kind: 'domain', areaId: 'kitchen' })).toEqual([2, 5])
  })

  it('combines type and area', () => {
    expect(
      domainDeviceIds(FLEET, AREAS, {
        kind: 'domain',
        areaId: 'home',
        deviceType: DeviceType.Camera,
      }),
    ).toEqual([1, 2])
  })

  it('an area id that is no area covers nothing', () => {
    expect(domainDeviceIds(FLEET, AREAS, { kind: 'domain', areaId: 'gone' })).toEqual([])
  })

  it('a legacy room label covers nothing, not every device of the type', () => {
    expect(
      domainDeviceIds(FLEET, AREAS, {
        kind: 'domain',
        roomId: 'Kitchen',
        deviceType: DeviceType.Camera,
      }),
    ).toEqual([])
  })

  it('an area list that has not answered offers nothing yet (null, not [])', () => {
    expect(domainDeviceIds(FLEET, undefined, { kind: 'domain', areaId: 'home' })).toBeNull()
  })

  it('no area narrowing keeps every device of the type', () => {
    expect(
      domainDeviceIds(FLEET, AREAS, { kind: 'domain', deviceType: DeviceType.Camera }),
    ).toEqual([1, 2, 3, 4])
  })
})
