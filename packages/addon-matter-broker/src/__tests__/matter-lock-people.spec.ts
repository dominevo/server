/**
 * The names Dominevo gives a lock's users, and when the user table is read by itself
 * (planning#1683, D1303) - through a real endpoint device, its events and its provider.
 */
import {
  DeviceType,
  type ILockCredentialsProvider,
  type LockControlStatus,
  type LockCredentialsStatus,
} from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AUTO_READ_FAILED_KEY, AUTO_READ_RETRY_MS } from '../matter-lock-auto-read.js'
import { MatterClusterId } from '../matter-cluster-mapping.js'
import type { MatterEventReport } from '../matter-controller.js'
import { DoorLockEventId } from '../matter-event-decode.js'
import { matterCommands, matterNodes } from '../matter-gateway.js'
import { LOCK_USER_NAMES_KEY } from '../matter-lock-person-names.js'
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

const event = (eventId: number, value: unknown): MatterEventReport => ({
  nodeId: '1',
  endpointId: 1,
  clusterId: MatterClusterId.DoorLock,
  eventId,
  eventNumber: null,
  timestampMs: null,
  value,
})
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
      nextUserIndex: next ?? null,
    }
  })
  return { asked, table }
}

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
    expect(store[LOCK_USER_NAMES_KEY]).toEqual({ '2': { kind: 'name', name: 'Ada' } })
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
    await credentials(fx).setUserName({ ...naming, assignment: { kind: 'account', accountId: 'acc-1' } })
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
    bindHousehold({ [LOCK_USER_NAMES_KEY]: { '2': { kind: 'name', name: 'Ada' } } })
    wireTable({ 1: null, 2: null })
    const fx = await booted()
    badge(2)
    expect(await lastName(fx)).toBe('Ada')
  })

  it('a slot that was emptied forgets the name: the next holder is somebody else', async () => {
    const named = { [LOCK_USER_NAMES_KEY]: { '2': { kind: 'name', name: 'Ada' } } }
    const { store } = bindHousehold({ ...named })
    wireTable({ 1: null, 2: null })
    const fx = await booted()
    await credentials(fx).deleteUser({ ...ID, userIndex: 2 })
    await flush()
    expect(store[LOCK_USER_NAMES_KEY]).toEqual({})
    // The lock says so itself, from its own keypad.
    Object.assign(store, named)
    const again = await activeEndpoint({ ...lock, restored: { 'lock-credentials': TABLE } })
    matterNodes.recordEvent(
      'b1',
      event(DoorLockEventId.LockUserChange, { lockDataType: 2, dataOperationType: 1, userIndex: 2 }),
    )
    await flush()
    expect((await credentials(again).listUserNames(ID)).names).toEqual([])
  })

  it('a walk that finds the slot empty forgets the name; an empty answer forgets nobody', async () => {
    const { store } = bindHousehold({
      [LOCK_USER_NAMES_KEY]: { '2': { kind: 'name', name: 'Ada' } },
    })
    const { table } = wireTable({})
    const fx = await booted()
    await credentials(fx).refreshUsers(ID)
    await flush()
    expect(store[LOCK_USER_NAMES_KEY]).toEqual({ '2': { kind: 'name', name: 'Ada' } })
    table.set(1, null)
    await credentials(fx).refreshUsers(ID)
    await flush()
    expect(store[LOCK_USER_NAMES_KEY]).toEqual({})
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
