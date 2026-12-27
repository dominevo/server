/**
 * An add-on reads the house through `ctx.api`: the real refusal link of its call chain
 * (`callerRequiredLink`), then the door. Calling the door by hand would prove nothing here.
 */
import { createTRPCUntypedClient, type TRPCLink } from '@trpc/client'
import type { AnyRouter } from '@trpc/server'
import { describe, expect, it, vi } from 'vitest'
import { callerRequiredLink } from '../../../kernel/moleculer/caller-required-link.js'
import { localProviderLink } from '../../../kernel/moleculer/trpc-links.js'
import { openDoor } from './door-world.js'

function addonApi(addonId = 'core-blocks') {
  const world = openDoor()
  const warn = vi.fn()
  const links: Array<TRPCLink<AnyRouter>> = [
    callerRequiredLink({ addonId, logger: () => ({ warn }) }),
    localProviderLink(
      { getByName: (cap: string) => (cap === 'services' ? world.door : null) },
      { callerAddonId: addonId, providerAddonIdForCap: () => null, observer: () => undefined },
    ),
  ]
  return { ...world, warn, client: createTRPCUntypedClient({ links }) }
}

const level = (item: string) => ({ service: 'tides', item, value: 'level' })

describe('services through the call of an add-on', () => {
  it('reads the items of the house and of nobody else', async () => {
    const { client, warn } = addonApi()
    const refs = [level('house-1'), level('anna-1'), level('root-1')]
    expect(await client.query('services.read', { refs })).toMatchObject({
      answers: [{ value: 2 }, { reason: 'not-visible' }, { reason: 'not-visible' }],
    })
    expect(await client.query('services.listItems', { service: 'tides' })).toMatchObject({
      items: [{ id: 'house-1' }],
    })
    const ref = { service: 'tides', item: 'house-1', list: 'next' }
    expect(await client.query('services.readList', { ref })).toMatchObject({ rows: [] })
    expect(await client.query('services.describe', {})).toMatchObject({
      services: [{ id: 'tides' }],
      unavailable: [],
    })
    expect(warn).not.toHaveBeenCalled()
  })

  it('the notification centre alone reads for the owner of a rule, whatever the call claims', async () => {
    const input = { userId: 'anna', refs: [level('anna-1')], callerAddonId: 'pipeline-analytics' }
    const centre = addonApi('pipeline-analytics')
    expect(await centre.client.query('services.readForOwner', input)).toMatchObject({
      answers: [{ value: 2 }],
    })
    for (const addonId of ['core-block-6f1', 'core-blocks', 'some-addon']) {
      const { client, calls } = addonApi(addonId)
      await expect(client.query('services.readForOwner', input)).rejects.toThrow(
        /only the notification centre/,
      )
      expect(calls).toEqual([])
    }
  })

  it('does not ask a source itself, one of its own process included', async () => {
    const listItems = vi.fn()
    const client = createTRPCUntypedClient<AnyRouter>({
      links: [
        callerRequiredLink({ addonId: 'some-addon', logger: () => ({ warn: vi.fn() }) }),
        localProviderLink({
          getByName: (cap: string) => (cap === 'service-source' ? { listItems } : null),
        }),
      ],
    })
    await expect(
      client.query('serviceSource.listItems', { service: 'tides', forUserId: 'anna' }),
    ).rejects.toThrow(/asked by its door/)
    expect(listItems).not.toHaveBeenCalled()
  })

  it('runs nothing', async () => {
    const { client, calls } = addonApi()
    const input = { service: 'tides', item: 'house-1', actionId: 'mark', args: { level: 1 } }
    await expect(client.mutation('services.run', input)).rejects.toThrow(/needs a user session/)
    expect(calls).toEqual([])
  })
})
