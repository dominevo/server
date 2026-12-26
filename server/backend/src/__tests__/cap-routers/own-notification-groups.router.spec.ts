/**
 * A person's own notification groups (planning#1600) through the live router: the REAL access gate
 * and caller stamp, the REAL provider, the REAL group door with the hub half around it (registry row,
 * link guard), over real records. Only the list of notifiers is made up.
 */

import type { DeviceScopeLookup } from '@dominevo/server/system'
import { CapabilityRegistry, IntegrationRegistry } from '@dominevo/server/system'
import {
  CALENDARS_VIEW_FEATURE,
  createRecordsAccess,
  GROUP_LIMIT_PER_OWNER,
  GROUP_MAGIC_CODE_CALLER_ID,
  type GrantItem,
  type IIntegrationInstancesProvider,
  type IScopedLogger,
  integrationInstancesCapability,
  type ListedFieldRow,
  type NotificationTargetRef,
  NotificationTargetStore,
  OWN_GROUP_MEMBERS_MAX,
  OWN_GROUP_NAME_MAX,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  groupRecordKinds,
  groupTargetKind,
} from '../../../../../packages/system/src/builtins/core-notifier/group-descriptor.js'
import { createGroupQueue } from '../../../../../packages/system/src/builtins/core-notifier/group-queue.js'
import { GroupSendLimiter } from '../../../../../packages/system/src/builtins/core-notifier/group-send-limiter.js'
import { createGroupDoor } from '../../../../../packages/system/src/builtins/core-notifier/group-instances.js'
import { withGroupLook } from '../../../../../packages/system/src/builtins/core-notifier/group-look-instances.js'
import { createOwnGroups } from '../../../../../packages/system/src/builtins/core-notifier/own-groups.js'
import { registeredInstancesDoor } from '../../../../../packages/system/src/builtins/core-notifier/own-person.js'
import { makeRecordsWorld } from '../../../../../packages/system/src/builtins/sqlite-storage/__tests__/support/records-world.js'
import { integrationRegistryRecordKinds } from '../../../../../packages/system/src/builtins/sqlite-storage/integration-record-kinds.js'
import type { TrpcContext } from '../../api/trpc/trpc.context.js'
import { withInstanceLifecycle } from '../../core/addon/instance-lifecycle.js'
import {
  guardInstanceDeletes,
  InstanceLinksIndex,
} from '../../core/addon/instance-links.service.js'
import { installPolicy, removePolicy } from '../feature-policy-fixture.js'
import {
  buildMountedCapRouterForTest,
  type CreateCallerCapableRouter,
  invokeProcedure,
  makeCtx,
} from './harness.js'

const ADDON = 'core-notifier'
const METHODS = ['listOwn', 'createOwn', 'updateOwn', 'deleteOwn'] as const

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

const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: () => null,
  getLocation: () => null,
}
const GRANT: GrantItem = { kind: 'feature', featureId: CALENDARS_VIEW_FEATURE, effect: 'grant' }

/** A signed-in person who is not an administrator; everybody who signs in has a grants row, here an empty one. */
function person(id: string, items: GrantItem[] = []): TrpcContext {
  const scopes = [{ type: 'grants' as const, items }]
  return { ...makeCtx('user', { id, interactive: true, scopes }), deviceScopeLookup: lookup }
}
const granted = (id: string): TrpcContext => person(id, [GRANT])
/** A credential that is no session, let through the access gate by its own scope on the capability. */
function credential(id: string, extra: { readonly deviceBinding?: number } = {}): TrpcContext {
  const scopes = [
    {
      type: 'capability' as const,
      target: 'notification-groups',
      access: ['view' as const, 'create' as const, 'delete' as const],
    },
  ]
  return {
    ...makeCtx('user', { id, interactive: false, scopes, ...extra }),
    deviceScopeLookup: lookup,
  }
}
const ANN = person('ann')
const BOB = granted('bob')
const ROOT = makeCtx('admin', { id: 'root', interactive: true })

function notifier(id: string, ownerUserId?: string): NotificationTargetRef {
  return {
    id,
    name: id,
    kind: 'dominevo-app',
    addonId: 'addon-dominevo-app',
    enabled: true,
    ...(ownerUserId === undefined ? {} : { ownerUserId }),
  }
}

/** Another addon whose rows may name a group. */
function linkerOf(rows: readonly ListedFieldRow[]): IIntegrationInstancesProvider {
  return {
    describe: async () => ({
      role: 'services',
      instanceMode: 'multiple',
      kind: 'rule',
      canTest: false,
      kinds: [{ id: 'rule', label: 'Rule', functionCap: 'other' }],
      links: [{ kind: 'rule', field: 'group', to: { cap: 'notification-output' } }],
    }),
    instanceFormSchema: async () => ({ sections: [] }),
    listInstances: async () =>
      rows.map((row) => ({
        id: row.id,
        name: row.name ?? row.id,
        kind: 'rule',
        configured: true,
        formValues: { ...row.formValues },
      })),
    getInstance: async () => null,
    createInstance: async () => ({ id: 'l' }),
    updateInstance: async () => ({ ok: true }),
    setInstanceEnabled: async () => ({ ok: true }),
    deleteInstance: async () => ({ ok: true }),
  }
}

const FREELY = new GroupSendLimiter({ burst: 1_000_000, refillMs: 1 })

interface World {
  readonly router: CreateCallerCapableRouter
  readonly store: NotificationTargetStore
  readonly registry: IntegrationRegistry
  /** The registered administrators' door of the same groups. */
  readonly door: IIntegrationInstancesProvider
  /** Rows of another addon that name a group. */
  readonly links: ListedFieldRow[]
}

async function makeWorld(): Promise<World> {
  const world = makeRecordsWorld()
  await world.provider.init()
  const recordsOf = (owner: string) =>
    createRecordsAccess({ owner, transport: world.transportFor(owner), secrets: null })
  const registryRecords = recordsOf('integration-registry')
  await registryRecords.declare(integrationRegistryRecordKinds)
  const registry = new IntegrationRegistry(IntegrationRegistry.recordStoresOf(registryRecords))
  await registry.initialize()
  const records = recordsOf(ADDON)
  await records.declare(groupRecordKinds)
  const store = NotificationTargetStore.of(records, ADDON, groupRecordKinds, [groupTargetKind()])
  const targets = [
    notifier('ann-phone', 'ann'),
    notifier('ann-tablet', 'ann'),
    notifier('bob-phone', 'bob'),
    notifier('root-phone', 'root'),
    notifier('house-speaker'),
  ]
  let next = 0
  const own = withGroupLook(
    createGroupDoor({
      records,
      store,
      writes: createGroupQueue(),
      logger: logger(),
      breakGlassAdmin: async () => 'root',
      isAdministrator: async (userId) => userId === 'root',
      mintId: () => `g-${++next}`,
      readTargets: async () => ({ targets, unreadable: [] }),
    }),
    {
      readMemberKinds: async () => ({
        kinds: new Map(targets.map((target) => [target.id, target.kind])),
        complete: true,
      }),
      groupsWithCode: async () => new Set(),
      logger: logger(),
    },
  )
  const links: ListedFieldRow[] = []
  const holders = () => [{ addonId: 'linker', provider: linkerOf(links) }]
  const door = withInstanceLifecycle(
    ADDON,
    guardInstanceDeletes(own, new InstanceLinksIndex(holders)),
    {
      logger: logger(),
      integrations: () => registry,
      deviceManager: () => ({
        repairOwnership: async () => ({ status: 'answered', assigned: [], left: [], failed: [] }),
        removeByIntegration: async () => ({ removed: 0, failed: [] }),
      }),
      eventBus: { emit: vi.fn() },
      providerFor: () => null,
      holders,
      manifestRole: () => undefined,
    },
  )
  const capabilities = new CapabilityRegistry(logger())
  capabilities.declareCapability(integrationInstancesCapability)
  capabilities.registerProvider('integration-instances', ADDON, door)
  const provider = createOwnGroups({
    groups: store,
    door: () => registeredInstancesDoor(capabilities, ADDON),
    // How often a person may ask is the subject of `own-groups.spec.ts`.
    limits: { read: FREELY, write: FREELY },
    now: () => 0,
    logger: logger(),
  })
  return {
    router: buildMountedCapRouterForTest('notification-groups', () => provider),
    store,
    registry,
    door,
    links,
  }
}

const membersOf = (...ids: string[]) => ids.map((targetId) => ({ targetId }))
const GOOD = { name: 'Door', settings: { members: membersOf('ann-phone') } }

/** Everything a refused call must leave as it was. */
const stateOf = async (world: World): Promise<unknown> => ({
  groups: await world.store.list(),
  registry: await world.registry.listIntegrations(),
})

async function create(world: World, ctx: TrpcContext, input: unknown): Promise<string> {
  const made = await invokeProcedure(world.router, 'createOwn', ctx, input)
  if (!made.ok) throw new Error(`create refused: ${made.message}`)
  const id: unknown = Reflect.get(Object(made.value), 'id')
  if (typeof id !== 'string') throw new Error('create answered no id')
  return id
}

const inputFor = (method: (typeof METHODS)[number], groupId: string): unknown => {
  switch (method) {
    case 'listOwn':
      return {}
    case 'createOwn':
      return GOOD
    case 'updateOwn':
      return { groupId, settings: {} }
    case 'deleteOwn':
      return { groupId }
  }
}

describe('own notification groups through the router', () => {
  beforeEach(async () => {
    await installPolicy()
  })
  afterEach(removePolicy)

  it.each([
    ['a signed-in person', person('ann')],
    ['a person with a grant', granted('ann')],
  ])('%s creates, lists, changes and deletes a group', async (_who, ctx) => {
    const world = await makeWorld()
    const id = await create(world, ctx, {
      name: '  Door  ',
      settings: { glyph: 'door', color: '#17a2b8', members: membersOf('ann-phone') },
    })
    const listed = await invokeProcedure(world.router, 'listOwn', ctx, {})
    expect(listed).toEqual({
      ok: true,
      value: {
        groups: [
          {
            id,
            name: 'Door',
            enabled: true,
            glyph: 'door',
            color: '#17A2B8',
            image: null,
            members: [{ targetId: 'ann-phone' }],
            hasAppMember: true,
            hasMagicCode: false,
          },
        ],
      },
    })
    const stored = await world.store.getById(id)
    expect(stored).toMatchObject({
      kind: 'group',
      config: { ownerUserId: 'ann', personal: true },
    })
    // The hub half ran: the row that holds the switch exists.
    expect((await world.registry.getIntegration(id))?.addonId).toBe(ADDON)

    const changed = await invokeProcedure(world.router, 'updateOwn', ctx, {
      groupId: id,
      name: 'Garden',
      settings: { glyph: null, color: null, members: membersOf('ann-tablet') },
    })
    expect(changed).toEqual({ ok: true, value: { ok: true } })
    expect(await invokeProcedure(world.router, 'listOwn', ctx, {})).toMatchObject({
      value: {
        groups: [{ name: 'Garden', glyph: null, color: null, members: membersOf('ann-tablet') }],
      },
    })

    const gone = await invokeProcedure(world.router, 'deleteOwn', ctx, { groupId: id })
    expect(gone).toEqual({ ok: true, value: { ok: true } })
    expect(await world.store.getById(id)).toBeNull()
    expect(await world.registry.getIntegration(id)).toBeNull()
  })

  it('a change that names one setting keeps the others', async () => {
    const world = await makeWorld()
    const id = await create(world, ANN, {
      name: 'Door',
      settings: { glyph: 'door', members: membersOf('ann-phone') },
    })
    await invokeProcedure(world.router, 'updateOwn', ANN, {
      groupId: id,
      settings: { glyph: 'car' },
    })
    expect(await invokeProcedure(world.router, 'listOwn', ANN, {})).toMatchObject({
      value: { groups: [{ name: 'Door', glyph: 'car', members: membersOf('ann-phone') }] },
    })
  })

  describe.each([
    ['a token of theirs that may use the capability', credential('ann')],
    [
      'a token with their grants',
      {
        ...makeCtx('user', {
          id: 'ann',
          interactive: false,
          scopes: [{ type: 'grants', items: [GRANT] }],
        }),
        deviceScopeLookup: lookup,
      },
    ],
    [
      'a token of an administrator, whatever it may do',
      makeCtx('admin', { id: 'ann', interactive: false }),
    ],
    ['a device credential', credential('ann', { deviceBinding: 7 })],
    [
      'a share link',
      makeCtx('user', {
        id: 'ann',
        interactive: false,
        scopes: [{ type: 'share-view', grant: { kind: 'grid-view', deviceIds: [1] } }],
      }),
    ],
    ['nobody', makeCtx('anonymous')],
  ])('%s', (_who, ctx) => {
    it.each(METHODS)('is refused %s and nothing changes', async (method) => {
      const world = await makeWorld()
      const id = await create(world, ANN, GOOD)
      const before = await stateOf(world)
      const answer = await invokeProcedure(world.router, method, ctx, inputFor(method, id))
      expect(answer.ok).toBe(false)
      expect(await stateOf(world)).toEqual(before)
    })
  })

  it('the person is the session, never a caller in the input', async () => {
    const world = await makeWorld()
    const bobs = await create(world, BOB, { name: 'B', settings: {} })
    const caller = { userId: 'bob', isAdmin: true, features: [] }
    expect(await invokeProcedure(world.router, 'listOwn', ANN, { caller })).toEqual({
      ok: true,
      value: { groups: [] },
    })
    const mine = await create(world, ANN, { ...GOOD, caller })
    expect((await world.store.getById(mine))?.config['ownerUserId']).toBe('ann')
    for (const method of ['updateOwn', 'deleteOwn'] as const) {
      const answer = await invokeProcedure(world.router, method, ANN, {
        ...Object(inputFor(method, bobs)),
        caller,
      })
      expect(answer.ok).toBe(false)
    }
    expect(await world.store.getById(bobs)).not.toBeNull()
  })

  it("two people and an administrator do not reach each other's groups, and are told what a missing one tells", async () => {
    const world = await makeWorld()
    const owned = [
      { ctx: ANN, id: await create(world, ANN, GOOD) },
      { ctx: BOB, id: await create(world, BOB, { name: 'B', settings: {} }) },
      { ctx: ROOT, id: await create(world, ROOT, { name: 'R', settings: {} }) },
    ]
    const before = await stateOf(world)
    for (const { ctx, id } of owned) {
      const listed = await invokeProcedure(world.router, 'listOwn', ctx, {})
      expect(listed).toMatchObject({ ok: true, value: { groups: [{ id }] } })
      for (const other of owned.filter((entry) => entry.id !== id)) {
        for (const method of ['updateOwn', 'deleteOwn'] as const) {
          const foreign = await invokeProcedure(
            world.router,
            method,
            ctx,
            inputFor(method, other.id),
          )
          const missing = await invokeProcedure(
            world.router,
            method,
            ctx,
            inputFor(method, 'g-none'),
          )
          expect(foreign.ok).toBe(false)
          expect(foreign).toEqual(missing)
        }
      }
    }
    expect(await stateOf(world)).toEqual(before)
  })

  it("an administrator's house group is not one of their own groups", async () => {
    const world = await makeWorld()
    const { id: house } = await world.door.createInstance({
      name: 'House',
      kind: 'group',
      values: { members: membersOf('house-speaker') },
      caller: { userId: 'root', isAdmin: true },
    })
    expect(await invokeProcedure(world.router, 'listOwn', ROOT, {})).toEqual({
      ok: true,
      value: { groups: [] },
    })
    const answer = await invokeProcedure(world.router, 'updateOwn', ROOT, {
      groupId: house,
      settings: {},
    })
    expect(answer).toEqual(
      await invokeProcedure(world.router, 'updateOwn', ROOT, { groupId: 'g-none', settings: {} }),
    )
    expect((await world.store.getById(house))?.config['personal']).not.toBe(true)
  })

  it('somebody who is no administrator any more keeps their personal groups, not the house ones', async () => {
    const world = await makeWorld()
    // Made while they were an administrator: unmarked, and holding other people's notifiers.
    const { id: house } = await world.door.createInstance({
      name: 'House',
      kind: 'group',
      values: { ownerUserId: 'root', members: membersOf('bob-phone', 'house-speaker') },
      caller: { userId: 'root', isAdmin: true },
    })
    const demoted = person('root')
    const own = await create(world, demoted, { name: 'Mine', settings: {} })
    const before = await stateOf(world)
    expect(await invokeProcedure(world.router, 'listOwn', demoted, {})).toMatchObject({
      ok: true,
      value: { groups: [{ id: own }] },
    })
    for (const method of ['updateOwn', 'deleteOwn'] as const) {
      expect(await invokeProcedure(world.router, method, demoted, inputFor(method, house))).toEqual(
        await invokeProcedure(world.router, method, demoted, inputFor(method, 'g-none')),
      )
    }
    expect(await stateOf(world)).toEqual(before)
  })

  it("an administrator's personal group stays theirs after a save on the administrators' page", async () => {
    const world = await makeWorld()
    const id = await create(world, ROOT, { name: 'R', settings: {} })
    await world.door.updateInstance({
      id,
      name: 'Renamed',
      values: { glyph: 'car' },
      caller: { userId: 'root', isAdmin: true },
    })
    expect(await invokeProcedure(world.router, 'listOwn', ROOT, {})).toMatchObject({
      value: { groups: [{ id, name: 'Renamed' }] },
    })
  })

  it('a group something still uses is not deleted, and the person is not told by what', async () => {
    const world = await makeWorld()
    const id = await create(world, ANN, GOOD)
    world.links.push({ id: 'l-1', name: 'Secret rule', formValues: { group: id } })
    const before = await stateOf(world)
    const answer = await invokeProcedure(world.router, 'deleteOwn', ANN, { groupId: id })
    expect(answer).toMatchObject({ ok: false, message: expect.stringContaining('in use') })
    expect(JSON.stringify(answer)).not.toMatch(/Secret rule|l-1/)
    expect(await stateOf(world)).toEqual(before)
  })

  it.each([
    ['kind', { kind: 'ntfy' }, {}],
    ['id', { id: 'g-chosen' }, {}],
    ['enabled', { enabled: false }, {}],
    ['a setting: owner', {}, { ownerUserId: 'bob' }],
    ['a setting: scope', {}, { personal: false }],
    ['a setting: image', {}, { image: { artifactId: 'x' } }],
    ['a setting nobody knows', {}, { maxConcurrent: 1 }],
  ])('refuses %s at create and at update', async (_what, top, settings) => {
    const world = await makeWorld()
    const id = await create(world, ANN, GOOD)
    const before = await stateOf(world)
    const made = await invokeProcedure(world.router, 'createOwn', ANN, {
      ...GOOD,
      ...top,
      settings: { ...GOOD.settings, ...settings },
    })
    const changed = await invokeProcedure(world.router, 'updateOwn', ANN, {
      groupId: id,
      ...top,
      settings,
    })
    expect([made.ok, changed.ok]).toEqual([false, false])
    expect(await stateOf(world)).toEqual(before)
  })

  it.each([
    ["somebody else's notifier", 'bob-phone'],
    ["an administrator's notifier", 'root-phone'],
    ['a notifier of the house', 'house-speaker'],
    ['a notifier nobody has', 'nothing'],
  ])('refuses %s as a member, at create and at update', async (_what, targetId) => {
    const world = await makeWorld()
    const id = await create(world, ANN, GOOD)
    const before = await stateOf(world)
    const settings = { members: membersOf('ann-phone', targetId) }
    const made = await invokeProcedure(world.router, 'createOwn', ANN, { name: 'x', settings })
    const changed = await invokeProcedure(world.router, 'updateOwn', ANN, { groupId: id, settings })
    for (const answer of [made, changed]) {
      expect(answer).toMatchObject({ ok: false, message: expect.stringContaining(targetId) })
    }
    expect(await stateOf(world)).toEqual(before)
  })

  it('an administrator is held to their own notifiers here too', async () => {
    const world = await makeWorld()
    const settings = { members: membersOf('ann-phone') }
    const answer = await invokeProcedure(world.router, 'createOwn', ROOT, { name: 'x', settings })
    expect(answer).toMatchObject({ ok: false, message: expect.stringContaining('ann-phone') })
  })

  it('stops at the most groups one person may have, also for creates at once', async () => {
    const world = await makeWorld()
    const answers = await Promise.all(
      Array.from({ length: GROUP_LIMIT_PER_OWNER + 5 }, (_, i) =>
        invokeProcedure(world.router, 'createOwn', ANN, { name: `G${i}`, settings: {} }),
      ),
    )
    expect(answers.filter((answer) => answer.ok)).toHaveLength(GROUP_LIMIT_PER_OWNER)
    expect(await world.store.list()).toHaveLength(GROUP_LIMIT_PER_OWNER)
    expect((await create(world, BOB, { name: 'B', settings: {} })).length).toBeGreaterThan(0)
  })

  const phone = (extra: object) => ({ members: [{ targetId: 'ann-phone', ...extra }] })
  const WINDOW = { days: [1], startMinute: 0, endMinute: 60 }
  it.each([
    ['an empty name', '   ', {}],
    ['a name too long', 'x'.repeat(OWN_GROUP_NAME_MAX + 1), {}],
    [
      'too many members',
      'x',
      {
        members: membersOf(...Array.from({ length: OWN_GROUP_MEMBERS_MAX + 1 }, (_, i) => `t${i}`)),
      },
    ],
    ['a notifier id too long', 'x', { members: membersOf('t'.repeat(201)) }],
    ['a title too long', 'x', phone({ templates: { title: 'x'.repeat(121) } })],
    ['a body too long', 'x', phone({ templates: { body: 'x'.repeat(1001) } })],
    ['too many fields', 'x', phone({ fields: Array.from({ length: 8 }, () => 'title') })],
    ['a throttle too long', 'x', phone({ throttleSec: 604_801 })],
    [
      'too many fallbacks',
      'x',
      phone({ onlyIfUndelivered: Array.from({ length: 51 }, () => 'ann-tablet') }),
    ],
    [
      'too many windows',
      'x',
      phone({
        when: { kind: 'schedule', schedule: { windows: Array.from({ length: 51 }, () => WINDOW) } },
      }),
    ],
    [
      'too many days',
      'x',
      phone({
        when: {
          kind: 'schedule',
          schedule: { windows: [{ ...WINDOW, days: Array.from({ length: 8 }, () => 1) }] },
        },
      }),
    ],
    [
      'a time zone too long',
      'x',
      phone({
        when: { kind: 'schedule', schedule: { windows: [WINDOW], timezone: 'x'.repeat(65) } },
      }),
    ],
    [
      'too many alarm states',
      'x',
      phone({
        when: { kind: 'alarm', deviceId: 1, states: Array.from({ length: 11 }, () => 'disarmed') },
      }),
    ],
    ['a member key nobody knows', 'x', phone({ note: 'x' })],
    ['a colour that is none', 'x', { color: 'red' }],
    ['a glyph that is none', 'x', { glyph: 'unknown' }],
  ])('refuses %s', async (_what, name, settings) => {
    const world = await makeWorld()
    const answer = await invokeProcedure(world.router, 'createOwn', ANN, { name, settings })
    expect(answer).toMatchObject({ ok: false, code: 'BAD_REQUEST' })
    expect(await world.store.list()).toEqual([])
  })

  it('refuses a person a member that follows the alarm, and keeps one that was already there', async () => {
    const world = await makeWorld()
    const alarm = { kind: 'alarm' as const, deviceId: 4, states: ['armed_away' as const] }
    const id = await create(world, ANN, GOOD)
    const settings = phone({ when: alarm })
    for (const [method, input] of [
      ['createOwn', { name: 'x', settings }],
      ['updateOwn', { groupId: id, settings }],
    ] as const) {
      const answer = await invokeProcedure(world.router, method, ANN, input)
      expect(answer).toMatchObject({ ok: false, message: expect.stringContaining('alarm') })
    }
    await world.door.updateInstance({
      id,
      values: settings,
      caller: { userId: 'root', isAdmin: true },
    })
    const kept = await invokeProcedure(world.router, 'updateOwn', ANN, {
      groupId: id,
      name: 'Renamed',
      settings,
    })
    expect(kept.ok, JSON.stringify(kept)).toBe(true)
    const other = await invokeProcedure(world.router, 'updateOwn', ANN, {
      groupId: id,
      settings: phone({ when: { ...alarm, deviceId: 5 } }),
    })
    expect(other.ok).toBe(false)
  })

  it('the caller of the public code route is no person', async () => {
    const world = await makeWorld()
    const answer = await invokeProcedure(
      world.router,
      'createOwn',
      credential(GROUP_MAGIC_CODE_CALLER_ID),
      { name: 'x', settings: {} },
    )
    expect(answer.ok).toBe(false)
  })
})
