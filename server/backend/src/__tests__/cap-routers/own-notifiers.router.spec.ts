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
  readonly failWrites: (message: string) => void
  /** Every read, or every delete, of the door fails with this. */
  readonly fail: (what: 'read' | 'delete', message: string) => void
  /** Runs once, while the provider reads what the kind is. */
  readonly meanwhile: (work: () => Promise<unknown>) => void
  /** What the door was asked, in order. */
  readonly asked: string[]
  readonly logged: () => unknown
}

async function makeWorld(
  options: {
    readonly limits?: OwnNotifierLimits
    readonly sends?: SendResult
    /** The kinds do not say what a person may do, as those of an older addon. */
    readonly silent?: boolean
    /** The door answers a row to whoever asks. */
    readonly careless?: boolean
  } = {},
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
      descriptors: notifierDescriptors().map(({ person, ...kind }) =>
        options.silent === true ? kind : { ...kind, ...(person === undefined ? {} : { person }) },
      ),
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
  const failures = new Map<string, string>()
  const asked: string[] = []
  let meanwhile: (() => Promise<unknown>) | null = null
  const failing =
    <I, O>(what: string, name: string, work: (input: I) => Promise<O>) =>
    async (input: I): Promise<O> => {
      asked.push(name)
      const failure = failures.get(what)
      if (failure !== undefined) throw new Error(failure)
      return work(input)
    }
  const door = guardInstanceDeletes(
    {
      ...own,
      createInstance: failing('write', 'create', own.createInstance),
      updateInstance: failing('write', 'update', own.updateInstance),
      deleteInstance: failing('delete', 'delete', own.deleteInstance),
      listInstances: failing('read', 'list', own.listInstances),
      getInstance: failing('read', 'get', (input) =>
        own.getInstance(options.careless === true ? { id: input.id } : input),
      ),
      describe: async () => {
        const work = meanwhile
        meanwhile = null
        await work?.()
        return own.describe()
      },
    },
    new InstanceLinksIndex(() => [{ addonId: 'linker', provider: linker }]),
  )
  const capabilities = new CapabilityRegistry(logger())
  capabilities.declareCapability(integrationInstancesCapability)
  capabilities.registerProvider('integration-instances', NOTIFIERS_ADDON_ID, door)
  const log = logger()
  const provider = createOwnNotifiers({
    door: () => registeredInstancesDoor(capabilities, NOTIFIERS_ADDON_ID),
    limits: options.limits ?? NO_LIMITS,
    now: () => 0,
    logger: log,
  })
  return {
    router: buildMountedCapRouterForTest('notification-groups', () => provider),
    door,
    sent,
    links,
    failWrites: (message) => {
      failures.set('write', message)
    },
    fail: (what, message) => {
      failures.set(what, message)
    },
    meanwhile: (work) => {
      meanwhile = work
    },
    asked,
    logged: () => vi.mocked(log.warn).mock.calls,
  }
}

const NTFY = {
  name: 'My phone',
  kind: 'ntfy',
  settings: { topic: 't0p', tags: ['door'] },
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
    const update = { notifierId: id, name: 'Tablet', settings: { tags: ['bell'] } }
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
            settings: { tags: ['bell'], topic: { set: true, $secret: null } },
            hidden: [],
            editable: expect.arrayContaining(['topic', 'tags']),
          },
        ],
      },
    })
    // Neither the secret nor the owner key leaves the hub.
    expect(JSON.stringify(listed)).not.toMatch(/t0p|ownerUserId|secret:\/\//)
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
    // What an account link carries: the person consented to it, but it is not a login session.
    [
      'an account link',
      { ...credential('ann'), user: { ...credential('ann').user!, userDelegated: true } },
    ],
    [
      'an account link with everything the person was given',
      { ...ANN, user: { ...ANN.user!, interactive: false, userDelegated: true } },
    ],
    [
      "an administrator's account link",
      { ...ROOT, user: { ...ROOT.user!, isAdmin: false, interactive: false, userDelegated: true } },
    ],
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
    ['too much text', { settings: { tags: ['x'.repeat(20_000)] } }],
    ['a server of its own', { settings: { serverUrl: 'https://c.example' } }],
    ['a reference to a stored secret', { settings: { topic: { $secret: 'secret://x', v: 1 } } }],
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

  /** An administrator's notifier handed to a person: `values` are what the administrator typed. */
  async function given(world: World, kind: string, values: Record<string, unknown>) {
    const { id } = await world.door.createInstance({
      name: 'Given',
      kind,
      values: { ...values, ownerUserId: 'ann' },
      caller: ADMIN,
    })
    return id
  }
  const change = (world: World, notifierId: string, input: object) =>
    invokeProcedure(world.router, 'updateOwnNotifier', ANN, { notifierId, ...input })

  it.each([
    ['webhook', { url: 'https://a.example/x' }],
    ['gotify', { serverUrl: 'https://a.example', appToken: 'a' }],
    ['discord', { webhookUrl: 'https://a.example/x' }],
    ['email', { to: 'a@b.example', sendWith: 'smtp-1' }],
  ])('only an administrator adds a %s notifier', async (kind, settings) => {
    const world = await makeWorld()
    const input = { name: 'N', kind, settings }
    const refused = await invokeProcedure(world.router, 'createOwnNotifier', ANN, input)
    expect(refused).toMatchObject({ ok: false, message: expect.stringContaining('administrator') })
    // Not with the free address left out either: it would be filled in later.
    expect(
      await invokeProcedure(world.router, 'createOwnNotifier', ANN, { ...input, settings: {} }),
    ).toMatchObject({ ok: false })
    expect(await stateOf(world)).toEqual([])
    expect(await invokeProcedure(world.router, 'createOwnNotifier', ROOT, input)).toMatchObject({
      ok: true,
    })
  })

  it('a kind that says nothing is for administrators, whatever its name', async () => {
    const world = await makeWorld({ silent: true })
    expect(await invokeProcedure(world.router, 'createOwnNotifier', ANN, NTFY)).toMatchObject({
      ok: false,
    })
    const id = await given(world, 'ntfy', { topic: 't0p', tags: ['door'] })
    expect(await change(world, id, { settings: { tags: ['bell'] } })).toMatchObject({ ok: false })
    expect(await change(world, id, { name: 'Mine', enabled: false })).toMatchObject({ ok: true })
  })

  it.each<readonly [string, Record<string, unknown>, Record<string, unknown>, string[]]>([
    [
      'gotify',
      { serverUrl: 'http://10.0.0.9', appToken: 's3cret', defaultPriority: 3 },
      { defaultPriority: 5 },
      ['serverUrl', 'appToken'],
    ],
    [
      'webhook',
      { url: 'http://10.0.0.9/x', method: 'POST', headers: [{ name: 'X-A', value: 's3cret' }] },
      {},
      ['url', 'method', 'headers'],
    ],
    // A kind a person may add, but this one points at a server of the administrator's.
    [
      'ntfy',
      { serverUrl: 'http://10.0.0.9', topic: 's3cret', token: 's3cret', tags: ['door'] },
      { tags: ['bell'] },
      ['serverUrl', 'topic', 'token'],
    ],
  ])('a %s notifier an administrator aimed: name, switch and preferences only, the rest hidden', async (kind, values, preferences, locked) => {
    const world = await makeWorld()
    const id = await given(world, kind, values)
    const listed = await invokeProcedure(world.router, 'listOwnNotifiers', ANN, {})
    expect(JSON.stringify(listed)).not.toMatch(/10\.0\.0\.9|s3cret|X-A|secret:/)
    expect(listed).toMatchObject({
      value: { notifiers: [{ id, hidden: expect.arrayContaining(locked) }] },
    })
    const before = await world.door.getInstance({ id })
    for (const key of [...locked, 'user', 'surprise']) {
      for (const value of ['https://c.example', '', null, before?.formValues[key], undefined]) {
        if (value === undefined) continue
        expect(await change(world, id, { settings: { [key]: value } })).toMatchObject({
          ok: false,
        })
      }
    }
    expect(await change(world, id, { kind: 'telegram', settings: {} })).toMatchObject({
      ok: false,
    })
    expect(await world.door.getInstance({ id })).toEqual(before)
    expect(
      await change(world, id, { name: 'Mine', enabled: false, settings: preferences }),
    ).toMatchObject({ ok: true })
    expect(await world.door.getInstance({ id })).toMatchObject({
      name: 'Mine',
      enabled: false,
      formValues: { ...before?.formValues, ...preferences, name: 'Mine' },
    })
  })

  it.each<
    readonly [string, Record<string, unknown>, Record<string, unknown>, Record<string, unknown>]
  >([
    [
      'telegram',
      { botToken: 's3cret', chatId: '1' },
      { chatId: '999' },
      { botToken: 'mine', chatId: '999' },
    ],
    [
      'pushover',
      { appToken: 's3cret', userOrGroupKey: 'u' },
      { userOrGroupKey: 'x' },
      { appToken: 'mine', userOrGroupKey: 'x' },
    ],
    [
      'whatsapp',
      { idInstance: '1101', apiTokenInstance: 's3cret', chatId: '1@c.us', acknowledgeToS: true },
      { chatId: '9@c.us' },
      { chatId: '9@c.us', apiTokenInstance: 'mine' },
    ],
    [
      'zentik',
      { authMode: 'accessToken', accessToken: 's3cret', bucketId: 'b' },
      { bucketId: 'x' },
      { bucketId: 'x', accessToken: 'mine' },
    ],
    ['ntfy', { topic: 't', token: 's3cret' }, { topic: 'x' }, { topic: 'x', token: 'mine' }],
  ])('a %s notifier made with an administrator’s secret is not sent elsewhere with that secret', async (kind, values, elsewhere, retyped) => {
    const world = await makeWorld()
    const id = await given(world, kind, values)
    const before = await world.door.getInstance({ id })
    const [secret = ''] = Object.keys(retyped).filter((key) => retyped[key] === 'mine')
    const shown = { set: true, $secret: null, v: 1 }
    for (const settings of [
      elsewhere,
      { ...elsewhere, [secret]: '' },
      { ...elsewhere, [secret]: shown },
      { ...elsewhere, [secret]: before?.formValues[secret] },
      // Text the store reads as "keep the stored secret".
      { ...elsewhere, [secret]: '***' },
      { ...elsewhere, [secret]: '__dominevo_redacted__' },
    ]) {
      expect(await change(world, id, { settings })).toMatchObject({
        ok: false,
        message: expect.stringContaining('again'),
      })
    }
    expect(await world.door.getInstance({ id })).toEqual(before)
    // What the app sends for a renamed notifier: the settings as they were shown.
    const listed = await invokeProcedure(world.router, 'listOwnNotifiers', ANN, {})
    const rows: unknown = Reflect.get(Object(Reflect.get(listed, 'value')), 'notifiers')
    const same: unknown = Array.isArray(rows) ? Reflect.get(Object(rows[0]), 'settings') : null
    expect(await change(world, id, { name: 'Mine', enabled: false, settings: same })).toMatchObject(
      { ok: true },
    )
    expect(await change(world, id, { settings: retyped })).toMatchObject({ ok: true })
  })

  it('a person’s change is judged on the notifier as it is when it is written', async () => {
    const world = await makeWorld()
    const id = await given(world, 'ntfy', { topic: 't' })
    world.meanwhile(() =>
      world.door.updateInstance({
        id,
        values: { serverUrl: 'http://10.0.0.9' },
        caller: ADMIN,
      }),
    )
    expect(await change(world, id, { settings: { topic: 'x' } })).toMatchObject({ ok: false })
  })

  it('two changes of one notifier are read, judged and written one after the other', async () => {
    const world = await makeWorld()
    const id = await create(world, ANN)
    world.asked.length = 0
    await Promise.all(['a', 'b'].map((tag) => change(world, id, { settings: { tags: [tag] } })))
    const writes = world.asked.flatMap((name, at) => (name === 'update' ? [at] : []))
    expect(writes).toHaveLength(2)
    expect(world.asked.slice(writes[0], writes[1])).toContain('get')
  })

  it.each([
    ['a stored one', (ref: unknown) => ref],
    ['none', () => ({ $secret: null, v: 1, set: true })],
    ['a nested one', (ref: unknown) => [{ deep: ref }]],
  ])('no secret reference (%s) goes in a field that is not a password', async (_what, of) => {
    const world = await makeWorld()
    const id = await create(world, ANN)
    const ref = (await stateOf(world))[0]?.formValues['topic']
    expect(JSON.stringify(ref)).toContain('$secret')
    for (const [ctx, settings] of [
      [ANN, { tags: of(ref) }],
      [ANN, { tags: [of(ref)] }],
      // Nor another password's: a token is not a topic.
      [ANN, { token: ref }],
    ] as const) {
      expect(
        await invokeProcedure(world.router, 'updateOwnNotifier', ctx, { notifierId: id, settings }),
      ).toMatchObject({ ok: false })
    }
    // One that is there already is not shown by its name.
    await world.door.updateInstance({
      id,
      values: { tags: [{ $secret: 'secret://a/b', v: 1 }] },
      caller: ADMIN,
    })
    const listed = await invokeProcedure(world.router, 'listOwnNotifiers', ANN, {})
    expect(listed).toMatchObject({ ok: true })
    expect(JSON.stringify(listed)).not.toContain('secret://')
  })

  it('the owner is checked here too, not only by the door', async () => {
    const world = await makeWorld({ careless: true })
    const id = await create(world, ANN)
    const before = await stateOf(world)
    for (const method of ['updateOwnNotifier', 'deleteOwnNotifier', 'testOwnNotifier'] as const) {
      expect(await invokeProcedure(world.router, method, BOB, inputFor(method, id))).toMatchObject({
        ok: false,
        message: 'This is not one of your notifiers',
      })
    }
    expect(await stateOf(world)).toEqual(before)
    expect(world.sent).toEqual([])
  })

  it('a door that cannot read or delete tells a person nothing of what it says', async () => {
    const words = 'no answer from http://10.0.0.9 for secret://a/b'
    for (const [what, methods] of [
      ['delete', ['deleteOwnNotifier']],
      ['read', METHODS],
    ] as const) {
      const world = await makeWorld()
      const id = await create(world, ANN)
      world.fail(what, words)
      for (const method of methods) {
        const answer = await invokeProcedure(world.router, method, ANN, inputFor(method, id))
        expect(answer, method).toMatchObject({ ok: false })
        expect(JSON.stringify(answer), method).not.toMatch(/10\.0|secret:/)
      }
      expect(JSON.stringify(world.logged())).toContain('no answer from')
    }
  })

  it('an administrator is shown and changes everything of their own', async () => {
    const world = await makeWorld()
    const id = await create(world, ROOT, {
      name: 'G',
      kind: 'gotify',
      settings: { serverUrl: 'https://a.example', appToken: 'x' },
    })
    expect(await invokeProcedure(world.router, 'listOwnNotifiers', ROOT, {})).toMatchObject({
      value: { notifiers: [{ hidden: [], settings: { serverUrl: 'https://a.example' } }] },
    })
    expect(
      await invokeProcedure(world.router, 'updateOwnNotifier', ROOT, {
        notifierId: id,
        settings: { serverUrl: 'https://b.example', appToken: 'y' },
      }),
    ).toMatchObject({ ok: true })
  })

  it('the door that refuses a write tells a person nothing of what it says', async () => {
    const world = await makeWorld()
    const id = await create(world, ANN)
    world.failWrites('cannot reach http://10.0.0.9 with s3cret')
    for (const answer of [
      await change(world, id, { name: 'X' }),
      await invokeProcedure(world.router, 'createOwnNotifier', ANN, NTFY),
    ]) {
      expect(answer).toMatchObject({ ok: false })
      expect(JSON.stringify(answer)).not.toMatch(/10\.0|s3cret/)
    }
  })

  it('an ordinary person reaches neither the discovery nor the probe', async () => {
    const reached = vi.fn(async () => [])
    const outputs = buildMountedCapRouterForTest('notification-output', () => ({
      discoverTargets: reached,
      probeTargetConfig: reached,
      testTarget: reached,
    }))
    const input = { kind: 'ntfy', config: { serverUrl: 'http://10.0.0.9' }, targetId: 'n' }
    for (const method of ['discoverTargets', 'probeTargetConfig', 'testTarget']) {
      expect(await invokeProcedure(outputs, method, ANN, input)).toMatchObject({
        ok: false,
        code: 'FORBIDDEN',
      })
    }
    expect(reached).not.toHaveBeenCalled()
  })

  it('a secret sent back as it was shown stays, and one left out stays', async () => {
    const world = await makeWorld()
    const id = await create(world, ANN)
    const shown = (await stateOf(world))[0]?.formValues['topic']
    for (const settings of [{ topic: shown }, { tags: ['bell'] }]) {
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

  it.each([
    ['HTTP 401 Unauthorized from http://10.0.0.9 s3cret', 'refused'],
    ['request failed: timed out after 10000 ms', 'timed-out'],
    ['request failed: ECONNREFUSED 10.0.0.9:22 s3cret', 'not-delivered'],
  ])('a failed test (%s) gives a person a fixed reason only', async (error, reason) => {
    const world = await makeWorld({ sends: { success: false, error } })
    const id = await create(world, ANN)
    expect(await invokeProcedure(world.router, 'testOwnNotifier', ANN, { notifierId: id })).toEqual(
      {
        ok: true,
        value: { outcome: 'failed', reason },
      },
    )
    expect(JSON.stringify(world.logged())).toContain(error.slice(0, 8))
    const roots = await create(world, ROOT)
    expect(
      await invokeProcedure(world.router, 'testOwnNotifier', ROOT, { notifierId: roots }),
    ).toMatchObject({ value: { outcome: 'failed', reason, error } })
  })

  it('what the remote side said is in the log without a credential, and never for the person', async () => {
    const error = 'request failed: https://ann:hunter2@a.example/botS3CRET/send?key=S3CRET refused'
    const world = await makeWorld({ sends: { success: false, error } })
    const id = await create(world, ANN)
    const answer = await invokeProcedure(world.router, 'testOwnNotifier', ANN, { notifierId: id })
    expect(answer).toEqual({ ok: true, value: { outcome: 'failed', reason: 'not-delivered' } })
    const logged = JSON.stringify(world.logged())
    expect(logged).toContain('a.example')
    expect(logged).not.toMatch(/S3CRET|hunter2/)
  })
})
