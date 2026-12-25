/**
 * What `listInstances` asks the hub: nothing about an integration the cache knows, one bounded read
 * about one it does not. A hub may list the instances to answer that very read, so a listing never
 * waits for a read already running.
 */
import { makeInMemoryRecords } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import {
  buildReolinkInstances,
  EVIDENCE_READ_DEADLINE_MS,
  ReolinkEvidenceCache,
  type ReolinkRegistryEvidence,
  reolinkInstancesProvider,
  reolinkRecordKinds,
} from '../reolink-instances.js'

describe('reolink instances provider: the registry evidence', () => {
  it('listInstances and getInstance ask nothing about a known one, once about an unknown one', async () => {
    const world = makeInMemoryRecords('provider-reolink')
    await world.records.declare(reolinkRecordKinds)
    const evidenceCache = new ReolinkEvidenceCache()
    evidenceCache.set('hub-1', { originStableId: 'reolink-hub-1', info: {} })

    let hubCalls = 0
    let listAgain: (() => Promise<unknown>) | null = null
    const registryEvidenceOf = async (): Promise<ReolinkRegistryEvidence | null> => {
      hubCalls += 1
      // The hub's projectSwitches calls listInstances again: the cycle, bounded here.
      if (hubCalls < 50 && listAgain !== null) await listAgain()
      return null
    }
    const deps = {
      onChanged: async () => {},
      registryEvidenceOf,
      makeHubProbe: () => {
        throw new Error('unused')
      },
    }
    const provider = reolinkInstancesProvider(buildReolinkInstances(world.records, deps), {
      registryEvidenceOf,
      evidenceCache,
    })
    await provider.createInstance({ id: 'hub-1', name: 'hub-1' })
    await provider.createInstance({ id: 'plain', name: 'plain' })
    hubCalls = 0
    listAgain = () => provider.listInstances({})

    const listed = await provider.listInstances({})
    expect(listed.map((i) => [i.id, i.addDevice, i.kindUnread])).toEqual([
      ['hub-1', 'children', undefined],
      // Nothing is known about it yet, and it says so: the hub decides nothing on its kind.
      ['plain', 'scan', true],
    ])
    expect((await provider.getInstance({ id: 'hub-1' }))?.addDevice).toBe('children')
    // `plain` alone, once: the listing inside that read did not ask again.
    expect(hubCalls).toBe(1)
  })

  /** One integration the boot read did not deliver; `answer` is what the registry says when asked. */
  async function coldWorld(answer: () => Promise<ReolinkRegistryEvidence | null>) {
    const world = makeInMemoryRecords('provider-reolink')
    await world.records.declare(reolinkRecordKinds)
    const deps = {
      onChanged: async () => {},
      registryEvidenceOf: vi.fn(answer),
      makeHubProbe: () => {
        throw new Error('unused')
      },
    }
    const provider = reolinkInstancesProvider(buildReolinkInstances(world.records, deps), {
      registryEvidenceOf: deps.registryEvidenceOf,
      evidenceCache: new ReolinkEvidenceCache(),
    })
    await provider.createInstance({ id: 'default', name: 'Reolink' })
    const list = async () => {
      const [row] = await provider.listInstances({})
      return { kind: row?.kind, kindUnread: row?.kindUnread }
    }
    return { list, asked: deps.registryEvidenceOf }
  }

  it('after a failed boot read a later listing reads it, and then asks no more', async () => {
    let up = false
    const { list, asked } = await coldWorld(async () => (up ? { info: {} } : null))
    expect(await list()).toEqual({ kind: 'connection', kindUnread: true })
    up = true
    expect(await list()).toEqual({ kind: 'default', kindUnread: undefined })
    const reads = asked.mock.calls.length
    expect(await list()).toEqual({ kind: 'default', kindUnread: undefined })
    expect(asked).toHaveBeenCalledTimes(reads)
  })

  it('a registry that hangs holds one listing for a bounded time, and the next not at all', async () => {
    const { list, asked } = await coldWorld(() => new Promise(() => {}))
    vi.useFakeTimers()
    try {
      const first = list()
      await vi.advanceTimersByTimeAsync(EVIDENCE_READ_DEADLINE_MS)
      expect(await first).toEqual({ kind: 'connection', kindUnread: true })
      expect(await list()).toEqual({ kind: 'connection', kindUnread: true })
      expect(asked).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
