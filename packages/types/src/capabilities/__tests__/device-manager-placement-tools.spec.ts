/**
 * The placement tools an assistant sees (planning#1455): the CURRENT area model only. The legacy
 * room, site-zone and location writes carry no tool.
 */
import { describe, expect, it } from 'vitest'
import { deviceManagerCapability } from '../device-manager.cap.js'

const methods = deviceManagerCapability.methods

describe('device-manager placement tools', () => {
  it('reads areas and writes through a previewed placement', () => {
    expect(methods.listAreas.mcp).toMatchObject({ tool: 'configure_list_areas', effect: 'read' })
    expect(methods.placeDeviceInArea.mcp).toMatchObject({
      tool: 'configure_place_device',
      effect: 'write',
      preview: { method: 'previewPlaceDevice' },
    })
    expect(methods.placeAreaUnder.mcp).toMatchObject({
      tool: 'configure_place_area',
      effect: 'write',
      preview: { method: 'previewPlaceArea' },
    })
  })

  it('offers no raw area write, no delete and no legacy room / location write', () => {
    for (const name of [
      'ensureArea',
      'updateArea',
      'deleteArea',
      'setDeviceArea',
      'setLocation',
      'deleteRoom',
    ] as const) {
      expect(methods[name].mcp).toBeUndefined()
    }
  })
})
