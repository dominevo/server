/**
 * The lock-credentials provider on a Matter lock (planning#1234, D1182): the lock's user
 * table is read only on request, a change is a DoorLock command, and a PIN goes to the lock
 * and nowhere else.
 */
import {
  DeviceType,
  type ILockCredentialsProvider,
  type LockCredentialsStatus,
} from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { MatterClusterId } from '../matter-cluster-mapping.js'
import { DoorLockEventId } from '../matter-event-decode.js'
import { matterCommands, matterNodes } from '../matter-gateway.js'
import { activeEndpoint, FIXTURE_DEVICE_ID, type DeviceFixture } from './matter-device-fixture.js'

const PIN = '482915'
const FEATURE_MAP_ID = 0xfffc

interface FakeUser {
  name: string | null
  status: 1 | 3
  credentials: { credentialType: number; credentialIndex: number }[]
}

interface Invoked {
  readonly commandName: string
  readonly args: Record<string, unknown> | undefined
}

/** A lock whose user table is `users`; every command it served is in `invoked`. */
function wireLock(
  users: Record<number, FakeUser>,
  options: { setCredentialStatus?: number; failWith?: Error } = {},
) {
  const invoked: Invoked[] = []
  const table = new Map<number, FakeUser>(Object.entries(users).map(([k, v]) => [Number(k), v]))
  matterCommands.setDispatcher(async (_brokerId, invocation) => {
    invoked.push({
      commandName: invocation.commandName,
      args: invocation.args,
    })
    if (options.failWith !== undefined && invocation.commandName !== 'getUser') {
      throw options.failWith
    }
    const args = invocation.args ?? {}
    const userIndex = Number(args['userIndex'])
    switch (invocation.commandName) {
      case 'getUser': {
        const next = [...table.keys()].filter((k) => k > userIndex).toSorted((a, b) => a - b)[0]
        const user = table.get(userIndex)
        return {
          userIndex,
          userName: user?.name ?? null,
          userStatus: user?.status ?? 0,
          credentials: user?.credentials ?? null,
          nextUserIndex: next ?? null,
        }
      }
      case 'setUser': {
        table.set(userIndex, {
          name: typeof args['userName'] === 'string' ? args['userName'] : null,
          status: args['userStatus'] === 3 ? 3 : 1,
          credentials: [],
        })
        return undefined
      }
      case 'clearUser':
        table.delete(userIndex)
        return undefined
      case 'setCredential':
        return {
          status: options.setCredentialStatus ?? 0,
          userIndex,
          nextCredentialIndex: null,
        }
      default:
        return undefined
    }
  })
  return invoked
}

const lock = {
  type: DeviceType.Lock,
  capabilities: ['lock-control', 'event-emitter'],
} as const

function isCredentialsProvider(value: object | undefined): value is ILockCredentialsProvider {
  return (
    value !== undefined &&
    'refreshUsers' in value &&
    'setCredential' in value &&
    'getStatus' in value
  )
}

function credentials(fx: DeviceFixture): ILockCredentialsProvider {
  const provider = fx.providers.get('lock-credentials')
  if (!isCredentialsProvider(provider)) throw new Error('lock-credentials is not registered')
  return provider
}

const ID = { deviceId: FIXTURE_DEVICE_ID }

const ada: FakeUser = {
  name: 'Ada',
  status: 1,
  credentials: [{ credentialType: 1, credentialIndex: 1 }],
}
const bob: FakeUser = {
  name: 'Bob',
  status: 3,
  credentials: [{ credentialType: 3, credentialIndex: 1 }],
}

async function refreshed(fx: DeviceFixture): Promise<LockCredentialsStatus> {
  const result = await credentials(fx).refreshUsers(ID)
  if (!result.ok) throw new Error(`refresh refused: ${result.reason}`)
  return result.status
}

afterEach(() => {
  matterNodes.clear()
  matterCommands.clear()
})

describe('reading the table', () => {
  it('answers from the slice and never asks the lock', async () => {
    const invoked = wireLock({ 1: ada })
    const fx = await activeEndpoint(lock)
    const status = await credentials(fx).getStatus(ID)
    expect(status).toMatchObject({ users: [], refreshedAt: null })
    expect(invoked).toEqual([])
  })

  it('walks GetUser by nextUserIndex on refresh, and getStatus then serves the slice', async () => {
    const invoked = wireLock({ 1: ada, 4: bob })
    const fx = await activeEndpoint(lock)
    const status = await refreshed(fx)
    expect(status.users).toEqual([
      {
        userIndex: 1,
        name: 'Ada',
        enabled: true,
        credentials: [{ kind: 'pin', index: 1 }],
        readOnly: null,
      },
      {
        userIndex: 4,
        name: 'Bob',
        enabled: false,
        credentials: [{ kind: 'fingerprint', index: 1 }],
        readOnly: null,
      },
    ])
    expect(typeof status.refreshedAt).toBe('number')
    // Slot 1, then the slot GetUser named next, then the end: no scan of empty slots.
    expect(invoked.map((i) => i.args?.['userIndex'])).toEqual([1, 4])
    invoked.length = 0
    expect(await credentials(fx).getStatus(ID)).toEqual(status)
    expect(invoked).toEqual([])
  })

  it('keeps the old table when the walk fails half way', async () => {
    wireLock({ 1: ada })
    const fx = await activeEndpoint(lock)
    await refreshed(fx)
    matterCommands.setDispatcher(async () => {
      throw new Error('node unreachable')
    })
    await expect(credentials(fx).refreshUsers(ID)).rejects.toThrow(
      'matter lock refreshUsers failed: Error',
    )
    expect((await credentials(fx).getStatus(ID)).users).toHaveLength(1)
  })

  it('refuses every change on a lock whose FeatureMap has no User feature', async () => {
    const invoked = wireLock({})
    const fx = await activeEndpoint(lock)
    matterNodes.recordAttribute('b1', {
      nodeId: '1',
      endpointId: 1,
      clusterId: MatterClusterId.DoorLock,
      attributeId: FEATURE_MAP_ID,
      value: 0x1,
    })
    expect(await credentials(fx).refreshUsers(ID)).toEqual({
      ok: false,
      reason: 'unsupported',
      code: null,
    })
    expect(await credentials(fx).createUser({ ...ID, name: 'Eve', enabled: true })).toMatchObject({
      ok: false,
      reason: 'unsupported',
    })
    expect(invoked).toEqual([])
  })
})

describe('changing users', () => {
  it('asks for a refresh before it picks a slot', async () => {
    const invoked = wireLock({})
    const fx = await activeEndpoint(lock)
    expect(await credentials(fx).createUser({ ...ID, name: 'Eve', enabled: true })).toEqual({
      ok: false,
      reason: 'refresh-first',
      code: null,
    })
    expect(invoked).toEqual([])
  })

  it('creates a user in the first free slot, disabled when asked', async () => {
    const invoked = wireLock({ 1: ada, 3: bob })
    const fx = await activeEndpoint(lock)
    await refreshed(fx)
    invoked.length = 0
    expect(await credentials(fx).createUser({ ...ID, name: 'Eve', enabled: false })).toEqual({
      ok: true,
      userIndex: 2,
    })
    expect(invoked[0]).toMatchObject({
      commandName: 'setUser',
      args: { operationType: 0, userIndex: 2, userName: 'Eve', userStatus: 3 },
    })
    const users = (await credentials(fx).getStatus(ID)).users
    expect(users.find((u) => u.userIndex === 2)).toMatchObject({
      name: 'Eve',
      enabled: false,
    })
  })

  it('answers no-free-slot when the lock is full', async () => {
    wireLock({ 1: ada })
    const fx = await activeEndpoint(lock)
    matterNodes.recordAttribute('b1', {
      nodeId: '1',
      endpointId: 1,
      clusterId: MatterClusterId.DoorLock,
      attributeId: 0x0011,
      value: 1,
    })
    await refreshed(fx)
    expect(await credentials(fx).createUser({ ...ID, name: 'Eve', enabled: true })).toMatchObject({
      ok: false,
      reason: 'no-free-slot',
    })
  })

  it('renames, enables and deletes, keeping the slice in step', async () => {
    const invoked = wireLock({ 1: ada })
    const fx = await activeEndpoint(lock)
    await refreshed(fx)
    expect(await credentials(fx).renameUser({ ...ID, userIndex: 1, name: 'Ada L' })).toEqual({
      ok: true,
      userIndex: 1,
    })
    expect(
      await credentials(fx).setUserEnabled({
        ...ID,
        userIndex: 1,
        enabled: false,
      }),
    ).toEqual({
      ok: true,
      userIndex: 1,
    })
    expect((await credentials(fx).getStatus(ID)).users[0]).toMatchObject({
      name: 'Ada L',
      enabled: false,
    })
    expect(invoked.filter((i) => i.commandName === 'setUser').map((i) => i.args)).toMatchObject([
      { operationType: 2, userIndex: 1, userName: 'Ada L', userStatus: null },
      { operationType: 2, userIndex: 1, userName: null, userStatus: 3 },
    ])
    expect(await credentials(fx).deleteUser({ ...ID, userIndex: 1 })).toEqual({
      ok: true,
      userIndex: 1,
    })
    expect(invoked.at(-1)).toMatchObject({
      commandName: 'clearUser',
      args: { userIndex: 1 },
    })
    expect((await credentials(fx).getStatus(ID)).users).toEqual([])
  })

  it('answers not-found for a user the table does not hold, without a command', async () => {
    const invoked = wireLock({ 1: ada })
    const fx = await activeEndpoint(lock)
    await refreshed(fx)
    invoked.length = 0
    expect(await credentials(fx).renameUser({ ...ID, userIndex: 9, name: 'X' })).toMatchObject({
      ok: false,
      reason: 'not-found',
    })
    expect(invoked).toEqual([])
  })

  it('a user change drops the cached name, so the next operation is named again', async () => {
    const invoked = wireLock({ 1: ada })
    const fx = await activeEndpoint(lock)
    await refreshed(fx)
    const operation = () =>
      matterNodes.recordEvent('b1', {
        nodeId: '1',
        endpointId: 1,
        clusterId: MatterClusterId.DoorLock,
        eventId: DoorLockEventId.LockOperation,
        eventNumber: null,
        timestampMs: null,
        value: { lockOperationType: 1, operationSource: 3, userIndex: 1 },
      })
    operation()
    await new Promise((r) => setTimeout(r, 0))
    const lookups = () =>
      invoked.filter((i) => i.commandName === 'getUser' && i.args?.['userIndex'] === 1)
    const before = lookups().length
    await credentials(fx).renameUser({ ...ID, userIndex: 1, name: 'Ada L' })
    operation()
    await new Promise((r) => setTimeout(r, 0))
    expect(lookups().length).toBe(before + 1)
  })

  it('turns a lock refusal into a typed answer, not an exception', async () => {
    const denied = Object.assign(new Error('unsupported access'), {
      code: 0x7e,
    })
    const invoked = wireLock({ 1: ada })
    const fx = await activeEndpoint(lock)
    await refreshed(fx)
    invoked.length = 0
    matterCommands.setDispatcher(async () => {
      throw denied
    })
    expect(await credentials(fx).deleteUser({ ...ID, userIndex: 1 })).toEqual({
      ok: false,
      reason: 'read-only',
      code: 0x7e,
    })
    expect((await credentials(fx).getStatus(ID)).users).toHaveLength(1)
  })
})

describe('credentials', () => {
  it('adds a PIN in the first free PIN slot, as bytes, on the named user', async () => {
    const invoked = wireLock({ 1: bob })
    const fx = await activeEndpoint(lock)
    await refreshed(fx)
    const result = await credentials(fx).setCredential({
      ...ID,
      userIndex: 1,
      kind: 'pin',
      pin: PIN,
    })
    expect(result).toEqual({ ok: true, userIndex: 1 })
    const sent = invoked.find((i) => i.commandName === 'setCredential')
    expect(sent?.args).toMatchObject({
      operationType: 0,
      credential: { credentialType: 1, credentialIndex: 1 },
      userIndex: 1,
    })
    const data = sent?.args?.['credentialData']
    expect(data).toBeInstanceOf(Uint8Array)
    expect(data).toEqual(new TextEncoder().encode(PIN))
    expect((await credentials(fx).getStatus(ID)).users[0]?.credentials).toContainEqual({
      kind: 'pin',
      index: 1,
    })
  })

  it('modifies the PIN the user already holds', async () => {
    const invoked = wireLock({ 1: ada })
    const fx = await activeEndpoint(lock)
    await refreshed(fx)
    await credentials(fx).setCredential({
      ...ID,
      userIndex: 1,
      kind: 'pin',
      pin: PIN,
    })
    expect(invoked.find((i) => i.commandName === 'setCredential')?.args).toMatchObject({
      operationType: 2,
      credential: { credentialType: 1, credentialIndex: 1 },
    })
  })

  it('answers rejected with the lock status when it will not take the PIN', async () => {
    wireLock({ 1: bob }, { setCredentialStatus: 2 })
    const fx = await activeEndpoint(lock)
    await refreshed(fx)
    expect(
      await credentials(fx).setCredential({
        ...ID,
        userIndex: 1,
        kind: 'pin',
        pin: PIN,
      }),
    ).toEqual({ ok: false, reason: 'rejected', code: 2 })
  })

  it('the PIN is in no return value, no log line, no slice and no stored config', async () => {
    wireLock({ 1: bob })
    const fx = await activeEndpoint(lock)
    await refreshed(fx)
    const results = [
      await credentials(fx).setCredential({
        ...ID,
        userIndex: 1,
        kind: 'pin',
        pin: PIN,
      }),
      await credentials(fx).getStatus(ID),
      await refreshed(fx),
    ]
    // A failing write logs its error: that line must not carry the PIN either.
    matterCommands.setDispatcher(async () => {
      throw Object.assign(new Error(`write failed for ${PIN}`), { code: 1 })
    })
    results.push(
      await credentials(fx).setCredential({
        ...ID,
        userIndex: 1,
        kind: 'pin',
        pin: PIN,
      }),
    )
    expect(JSON.stringify(results)).not.toContain(PIN)
    expect(JSON.stringify(fx.logs)).not.toContain(PIN)
    expect(JSON.stringify(fx.emitted)).not.toContain(PIN)
    expect(JSON.stringify(fx.persisted)).not.toContain(PIN)
    expect(fx.logs.length).toBeGreaterThan(0)
    for (const line of fx.logs) {
      expect(line.tags).toEqual({ deviceId: FIXTURE_DEVICE_ID })
    }
  })

  it('clears one credential, or every credential of a kind', async () => {
    const invoked = wireLock({
      1: {
        name: 'Ada',
        status: 1,
        credentials: [
          { credentialType: 1, credentialIndex: 1 },
          { credentialType: 3, credentialIndex: 2 },
          { credentialType: 3, credentialIndex: 5 },
        ],
      },
    })
    const fx = await activeEndpoint(lock)
    await refreshed(fx)
    expect(
      await credentials(fx).clearCredential({
        ...ID,
        userIndex: 1,
        kind: 'fingerprint',
        index: 5,
      }),
    ).toEqual({ ok: true, userIndex: 1 })
    expect(
      await credentials(fx).clearCredential({
        ...ID,
        userIndex: 1,
        kind: 'fingerprint',
      }),
    ).toEqual({ ok: true, userIndex: 1 })
    expect(invoked.filter((i) => i.commandName === 'clearCredential').map((i) => i.args)).toEqual([
      { credential: { credentialType: 3, credentialIndex: 5 } },
      { credential: { credentialType: 3, credentialIndex: 2 } },
    ])
    expect((await credentials(fx).getStatus(ID)).users[0]?.credentials).toEqual([
      { kind: 'pin', index: 1 },
    ])
    expect(
      await credentials(fx).clearCredential({
        ...ID,
        userIndex: 1,
        kind: 'face',
      }),
    ).toMatchObject({ ok: false, reason: 'not-found' })
  })
})

/** The shape matter.js throws: `code` = Interaction Model status, `clusterCode` = DoorLock's. */
const statusError = (code: number, clusterCode?: number) =>
  Object.assign(new Error('status response'), { code, clusterCode })

const featureMap = (value: number) =>
  matterNodes.recordAttribute('b1', {
    nodeId: '1',
    endpointId: 1,
    clusterId: MatterClusterId.DoorLock,
    attributeId: FEATURE_MAP_ID,
    value,
  })

describe('faults and refusals the caller can read', () => {
  it('logs a transport fault and rethrows an error we word, never the lower layer message', async () => {
    wireLock({ 1: bob })
    const fx = await activeEndpoint(lock)
    await refreshed(fx)
    matterCommands.setDispatcher(async () => {
      throw new Error(`socket closed while sending ${PIN}`)
    })
    const thrown = await credentials(fx)
      .setCredential({ ...ID, userIndex: 1, kind: 'pin', pin: PIN })
      .then(
        () => null,
        (err: unknown) => err,
      )
    expect(thrown).toBeInstanceOf(Error)
    expect(String(thrown)).toBe('Error: matter lock setCredential failed: Error')
    expect(JSON.stringify(fx.logs)).not.toContain(PIN)
    const warn = fx.logs.find((l) => l.message === 'Matter lock user change failed')
    expect(warn?.tags).toEqual({ deviceId: FIXTURE_DEVICE_ID })
    expect(warn?.meta).toMatchObject({ what: 'setCredential', errorClass: 'Error' })
  })

  it('a status error half way through the walk is a typed refusal and keeps the old table', async () => {
    wireLock({ 1: ada, 2: bob })
    const fx = await activeEndpoint(lock)
    await refreshed(fx)
    matterCommands.setDispatcher(async (_b, invocation) => {
      if (invocation.args?.['userIndex'] === 2) throw statusError(0x7e)
      return { userIndex: 1, userName: 'Zed', userStatus: 1, credentials: [], nextUserIndex: 2 }
    })
    expect(await credentials(fx).refreshUsers(ID)).toEqual({
      ok: false,
      reason: 'read-only',
      code: 0x7e,
    })
    const users = (await credentials(fx).getStatus(ID)).users
    expect(users.map((u) => u.name)).toEqual(['Ada', 'Bob'])
    const warn = fx.logs.find((l) => l.message === 'Matter lock user change refused')
    expect(warn?.tags).toEqual({ deviceId: FIXTURE_DEVICE_ID })
    expect(warn?.meta).toMatchObject({ what: 'refreshUsers', reason: 'read-only' })
  })

  it('logs a refused refresh on a lock without a user table', async () => {
    wireLock({})
    const fx = await activeEndpoint(lock)
    featureMap(0x1)
    await credentials(fx).refreshUsers(ID)
    expect(
      fx.logs.find((l) => l.message === 'Matter lock user change refused')?.meta,
    ).toMatchObject({ what: 'refreshUsers', reason: 'unsupported' })
  })

  it('reports the DoorLock status (clusterCode) over the IM status', async () => {
    wireLock({ 1: ada })
    const fx = await activeEndpoint(lock)
    await refreshed(fx)
    matterCommands.setDispatcher(async () => {
      throw statusError(0x85, 7)
    })
    expect(await credentials(fx).deleteUser({ ...ID, userIndex: 1 })).toEqual({
      ok: false,
      reason: 'rejected',
      code: 7,
    })
  })

  it('answers stale-table when the lock refuses an Add on the slot we thought free', async () => {
    wireLock({ 1: ada })
    const fx = await activeEndpoint(lock)
    await refreshed(fx)
    matterCommands.setDispatcher(async () => {
      throw statusError(0x01)
    })
    expect(await credentials(fx).createUser({ ...ID, name: 'Eve', enabled: true })).toMatchObject({
      ok: false,
      reason: 'stale-table',
    })
  })

  it('answers stale-table for an occupied credential slot, rejected for a duplicate PIN', async () => {
    wireLock({ 1: bob }, { setCredentialStatus: 3 })
    const fx = await activeEndpoint(lock)
    await refreshed(fx)
    const set = () => credentials(fx).setCredential({ ...ID, userIndex: 1, kind: 'pin', pin: PIN })
    expect(await set()).toEqual({ ok: false, reason: 'stale-table', code: 3 })
    wireLock({ 1: bob }, { setCredentialStatus: 2 })
    expect(await set()).toEqual({ ok: false, reason: 'rejected', code: 2 })
  })

  it('refuses a PIN on a lock whose FeatureMap has no PIN credential', async () => {
    const invoked = wireLock({ 1: ada })
    const fx = await activeEndpoint(lock)
    await refreshed(fx)
    featureMap(0x100)
    invoked.length = 0
    expect(
      await credentials(fx).setCredential({ ...ID, userIndex: 1, kind: 'pin', pin: PIN }),
    ).toMatchObject({ ok: false, reason: 'unsupported' })
    expect(invoked).toEqual([])
  })
})
