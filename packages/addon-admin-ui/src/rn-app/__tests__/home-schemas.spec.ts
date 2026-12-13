import { describe, expect, it } from 'vitest'
import {
  parseNodeDirectory,
  parsePackageUpdates,
  parseServerActionResult,
  parseServerStatus,
  parseStorageLocations,
  parseTopology,
} from '../home/home-schemas.js'
import { RAW_AGENT, RAW_DIRECTORY, RAW_HUB, RAW_LOCATIONS, RAW_STATUS } from './fixtures.js'

describe('the hub answers the Home section reads', () => {
  it('a node directory keeps the hub flag, the online flag and whether the list is complete', () => {
    const directory = parseNodeDirectory(RAW_DIRECTORY)
    expect(directory?.complete).toBe(true)
    expect(directory?.nodes.map((n) => [n.id, n.isHub, n.isOnline])).toEqual([
      ['hub', true, true],
      ['agent-1', false, true],
      ['agent-2', false, false],
    ])
  })
  it('a directory in another shape is refused, never read as an empty list', () => {
    expect(parseNodeDirectory({ nodes: 'nope', complete: true })).toBeNull()
    expect(parseNodeDirectory([])).toBeNull()
    expect(parseNodeDirectory({ complete: true, nodes: [{ id: 'x' }] })).toBeNull()
  })
  it('a topology node carries its version, its load and its runners', () => {
    const nodes = parseTopology([RAW_HUB, RAW_AGENT])
    expect(nodes?.[0]).toMatchObject({
      id: 'hub',
      version: '1.4.0',
      cpuPercent: 31.6,
      memoryPercent: 52.2,
    })
    expect(nodes?.[0]?.processes[0]).toMatchObject({
      name: 'pipeline',
      memoryRssBytes: 256 * 1024 * 1024,
    })
    expect(nodes?.[1]?.processes[0]?.state).toBe('crashed')
  })
  it('a memory reading the node did not take is null, never zero', () => {
    const { memoryPercent: _dropped, ...withoutMemory } = RAW_HUB
    expect(parseTopology([withoutMemory])?.[0]?.memoryPercent).toBeNull()
  })
  it('a server status keeps a staged version and the boot check', () => {
    const status = parseServerStatus({
      ...RAW_STATUS,
      pendingVersion: '1.5.0',
      updateState: 'pending-restart',
    })
    expect(status).toMatchObject({
      runningVersion: '1.4.0',
      pendingVersion: '1.5.0',
      updateState: 'pending-restart',
    })
    expect(status?.runners?.refused).toEqual([{ runnerId: 'ml', reason: 'needs 4 GB free' }])
    expect(parseServerStatus({ runningVersion: '1.4.0' })).toBeNull()
  })
  it('an addon update held back by a requirement is marked blocked', () => {
    const updates = parsePackageUpdates([
      { name: 'a', currentVersion: '1.0.0', latestVersion: '1.1.0' },
      {
        name: 'b',
        currentVersion: '1.0.0',
        latestVersion: '2.0.0',
        blockedBy: [{ kind: 'server' }],
      },
    ])
    expect(updates?.map((u) => u.blocked)).toEqual([false, true])
  })
  it('a location whose capacity was not measured has no capacity, not an empty one', () => {
    const locations = parseStorageLocations(RAW_LOCATIONS)
    expect(locations?.find((l) => l.id === 'd')?.capacity).toBeNull()
    expect(locations?.find((l) => l.id === 'a')?.capacity).toEqual({
      totalBytes: 1_000,
      availableBytes: 500,
    })
  })
  it('an action answer keeps the refusal the hub named', () => {
    const refused = parseServerActionResult({
      accepted: false,
      restarting: false,
      message: 'busy',
      reason: 'update-in-progress',
    })
    expect(refused).toMatchObject({
      accepted: false,
      message: 'busy',
      reason: 'update-in-progress',
    })
    expect(parseServerActionResult('ok')).toBeNull()
  })
})
