import type { DiscoverySubject, IScopedLogger } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { declaresDeviceProvider, type TvProviderCensus, TvProviders } from '../tv-providers.js'

const silent: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
  withTags: () => silent,
}

type Says = () => Promise<readonly DiscoverySubject[]>
const tvs: Says = async () => ['video-player']

function census(
  says: Readonly<Record<string, Says>>,
  installed: () => Promise<readonly string[]> = async () => [],
  disabled: readonly string[] = [],
  planOwner: () => Promise<unknown> = async () => null,
): Promise<TvProviderCensus> {
  return new TvProviders({
    registered: () =>
      Object.keys(says).map((addonId) => ({ addonId, disabled: disabled.includes(addonId) })),
    installed,
    findsOf: async (addonId) => (await says[addonId]?.()) ?? [],
    planOwner,
    logger: silent,
  }).census()
}

afterEach(() => {
  vi.useRealTimers()
})

describe('TvProviders', () => {
  it('sorts the providers by what each says', async () => {
    const broken: Says = async () => {
      throw new Error('no answer')
    }
    expect(await census({ tv: tvs, camera: async () => [], broken })).toEqual({
      ready: ['tv'],
      off: [],
      unanswered: ['broken'],
      complete: true,
    })
  })

  it('one that never answers does not hold up the others', async () => {
    vi.useFakeTimers()
    const asked = census({ tv: tvs, stuck: () => new Promise(() => undefined) })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(await asked).toMatchObject({ ready: ['tv'], unanswered: ['stuck'] })
  })

  it('a provider switched off is off', async () => {
    expect(await census({ tv: tvs }, undefined, ['tv'])).toMatchObject({ ready: [], off: ['tv'] })
  })

  it('only a refusal with another meaning than "off" leaves it ready', async () => {
    const trouble = async (): Promise<never> => {
      throw new Error('the integrations could not be read')
    }
    expect(await census({ tv: tvs }, undefined, [], trouble)).toMatchObject({ ready: ['tv'] })
  })

  it('an installed one that is not running is unanswered, whatever form its id has', async () => {
    const installed = async () => ['addon:tv', 'other']
    expect((await census({ tv: tvs }, installed)).unanswered).toEqual(['other'])
  })

  it('says when the installed ones could not be read', async () => {
    const installed = async (): Promise<never> => {
      throw new Error('down')
    }
    expect(await census({ tv: tvs }, installed)).toMatchObject({ ready: ['tv'], complete: false })
  })

  it('reads a manifest entry in both forms', () => {
    expect(declaresDeviceProvider(['device-provider'])).toBe(true)
    expect(declaresDeviceProvider([{ name: 'device-provider' }])).toBe(true)
    expect(declaresDeviceProvider(['media-player', { name: 'x' }, null])).toBe(false)
  })
})
