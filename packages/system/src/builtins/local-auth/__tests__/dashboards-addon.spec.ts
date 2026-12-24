/* eslint-disable @typescript-eslint/no-unsafe-assignment -- the AddonContext stub crosses typed boundaries */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  type AddonContext,
  type CapCaller,
  EventCategory,
  type IDashboardsProvider,
  type ISharingProvider,
  type IUserManagementProvider,
  readErrorI18n,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeSecrets } from '../../../auth/__tests__/fake-secrets.js'
import { doc, tile } from '../dashboards/__tests__/support.js'
import {
  clearPersonDeviceReach,
  type PersonDeviceReachOf,
  publishPersonDeviceReach,
} from '../dashboards/device-reach.js'
import { LocalAuthAddon } from '../local-auth.addon.js'
import { makeStore } from './memory-settings-store.js'
import { withLocalAuthRecords } from './support/local-auth-records-context.js'

/** The dashboards through the REAL addon: providers, sharing, user delete, restart (planning#765). */
const DEVICE = 7

describe('local-auth: dashboards', () => {
  let dataDir: string
  let ctx: AddonContext
  let addon: LocalAuthAddon
  let um: IUserManagementProvider
  let sharing: ISharingProvider
  let dashboards: IDashboardsProvider
  let alice: CapCaller
  let bob: CapCaller
  const emit = vi.fn()
  const notForAlice: PersonDeviceReachOf = (person) => ({
    sees: () => person.userId !== alice.userId,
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
  }

  beforeEach(async () => {
    emit.mockClear()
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
      eventBus: { emit, subscribe: vi.fn(() => () => undefined) },
      settings: {
        getSection: vi.fn(async () => ({})),
        setSection: vi.fn(async () => undefined),
        readAddonStore: vi.fn(async () => ({})),
        writeAddonStore: vi.fn(async () => undefined),
      },
      api: { settingsStore: makeStore() },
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
    await addon.shutdown()
    fs.rmSync(dataDir, { recursive: true, force: true })
  })

  async function create(): Promise<string> {
    const saved = await dashboards.create({ caller: alice, content: doc('Mine', []) })
    if (saved.status !== 'saved') throw new Error(JSON.stringify(saved))
    return saved.dashboard.id
  }

  it('saves, announces the id and the revision only, and survives a restart with its shares', async () => {
    const id = await create()
    const announced = emit.mock.calls
      .map(([event]) => event)
      .filter((event) => event.category === EventCategory.DashboardsChanged)
    expect(announced.map((event) => event.data)).toEqual([{ id, revision: 1 }])

    await sharing.grant({
      caller: alice,
      resource: { kind: 'dashboard', id },
      userId: bob.userId,
      level: 'view',
    })
    await addon.shutdown()
    await boot()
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
