import { describe, it, expect } from 'vitest'
import {
  DeviceType,
  fieldsOfTexts,
  matchesTolerantly,
  type DiscoveredChildDevice,
} from '@dominevo/types'

import { candidateSearchTexts } from '../adopt-candidate-search'

/**
 * `candidateSearchTexts` — pure helper exercised WITHOUT rendering the modal.
 * It emulates Home Assistant's multi-field device search (name + model +
 * manufacturer + integration + area), so a search finds a device
 * by its metadata even when the friendly name carries none of those tokens.
 */
describe('candidateSearchTexts', () => {
  const robot: DiscoveredChildDevice = {
    childNativeId: 'ha:dev:robot',
    name: 'Robot piano terra',
    type: DeviceType.Generic,
    status: 'online',
    metadata: {
      model: 'dreame.vacuum.r2538z',
      manufacturer: 'Dreametech™',
      integration: 'dreame_vacuum',
      externalLocation: 'Hall',
    },
    alreadyAdopted: false,
    adoptedDeviceId: null,
  }

  it('folds name + childNativeId + model + manufacturer + integration + area as one text each', () => {
    const text = candidateSearchTexts(robot)
    expect(text).toContain('Robot piano terra')
    expect(text).toContain('ha:dev:robot')
    expect(text).toContain('dreame.vacuum.r2538z')
    expect(text).toContain('Dreametech™')
    expect(text).toContain('dreame_vacuum')
    expect(text).toContain('Hall')
  })

  it('matches a brandless device by metadata substrings', () => {
    const fields = fieldsOfTexts(candidateSearchTexts(robot))
    for (const term of ['dreame', 'dreametech', 'r2538z', '538z', 'dreame_vacuum', 'dev:rob']) {
      expect(matchesTolerantly(term, fields)).toBe(true)
    }
  })

  it('skips undefined metadata fields — no "undefined"', () => {
    const sparse: DiscoveredChildDevice = {
      childNativeId: 'reolink:ch0',
      name: 'Channel 0',
      type: DeviceType.Camera,
      status: 'online',
      metadata: {},
      alreadyAdopted: false,
      adoptedDeviceId: null,
    }
    expect(candidateSearchTexts(sparse)).toEqual(['Channel 0', 'reolink:ch0'])
  })
})
