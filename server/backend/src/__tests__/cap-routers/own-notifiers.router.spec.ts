/**
 * A person's own notifiers (planning#1600) through the live router: the REAL access gate and caller
 * stamp, the REAL provider, and the notifiers addon's REAL forms and instances door, over records
 * with a keychain. Only the message a test sends is made up.
 */
import type { DeviceScopeLookup } from '@dominevo/server/system'
import { CapabilityRegistry } from '@dominevo/server/system'
import {
  buildNotificationTargetInstances,
  type IIntegrationInstancesProvider,
  type IScopedLogger,
  integrationInstancesCapability,
  makeInMemoryRecords,
  NOTIFIERS_ADDON_ID,
  OWN_NOTIFIERS_MAX,
  type SendResult,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NOTIFIER_ADAPTERS } from '../../../../../packages/addon-notifiers/src/adapters/registry.js'
import { notifierInstancesSpec } from '../../../../../packages/addon-notifiers/src/notifier-instances.js'
import type { DraftTestInput } from '../../../../../packages/addon-notifiers/src/provider.js'
import {
  notifierDescriptors,
  notifiersRecordKinds,
} from '../../../../../packages/addon-notifiers/src/record-kinds.js'
import { GroupSendLimiter } from '../../../../../packages/system/src/builtins/core-notifier/group-send-limiter.js'
import {
  createOwnNotifiers,
  type OwnNotifierLimits,
  ownNotifierLimits,
} from '../../../../../packages/system/src/builtins/core-notifier/own-notifiers.js'
import { registeredInstancesDoor } from '../../../../../packages/system/src/builtins/core-notifier/own-person.js'
import type { TrpcContext } from '../../api/trpc/trpc.context.js'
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

const METHODS = [
  'listOwnNotifiers',
  'createOwnNotifier',
  'updateOwnNotifier',
  'deleteOwnNotifier',
  'testOwnNotifier',
] as const
type Method = (typeof METHODS)[number]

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
function person(id: string): TrpcContext {
  const scopes = [{ type: 'grants' as const, items: [] }]
  return { ...makeCtx('user', { id, interactive: true, scopes }), deviceScopeLookup: lookup }
}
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
const BOB = person('bob')
const ROOT = makeCtx('admin', { id: 'root', interactive: true })
const ADMIN = { userId: 'root', isAdmin: true }

const FREELY = new GroupSendLimiter({ burst: 1_000_000, refillMs: 1 })
const NO_LIMITS: OwnNotifierLimits = { read: FREELY, write: FREELY, test: FREELY }

interface World {
  readonly router: CreateCallerCapableRouter
  /** The administrators' door of the same notifiers. */
  readonly door: IIntegrationInstancesProvider
  readonly sent: DraftTestInput[]
  readonly links: string[]
}

async function makeWorld(
  options: { readonly limits?: OwnNotifierLimits; readonly sends?: SendResult } = {},
): Promise<World> {
  const { records } = makeInMemoryRecords(NOTIFIERS_ADDON_ID)
  await records.declare(notifiersRecordKinds)
  const sent: DraftTestInput[] = []
  const links: string[] = []
  let next = 0
  const own = buildNotificationTargetInstances(
    records,
    notifierInstancesSpec({
      adapters: NOTIFIER_ADAPTERS,
      descriptors: notifierDescriptors(),
      kinds: notifiersRecordKinds,
      mintId: () => `n-${++next}`,
      probeCredentials: async (input) => {
        sent.push(input)
        return { ok: true, resolvedUrl: '' }
      },
      testDraft: async (input) => {
        sent.push(input)
        return options.sends ?? { success: true }
      },
    }),
    { logger: logger(), breakGlassAdmin: async () => 'root' },
  )
  const linker: IIntegrationInstancesProvider = {
    ...own,
    describe: async () => ({
      role: 'services',
      instanceMode: 'multiple',
      kind: 'rule',
      canTest: false,
      kinds: [{ id: 'rule', label: 'Rule', functionCap: 'other' }],
      links: [{ kind: 'rule', field: 'to', to: { cap: 'notification-output' } }],
    }),
    listInstances: async () =>
      links.map((to) => ({
        id: 'l-1',
        name: 'Secret rule',
        kind: 'rule',
        configured: true,
        formValues: { to },
      })),
  }
  const door = guardInstanceDeletes(
    own,
    new InstanceLinksIndex(() => [{ addonId: 'linker', provider: linker }]),
  )
  const capabilities = new CapabilityRegistry(logger())
  capabilities.declareCapability(integrationInstancesCapability)
  capabilities.registerProvider('integration-instances', NOTIFIERS_ADDON_ID, door)
  const provider = createOwnNotifiers({
    door: () => registeredInstancesDoor(capabilities, NOTIFIERS_ADDON_ID),
    limits: options.limits ?? NO_LIMITS,
    now: () => 0,
    logger: logger(),
  })
  return {
    router: buildMountedCapRouterForTest('notification-groups', () => provider),
    door,
    sent,
    links,
  }
}

const NTFY = {
  name: 'My phone',
  kind: 'ntfy',
  settings: { serverUrl: 'https://a.example', topic: 't0p' },
}

const inputFor = (method: Method, notifierId: string): unknown => {
  switch (method) {
    case 'listOwnNotifiers':
      return {}
    case 'createOwnNotifier':
      return NTFY
    case 'updateOwnNotifier':
      return { notifierId, name: 'Taken' }
    default:
      return { notifierId }
  }
}

async function create(world: World, ctx: TrpcContext, input: unknown = NTFY): Promise<string> {
  const made = await invokeProcedure(world.router, 'createOwnNotifier', ctx, input)
  if (!made.ok) throw new Error(`create refused: ${made.message}`)
  return String(Reflect.get(Object(made.value), 'id'))
}
const stateOf = (world: World) => world.door.listInstances({})

describe('own notifiers through the router', () => {
  beforeEach(async () => {
    await installPolicy()
  })
  afterEach(removePolicy)

  it('a person creates, lists, changes, tests and deletes a notifier', async () => {
    const world = await makeWorld()
    const id = await create(world, ANN)
    const update = { notifierId: id, name: 'Tablet', settings: { serverUrl: 'https://b.example' } }
    expect(
      await invokeProcedure(world.router, 'updateOwnNotifier', ANN, { ...update, enabled: false }),
    ).toEqual({ ok: true, value: { ok: true } })
    const listed = await invokeProcedure(world.router, 'listOwnNotifiers', ANN, {})
    expect(listed).toMatchObject({
      ok: true,
      value: {
        notifiers: [
          {
            id,
            name: 'Tablet',
            kind: 'ntfy',
            enabled: false,
            settings: { serverUrl: 'https://b.example', topic: { set: true } },
          },
        ],
      },
    })
    // Neither the secret nor the owner key leaves the hub.
    expect(JSON.stringify(listed)).not.toMatch(/t0p|ownerUserId/)
    expect((await stateOf(world))[0]?.formValues['ownerUserId']).toBe('ann')
    expect(await invokeProcedure(world.router, 'testOwnNotifier', ANN, { notifierId: id })).toEqual(
      { ok: true, value: { outcome: 'delivered' } },
    )
    expect(world.sent).toEqual([{ kind: 'ntfy', config: {}, targetId: id }])
    expect(
      await invokeProcedure(world.router, 'deleteOwnNotifier', ANN, { notifierId: id }),
    ).toEqual({ ok: true, value: { ok: true } })
    expect(await stateOf(world)).toEqual([])
  })

  it.each([
    ['a token of a person', credential('ann')],
    ['a device credential', credential('ann', { deviceBinding: 7 })],
    ['a token of an administrator', makeCtx('admin', { id: 'ann', interactive: false })],
    ['nobody', makeCtx('anonymous')],
  ])('%s is refused by every method and nothing changes', async (_who, ctx) => {
    const world = await makeWorld()
    const id = await create(world, ANN)
    const before = await stateOf(world)
    for (const method of METHODS) {
      expect(await invokeProcedure(world.router, method, ctx, inputFor(method, id))).toMatchObject({
        ok: false,
      })
    }
    expect(await stateOf(world)).toEqual(before)
    expect(world.sent).toEqual([])
  })

  it.each([
    ['another person', BOB],
    ['an administrator', ROOT],
  ])("%s gets the same refusal for somebody's notifier and for none", async (_who, ctx) => {
    const world = await makeWorld()
    const id = await create(world, ANN)
    const { id: nobodys } = await world.door.createInstance({ name: 'House', kind: 'ntfy' })
    const before = await stateOf(world)
    expect(await invokeProcedure(world.router, 'listOwnNotifiers', ctx, {})).toMatchObject({
      value: { notifiers: ctx === ROOT ? [{ id: nobodys }] : [] },
    })
    for (const method of ['updateOwnNotifier', 'deleteOwnNotifier', 'testOwnNotifier'] as const) {
      const foreign = await invokeProcedure(world.router, method, ctx, inputFor(method, id))
      expect(foreign).toMatchObject({ ok: false, message: 'This is not one of your notifiers' })
      expect(await invokeProcedure(world.router, method, ctx, inputFor(method, 'none'))).toEqual(
        foreign,
      )
    }
    expect(await stateOf(world)).toEqual(before)
    expect(world.sent).toEqual([])
  })

  it.each<readonly [string, object]>([
    ['the owner', { settings: { ownerUserId: 'bob' } }],
    ['a field its form does not have', { settings: { surprise: 1 } }],
    ['the owner beside the settings', { ownerUserId: 'bob' }],
    ['too much text', { settings: { serverUrl: 'x'.repeat(20_000) } }],
    [
      'a reference to a stored secret',
      { settings: { serverUrl: { $secret: 'secret://x', v: 1 } } },
    ],
    ['a nested one', { settings: { tags: [{ deep: { $secret: 'secret://x', v: 1 } }] } }],
    ['no name', { name: '  ' }],
  ])('refuses %s on a create and on a change', async (_what, over) => {
    const world = await makeWorld()
    const id = await create(world, ANN)
    const before = await stateOf(world)
    expect(
      await invokeProcedure(world.router, 'createOwnNotifier', ANN, { ...NTFY, ...over }),
    ).toMatchObject({ ok: false })
    expect(
      await invokeProcedure(world.router, 'updateOwnNotifier', ANN, { notifierId: id, ...over }),
    ).toMatchObject({ ok: false })
    expect(await stateOf(world)).toEqual(before)
  })

  it('refuses a kind the addon does not offer, and a kind on a change', async () => {
    const world = await makeWorld()
    const id = await create(world, ANN)
    const before = await stateOf(world)
    for (const [method, input] of [
      ['createOwnNotifier', { ...NTFY, kind: 'group' }],
      ['updateOwnNotifier', { notifierId: id, kind: 'webhook' }],
      // Values in a test would make the hub try any address the person types.
      ['testOwnNotifier', { notifierId: id, values: { serverUrl: 'https://c.example' } }],
      ['testOwnNotifier', { notifierId: null }],
    ] as const) {
      expect(await invokeProcedure(world.router, method, ANN, input)).toMatchObject({ ok: false })
    }
    expect(await stateOf(world)).toEqual(before)
    expect(world.sent).toEqual([])
  })

  it('a person cannot pick the mail sender, and keeps the one an administrator picked', async () => {
    const world = await makeWorld()
    const mail = {
      name: 'Mail',
      kind: 'email',
      settings: { to: 'a@b.example', sendWith: 'smtp-1' },
    }
    expect(await invokeProcedure(world.router, 'createOwnNotifier', ANN, mail)).toMatchObject({
      ok: false,
      message: expect.stringContaining('sendWith'),
    })
    const { id } = await world.door.createInstance({
      name: 'Mail',
      kind: 'email',
      values: { ...mail.settings, ownerUserId: 'ann' },
      caller: ADMIN,
    })
    const change = (sendWith: string) =>
      invokeProcedure(world.router, 'updateOwnNotifier', ANN, {
        notifierId: id,
        settings: { to: 'c@b.example', sendWith },
      })
    expect(await change('smtp-2')).toMatchObject({ ok: false })
    expect(await change('smtp-1')).toMatchObject({ ok: true })
    // An administrator picks one for their own notifier, as everywhere else.
    expect(await invokeProcedure(world.router, 'createOwnNotifier', ROOT, mail)).toMatchObject({
      ok: true,
    })
    expect((await world.door.getInstance({ id }))?.formValues).toMatchObject({
      to: 'c@b.example',
      sendWith: 'smtp-1',
    })
  })

  it('a secret sent back as it was shown stays, and one left out stays', async () => {
    const world = await makeWorld()
    const id = await create(world, ANN)
    const shown = (await stateOf(world))[0]?.formValues['topic']
    for (const settings of [{ topic: shown }, { serverUrl: 'https://b.example' }]) {
      expect(
        await invokeProcedure(world.router, 'updateOwnNotifier', ANN, { notifierId: id, settings }),
      ).toMatchObject({ ok: true })
      expect((await stateOf(world))[0]?.formValues['topic']).toEqual(shown)
    }
  })

  it('stops at the most notifiers one person may have, two creates at once included', async () => {
    const world = await makeWorld()
    const answers = await Promise.all(
      Array.from({ length: OWN_NOTIFIERS_MAX + 5 }, () =>
        invokeProcedure(world.router, 'createOwnNotifier', ANN, NTFY),
      ),
    )
    expect(answers.filter((answer) => answer.ok)).toHaveLength(OWN_NOTIFIERS_MAX)
    expect(await stateOf(world)).toHaveLength(OWN_NOTIFIERS_MAX)
    await create(world, BOB)
  })

  it('a notifier something still uses is not deleted, and the person is not told by what', async () => {
    const world = await makeWorld()
    const id = await create(world, ANN)
    world.links.push(id)
    const answer = await invokeProcedure(world.router, 'deleteOwnNotifier', ANN, { notifierId: id })
    expect(answer).toMatchObject({ ok: false, message: expect.stringContaining('in use') })
    expect(JSON.stringify(answer)).not.toMatch(/Secret rule|l-1/)
    expect(await stateOf(world)).toHaveLength(1)
  })

  it('bounds how often a person may write and test, per person', async () => {
    const world = await makeWorld({ limits: ownNotifierLimits() })
    const id = await create(world, ANN)
    const flood = async (method: Method, times: number) => {
      const answers = await Promise.all(
        Array.from({ length: times }, () =>
          invokeProcedure(world.router, method, ANN, inputFor(method, id)),
        ),
      )
      return answers.filter((answer) => answer.ok).length
    }
    expect(await flood('testOwnNotifier', 30)).toBeLessThan(10)
    expect(world.sent.length).toBeLessThan(10)
    expect(await flood('updateOwnNotifier', 60)).toBeLessThan(30)
    expect(await flood('listOwnNotifiers', 200)).toBeLessThan(100)
    await create(world, BOB)
  })

  it('a failed test says why, briefly', async () => {
    const world = await makeWorld({ sends: { success: false, error: 'x'.repeat(5_000) } })
    const id = await create(world, ANN)
    const answer = await invokeProcedure(world.router, 'testOwnNotifier', ANN, { notifierId: id })
    expect(answer).toMatchObject({ ok: true, value: { outcome: 'failed' } })
    expect(JSON.stringify(answer).length).toBeLessThan(400)
  })
})
