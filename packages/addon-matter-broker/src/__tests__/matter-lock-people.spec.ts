/**
 * The names Dominevo gives a lock's users, and when the user table is read by itself
 * (planning#1683, D1303) - through a real endpoint device, its events and its provider.
 */
import {
  DeviceType,
  EventCategory,
  EventFireSchema,
  type ILockCredentialsProvider,
  type LockControlStatus,
  type LockCredentialsStatus,
} from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AUTO_READ_FAILED_KEY,
  AUTO_READ_QUIET_MS,
  AUTO_READ_RETRY_MS,
} from '../matter-lock-auto-read.js'
import { MatterAttributeId } from '../matter-attr-decode.js'
import { MatterClusterId } from '../matter-cluster-mapping.js'
import type { MatterEventReport, MatterNodeSnapshot } from '../matter-controller.js'
import { DoorLockEventId } from '../matter-event-decode.js'
import { matterCommands, matterNodes } from '../matter-gateway.js'
import { LOCK_USER_NAMES_KEY, NAME_BOUND_MS } from '../matter-lock-person-names.js'
import { matterLockPorts } from '../matter-lock-ports.js'
import { activeEndpoint, FIXTURE_DEVICE_ID, type DeviceFixture } from './matter-device-fixture.js'

const lock = {
  type: DeviceType.Lock,
  capabilities: ['lock-control', 'event-emitter'],
} as const
const ID = { deviceId: FIXTURE_DEVICE_ID }
const USER_FEATURE = 0x100

const report = (attributeId: number, value: unknown) =>
  matterNodes.recordAttribute('b1', {
    nodeId: '1',
    endpointId: 1,
    clusterId: MatterClusterId.DoorLock,
    attributeId,
    value,
  })
const withUserTable = () => report(0xfffc, USER_FEATURE)

const event = (
  eventId: number,
  value: unknown,
  over: Partial<Pick<MatterEventReport, 'eventNumber' | 'timestampMs'>> = {},
): MatterEventReport => ({
  nodeId: '1',
  endpointId: 1,
  clusterId: MatterClusterId.DoorLock,
  eventId,
  eventNumber: null,
  timestampMs: null,
  value,
  ...over,
})
/** The lock's own word that user slot `userIndex` changed: 0 = added, 1 = cleared, 2 = edited. */
const userChange = (
  userIndex: number,
  dataOperationType: number,
  over: Partial<Pick<MatterEventReport, 'eventNumber' | 'timestampMs'>> = {},
) =>
  matterNodes.recordEvent(
    'b1',
    event(DoorLockEventId.LockUserChange, { lockDataType: 2, dataOperationType, userIndex }, over),
  )
/** A badge opens the lock as user `userIndex`. */
const badge = (userIndex: number) =>
  matterNodes.recordEvent(
    'b1',
    event(DoorLockEventId.LockOperation, {
      lockOperationType: 1,
      operationSource: 3,
      userIndex,
      credentials: [{ credentialType: 2, credentialIndex: 1 }],
    }),
  )

/** The lock's own user table; `asked` lists every slot GetUser was asked for. */
function wireTable(users: Record<number, string | null>, options: { fail?: boolean } = {}) {
  const asked: number[] = []
  /** What GetUser says of who holds a slot, beside the name. */
  const holders = new Map<number, { userUniqueId?: number; credentials?: unknown }>()
  const table = new Map(Object.entries(users).map(([k, v]) => [Number(k), v]))
  matterCommands.setDispatcher(async (_brokerId, invocation) => {
    const userIndex = Number(invocation.args?.['userIndex'])
    if (invocation.commandName === 'clearUser') table.delete(userIndex)
    if (invocation.commandName !== 'getUser') return undefined
    asked.push(userIndex)
    if (options.fail === true) throw new Error('node unreachable')
    const next = [...table.keys()].filter((k) => k > userIndex).toSorted((a, b) => a - b)[0]
    return {
      userIndex,
      userName: table.get(userIndex) ?? null,
      userStatus: table.has(userIndex) ? 1 : 0,
      credentials: null,
      ...holders.get(userIndex),
      nextUserIndex: next ?? null,
    }
  })
  return { asked, table, holders }
}

/** A name as the addon keeps it, given at the beginning of time. */
const stored = (slot: number, name: string) => ({
  [LOCK_USER_NAMES_KEY]: {
    [String(slot)]: {
      assignment: { kind: 'name', name },
      given: { at: 0, event: null },
      holder: null,
    },
  },
})
const slotsNamed = (store: Record<string, unknown>) =>
  Object.keys(Object(store[LOCK_USER_NAMES_KEY]))

interface Household {
  readonly store: Record<string, unknown>
  readonly accounts: Map<string, string>
}

function bindHousehold(
  store: Record<string, unknown> = {},
  accounts: Map<string, string> = new Map(),
): Household {
  matterLockPorts.bind({
    readStore: async () => ({ ...store }),
    writeStore: async (_id, patch) => {
      Object.assign(store, patch)
    },
    accountNames: async () => new Map(accounts),
  })
  return { store, accounts }
}

function isCredentials(value: object | undefined): value is ILockCredentialsProvider {
  return value !== undefined && 'setUserName' in value && 'listUserNames' in value
}
function credentials(fx: DeviceFixture): ILockCredentialsProvider {
  const provider = fx.providers.get('lock-credentials')
  if (!isCredentials(provider)) throw new Error('lock-credentials is not registered')
  return provider
}

async function lastName(fx: DeviceFixture): Promise<string | null | undefined> {
  await new Promise((resolve) => setTimeout(resolve, 5))
  const provider = fx.providers.get('lock-control')
  if (provider === undefined || !('getStatus' in provider)) return undefined
  const getStatus = provider.getStatus
  if (typeof getStatus !== 'function') return undefined
  const status: LockControlStatus = await getStatus.call(provider, ID)
  return status.lastOperation?.principal?.name
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 10))
const readLines = (fx: DeviceFixture) =>
  fx.logs.filter((l) => l.level !== 'debug' && l.message.includes('user table'))

const nodeOf = (online: boolean): MatterNodeSnapshot => ({
  nodeId: '1',
  label: 'lock',
  online,
  endpoints: [{ endpointId: 1, clusterIds: [MatterClusterId.DoorLock], deviceTypeIds: [] }],
})

const TABLE: LockCredentialsStatus = {
  supported: true,
  users: [1, 2].map((userIndex) => ({
    userIndex,
    name: null,
    enabled: true,
    credentials: [],
    readOnly: null,
  })),
  maxUsers: 10,
  refreshedAt: 1_000,
}

afterEach(() => {
  vi.restoreAllMocks()
  matterNodes.clear()
  matterCommands.clear()
  matterLockPorts.clear()
})

describe('the name Dominevo gives a lock user', () => {
  const booted = () => activeEndpoint({ ...lock, restored: { 'lock-credentials': TABLE } })

  it('names the user of the next operation, and nothing is written to the lock', async () => {
    const { store } = bindHousehold()
    const { asked } = wireTable({ 1: null, 2: null })
    const fx = await booted()
    expect(
      await credentials(fx).setUserName({
        ...ID,
        userIndex: 2,
        assignment: { kind: 'name', name: 'Ada' },
      }),
    ).toEqual({ ok: true, userIndex: 2 })
    badge(2)
    expect(await lastName(fx)).toBe('Ada')
    expect(slotsNamed(store)).toEqual(['2'])
    expect(asked).toEqual([])
  })

  it('wins over the name the lock stores, which is used again when it is taken away', async () => {
    bindHousehold()
    wireTable({ 1: 'LOCKNAME', 2: null })
    const fx = await activeEndpoint({
      ...lock,
      restored: {
        'lock-credentials': {
          ...TABLE,
          users: TABLE.users.map((u) => (u.userIndex === 1 ? { ...u, name: 'LOCKNAME' } : u)),
        },
      },
    })
    const set = (assignment: { kind: 'name'; name: string } | null) =>
      credentials(fx).setUserName({ ...ID, userIndex: 1, assignment })
    badge(1)
    expect(await lastName(fx)).toBe('LOCKNAME')
    await set({ kind: 'name', name: 'Ada' })
    badge(1)
    expect(await lastName(fx)).toBe('Ada')
    await set(null)
    badge(1)
    expect(await lastName(fx)).toBe('LOCKNAME')
  })

  it("an account's name follows the account, and is nobody once the account is gone", async () => {
    const { accounts } = bindHousehold({}, new Map([['acc-1', 'Ada']]))
    wireTable({ 1: null })
    const fx = await booted()
    const naming = { ...ID, userIndex: 1, assignment: { kind: 'account', accountId: 'acc-1' } }
    await credentials(fx).setUserName({
      ...naming,
      assignment: { kind: 'account', accountId: 'acc-1' },
    })
    badge(1)
    expect(await lastName(fx)).toBe('Ada')
    accounts.set('acc-1', 'Ada L.')
    badge(1)
    expect(await lastName(fx)).toBe('Ada L.')
    accounts.delete('acc-1')
    badge(1)
    expect(await lastName(fx)).toBeNull()
    expect((await credentials(fx).listUserNames(ID)).names).toEqual([
      { userIndex: 1, assignment: naming.assignment, name: null },
    ])
    // The id never leaves in an event or a log line.
    expect(JSON.stringify([fx.emitted, fx.logs])).not.toContain('acc-1')
  })

  it('refuses an account that does not exist', async () => {
    bindHousehold()
    wireTable({ 1: null })
    const fx = await booted()
    expect(
      await credentials(fx).setUserName({
        ...ID,
        userIndex: 1,
        assignment: { kind: 'account', accountId: 'nobody' },
      }),
    ).toEqual({ ok: false, reason: 'not-found', code: null })
  })

  it('accounts that cannot be read keep the last known name, and never hold the fire', async () => {
    const { store, accounts } = bindHousehold({}, new Map([['acc-1', 'Ada']]))
    wireTable({ 1: null })
    const fx = await booted()
    await credentials(fx).setUserName({
      ...ID,
      userIndex: 1,
      assignment: { kind: 'account', accountId: 'acc-1' },
    })
    expect(accounts.size).toBe(1)
    matterLockPorts.bind({
      readStore: async () => store,
      writeStore: async () => undefined,
      accountNames: async () => {
        throw new Error('hub busy')
      },
    })
    badge(1)
    expect(await lastName(fx)).toBe('Ada')
  })

  it('survives a restart', async () => {
    bindHousehold(stored(2, 'Ada'))
    wireTable({ 1: null, 2: null })
    const fx = await booted()
    badge(2)
    expect(await lastName(fx)).toBe('Ada')
  })

  it('a slot that was emptied forgets the name: the next holder is somebody else', async () => {
    const named = stored(2, 'Ada')
    const { store } = bindHousehold({ ...named })
    wireTable({ 1: null, 2: null })
    const fx = await booted()
    await credentials(fx).deleteUser({ ...ID, userIndex: 2 })
    await flush()
    expect(store[LOCK_USER_NAMES_KEY]).toEqual({})
    // The lock says so itself, from its own keypad.
    Object.assign(store, named)
    const again = await activeEndpoint({ ...lock, restored: { 'lock-credentials': TABLE } })
    userChange(2, 1)
    await flush()
    expect((await credentials(again).listUserNames(ID)).names).toEqual([])
  })

  it('a walk that finds the slot empty forgets the name; an empty answer forgets nobody', async () => {
    const { store } = bindHousehold(stored(2, 'Ada'))
    const { table } = wireTable({})
    const fx = await booted()
    await credentials(fx).refreshUsers(ID)
    await flush()
    expect(slotsNamed(store)).toEqual(['2'])
    table.set(1, null)
    await credentials(fx).refreshUsers(ID)
    await flush()
    expect(store[LOCK_USER_NAMES_KEY]).toEqual({})
  })
})

describe('a slot that changed hands', () => {
  const HOUR = 60 * 60_000
  const names = async (fx: DeviceFixture) =>
    (await credentials(fx).listUserNames(ID)).names.map((n) => n.name)
  const booted = () => activeEndpoint({ ...lock, restored: { 'lock-credentials': TABLE } })

  it('the lock saying so late is heard late: cleared, or given to somebody, an hour ago', async () => {
    for (const operation of [1, 0]) {
      matterNodes.clear()
      bindHousehold(stored(2, 'Ada'))
      wireTable({ 1: null, 2: null })
      const fx = await booted()
      userChange(2, operation, { timestampMs: Date.now() - HOUR })
      await flush()
      expect(await names(fx)).toEqual([])
      badge(2)
      expect(await lastName(fx)).toBeNull()
    }
  })

  it('an edit of the user is not another person', async () => {
    bindHousehold(stored(2, 'Ada'))
    wireTable({ 1: null, 2: null })
    const fx = await booted()
    userChange(2, 2)
    await flush()
    expect(await names(fx)).toEqual(['Ada'])
  })

  it('a change from before the name was given does not take it away when it is replayed', async () => {
    bindHousehold()
    wireTable({ 1: null, 2: null })
    const fx = await booted()
    const give = () =>
      credentials(fx).setUserName({
        ...ID,
        userIndex: 2,
        assignment: { kind: 'name', name: 'Ada' },
      })
    await give()
    userChange(2, 1, { timestampMs: Date.now() - HOUR })
    await flush()
    expect(await names(fx)).toEqual(['Ada'])
    // A lock without a clock: its event numbers tell.
    badge(1)
    matterNodes.recordEvent('b1', event(0x7f, {}, { eventNumber: 50 }))
    await give()
    matterNodes.clear()
    const again = await booted()
    userChange(2, 1, { eventNumber: 40 })
    await flush()
    expect(await names(again)).toEqual(['Ada'])
    userChange(2, 1, { eventNumber: 51 })
    await flush()
    expect(await names(again)).toEqual([])
  })

  it.each([
    ['another unique id', { userUniqueId: 7 }, { userUniqueId: 8 }],
    [
      'none of the credentials it had',
      { credentials: [{ credentialType: 2, credentialIndex: 4 }] },
      { credentials: [{ credentialType: 1, credentialIndex: 9 }] },
    ],
  ])('a read that finds %s forgets the name', async (_what, before, after) => {
    bindHousehold()
    withUserTable()
    const { holders } = wireTable({ 1: null, 2: null })
    const fx = await booted()
    const read = async () => {
      await credentials(fx).refreshUsers(ID)
      await flush()
    }
    holders.set(2, before)
    await read()
    await credentials(fx).setUserName({
      ...ID,
      userIndex: 2,
      assignment: { kind: 'name', name: 'Ada' },
    })
    await read()
    expect(await names(fx)).toEqual(['Ada'])
    holders.set(2, after)
    await read()
    expect(await names(fx)).toEqual([])
  })

  it('a person who changes credentials one at a time stays that person', async () => {
    bindHousehold()
    withUserTable()
    const { holders } = wireTable({ 1: null, 2: null })
    const fx = await booted()
    const card = { credentialType: 2, credentialIndex: 4 }
    const finger = { credentialType: 3, credentialIndex: 1 }
    const read = async (credentialList: readonly unknown[]) => {
      holders.set(2, { credentials: credentialList })
      await credentials(fx).refreshUsers(ID)
      await flush()
    }
    await read([card])
    await credentials(fx).setUserName({
      ...ID,
      userIndex: 2,
      assignment: { kind: 'name', name: 'Ada' },
    })
    await read([card, finger])
    await read([finger])
    expect(await names(fx)).toEqual(['Ada'])
  })
})

describe('the order of the fires', () => {
  const fired = (fx: DeviceFixture) =>
    fx.emitted
      .filter((e) => e.category === EventCategory.EventEmitted)
      .map((e) => EventFireSchema.parse(e.data).eventType)
  const locksItself = () =>
    matterNodes.recordEvent(
      'b1',
      event(DoorLockEventId.LockOperation, { lockOperationType: 0, operationSource: 4 }),
    )
  const account = {
    [LOCK_USER_NAMES_KEY]: {
      '1': {
        assignment: { kind: 'account', accountId: 'acc-1' },
        given: { at: 0, event: null },
        holder: null,
      },
    },
  }

  it('a fire that needs no name stays behind one that waits for its own', async () => {
    let answer: (names: Map<string, string>) => void = () => undefined
    matterLockPorts.bind({
      readStore: async () => account,
      writeStore: async () => undefined,
      accountNames: () => new Promise((resolve) => (answer = resolve)),
    })
    wireTable({ 1: null })
    const fx = await activeEndpoint(lock)
    badge(1)
    locksItself()
    await flush()
    expect(fired(fx)).toEqual([])
    answer(new Map([['acc-1', 'Ada']]))
    await flush()
    expect(fired(fx)).toEqual(['unlocked', 'locked'])
  })

  it('accounts that never answer hold the fire for one second, not for good', async () => {
    matterLockPorts.bind({
      readStore: async () => account,
      writeStore: async () => undefined,
      accountNames: () => new Promise(() => undefined),
    })
    wireTable({ 1: null })
    const fx = await activeEndpoint(lock)
    const at = Date.now()
    badge(1)
    await vi.waitFor(() => expect(fired(fx)).toEqual(['unlocked']), {
      timeout: 3_000,
      interval: 10,
    })
    expect(Date.now() - at).toBeGreaterThanOrEqual(NAME_BOUND_MS - 20)
    expect(Date.now() - at).toBeLessThan(NAME_BOUND_MS + 500)
  })

  it('a fire that fails takes no other with it', async () => {
    matterLockPorts.bind({
      readStore: async () => account,
      writeStore: async () => undefined,
      accountNames: async () => new Map([['acc-1', 'Ada']]),
    })
    wireTable({ 1: null })
    const fx = await activeEndpoint(lock)
    const spy = vi.spyOn(fx.emitted, 'push').mockImplementationOnce(() => {
      throw new Error('bus down')
    })
    badge(1)
    await flush()
    expect(spy).toHaveBeenCalledTimes(1)
    const said = fx.logs.filter((l) => l.message.includes('could not be recorded'))
    expect(said.map((l) => l.tags)).toEqual([{ deviceId: FIXTURE_DEVICE_ID }])
    badge(1)
    locksItself()
    await flush()
    expect(fired(fx)).toEqual(['unlocked', 'locked'])
  })
})

describe('the user table is read by itself', () => {
  it('once, when it was never read and the lock names a user', async () => {
    bindHousehold()
    withUserTable()
    const { asked } = wireTable({ 1: 'Ada', 3: null })
    const fx = await activeEndpoint(lock)
    badge(1)
    await flush()
    expect(asked).toEqual([1, 3])
    expect((await credentials(fx).getStatus(ID)).users.map((u) => u.userIndex)).toEqual([1, 3])
    badge(1)
    badge(3)
    await flush()
    expect(asked).toEqual([1, 3])
    expect(readLines(fx)).toHaveLength(1)
    expect(readLines(fx)[0]?.tags).toEqual({ deviceId: FIXTURE_DEVICE_ID })
  })

  it('keeps the table a restart restored, and does not read it again', async () => {
    bindHousehold()
    withUserTable()
    const { asked } = wireTable({ 1: null, 2: null })
    const fx = await activeEndpoint({ ...lock, restored: { 'lock-credentials': TABLE } })
    expect(await credentials(fx).getStatus(ID)).toEqual(TABLE)
    badge(2)
    await flush()
    expect(asked).toEqual([])
  })

  it('when the lock names a slot the table does not hold', async () => {
    bindHousehold()
    withUserTable()
    const { asked } = wireTable({ 1: null, 2: null, 5: 'Eve' })
    const fx = await activeEndpoint({ ...lock, restored: { 'lock-credentials': TABLE } })
    badge(5)
    await flush()
    expect(asked).toEqual([1, 2, 5])
    badge(5)
    expect(await lastName(fx)).toBe('Eve')
    expect(asked).toEqual([1, 2, 5])
  })

  it('one read answers every new user: another one is not due for an hour', async () => {
    bindHousehold()
    withUserTable()
    const { asked, table } = wireTable({ 1: null, 2: null, 5: null, 6: null })
    await activeEndpoint({ ...lock, restored: { 'lock-credentials': TABLE } })
    badge(5)
    badge(6)
    await flush()
    expect(asked).toEqual([1, 2, 5, 6])
    table.set(7, null)
    table.set(8, null)
    asked.length = 0
    badge(7)
    badge(8)
    await flush()
    // Each asked for by itself, once: no walk.
    expect(asked).toEqual([7, 8])
    asked.length = 0
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + AUTO_READ_QUIET_MS + 1)
    badge(7)
    await flush()
    expect(asked).toEqual([1, 2, 5, 6, 7, 8])
  })

  it('a lock that is not known to be reachable is not woken by its own first state', async () => {
    for (const [online, reads] of [
      [undefined, []],
      [false, []],
      [true, [1]],
    ] as const) {
      matterNodes.clear()
      bindHousehold()
      if (online !== undefined) matterNodes.setNodes('b1', [nodeOf(online)])
      withUserTable()
      const { asked } = wireTable({ 1: null })
      await activeEndpoint(lock)
      report(MatterAttributeId.LockState, 1)
      await flush()
      expect([online, asked]).toEqual([online, reads])
    }
  })

  it('not again for a day after a read that did not help, even across a restart', async () => {
    const { store } = bindHousehold()
    withUserTable()
    // The table never holds slot 9: the walk ends, and is no help.
    const { asked } = wireTable({ 1: null, 2: null })
    const boot = () => activeEndpoint({ ...lock, restored: { 'lock-credentials': TABLE } })
    const fx = await boot()
    badge(9)
    await flush()
    expect(asked.filter((slot) => slot === 1)).toHaveLength(1)
    expect(store[AUTO_READ_FAILED_KEY]).toEqual(expect.any(Number))
    badge(9)
    await flush()
    // The first device is gone with its process.
    matterNodes.clear()
    withUserTable()
    expect(fx.logs.length).toBeGreaterThan(0)
    const again = await boot()
    badge(9)
    badge(9)
    await flush()
    expect(asked.filter((slot) => slot === 1)).toHaveLength(1)
    expect(readLines(again)).toHaveLength(1)
    expect(readLines(again)[0]?.message).toContain('not read')

    const later = Date.now() + AUTO_READ_RETRY_MS + 1
    vi.spyOn(Date, 'now').mockReturnValue(later)
    badge(9)
    await flush()
    expect(asked.filter((slot) => slot === 1).length).toBeGreaterThan(1)
  })

  it('a lock that does not answer is not asked again for a day', async () => {
    bindHousehold()
    withUserTable()
    const { asked } = wireTable({}, { fail: true })
    const fx = await activeEndpoint(lock)
    badge(1)
    await flush()
    const first = asked.length
    expect(first).toBe(1)
    expect((await credentials(fx).getStatus(ID)).refreshedAt).toBeNull()
    expect(readLines(fx).filter((l) => l.level === 'warn')).toHaveLength(1)
  })

  it('never on a lock whose user feature is absent or unknown', async () => {
    bindHousehold()
    const { asked } = wireTable({ 1: 'Ada' })
    await activeEndpoint({ ...lock, restored: { 'lock-credentials': TABLE } })
    badge(9)
    await flush()
    // Only the one name lookup of the slot itself, as before.
    expect(asked).toEqual([9])
  })
})
