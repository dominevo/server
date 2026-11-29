import { describe, it, expect, vi } from 'vitest'
import type { Accessory } from '@homebridge/hap-nodejs'
import type { IScopedLogger } from '@dominevo/types'
import type { BridgeHost } from '../bridge-host.js'
import { bridgeSetupUri } from '../hap-setup-uri.js'

/** `bridgeSetupUri` reads the X-HM://… URI of the BRIDGE accessory, never of a camera. */

function makeLogger(): IScopedLogger {
  const l: IScopedLogger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: vi.fn(() => l),
    withTags: vi.fn(() => l),
  }
  return l
}

function hostWith(accessory: Pick<Accessory, 'setupURI'> | null): BridgeHost {
  return { accessory } as unknown as BridgeHost
}

describe('bridgeSetupUri', () => {
  it('is undefined while the bridge is not published', () => {
    expect(bridgeSetupUri(hostWith(null), makeLogger())).toBeUndefined()
  })

  it('returns the bridge accessory URI', () => {
    expect(bridgeSetupUri(hostWith({ setupURI: () => 'X-HM://BRIDGE' }), makeLogger())).toBe(
      'X-HM://BRIDGE',
    )
  })

  it('swallows a throwing setupURI and logs at debug', () => {
    const logger = makeLogger()
    const host = hostWith({
      setupURI: () => {
        throw new Error('not published')
      },
    })
    expect(bridgeSetupUri(host, logger)).toBeUndefined()
    expect(logger.debug).toHaveBeenCalled()
  })
})
