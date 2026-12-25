import { DeviceType } from '@dominevo/types'
import { providerOwnershipViolations } from '@dominevo/types/testing'
import { describe, expect, it } from 'vitest'
import { DlnaProviderAddon } from '../addon.js'

describe('the integration of a media renderer', () => {
  it('is declared by the addon and carried to the device', async () => {
    expect(
      await providerOwnershipViolations({
        addonId: 'provider-dlna',
        makeAddon: () => new DlnaProviderAddon(),
        candidate: {
          stableId: 'dlna:tv-1',
          type: DeviceType.MediaPlayer,
          suggestedName: 'Living room TV',
          prefilledConfig: {
            udn: 'tv-1',
            host: '192.0.2.10',
            location: 'http://192.0.2.10:1400/description.xml',
            model: 'TV 1',
          },
        },
      }),
    ).toEqual([])
  })
})
