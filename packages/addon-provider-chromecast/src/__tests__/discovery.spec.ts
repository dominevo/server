import { DeviceType, type DiscoveryHit } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { CAST_MDNS_SERVICE, castDiscoveryModes, classifyCastHits } from '../discovery.js'

function hit(host: string, txt: Record<string, string>, port = 8009): DiscoveryHit {
  return {
    modeIndex: 0,
    host,
    port,
    mdns: {
      instance: `Chromecast-${txt['id'] ?? 'x'}._googlecast._tcp.local`,
      host: `${txt['id'] ?? 'x'}.local`,
      port,
      txt,
    },
  }
}

const living = {
  id: '0a1b2c3d4e5f60718293a4b5c6d7e8f9',
  fn: 'Living room TV',
  md: 'Chromecast with Google TV',
  ve: '05',
}
const kitchen = {
  id: 'f9e8d7c6b5a4938271605f4e3d2c1b0a',
  fn: 'Kitchen display',
  md: 'Chromecast',
  ve: '05',
}

describe('cast discovery', () => {
  it('browses the cast mDNS service', () => {
    expect(castDiscoveryModes()).toEqual([{ kind: 'mdns', serviceType: CAST_MDNS_SERVICE }])
    expect(CAST_MDNS_SERVICE).toBe('_googlecast._tcp')
  })

  it('turns two receivers into two candidates', () => {
    const out = classifyCastHits([hit('192.0.2.10', living), hit('192.0.2.11', kitchen, 8010)])
    expect(out).toEqual([
      {
        stableId: `cast:${living.id}`,
        type: DeviceType.MediaPlayer,
        suggestedName: 'Living room TV',
        prefilledConfig: {
          castId: living.id,
          host: '192.0.2.10',
          port: 8009,
          model: 'Chromecast with Google TV',
        },
        model: 'Chromecast with Google TV',
      },
      {
        stableId: `cast:${kitchen.id}`,
        type: DeviceType.MediaPlayer,
        suggestedName: 'Kitchen display',
        prefilledConfig: {
          castId: kitchen.id,
          host: '192.0.2.11',
          port: 8010,
          model: 'Chromecast',
        },
        model: 'Chromecast',
      },
    ])
  })

  it('drops a hit without an id and says which instance', () => {
    const debug = vi.fn()
    const { id: _id, ...noId } = living
    const out = classifyCastHits([hit('192.0.2.10', noId)], {
      debug,
      info: vi.fn(),
    })
    expect(out).toEqual([])
    expect(debug).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(debug.mock.calls[0])).toContain('Chromecast-x')
  })

  it('drops a hit that is not an mDNS answer and logs it', () => {
    const debug = vi.fn()
    const plain: DiscoveryHit = { modeIndex: 0, host: '192.0.2.20', port: 8009 }
    expect(classifyCastHits([plain], { debug, info: vi.fn() })).toEqual([])
    expect(debug).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(debug.mock.calls[0])).toContain('192.0.2.20')
  })

  it('drops a speaker group and logs it', () => {
    const info = vi.fn()
    const group = { id: 'group-1', fn: 'Everywhere', md: 'Google Cast Group' }
    expect(classifyCastHits([hit('192.0.2.12', group)], { debug: vi.fn(), info })).toEqual([])
    expect(info).toHaveBeenCalledTimes(1)
  })

  it('keeps one candidate for an id seen at two hosts, at the newest host', () => {
    const out = classifyCastHits([hit('192.0.2.10', living), hit('192.0.2.99', living)])
    expect(out).toHaveLength(1)
    expect(out[0]?.prefilledConfig['host']).toBe('192.0.2.99')
  })

  it('says whether the receiver has a screen, when it announces it', () => {
    const video = (ca?: string): boolean | undefined =>
      classifyCastHits([hit('192.0.2.10', { ...living, ...(ca === undefined ? {} : { ca }) })])[0]
        ?.playsVideo
    expect(video('4101')).toBe(true)
    expect(video('464901')).toBe(true)
    expect(video('2052')).toBe(false)
    expect(video()).toBeUndefined()
    expect(video('')).toBeUndefined()
    expect(video('many')).toBeUndefined()
  })

  it('stores a null model when none is announced', () => {
    const { md: _md, ...noModel } = kitchen
    expect(classifyCastHits([hit('192.0.2.11', noModel)])[0]?.prefilledConfig['model']).toBeNull()
  })
})
