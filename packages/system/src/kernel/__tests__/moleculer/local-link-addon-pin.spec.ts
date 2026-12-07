import { describe, expect, it } from 'vitest'
import { createTRPCClient, type TRPCLink } from '@trpc/client'
import { observable } from '@trpc/server/observable'
import { localProviderLink, type LocalProviderResolver } from '../../moleculer/trpc-links.js'

interface ListInstancesProcedure {
  query: (input: { addonId?: string }) => Promise<unknown>
}
interface CollectionClient {
  integrationInstances: {
    listInstances: ListInstancesProcedure
    createInstance: { mutate: (input: object) => Promise<unknown> }
    deleteInstance: { mutate: (input: object) => Promise<unknown> }
    setInstanceEnabled: { mutate: (input: object) => Promise<unknown> }
  }
  addons: { getLogs: ListInstancesProcedure }
}

const OWN_ADDON = 'homeassistant-export'
const OTHER_ADDON = 'provider-homeassistant'

const own = {
  listInstances: async () => ['own-record'],
  getLogs: async () => ['own-logs'],
  createInstance: async () => ['own-raw-create'],
  deleteInstance: async () => ['own-raw-delete'],
  setInstanceEnabled: async () => ['own-raw-switch'],
}

/** A runner that co-hosts its OWN provider of the collection cap. */
const resolver: LocalProviderResolver = {
  localNodeId: 'hub/integrations',
  getByName: (name) => (name === 'integration-instances' || name === 'addons' ? own : null),
  getByAddonId: (name, addonId) =>
    name === 'integration-instances' && addonId === OWN_ADDON ? own : null,
}

/** Terminating link standing in for the parent route. */
const routed: TRPCLink<never> = () => () =>
  observable((observer) => {
    observer.next({ result: { type: 'data', data: ['routed'] } })
    observer.complete()
    return () => {}
  })

function client(): CollectionClient {
  const made: unknown = createTRPCClient<never>({ links: [localProviderLink(resolver), routed] })
  return made as CollectionClient
}

describe('localProviderLink — the addon pin of a collection cap', () => {
  it('routes out a call pinned to ANOTHER addon, never answers with the co-hosted provider', async () => {
    expect(
      await client().integrationInstances.listInstances.query({ addonId: OTHER_ADDON }),
    ).toEqual(['routed'])
  })

  it('answers locally when the pinned addon IS the local one', async () => {
    expect(await client().integrationInstances.listInstances.query({ addonId: OWN_ADDON })).toEqual(
      ['own-record'],
    )
  })

  it('keeps local-first for an unpinned call', async () => {
    expect(await client().integrationInstances.listInstances.query({})).toEqual(['own-record'])
  })

  it('leaves addonId as plain data on a non-collection cap', async () => {
    expect(await client().addons.getLogs.query({ addonId: OTHER_ADDON })).toEqual(['own-logs'])
  })

  // planning#993: the hub half of a create, a delete and a switch (the registry row, the test gate,
  // the device cascade, the seed's caller check) wraps the provider the HUB registered. The
  // co-hosted provider is the raw one: answering from it wrote a record no registry row named
  // ("createInstance needs an id: this provider does not mint one").
  it.each([
    ['createInstance', { name: 'Reolink', seed: { info: {} } }],
    ['deleteInstance', { id: 'int_1' }],
    ['setInstanceEnabled', { id: 'int_1', enabled: false }],
  ] as const)('routes %s to the hub half even when the pinned addon is the local one', async (method, input) => {
    const api = client().integrationInstances[method]
    expect(await api.mutate({ ...input, addonId: OWN_ADDON })).toEqual(['routed'])
    expect(await api.mutate(input)).toEqual(['routed'])
  })
})
