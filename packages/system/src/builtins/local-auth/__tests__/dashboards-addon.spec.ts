/* eslint-disable @typescript-eslint/no-unsafe-assignment -- the AddonContext stub crosses typed boundaries */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  type AddonContext,
  type CapCaller,
  type DeviceTombstone,
  EventCategory,
  type IDashboardsProvider,
  type IDeviceRemovalHookProvider,
  type ISharingProvider,
  type IUserManagementProvider,
  readErrorI18n,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeSecrets } from '../../../auth/__tests__/fake-secrets.js'
import { doc, ROOT, tile } from '../dashboards/__tests__/support.js'
import {
  clearPersonDeviceReach,
  type PersonDeviceReachOf,
  publishPersonDeviceReach,
} from '../dashboards/device-reach.js'
import { isDashboardEventFor } from '../dashboards/dashboard-event-audience.js'
import type { DashboardIndex } from '../dashboards/dashboard-index.js'
import { DashboardsService } from '../dashboards/dashboards-service.js'
import { LocalAuthAddon } from '../local-auth.addon.js'
import { makeStore } from './memory-settings-store.js'
import { withLocalAuthRecords } from './support/local-auth-records-context.js'

/** The dashboards through the REAL addon: providers, sharing, user delete, restart (planning#765). */
const DEVICE = 7
const REMOVED = { deviceId: DEVICE, deletedAt: 1, providerAddonId: 'provider-addon' }

describe('local-auth: dashboards', () => {
  let dataDir: string
  let ctx: AddonContext
  let addon: LocalAuthAddon
  let um: IUserManagementProvider
  let sharing: ISharingProvider
  let dashboards: IDashboardsProvider
  let alice: CapCaller
  let bob: CapCaller
  let hook: IDeviceRemovalHookProvider
  const emit = vi.fn()
  const listDeletedSince = vi.fn<() => Promise<readonly DeviceTombstone[]>>()
  /** The listeners of `SystemAddonsReady`. */
  let onReady: (() => void)[] = []
  const notForAlice: PersonDeviceReachOf = (person) => ({
    sight: () => (person.userId === alice.userId ? 'hidden' : 'seen'),
    mayCommand: () => true,
    mayWatch: () => true,
    mayChart: () => true,
  })

  const everybody: PersonDeviceReachOf = () => ({
    sight: () => 'seen',
    mayCommand: () => true,
    mayWatch: () => true,
    mayChart: () => true,
  })

  async function boot(): Promise<void> {
    addon = new LocalAuthAddon()
    const result = await addon.initialize(ctx)
    const providers = Array.isArray(result) ? result : (result?.providers ?? [])
    const of = (name: string): unknown =>
      providers.find((p) => p.capability.name === name)?.provider
    um = of('user-management') as IUserManagementProvider
    sharing = of('sharing') as ISharingProvider
    dashboards = of('dashboards') as IDashboardsProvider
    hook = of('device-removal-hook') as IDeviceRemovalHookProvider
  }

  beforeEach(async () => {
    emit.mockClear()
    onReady = []
    listDeletedSince.mockReset().mockRejectedValue(new Error('device-manager is not up'))
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'local-auth-dashboards-'))
    const logger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
      child: vi.fn().mockReturnThis(),
      withTags: vi.fn().mockReturnThis(),
    }
    const base = {
      id: 'local-auth',
      logger,
      nodeDataDir: dataDir,
      kernel: { localNodeId: 'hub' },
      eventBus: {
        emit,
        subscribe: vi.fn((filter: { category?: string }, handler: () => void) => {
          if (filter.category === EventCategory.SystemAddonsReady) onReady.push(handler)
          return () => undefined
        }),
      },
      settings: {
        getSection: vi.fn(async () => ({})),
        setSection: vi.fn(async () => undefined),
        readAddonStore: vi.fn(async () => ({})),
        writeAddonStore: vi.fn(async () => undefined),
      },
      api: {
        settingsStore: makeStore(),
        deviceManager: { listDeletedSince: { query: listDeletedSince } },
      },
      secrets: { ...fakeSecrets(), forOwner: () => fakeSecrets() },
    } as unknown as AddonContext
    ctx = (await withLocalAuthRecords(base)).ctx
    await boot()
    const make = async (username: string): Promise<CapCaller> => {
      const user = await um.createUser({ username, password: `${username}-pass-1`, isAdmin: false })
      return { userId: user.id, isAdmin: false }
    }
    alice = await make('alice')
    bob = await make('bob')
  })

  afterEach(async () => {
    clearPersonDeviceReach(notForAlice)
    clearPersonDeviceReach(everybody)
    await addon.shutdown()
    fs.rmSync(dataDir, { recursive: true, force: true })
  })

  async function create(): Promise<string> {
    const saved = await dashboards.create({ caller: alice, content: doc('Mine', []) })
    if (saved.status !== 'saved') throw new Error(JSON.stringify(saved))
    return saved.dashboard.id
  }

  function index(): DashboardIndex {
    if (!(dashboards instanceof DashboardsService)) throw new Error('not the dashboards service')
    return dashboards.index
  }

  /** A dashboard of alice that names the device. */
  async function naming(): Promise<string> {
    publishPersonDeviceReach(everybody)
    const content = doc('Mine', [tile('widget01', DEVICE), tile('widget02')])
    const saved = await dashboards.create({ caller: alice, content })
    if (saved.status !== 'saved') throw new Error(JSON.stringify(saved))
    return saved.dashboard.id
  }
  const revisionOf = async (id: string): Promise<number | undefined> =>
    (await dashboards.list({ caller: alice })).find((row) => row.id === id)?.revision

  it('a removed device leaves the dashboards through the hook', async () => {
    const id = await naming()
    expect(await hook.onDeviceRemoved(REMOVED)).toEqual({
      counts: { dashboards: 1 },
    })
    expect(await revisionOf(id)).toBe(2)
  })

  it('a removal missed while down is caught up once the system addons are ready', async () => {
    const id = await naming()
    expect(await revisionOf(id)).toBe(1)
    listDeletedSince.mockResolvedValue([REMOVED])
    expect(onReady).toHaveLength(1)
    for (const ready of onReady) ready()
    await vi.waitFor(async () => expect(await revisionOf(id)).toBe(2))
  })

  it('a grant opens the dashboard at once, and a deleted user leaves the index', async () => {
    const id = await create()
    const resource = { kind: 'dashboard', id } as const
    await sharing.grant({ caller: alice, resource, userId: bob.userId, level: 'view' })
    expect(await dashboards.list({ caller: bob })).toMatchObject([{ id, access: 'view' }])
    await um.deleteUser({ id: bob.userId })
    expect(index().accessOf(bob.userId, id)).toBeNull()
  })

  it('a disabled account makes no dashboard', async () => {
    await um.setUserDisabled({ caller: ROOT, id: alice.userId, disabled: true })
    expect(await dashboards.create({ caller: alice, content: doc('Mine', []) })).toEqual({
      status: 'refused',
      code: 'not-allowed',
    })
  })

  it('saves, announces the id and the revision only, and survives a restart with its shares', async () => {
    const id = await create()
    const announced = emit.mock.calls
      .map(([event]) => event)
      .filter((event) => event.category === EventCategory.DashboardsChanged)
    expect(announced.map((event) => event.data)).toEqual([{ id, revision: 1 }])
    // Who it is for stays on the hub, under the event's id.
    expect(isDashboardEventFor(announced[0]?.id, alice.userId)).toBe(true)
    expect(isDashboardEventFor(announced[0]?.id, bob.userId)).toBe(false)

    await sharing.grant({
      caller: alice,
      resource: { kind: 'dashboard', id },
      userId: bob.userId,
      level: 'view',
    })
    await addon.shutdown()
    await boot()
    // Before anybody asks: access is answered from the index.
    expect(index().accessOf(bob.userId, id)).toBe('view')
    expect(await dashboards.get({ caller: bob, id })).toMatchObject({
      status: 'ok',
      dashboard: { access: 'view' },
    })
  })

  it('refuses a device while nothing can judge it, and judges with what the hub publishes', async () => {
    const save = () =>
      dashboards.create({ caller: alice, content: doc('Mine', [tile('widget01', DEVICE)]) })
    const code = await save().then(
      () => null,
      (error: unknown) => readErrorI18n(error)?.code ?? 'untyped',
    )
    expect(code).toBe('system.dashboards-not-ready')
    publishPersonDeviceReach(notForAlice)
    expect(await save()).toEqual({
      status: 'refused',
      code: 'device-not-visible',
      deviceIds: [DEVICE],
    })
  })

  it('a deleted user takes their dashboards, and the grants on them', async () => {
    const id = await create()
    const resource = { kind: 'dashboard', id } as const
    await sharing.grant({ caller: alice, resource, userId: bob.userId, level: 'edit' })
    expect(await dashboards.countForUser({ userId: alice.userId })).toEqual({ total: 1, shared: 1 })
    await um.deleteUser({ id: alice.userId })
    expect(await dashboards.get({ caller: bob, id })).toEqual({ status: 'not-found' })
    expect(await sharing.listSharedWithMe({ caller: bob })).toEqual([])
  })
})
