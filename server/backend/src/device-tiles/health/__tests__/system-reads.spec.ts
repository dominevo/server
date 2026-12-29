/**
 * The three reads of an administrator (planning#1667): refused to anybody else without a single
 * source asked, and a source that fails or hangs costs its own part alone.
 */
import {
  ClusterSummarySchema,
  type NodeDirectory,
  type RecordingFleetState,
  RecordingSummarySchema,
  SYSTEM_WIDGET_ROWS_MAX,
  SystemSummarySchema,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  NODE_CPU_WINDOW_MS,
  NODE_RESOURCES_STALE_MS,
  watchNodeResources,
} from '../node-resources.js'
import {
  battery,
  consumables,
  DAY,
  location,
  NOW,
  offlineFor,
  STANDING,
  world,
  type WorldOptions,
} from './health-world.js'

const GB = 1_000_000_000

const summary = async (options: WorldOptions) => {
  const { provider, caller } = world(options)
  const answer = SystemSummarySchema.parse(await provider.getSystemSummary({ caller }))
  if (answer.status !== 'ok') throw new Error('refused')
  return answer
}
const cluster = async (options: WorldOptions) => {
  const { provider, caller } = world(options)
  const answer = ClusterSummarySchema.parse(await provider.getClusterSummary({ caller }))
  if (answer.status !== 'ok') throw new Error('refused')
  return answer
}
const recordings = async (options: WorldOptions, limit?: number) => {
  const { provider, caller } = world(options)
  const answer = RecordingSummarySchema.parse(
    await provider.getRecordingSummary({ caller, ...(limit === undefined ? {} : { limit }) }),
  )
  if (answer.status !== 'ok') throw new Error('refused')
  return answer
}

const directory: NodeDirectory = {
  complete: true,
  nodes: [
    { id: 'hub', name: 'Hub', isHub: true, isOnline: true },
    { id: 'n2', name: 'Alpha', isHub: false, isOnline: true },
    { id: 'n3', name: 'Zeta', isHub: false, isOnline: false },
  ],
}

describe('who is answered', () => {
  const REFUSED = { status: 'refused', reason: 'not-admin' }

  it('refuses a person who is not an administrator now, and asks no source', async () => {
    const { provider, caller, asked } = world({ sees: [1], directory })
    expect(await provider.getSystemSummary({ caller })).toEqual(REFUSED)
    expect(await provider.getClusterSummary({ caller })).toEqual(REFUSED)
    expect(await provider.getRecordingSummary({ caller })).toEqual(REFUSED)
    expect(asked).toEqual([])
  })

  it('refuses the link of a shared view, whoever made it', async () => {
    const { provider, caller, asked } = world({ directory })
    const link = { ...caller, shareView: true } as const
    expect(await provider.getSystemSummary({ caller: link })).toEqual(REFUSED)
    expect(await provider.getClusterSummary({ caller: link })).toEqual(REFUSED)
    expect(await provider.getRecordingSummary({ caller: link })).toEqual(REFUSED)
    expect(asked).toEqual([])
  })
})

describe('somebody who stops being an administrator', () => {
  const REFUSED = { status: 'refused', reason: 'not-admin' }

  it('is refused at the next call, with every number still held', async () => {
    const { provider, caller, demote, asked } = world({ directory })
    expect(await provider.getSystemSummary({ caller })).toMatchObject({ status: 'ok' })
    expect(await provider.getClusterSummary({ caller })).toMatchObject({ status: 'ok' })
    expect(await provider.getRecordingSummary({ caller })).toMatchObject({ status: 'ok' })
    demote()
    asked.length = 0
    expect(await provider.getSystemSummary({ caller })).toEqual(REFUSED)
    expect(await provider.getClusterSummary({ caller })).toEqual(REFUSED)
    expect(await provider.getRecordingSummary({ caller })).toEqual(REFUSED)
    expect(asked).toEqual([])
  })

  it('is refused when it happens while the sources are read', async () => {
    const one = world({ directory, duringRead: () => one.demote() })
    expect(await one.provider.getClusterSummary({ caller: one.caller })).toEqual(REFUSED)
  })
})

describe('the system at a glance', () => {
  const low = location('fast', 'recordings', {
    capacity: { totalBytes: 1_000 * GB, availableBytes: 90 * GB, volumeId: 'hub:1' },
    pressure: { band: 'low', floorPercent: 12 },
  })

  it('says a number with the worst names, or fine', async () => {
    const answer = await summary({
      devices: [
        ...[9, 3, 7, 5].map((level, i) => ({
          id: i + 1,
          name: `B${String(level)}`,
          slices: battery(level),
        })),
        { id: 9, name: 'Plug', slices: offlineFor(DAY) },
        { id: 10, name: 'Put away', disabled: true, slices: offlineFor(DAY) },
        { id: 11, name: 'Vacuum', slices: consumables({ key: 'filter', level: 2 }) },
      ],
      directory,
      locations: [low],
      standing: {
        ...STANDING,
        nodesDown: [{ nodeId: 'n3', since: 5 }],
        updates: [
          { name: 'Cameras', nodeId: 'hub', version: '1.2', failed: false, since: 1 },
          { name: 'Cameras', nodeId: 'n2', version: '1.2', failed: false, since: 1 },
          { name: 'Server', nodeId: 'hub', version: '2.0', failed: true, since: 2 },
        ],
      },
    })
    expect(answer.batteries).toMatchObject({ state: 'attention', count: 4, unread: 0 })
    expect(answer.batteries.worst.map(({ name }) => name)).toEqual(['B3', 'B5', 'B7'])
    expect(answer.consumables.worst).toMatchObject([
      { name: 'Vacuum', item: { key: 'filter', name: 'filter' }, word: 'low' },
    ])
    expect(answer.offline).toMatchObject({
      count: 1,
      worst: [{ name: 'Plug', item: null, word: 'offline', since: NOW - DAY }],
    })
    expect(answer.nodesDown).toMatchObject({
      count: 1,
      worst: [{ name: 'Zeta', word: 'offline', since: 5 }],
    })
    // One package waiting on two nodes is one update.
    expect(answer.updates.count).toBe(2)
    expect(answer.updates.worst.map(({ name, version, word }) => [name, version, word])).toEqual([
      ['Server', '2.0', 'failed'],
      ['Cameras', '1.2', 'waiting'],
    ])
    expect(answer.storage).toMatchObject({
      state: 'attention',
      count: 1,
      class: 'recordings',
      usedPercent: 91,
      freeBytes: 90 * GB,
      worst: [{ name: 'Recordings', word: 'low', level: { value: 91, unit: '%' } }],
    })
  })

  it('says fine where nothing is wrong', async () => {
    const { consumables: part } = await summary({ devices: [{ id: 1, slices: battery(3) }] })
    expect(part).toEqual({ state: 'fine', count: 0, unread: 0, worst: [] })
  })

  it('is no all-clear when nothing of a part was told, after a restart for one', async () => {
    const placeholder = { online: true, lastChangedAt: 1, unknown: true }
    const assumed = { online: true, lastChangedAt: 1, presumed: true }
    const answer = await summary({
      devices: [
        { id: 1, slices: { battery: null, consumables: null, 'device-status': placeholder } },
        { id: 2, slices: { 'device-status': assumed } },
      ],
      locations: [location('nas', 'recordings')],
    })
    const open = (unread: number) => ({ state: 'unknown', count: null, unread, worst: [] })
    expect(answer.batteries).toEqual(open(1))
    expect(answer.consumables).toEqual(open(1))
    expect(answer.offline).toEqual(open(2))
    expect(answer.storage).toMatchObject(open(1))
  })

  it('is fine with a part of it read and nothing wrong there, the rest in unread', async () => {
    const answer = await summary({
      devices: [
        { id: 1, slices: { ...battery(80), ...consumables({ key: 'filter', level: 80 }) } },
        { id: 2, slices: { battery: null, consumables: null } },
      ],
      locations: [
        { ...low, pressure: { band: 'ok', floorPercent: 5 } },
        location('nas', 'recordings'),
      ],
    })
    const partly = { state: 'fine', count: 0, unread: 1 }
    const { batteries, consumables: items, offline, storage } = answer
    for (const part of [batteries, items, offline, storage]) expect(part).toMatchObject(partly)
  })

  it('is attention with one thing wrong, however much was not read', async () => {
    const { batteries } = await summary({
      devices: [
        { id: 1, slices: battery(3) },
        { id: 2, slices: { battery: null } },
      ],
    })
    expect(batteries).toMatchObject({ state: 'attention', count: 1, unread: 1 })
  })

  it('leaves a full disk to the band the notifications hold, and still says how full', async () => {
    const calm = { ...low, pressure: { band: 'ok' as const, floorPercent: 5 } }
    const { storage } = await summary({ locations: [calm] })
    expect(storage).toMatchObject({ state: 'fine', count: 0, usedPercent: 91, worst: [] })
  })

  it('leaves the models folders out: one of a node that is off is not a disk nobody read', async () => {
    const calm = { ...low, pressure: { band: 'ok' as const, floorPercent: 5 } }
    const models = location('models:agent', 'models', { capacity: null })
    const { storage } = await summary({ locations: [calm, models] })
    expect(storage).toMatchObject({ state: 'fine', count: 0, unread: 0 })
  })

  it('counts one disk once, however many locations share it', async () => {
    const other = { ...low, id: 'low', type: 'recordingsLow' }
    const { storage } = await summary({ locations: [low, other] })
    expect(storage.count).toBe(1)
  })

  it.each(['throws', 'hangs'] as const)('a source that %s costs its own part', async (broken) => {
    const devices = [{ id: 1, slices: battery(3) }]
    const noNodes = await summary({ devices, directory: broken, locations: [low] })
    expect(noNodes.nodesDown).toEqual({ state: 'unknown', count: null, unread: null, worst: [] })
    expect([noNodes.batteries.count, noNodes.storage.count]).toEqual([1, 1])

    const noDisk = await summary({ devices, directory, locations: broken })
    expect(noDisk.storage).toMatchObject({ state: 'unknown', count: null, usedPercent: null })
    expect(noDisk.nodesDown.count).toBe(1)

    const noLedger = await summary({ devices, directory, standing: broken })
    expect([noLedger.updates.state, noLedger.batteries.state]).toEqual(['unknown', 'unknown'])
    expect(noLedger.nodesDown.worst).toMatchObject([{ name: 'Zeta', since: null }])
  })

  it('says how many nodes are missing is not known when the history was not read', async () => {
    const { nodesDown } = await summary({ directory: { ...directory, complete: false } })
    expect(nodesDown).toMatchObject({ state: 'attention', count: 1, unread: null })
    // The nodes missing from the list are the ones that are down: those that are up clear nobody.
    const up = directory.nodes.filter(({ isOnline }) => isOnline)
    const open = await summary({ directory: { nodes: up, complete: false } })
    expect(open.nodesDown).toEqual({ state: 'unknown', count: null, unread: null, worst: [] })
    const whole = await summary({ directory: { nodes: up, complete: true } })
    expect(whole.nodesDown).toMatchObject({ state: 'fine', count: 0, unread: 0 })
  })

  it('calls a disk that was not measured unread, never empty or full', async () => {
    const { storage } = await summary({ locations: [low, location('nas', 'recordings')] })
    expect([storage.count, storage.unread]).toEqual([1, 1])
    const none = await summary({ locations: [location('nas', 'recordings')] })
    expect(none.storage).toMatchObject({ state: 'unknown', usedPercent: null, freeBytes: null })
  })

  it('gives the recordings the very number the summary gives', async () => {
    const locations = [low, location('events', 'eventMedia', { capacity: low.capacity })]
    const { storage } = await summary({ locations })
    const answer = await recordings({ locations })
    if (answer.storage.state !== 'read') throw new Error('unread')
    const { class: id, usedPercent, freeBytes } = answer.storage
    expect([id, usedPercent, freeBytes]).toEqual([
      storage.class,
      storage.usedPercent,
      storage.freeBytes,
    ])
    expect(answer.storage.classes.map((one) => [one.class, one.state, one.usedPercent])).toEqual([
      ['recordings', 'attention', 91],
      ['eventMedia', 'fine', 91],
    ])
  })
})

describe('the cluster', () => {
  const load = (attachedCameras: number, avgInferenceFps: number) => ({
    attachedCameras,
    avgInferenceFps,
  })
  const figuresOf = (nodeId: string) => ({
    cpuPercent: nodeId === 'n2' ? null : 33.6,
    memoryPercent: 61.2,
    celsius: nodeId === 'n3' ? 99 : nodeId === 'hub' ? 61.4 : 40,
  })

  it('lists the node that is down first, without the figures of when it was on', async () => {
    const answer = await cluster({
      directory,
      figuresOf,
      standing: { ...STANDING, nodesDown: [{ nodeId: 'n3', since: 12 }] },
      // A node that is off is not counted, whatever is still registered of it.
      loads: { hub: load(3, 9.26), n2: load(2, 4.5), n3: load(8, 100) },
      devices: [{ id: 1, isCamera: true }, { id: 2, isCamera: true, disabled: true }, { id: 3 }],
    })
    if (answer.nodes.state !== 'read') throw new Error('unread')
    expect([answer.nodes.online, answer.nodes.total]).toEqual([2, 3])
    expect(answer.nodes.rows).toEqual([
      expect.objectContaining({
        nodeId: 'n3',
        online: false,
        downSince: 12,
        cpuPercent: null,
        memoryPercent: null,
      }),
      expect.objectContaining({ nodeId: 'hub', cpuPercent: 34, memoryPercent: 61 }),
      expect.objectContaining({ nodeId: 'n2', cpuPercent: null, memoryPercent: 61 }),
    ])
    // The rate of a node is already of all its cameras: it is added, never multiplied.
    expect(answer.analysis).toEqual({
      framesPerSecond: 13.8,
      camerasAnalysed: 5,
      camerasTotal: 1,
      unread: 0,
    })
    expect(answer.hottest).toEqual({ celsius: 61, nodeName: 'Hub' })
  })

  it('says null, not 0, for an analysis nobody told of', async () => {
    for (const loads of [{ hub: 'throws' }, { hub: 'hangs' }, { hub: { odd: 1 } }, {}] as const) {
      const answer = await cluster({ directory, loads })
      expect(answer.analysis.framesPerSecond).toBeNull()
      expect(answer.analysis.camerasAnalysed).toBeNull()
      expect(answer.nodes.state).toBe('read')
      expect(answer.hottest).toBeNull()
    }
  })

  it('a node whose analysis hangs or fails is a gap of its own, and is counted', async () => {
    for (const broken of ['hangs', 'throws'] as const) {
      const { analysis } = await cluster({ directory, loads: { hub: load(3, 9), n2: broken } })
      expect(analysis).toMatchObject({ framesPerSecond: 9, camerasAnalysed: 3, unread: 1 })
    }
  })

  it('judges the processor and the memory of each node on the hub', async () => {
    const at = async (cpuPercent: number | null, memoryPercent: number | null) => {
      const { nodes } = await cluster({
        directory,
        figuresOf: () => ({ cpuPercent, memoryPercent, celsius: null }),
      })
      if (nodes.state !== 'read') throw new Error('unread')
      return nodes.rows.map(({ cpuState, memoryState }) => [cpuState, memoryState])
    }
    const off = ['unknown', 'unknown']
    expect(await at(90, 84)).toEqual([off, ['attention', 'fine'], ['attention', 'fine']])
    expect(await at(89, 85)).toEqual([off, ['fine', 'attention'], ['fine', 'attention']])
    expect(await at(null, null)).toEqual([off, off, off])
  })

  it('takes the processor as the mean of its window, each figure as long as it held', () => {
    let now = NOW
    let tell: (cpu: number) => void = () => undefined
    const nodes = watchNodeResources(
      {
        subscribe: (_filter, handler) => {
          tell = (total) =>
            handler({
              data: {
                nodeId: 'hub',
                snapshot: { cpu: { total }, memory: { percent: 1 }, cpuTemperature: null },
              },
            })
          return () => undefined
        },
      },
      () => now,
    )
    tell(20)
    now += 60_000
    tell(100)
    now += 20_000
    // A minute at 20 and 20 seconds at 100: a burst is not a busy node.
    expect(nodes.of('hub').cpuPercent).toBe(40)
    for (let i = 0; i < NODE_CPU_WINDOW_MS / 60_000; i += 1) {
      tell(100)
      now += 60_000
    }
    expect(nodes.of('hub').cpuPercent).toBe(100)
  })

  it('forgets a figure a node stopped repeating', () => {
    let now = NOW
    let tell: (event: { readonly data: Readonly<Record<string, unknown>> }) => void = () =>
      undefined
    const nodes = watchNodeResources(
      {
        subscribe: (_filter, handler) => {
          tell = handler
          return () => undefined
        },
      },
      () => now,
    )
    const snapshot = { cpu: { total: 12 }, memory: { percent: null }, cpuTemperature: null }
    tell({ data: { nodeId: 'hub', snapshot } })
    expect(nodes.of('hub')).toEqual({ cpuPercent: 12, memoryPercent: null, celsius: null })
    now += NODE_RESOURCES_STALE_MS + 1
    expect(nodes.of('hub').cpuPercent).toBeNull()
  })
})

describe('the recordings', () => {
  const cameras = ['Yard', 'Gate', 'Door', 'Hall', 'Shed'].map((name, i) => ({
    id: i + 1,
    name,
    isCamera: true,
  }))
  const camera = (
    deviceId: number,
    state: RecordingFleetState['cameras'][number]['state'],
    stoppedSince: number | null = null,
    oldestMs: number | null = NOW - 14 * DAY,
  ) => ({ deviceId, state, stoppedSince, oldestMs })
  const fleet: RecordingFleetState = {
    archiveComplete: true,
    lastDayBytes: 100 * GB,
    cameras: [
      camera(1, 'recording'),
      camera(2, 'stopped', NOW - DAY),
      camera(3, 'stopped', NOW - 2 * DAY),
      camera(4, 'waiting', null, null),
      camera(5, 'unread'),
      camera(99, 'recording'),
    ],
  }
  const disk = (id: string, type: string, volumeId: string, used: number) =>
    location(id, type, {
      capacity: { totalBytes: 2_000 * GB, availableBytes: 500 * GB, volumeId },
      owned: { bytes: used, measuredAtMs: 1 },
      pressure: { band: 'ok', floorPercent: 10 },
    })

  it('puts the stopped ones first, the longest first, and counts each state', async () => {
    const answer = await recordings({ devices: cameras, recordings: fleet })
    if (answer.cameras.state !== 'read') throw new Error('unread')
    const { rows, ...counts } = answer.cameras
    expect(rows.map(({ name, daysKept }) => [name, daysKept])).toEqual([
      ['Door', 14],
      ['Gate', 14],
      ['Shed', 14],
      ['Hall', 0],
      ['Yard', 14],
    ])
    expect(counts).toEqual({
      state: 'read',
      total: 5,
      recording: 1,
      stopped: 2,
      waiting: 1,
      unread: 1,
    })
  })

  it('makes up no days for an archive that is not whole', async () => {
    const answer = await recordings({
      devices: cameras,
      recordings: { ...fleet, archiveComplete: false },
    })
    if (answer.cameras.state !== 'read') throw new Error('unread')
    expect(answer.cameras.rows.map(({ daysKept }) => daysKept)).toEqual(Array(5).fill(null))
  })

  it('counts a shared disk once, and estimates the days from what may be written', async () => {
    const answer = await recordings({
      devices: cameras,
      recordings: fleet,
      locations: [
        disk('a', 'recordings', 'hub:1', 900 * GB),
        disk('b', 'recordingsLow', 'hub:1', 100 * GB),
        disk('c', 'eventMedia', 'hub:2', 5 * GB),
      ],
    })
    if (answer.storage.state !== 'read') throw new Error('unread')
    expect(answer.storage.classes.map((one) => [one.class, one.name, one.heldBytes])).toEqual([
      ['recordings', 'Recordings', 900 * GB],
      ['recordingsLow', 'recordingsLow', 100 * GB],
      ['eventMedia', 'eventMedia', 5 * GB],
    ])
    expect([answer.storage.usedPercent, answer.storage.freeBytes]).toEqual([75, 500 * GB])
    // 1000 GB held and 500 free, 200 of which the eviction keeps: 1300 at 100 a day.
    expect(answer.storage.estimatedDays).toBe(13)
  })

  it('says null for the space when one disk or one measure is missing', async () => {
    const one = disk('a', 'recordings', 'hub:1', 900 * GB)
    const blind = await recordings({ locations: [one, location('nas', 'recordings')] })
    if (blind.storage.state !== 'read') throw new Error('unread')
    expect(blind.storage).toMatchObject({ usedPercent: null, freeBytes: null, estimatedDays: null })
    expect(blind.storage.classes[0]).toMatchObject({
      state: 'fine',
      usedBytes: null,
      freeBytes: null,
      unread: 1,
    })
  })

  it.each(['throws', 'hangs'] as const)('a source that %s costs its own part', async (broken) => {
    const noRecorder = await recordings({
      devices: cameras,
      recordings: broken,
      locations: [disk('a', 'recordings', 'hub:1', GB)],
    })
    expect(noRecorder.cameras).toEqual({ state: 'unread' })
    expect(noRecorder.storage).toMatchObject({
      state: 'read',
      usedPercent: 75,
      estimatedDays: null,
    })
    const noDisk = await recordings({
      devices: cameras,
      recordings: fleet,
      locations: broken,
    })
    expect(noDisk.storage).toEqual({ state: 'unread' })
    expect(noDisk.cameras).toMatchObject({ state: 'read', total: 5 })
  })

  it('cuts the rows, keeps the true total and stays small at its worst', async () => {
    const devices = Array.from({ length: 300 }, (_, i) => ({
      id: i,
      name: 'à'.repeat(500),
      isCamera: true,
    }))
    const all = { ...fleet, cameras: devices.map(({ id }) => camera(id, 'stopped', NOW - DAY)) }
    const answer = await recordings({ devices, recordings: all })
    if (answer.cameras.state !== 'read') throw new Error('unread')
    expect([answer.cameras.total, answer.cameras.rows.length]).toEqual([
      300,
      SYSTEM_WIDGET_ROWS_MAX,
    ])
    expect(Buffer.byteLength(JSON.stringify(answer))).toBeLessThan(60_000)
    const few = await recordings({ devices, recordings: all }, 4)
    expect(few.cameras).toMatchObject({ total: 300, stopped: 300 })
  })
})

describe('the load a widget puts on the hub', () => {
  it('asks each source once for many who ask at the same time', async () => {
    const { provider, caller, asked } = world({ directory, loads: { hub: 'throws', n2: 'throws' } })
    await Promise.all(Array.from({ length: 10 }, () => provider.getSystemSummary({ caller })))
    await provider.getClusterSummary({ caller })
    expect(asked.toSorted()).toEqual(['load hub', 'load n2', 'nodes', 'standing', 'storage'])
  })
})
