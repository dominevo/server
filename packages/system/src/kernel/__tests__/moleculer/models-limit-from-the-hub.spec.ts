/**
 * Where the limit of the models folder is read from on an agent (planning#1693, D1322).
 *
 * An agent hosts its own `storage`, whose rows are defaults rebuilt in memory at each boot. An addon
 * in the agent's own process reaches THAT one with an unpinned call, not the administrator's rows.
 */
import { createTRPCClient, type TRPCLink } from '@trpc/client'
import { observable } from '@trpc/server/observable'
import { gbToBytes } from '@dominevo/types'
import type { NodePinnedRequestOptions } from '@dominevo/types/addon'
import { createModelRooms } from '@dominevo/types/node'
import { describe, expect, it, vi } from 'vitest'
import { localProviderLink, type LocalProviderResolver } from '../../moleculer/trpc-links.js'

interface Row {
  readonly nodeId: string
  readonly config: { readonly minFreeGb: number }
}
interface StorageClient {
  storage: {
    listLocations: {
      query: (input: { type: string }, options?: NodePinnedRequestOptions) => Promise<Row[]>
    }
  }
}

const ownRow: Row = { nodeId: 'garage', config: { minFreeGb: 5 } }
const hubRow: Row = { nodeId: 'garage', config: { minFreeGb: 40 } }

const agentMain: LocalProviderResolver = {
  localNodeId: 'garage',
  getByName: (name) => (name === 'storage' ? { listLocations: async () => [ownRow] } : null),
}

const hub: TRPCLink<never> = () => () =>
  observable((observer) => {
    observer.next({ result: { type: 'data', data: [hubRow] } })
    observer.complete()
    return () => {}
  })

function client(): StorageClient {
  const made: unknown = createTRPCClient<never>({ links: [localProviderLink(agentMain), hub] })
  return made as StorageClient
}

describe('the storage rows an addon in the agent process reads', () => {
  it('are the agent’s own when the call is not pinned', async () => {
    expect(await client().storage.listLocations.query({ type: 'models' })).toEqual([ownRow])
  })

  it('are the hub’s for the limit of the models folder', async () => {
    const rooms = createModelRooms({
      modelsDir: '/models',
      nodeId: 'garage',
      logger: { warn: vi.fn() },
      locations: (options) => client().storage.listLocations.query({ type: 'models' }, options),
    })
    expect(await rooms.keepFreeBytes()).toBe(gbToBytes(40))
  })
})
