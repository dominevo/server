/**
 * The rows of a per-node storage type (planning#1693, D1322): one per node, made by the system from
 * what the node reports, with only the free space limit in the administrator's hands.
 */
import type { IScopedLogger, StorageLocation, StorageLocationDeclaration } from '@dominevo/types'
import { DEFAULT_MODELS_KEEP_FREE_GB } from '@dominevo/types/node'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildStorageLocationRegistry } from '../../../kernel/storage-location-registry.js'
import { bodyToPersistedLocation, type ILocationStore, locationToBody } from '../location-store.js'
import { type NodeFolderReport, PerNodeLocations, type StorageNode } from '../per-node-locations.js'
import { StorageOrchestratorService } from '../storage-orchestrator.service.js'

const MODELS: StorageLocationDeclaration = {
  id: 'models',
  displayName: 'AI models',
  cardinality: 'single',
  access: 'local-path',
  perNode: true,
  whenFull: 'refuse-writes',
}
const RECORDINGS: StorageLocationDeclaration = {
  id: 'recordings',
  displayName: 'Recordings',
  cardinality: 'multi',
}

const lines = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }
const logger: IScopedLogger = { ...lines, child: () => logger, withTags: () => logger }

function memoryStore(rows: readonly StorageLocation[]): ILocationStore & {
  readonly rows: Map<string, StorageLocation>
} {
  const held = new Map(rows.map((row) => [row.id, row]))
  return {
    rows: held,
    loadAll: async () => [...held.values()],
    upsert: async (loc) => void held.set(loc.id, loc),
    delete: async (id) => void held.delete(id),
    loadSeededTypes: async () => [],
    markTypeSeeded: async () => {},
  }
}

const row = (patch: Partial<StorageLocation> & Pick<StorageLocation, 'id' | 'type'>) => ({
  displayName: patch.id,
  providerId: 'filesystem-storage',
  config: { basePath: `/data/${patch.type}` },
  isSystem: false,
  enabled: true,
  createdAt: 1,
  updatedAt: 1,
  ...patch,
})

const report = (path: string, patch: Partial<NodeFolderReport> = {}): NodeFolderReport => ({
  path,
  totalBytes: 1000,
  freeBytes: 400,
  volumeId: null,
  heldBytes: 30,
  ...patch,
})

let online: string[] = []
let names: ReadonlyMap<string, string> = new Map()
let answers: Map<string, NodeFolderReport | null> = new Map()
let nowMs = 0

async function world(rows: readonly StorageLocation[]) {
  const store = memoryStore(rows)
  const service = new StorageOrchestratorService(logger, () => [], store)
  await service.initialize()
  service.setRegistry(buildStorageLocationRegistry([[MODELS, RECORDINGS]]))
  service.setNodeLocalResolver(() => true)
  service.seedDefaults({
    providerId: 'filesystem-storage',
    basePath: '/data',
    declarations: service.listDeclarations(),
  })
  const changed: string[] = []
  const read = vi.fn(async (nodeId: string) => answers.get(nodeId) ?? null)
  const nodes = vi.fn(
    async (): Promise<readonly StorageNode[] | null> =>
      online.map((id) => ({ id, name: names.get(id) ?? null })),
  )
  const folders = new PerNodeLocations({
    type: 'models',
    service,
    nodes,
    read,
    logger,
    now: () => nowMs,
    onChanged: (location) => changed.push(location.id),
  })
  const models = () => service.listLocations({ type: 'models' })
  return { store, service, nodes: folders, nodeList: nodes, changed, read, models }
}

const byNode = (rows: readonly StorageLocation[], nodeId: string) =>
  rows.find((candidate) => candidate.nodeId === nodeId)

beforeEach(() => {
  nowMs = 1_000_000
  online = ['hub', 'Living Room_1']
  names = new Map([
    ['hub', 'Main'],
    ['Living Room_1', 'Living room'],
  ])
  answers = new Map([
    ['hub', report('/data/models')],
    ['Living Room_1', report('/srv/models')],
  ])
})
afterEach(() => vi.clearAllMocks())

describe('rows of the nodes', () => {
  it('reach an install that has rows and no seed memory, each with the path of its node', async () => {
    const { nodes, models, store, changed } = await world([
      row({ id: 'recordings:default', type: 'recordings', nodeId: 'hub' }),
    ])
    expect(models()).toEqual([])
    await nodes.pass()
    expect(byNode(models(), 'hub')).toMatchObject({
      id: 'models:default',
      mode: 'active',
      config: { basePath: '/data/models', minFreeGb: DEFAULT_MODELS_KEEP_FREE_GB },
    })
    expect(byNode(models(), 'Living Room_1')).toMatchObject({
      id: 'models:living-room-1',
      config: { basePath: '/srv/models', minFreeGb: DEFAULT_MODELS_KEEP_FREE_GB },
    })
    expect(store.rows.get('models:living-room-1')?.nodeId).toBe('Living Room_1')
    expect(changed).toEqual(['models:default', 'models:living-room-1'])
  })

  it('are not seeded from the declaration, which knows no path', async () => {
    const { models } = await world([])
    expect(models()).toEqual([])
  })

  it('keep the edited limit on a second pass, follow a new path, and write nothing otherwise', async () => {
    const { nodes, service, models, changed } = await world([])
    await nodes.pass()
    const hub = byNode(models(), 'hub')
    if (hub === undefined) throw new Error('no hub row')
    service.upsertLocation({ ...hub, config: { ...hub.config, minFreeGb: 42 } })
    changed.length = 0
    nowMs += 3_600_000
    await nodes.pass()
    expect(changed).toEqual([])
    answers.set('hub', report('/other/models'))
    nowMs += 3_600_000
    await nodes.pass()
    expect(byNode(models(), 'hub')?.config).toEqual({ basePath: '/other/models', minFreeGb: 42 })
    expect(changed).toEqual(['models:default'])
  })

  it('stay when their node is offline, with its figures unknown', async () => {
    const { nodes, models } = await world([])
    await nodes.pass()
    expect(nodes.capacityOf('Living Room_1')).toEqual({ totalBytes: 1000, availableBytes: 400 })
    expect(nodes.ownedOf('Living Room_1')?.bytes).toBe(30)
    online = ['hub']
    nodes.nodeOffline('Living Room_1')
    await nodes.pass()
    expect(byNode(models(), 'Living Room_1')).toMatchObject({ mode: 'active' })
    expect(nodes.capacityOf('Living Room_1')).toBeNull()
    expect(nodes.ownedOf('Living Room_1')).toBeUndefined()
  })

  it('do not exist for a node that never answered, and one failure stops no other node', async () => {
    const { nodes, models, read } = await world([])
    read.mockImplementation(async (nodeId) => {
      if (nodeId === 'hub') throw new Error('not mounted yet')
      return report('/srv/models')
    })
    await nodes.pass()
    expect(models().map((location) => location.nodeId)).toEqual(['Living Room_1'])
  })

  it('take a legacy row of the hub without a node, and drop what the type does not carry', async () => {
    const { nodes, models } = await world([
      row({
        id: 'models:default',
        type: 'models',
        config: { basePath: '/old/models', maxUsedGb: 10, minFreePercent: 10 },
      }),
    ])
    await nodes.pass()
    expect(models()).toHaveLength(2)
    expect(byNode(models(), 'hub')).toMatchObject({
      id: 'models:default',
      config: { basePath: '/data/models', minFreeGb: DEFAULT_MODELS_KEEP_FREE_GB },
    })
  })

  it('never share an id: a node called default, and two names with one slug', async () => {
    online = ['default', 'a.b', 'a-b']
    answers = new Map(online.map((nodeId) => [nodeId, report(`/${nodeId}`)]))
    const { nodes, models } = await world([])
    await nodes.pass()
    expect(models().map((location) => [location.nodeId, location.id])).toEqual([
      ['default', 'models:default-2'],
      ['a.b', 'models:a-b'],
      ['a-b', 'models:a-b-2'],
    ])
  })

  it('come back to work when a node that was removed answers again', async () => {
    const { nodes, service, models } = await world([])
    await nodes.pass()
    await service.disableLocationOfForgottenNode('models:living-room-1')
    nowMs += 3_600_000
    await nodes.pass()
    expect(byNode(models(), 'Living Room_1')?.mode).toBe('active')
  })

  it.each([
    ['its offline event came', true],
    ['its offline event was lost', false],
  ])('do not come back for a node removed during a slow read: %s', async (_name, announced) => {
    const { nodes, service, read, models } = await world([])
    await nodes.pass()
    let answer: (value: NodeFolderReport) => void = () => {}
    read.mockImplementation(async (nodeId) =>
      nodeId === 'hub'
        ? new Promise<NodeFolderReport>((resolve) => {
            answer = resolve
          })
        : report('/srv/models'),
    )
    const pass = nodes.pass()
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(4))
    // Its own answer is in; the hub's is not. The node is removed now.
    await new Promise((resolve) => setImmediate(resolve))
    if (announced) nodes.nodeOffline('Living Room_1')
    else online = ['hub']
    await service.disableLocationOfForgottenNode('models:living-room-1')
    answer(report('/data/models'))
    await pass
    expect(byNode(models(), 'Living Room_1')?.mode).toBe('disabled')
    await service.deleteLocation('models:living-room-1')
    expect(models()).toHaveLength(1)
  })

  it('keep a limit edited while a pass is writing the row', async () => {
    const { nodes, service, store, models } = await world([])
    await nodes.pass()
    answers.set('hub', report('/other/models'))
    const save = store.upsert
    let edited = false
    store.upsert = async (location) => {
      await save(location)
      if (edited) return
      edited = true
      const current = service.getLocationById('models:default')
      if (current === undefined) throw new Error('no hub row')
      service.upsertLocation({ ...current, config: { ...current.config, minFreeGb: 42 } })
    }
    await nodes.pass()
    const expected = { basePath: '/other/models', minFreeGb: 42 }
    expect(byNode(models(), 'hub')?.config).toEqual(expected)
    expect(store.rows.get('models:default')?.config).toEqual(expected)
  })

  it('carry the name of their node, and keep one an administrator gave', async () => {
    const { nodes, service, models } = await world([
      row({ id: 'models:default', type: 'models', nodeId: 'hub', displayName: 'AI models' }),
    ])
    names = new Map()
    await nodes.pass()
    // No name is known yet: the id stands for it in a new row, and an old row keeps what it has.
    expect(models().map((location) => location.displayName)).toEqual([
      'AI models',
      'AI models (Living Room_1)',
    ])
    names = new Map([
      ['hub', 'Main'],
      ['Living Room_1', 'Living room'],
    ])
    await nodes.pass()
    expect(models().map((location) => location.displayName)).toEqual([
      'AI models (Main)',
      'AI models (Living room)',
    ])
    const hub = byNode(models(), 'hub')
    if (hub === undefined) throw new Error('no hub row')
    service.upsertLocation({ ...hub, displayName: 'Mine' })
    await nodes.pass()
    expect(byNode(models(), 'hub')?.displayName).toBe('Mine')
  })

  it('follow a node that is renamed, until a person renames the row', async () => {
    const { nodes, service, store, models } = await world([])
    await nodes.pass()
    const nameOf = () => byNode(models(), 'hub')?.displayName
    const save = (patch: Partial<StorageLocation>) => {
      const hub = byNode(models(), 'hub')
      if (hub === undefined) throw new Error('no hub row')
      const { namedBySystem: _notSent, ...sent } = hub
      service.upsertLocation({ ...sent, ...patch })
    }
    // A saved limit is not a rename.
    save({ config: { basePath: '/data/models', minFreeGb: 42 } })
    names = new Map([['hub', 'Cellar']])
    await nodes.pass()
    expect(nameOf()).toBe('AI models (Cellar)')
    // The name is not known for a moment: the row keeps the one it has.
    names = new Map()
    await nodes.pass()
    expect(nameOf()).toBe('AI models (Cellar)')
    // A person may choose a name that looks like one of the system's.
    save({ displayName: 'AI models (hub)' })
    names = new Map([['hub', 'Attic']])
    await nodes.pass()
    expect(nameOf()).toBe('AI models (hub)')
    // The fact is stored with the row, so it holds after a restart.
    const saved = store.rows.get('models:default')
    if (saved === undefined) throw new Error('not stored')
    expect(bodyToPersistedLocation(saved.id, locationToBody(saved))?.namedBySystem).toBe(false)
  })

  it('are written when the node list cannot be read a second time: unknown is not gone', async () => {
    const { nodes, nodeList, models } = await world([])
    const list = await nodeList()
    nodeList.mockResolvedValueOnce(list).mockResolvedValue(null)
    lines.debug.mockClear()
    await nodes.pass()
    expect(models().map((location) => location.nodeId)).toEqual(['hub', 'Living Room_1'])
    expect(lines.debug).not.toHaveBeenCalled()
  })

  it('are kept for the hub alone while the node list cannot be read', async () => {
    const { nodes, nodeList, models } = await world([])
    nodeList.mockResolvedValue(null)
    await nodes.pass()
    expect(models().map((location) => location.nodeId)).toEqual(['hub'])
  })

  it('are read at most once per freshness window by a page', async () => {
    const { nodes, read } = await world([])
    await nodes.pass()
    read.mockClear()
    nodes.serveAndRevalidate()
    await nodes.settled()
    expect(read).not.toHaveBeenCalled()
    nowMs += 61_000
    nodes.serveAndRevalidate()
    nodes.serveAndRevalidate()
    await nodes.settled()
    expect(read).toHaveBeenCalledTimes(2)
  })
})

describe('what an administrator may change', () => {
  async function withRows() {
    const made = await world([
      row({ id: 'recordings:default', type: 'recordings', nodeId: 'hub' }),
      row({
        id: 'recordings:two',
        type: 'recordings',
        nodeId: 'hub',
        config: { basePath: '/two' },
      }),
    ])
    await made.nodes.pass()
    const hub = made.service.getLocationById('models:default')
    const recordings = made.service.getLocationById('recordings:default')
    if (hub === undefined || recordings === undefined) throw new Error('rows missing')
    return { ...made, hub, recordings }
  }

  it('the limit and the name, and an emptied limit is the default', async () => {
    const { service, hub } = await withRows()
    expect(
      service.upsertLocation({
        ...hub,
        displayName: 'Models here',
        config: { ...hub.config, minFreeGb: 12 },
      }),
    ).toMatchObject({ displayName: 'Models here', config: { minFreeGb: 12 } })
    expect(service.upsertLocation({ ...hub, config: { basePath: '/data/models' } }).config).toEqual(
      { basePath: '/data/models', minFreeGb: DEFAULT_MODELS_KEEP_FREE_GB },
    )
  })

  it.each([
    ['drain', { mode: 'drain' as const, enabled: undefined }],
    ['disabled', { mode: 'disabled' as const, enabled: undefined }],
    ['the switch off', { mode: undefined, enabled: false }],
    ['another path', { config: { basePath: '/elsewhere', minFreeGb: 5 } }],
    ['another node', { nodeId: 'other' }],
    ['another provider', { providerId: 'sftp-storage' }],
    ['a cap on the folder', { config: { basePath: '/data/models', maxUsedGb: 5 } }],
    ['a limit that is not a size', { config: { basePath: '/data/models', minFreeGb: -1 } }],
    ['another type', { type: 'recordings' }],
  ])('not %s', async (_name, patch) => {
    const { service, hub } = await withRows()
    expect(() => service.upsertLocation({ ...hub, ...patch })).toThrow(/AI models/)
    expect(service.getLocationById(hub.id)).toEqual(hub)
  })

  it('an ordinary type still drains, moves and is deleted', async () => {
    const { service, recordings } = await withRows()
    service.setOccupancyProbe(async () => 'empty')
    expect(service.upsertLocation({ ...recordings, mode: 'drain', enabled: undefined }).mode).toBe(
      'drain',
    )
    expect(
      service.upsertLocation({ ...recordings, config: { basePath: '/moved', maxUsedGb: 5 } })
        .config,
    ).toEqual({ basePath: '/moved', maxUsedGb: 5 })
    await service.deleteLocation(recordings.id)
    expect(service.getLocationById(recordings.id)).toBeUndefined()
  })

  it('no new row, no write set change, and no delete unless its node was removed', async () => {
    const { service, hub, store } = await withRows()
    service.setOccupancyProbe(async () => 'empty')
    expect(() => service.upsertLocation({ ...hub, id: 'models:mine', nodeId: 'mine' })).toThrow(
      /AI models/,
    )
    await expect(service.setWriteTargets(new Map([[hub.id, false]]))).rejects.toThrow(/AI models/)
    await expect(service.deleteLocation(hub.id, { force: true })).rejects.toThrow(/AI models/)
    await service.disableLocationOfForgottenNode('models:living-room-1')
    service.setOccupancyProbe(async () => 'unknown')
    await service.deleteLocation('models:living-room-1')
    expect(store.rows.has('models:living-room-1')).toBe(false)
  })
})
