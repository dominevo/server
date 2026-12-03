/**
 * The row model behind the room card's table: each member in order, followed
 * by the accessories it carries (the table's tree draws them only while the
 * operator opened the member).
 */
import { describe, expect, it } from 'vitest'
import { locationCardRows } from '../location-card-rows'
import type { SiteDevice } from '../site-locations'

const dev = (over: Partial<SiteDevice> & Pick<SiteDevice, 'id' | 'name'>): SiteDevice => ({
  type: 'sensor',
  isCamera: false,
  online: true,
  location: 'Front door',
  parentDeviceId: null,
  role: null,
  ...over,
})

const CONTACT = dev({ id: 4127, name: 'Contatto porta', type: 'container' })
const BATTERY = dev({ id: 4128, name: 'Batteria', parentDeviceId: 4127 })
const TAMPER = dev({ id: 4129, name: 'Manomissione', parentDeviceId: 4127 })
const CAMERA = dev({ id: 104, name: 'Camera', type: 'camera', isCamera: true })
// A child CAMERA is not an accessory of the card (mirrors `linkedChildren`).
const CHILD_CAM = dev({
  id: 591,
  name: 'Camera figlia',
  type: 'camera',
  isCamera: true,
  parentDeviceId: 104,
})
const FLEET = [CONTACT, BATTERY, TAMPER, CAMERA, CHILD_CAM]

const names = (rows: readonly SiteDevice[]): string[] => rows.map((r) => r.name)

describe('locationCardRows', () => {
  it('each member is followed by its accessories, in the incoming order', () => {
    expect(names(locationCardRows([CONTACT, CAMERA], FLEET))).toEqual([
      'Contatto porta',
      'Batteria',
      'Manomissione',
      'Camera',
    ])
  })

  it('a child camera is not an accessory', () => {
    expect(names(locationCardRows([CAMERA], FLEET))).toEqual(['Camera'])
  })

  it('an accessory that is itself a member is listed once, as the member', () => {
    expect(names(locationCardRows([CONTACT, BATTERY], FLEET))).toEqual([
      'Contatto porta',
      'Manomissione',
      'Batteria',
    ])
  })
})
