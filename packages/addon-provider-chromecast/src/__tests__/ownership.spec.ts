import { providerOwnershipViolations } from '@dominevo/types/testing'
import { describe, expect, it } from 'vitest'
import { ChromecastProviderAddon } from '../addon.js'
import { classifyCastHits } from '../discovery.js'

describe('the integration of a cast receiver', () => {
  it('is declared by the addon and carried to the device', async () => {
    const [candidate] = classifyCastHits([
      {
        modeIndex: 0,
        host: '192.0.2.10',
        port: 8009,
        mdns: {
          instance: 'Chromecast-a._googlecast._tcp.local',
          host: 'a.local',
          port: 8009,
          txt: { id: '0a1b2c3d4e5f60718293a4b5c6d7e8f9', fn: 'Living room TV', md: 'Chromecast' },
        },
      },
    ])
    if (candidate === undefined) throw new Error('the receiver was not classified')
    expect(
      await providerOwnershipViolations({
        addonId: 'provider-chromecast',
        makeAddon: () => new ChromecastProviderAddon(),
        candidate,
      }),
    ).toEqual([])
  })
})
