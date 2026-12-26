/**
 * The hub wraps every holder of instances, and a holder of personal rows (notification targets,
 * groups) filters them on the caller the router put in the input. Over the REAL ownership door:
 * a wrap that drops the input turns one person's list into everybody's, and one that acts before
 * asking whose row it is lets a person switch off or delete somebody else's (planning#1615).
 */
import { IntegrationRegistry } from '@dominevo/server/system'
import {
  createRecordsAccess,
  type IIntegrationInstancesProvider,
  InstanceInUseError,
  type IntegrationInstance,
  type IScopedLogger,
  SERVICE_INSTANCE_INFO_KEY,
  scopeInstancesToCaller,
  TARGET_OWNER_KEY,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { makeRecordsWorld } from '../../../../../../packages/system/src/builtins/sqlite-storage/__tests__/support/records-world.js'
import { integrationRegistryRecordKinds } from '../../../../../../packages/system/src/builtins/sqlite-storage/integration-record-kinds.js'
import {
  deferInstanceLifecycle,
  type InstanceLifecycleDeps,
  withInstanceLifecycle,
} from '../instance-lifecycle.js'
import { guardInstanceDeletes, InstanceLinksIndex } from '../instance-links.service.js'

const ADDON = 'notifier-acme'
const ANNA = { userId: 'anna', isAdmin: false }
const ADMIN = { userId: 'boss', isAdmin: true }

function logger(): IScopedLogger {
  const own: IScopedLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => own,
    withTags: () => own,
  }
  return own
}

function row(id: string, owner: string): IntegrationInstance {
  return { id, name: id, kind: 'dest', configured: true, formValues: { [TARGET_OWNER_KEY]: owner } }
}

/** What reached the addon's own store, below its ownership door. */
interface Holder {
  readonly provider: IIntegrationInstancesProvider
  readonly rows: () => readonly IntegrationInstance[]
  readonly switched: readonly string[]
}

function personalHolder(getFails = false): Holder {
  let rows: readonly IntegrationInstance[] = [
    row('t-anna', 'anna'),
    row('t-ben', 'ben'),
    row('t-boss', 'boss'),
  ]
  const switched: string[] = []
  const provider = scopeInstancesToCaller(
    {
      describe: async () => ({
        role: 'services',
        instanceMode: 'multiple',
        kind: 'service',
        canTest: false,
        kinds: [{ id: 'dest', label: 'Destination', functionCap: 'notification-output' }],
      }),
      instanceFormSchema: async () => ({ sections: [] }),
      listInstances: async () => rows,
      getInstance: async ({ id }) => {
        if (getFails) throw new Error('the addon does not answer')
        return rows.find((entry) => entry.id === id) ?? null
      },
      createInstance: async () => ({ id: 'new' }),
      updateInstance: async ({ id, values }) => {
        rows = rows.map((entry) => (entry.id === id ? { ...entry, formValues: values } : entry))
        return { ok: true }
      },
      setInstanceEnabled: async ({ id, enabled }) => {
        switched.push(`${id}:${enabled}`)
        return { ok: true }
      },
      deleteInstance: async ({ id }) => {
        rows = rows.filter((entry) => entry.id !== id)
        return { ok: true }
      },
      testInstance: async () => ({ success: true, status: 'validated' }),
    },
    logger(),
  )
  return { provider, rows: () => rows, switched }
}

/** Another addon whose row links Ben's target: its delete is refused by the link guard. */
const linkingHolder: IIntegrationInstancesProvider = {
  describe: async () => ({
    role: 'services',
    instanceMode: 'multiple',
    kind: 'group',
    canTest: false,
    kinds: [{ id: 'group', label: 'Group', functionCap: 'other' }],
    links: [{ kind: 'group', field: 'member', to: { cap: 'notification-output' } }],
  }),
  instanceFormSchema: async () => ({ sections: [] }),
  listInstances: async () => [
    {
      id: 'g-1',
      name: 'Secret group',
      kind: 'group',
      configured: true,
      formValues: { member: 't-ben' },
    },
  ],
  getInstance: async () => null,
  createInstance: async () => ({ id: 'g-2' }),
  updateInstance: async () => ({ ok: true }),
  setInstanceEnabled: async () => ({ ok: true }),
  deleteInstance: async () => ({ ok: true }),
}

async function makeRegistry(): Promise<IntegrationRegistry> {
  const world = makeRecordsWorld()
  await world.provider.init()
  const records = createRecordsAccess({
    owner: 'integration-registry',
    transport: world.transportFor('integration-registry'),
    secrets: null,
  })
  await records.declare(integrationRegistryRecordKinds)
  const registry = new IntegrationRegistry(IntegrationRegistry.recordStoresOf(records))
  await registry.initialize()
  // As the hub keeps them: every personal row has its registry row, the stored switch.
  for (const id of ['t-anna', 't-ben', 't-boss']) {
    await registry.createIntegration({
      id,
      addonId: ADDON,
      name: id,
      info: { [SERVICE_INSTANCE_INFO_KEY]: true },
    })
  }
  return registry
}

type Door = 'the hub half' | 'the deferred wrap, once it exists' | 'the deferred wrap, before it'

interface World {
  readonly door: IIntegrationInstancesProvider
  readonly holder: Holder
  readonly registry: IntegrationRegistry
  readonly emit: ReturnType<typeof vi.fn>
  readonly repairOwnership: ReturnType<typeof vi.fn>
  readonly removeByIntegration: ReturnType<typeof vi.fn>
  /** Everything a refused call must leave as it was. */
  readonly state: () => Promise<unknown>
}

interface WorldOptions {
  readonly linked?: boolean
  readonly getFails?: boolean
}

async function makeWorld(kind: Door, options: WorldOptions = {}): Promise<World> {
  const holder = personalHolder(options.getFails)
  const registry = await makeRegistry()
  const emit = vi.fn()
  const repairOwnership = vi.fn(async () => ({
    status: 'answered' as const,
    assigned: [],
    left: [],
    failed: [],
  }))
  const removeByIntegration = vi.fn(async () => ({ removed: 0, failed: [] }))
  const holders = () => (options.linked ? [{ addonId: 'groups', provider: linkingHolder }] : [])
  const deps: InstanceLifecycleDeps = {
    logger: logger(),
    integrations: () => registry,
    deviceManager: () => ({ repairOwnership, removeByIntegration }),
    eventBus: { emit },
    providerFor: () => null,
    holders,
    manifestRole: () => undefined,
  }
  // The order the hub registers a holder in: the link guard, then the hub half.
  const guarded = guardInstanceDeletes(holder.provider, new InstanceLinksIndex(holders))
  const hubHalf = (addonId: string, provider: IIntegrationInstancesProvider) =>
    withInstanceLifecycle(addonId, provider, deps)
  const door =
    kind === 'the hub half'
      ? hubHalf(ADDON, guarded)
      : deferInstanceLifecycle(
          () => (kind === 'the deferred wrap, before it' ? null : hubHalf),
          logger(),
        )(ADDON, guarded)
  return {
    door,
    holder,
    registry,
    emit,
    repairOwnership,
    removeByIntegration,
    state: async () => ({
      registry: await registry.listIntegrations(),
      rows: holder.rows(),
      switched: [...holder.switched],
      events: emit.mock.calls.length,
      devices: repairOwnership.mock.calls.length + removeByIntegration.mock.calls.length,
    }),
  }
}

const READY: readonly Door[] = ['the hub half', 'the deferred wrap, once it exists']
const ALL: readonly Door[] = [...READY, 'the deferred wrap, before it']

const ids = (rows: readonly IntegrationInstance[]): readonly string[] => rows.map((r) => r.id)
const refusalOf = (call: Promise<unknown>): Promise<unknown> =>
  call.then(
    () => 'accepted',
    (err: unknown) => err,
  )
/** A refusal with the id taken out: what is left must not depend on whether the row exists. */
const shapeOf = (err: unknown, id: string): unknown =>
  err instanceof Error
    ? {
        name: err.name,
        message: err.message.replaceAll(id, '<id>'),
        code: Reflect.get(err, 'code'),
      }
    : err

describe.each(ALL)('personal rows through %s', (kind) => {
  it('a person lists their own rows only', async () => {
    const { door } = await makeWorld(kind)
    expect(ids(await door.listInstances({ caller: ANNA }))).toEqual(['t-anna'])
  })

  it("a person reads nobody else's row by its id", async () => {
    const { door } = await makeWorld(kind)
    expect(await door.getInstance({ id: 't-ben', caller: ANNA })).toBeNull()
    expect((await door.getInstance({ id: 't-anna', caller: ANNA }))?.id).toBe('t-anna')
  })

  it('an administrator lists every row, and their own when asked for them', async () => {
    const { door } = await makeWorld(kind)
    expect(await door.listInstances({ caller: ADMIN })).toHaveLength(3)
    expect(ids(await door.listInstances({ caller: ADMIN, mine: true }))).toEqual(['t-boss'])
  })

  it.each([
    ['switch', false],
    ['delete', false],
    ['delete', true],
    ['update', false],
    ['test', false],
  ] as const)("a person's %s of somebody else's row (in use: %s) changes nothing and answers as for a row that does not exist", async (action, linked) => {
    const world = await makeWorld(kind, { linked })
    const call = (id: string): Promise<unknown> => {
      const target = { id, caller: ANNA }
      if (action === 'switch') return world.door.setInstanceEnabled({ ...target, enabled: false })
      if (action === 'delete') return world.door.deleteInstance(target)
      if (action === 'update') return world.door.updateInstance({ ...target, values: {} })
      return world.door.testInstance?.({ ...target, values: {} }) ?? Promise.resolve()
    }
    const before = await world.state()
    const foreign = await refusalOf(call('t-ben'))
    expect(foreign).toBeInstanceOf(Error)
    expect(await world.state()).toEqual(before)
    const absent = await refusalOf(call('t-nobody'))
    expect(shapeOf(foreign, 't-ben')).toEqual(shapeOf(absent, 't-nobody'))
  })
})

describe.each(READY)('the switch and the delete through %s', (kind) => {
  it('a person switches their own row', async () => {
    const world = await makeWorld(kind)
    await world.door.setInstanceEnabled({ id: 't-anna', enabled: false, caller: ANNA })
    expect((await world.registry.getIntegration('t-anna'))?.enabled).toBe(false)
    expect((await world.registry.getIntegration('t-ben'))?.enabled).toBe(true)
    expect(world.holder.switched).toEqual(['t-anna:false'])
  })

  it('a person deletes their own row', async () => {
    const world = await makeWorld(kind)
    await world.door.deleteInstance({ id: 't-anna', caller: ANNA })
    expect(await world.registry.getIntegration('t-anna')).toBeNull()
    expect(ids(world.holder.rows())).toEqual(['t-ben', 't-boss'])
  })

  it.each([
    ['an administrator', { caller: ADMIN }],
    ['the hub itself, with no caller', {}],
  ])("%s switches and deletes anybody's row", async (_who, stamp) => {
    const world = await makeWorld(kind)
    await world.door.setInstanceEnabled({ id: 't-ben', enabled: false, ...stamp })
    expect((await world.registry.getIntegration('t-ben'))?.enabled).toBe(false)
    expect(world.holder.switched).toEqual(['t-ben:false'])
    await world.door.deleteInstance({ id: 't-ben', ...stamp })
    expect(await world.registry.getIntegration('t-ben')).toBeNull()
    expect(ids(world.holder.rows())).toEqual(['t-anna', 't-boss'])
  })

  it('an administrator is still told which rows use the one being deleted', async () => {
    const world = await makeWorld(kind, { linked: true })
    await expect(world.door.deleteInstance({ id: 't-ben', caller: ADMIN })).rejects.toBeInstanceOf(
      InstanceInUseError,
    )
  })

  it('a person is told that their own row is in use, never by what', async () => {
    const world = await makeWorld(kind, { linked: true })
    const before = await world.state()
    const refused = await refusalOf(
      world.door.deleteInstance({ id: 't-ben', caller: { userId: 'ben', isAdmin: false } }),
    )
    expect(refused).toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: expect.stringContaining('in use'),
      cause: { i18nCode: 'system.instance-in-use' },
    })
    expect(String(Reflect.get(Object(refused), 'message'))).not.toMatch(/Secret group|g-1/)
    expect(await world.state()).toEqual(before)
  })

  it('a row whose owner cannot be read is not touched, not even by its owner', async () => {
    const world = await makeWorld(kind, { getFails: true })
    const before = await world.state()
    await expect(
      world.door.setInstanceEnabled({ id: 't-anna', enabled: false, caller: ANNA }),
    ).rejects.toThrow()
    await expect(world.door.deleteInstance({ id: 't-anna', caller: ANNA })).rejects.toThrow()
    expect(await world.state()).toEqual(before)
  })
})

describe('the link guard on its own', () => {
  it("does not say who uses somebody else's row", async () => {
    const holder = personalHolder()
    const holders = () => [{ addonId: 'groups', provider: linkingHolder }]
    const guarded = guardInstanceDeletes(holder.provider, new InstanceLinksIndex(holders))
    const foreign = await refusalOf(guarded.deleteInstance({ id: 't-ben', caller: ANNA }))
    const absent = await refusalOf(guarded.deleteInstance({ id: 't-nobody', caller: ANNA }))
    expect(foreign).toBeInstanceOf(Error)
    expect(foreign).not.toBeInstanceOf(InstanceInUseError)
    expect(shapeOf(foreign, 't-ben')).toEqual(shapeOf(absent, 't-nobody'))
    expect(ids(holder.rows())).toContain('t-ben')
    const own = await refusalOf(
      guarded.deleteInstance({ id: 't-ben', caller: { userId: 'ben', isAdmin: false } }),
    )
    expect(own).toMatchObject({ cause: { i18nCode: 'system.instance-in-use' } })
  })
})
