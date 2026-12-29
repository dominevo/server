/**
 * What the Storage page says of a node's AI models folder: whether new models still arrive, and
 * that an unread disk, or a node nobody could ask, is unknown and never a full or an empty disk.
 */
import type { NodeDirectory, StorageLocation } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { InstanceRow, PanelRow } from '../../instances/instances-model'
import { resolveCapacityBar } from '../location-capacity-bar'
import { modelsFolderFacts, modelsRowsLast } from '../models-location'

const GB = 1024 ** 3

const HUB: StorageLocation = {
  id: 'models:default',
  type: 'models',
  displayName: 'AI models (Hub)',
  namedBySystem: true,
  providerId: 'filesystem-storage',
  config: { basePath: '/data/models', minFreeGb: 5 },
  nodeId: 'hub',
  isSystem: false,
  capacity: { totalBytes: 100 * GB, availableBytes: 40 * GB },
  owned: { bytes: 12 * GB, measuredAtMs: 1 },
  createdAt: 1,
  updatedAt: 1,
}

const directory = (isOnline: boolean): NodeDirectory => ({
  complete: true,
  nodes: [{ id: 'hub', name: 'Main hub', isHub: true, isOnline }],
})

const withFree = (free: number, minFreeGb: number): StorageLocation => ({
  ...HUB,
  config: { ...HUB.config, minFreeGb },
  capacity: { totalBytes: 100 * GB, availableBytes: free * GB },
})

describe('modelsFolderFacts', () => {
  it('takes new models while the disk has more free than the limit', () => {
    expect(modelsFolderFacts(HUB, directory(true))).toEqual({
      state: 'ready',
      path: '/data/models',
      nodeName: 'Main hub',
      heldBytes: 12 * GB,
      freeBytes: 40 * GB,
      limitBytes: 5 * GB,
    })
  })

  it('is short of space below the limit, and at the limit, where no model fits either', () => {
    expect(modelsFolderFacts(withFree(4, 5), directory(true)).state).toBe('short')
    expect(modelsFolderFacts(withFree(5, 5), directory(true)).state).toBe('short')
    expect(modelsFolderFacts(withFree(5.1, 5), directory(true)).state).toBe('ready')
  })

  it('an unread disk is unknown: no figure, no zero, no shortage', () => {
    const unread = modelsFolderFacts({ ...HUB, capacity: null, owned: undefined }, directory(true))
    expect(unread).toMatchObject({ state: 'unknown', freeBytes: null, heldBytes: null })
  })

  it('tells an offline node from a node without data', () => {
    const silent = { ...HUB, capacity: null }
    expect(modelsFolderFacts(silent, directory(false)).state).toBe('offline')
    expect(modelsFolderFacts(silent, directory(true)).state).toBe('unknown')
  })

  it('tells a removed node from one that is offline', () => {
    const removed = { ...HUB, mode: 'disabled' as const, enabled: false, capacity: null }
    expect(modelsFolderFacts(removed, { complete: true, nodes: [] }).state).toBe('removed')
    expect(modelsFolderFacts(removed, undefined).state).toBe('removed')
  })

  it('claims offline only from a node list that names the node', () => {
    const silent = { ...HUB, capacity: null }
    expect(modelsFolderFacts(silent, undefined)).toMatchObject({
      state: 'unknown',
      nodeName: 'hub',
    })
    expect(modelsFolderFacts(silent, { complete: false, nodes: [] }).state).toBe('unknown')
  })
})

describe('modelsRowsLast', () => {
  const row = (id: string, kindId: string): InstanceRow => ({
    kind: 'instance',
    key: id,
    addonId: 'storage-orchestrator',
    providerName: 'Storage',
    id,
    name: id,
    configured: true,
    enabled: true,
    status: undefined,
    canTest: false,
    kindId,
  })

  it('keeps the rows of the nodes together, after the rest, in their own order', () => {
    const rows: readonly PanelRow[] = [
      row('models:default', 'models'),
      row('recordings:a', 'recordings'),
      row('models:attic', 'models'),
      row('backups:a', 'backups'),
    ]
    expect(modelsRowsLast(rows).map((r) => r.key)).toEqual([
      'recordings:a',
      'backups:a',
      'models:default',
      'models:attic',
    ])
  })
})

describe('resolveCapacityBar for a models folder', () => {
  const bar = (free: number, limit: number) => {
    const out = resolveCapacityBar(
      { totalBytes: 100 * GB, availableBytes: free * GB },
      limit * GB,
      { ownedBytes: 12 * GB, holds: 'models' },
    )
    if (out.kind !== 'known') throw new Error('expected a known bar')
    return out
  }

  it('names the models, not recordings, and shows the whole free space', () => {
    expect(bar(40, 5).legend.map((e) => `${e.label} ${e.value}`)).toEqual([
      'Keep free 5.0 GB',
      'Models 12.0 GB (12%)',
      'Other data 48.0 GB (48%)',
      'Free 40.0 GB (40%)',
    ])
  })

  it('below the limit the free space is still what the disk has, not zero', () => {
    const short = bar(3, 5)
    const free = short.legend.find((e) => e.segment === 'free')
    expect(free).toMatchObject({ value: '3.0 GB (3%)', alarming: true })
  })

  it('never says that something is being deleted', () => {
    expect(bar(3, 5).summary).not.toMatch(/delet/)
  })

  it('a full disk still shows the limit', () => {
    expect(bar(0, 5).legend.some((e) => e.segment === 'reserve')).toBe(true)
  })
})
