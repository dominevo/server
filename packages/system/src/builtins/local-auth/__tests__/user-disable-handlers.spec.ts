/* eslint-disable @typescript-eslint/no-unsafe-assignment -- the AddonContext stub crosses typed boundaries */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { type AddonContext, type IUserManagementProvider, readErrorI18n } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getUserManagementInternal,
  type UserManagementInternal,
} from '../../../auth/user-management-internal.js'
import { fakeSecrets } from '../../../auth/__tests__/fake-secrets.js'
import { LocalAuthAddon } from '../local-auth.addon.js'
import { makeStore } from './memory-settings-store.js'
import {
  withLocalAuthRecords,
  type LocalAuthRecordsFixture,
} from './support/local-auth-records-context.js'

/**
 * The `setUserDisabled` / `setUserProfile` handlers (planning#857 P3), through the real addon:
 * disabling ends the login sessions, refuses the caller's own account through `caller.userId`, and
 * stays reversible; the profile setter sets and clears the email and the display name.
 *
 * Disarm: drop the `revokeAllForUser` call -> the sessions stay live; pass `null` instead of
 * `input.caller.userId` -> the self-disable resolves; ignore `null` in `setProfile` -> the clear fails.
 */
const MONTH = 30 * 86_400_000

describe('local-auth — disable and profile handlers', () => {
  let dataDir: string
  let um: IUserManagementProvider
  let internal: UserManagementInternal
  let addon: LocalAuthAddon
  let recordsFixture: LocalAuthRecordsFixture

  beforeEach(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'local-auth-disable-'))
    const logger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
      child: vi.fn().mockReturnThis(),
      withTags: vi.fn().mockReturnThis(),
    }
    const ctx = {
      id: 'local-auth',
      logger,
      nodeDataDir: dataDir,
      kernel: { localNodeId: 'hub' },
      eventBus: { emit: vi.fn(), subscribe: vi.fn(() => () => undefined) },
      settings: {
        getSection: vi.fn(async () => ({})),
        setSection: vi.fn(async () => undefined),
        readAddonStore: vi.fn(async () => ({})),
        writeAddonStore: vi.fn(async () => undefined),
      },
      api: { settingsStore: makeStore() },
      secrets: { ...fakeSecrets(), forOwner: () => fakeSecrets() },
    } as unknown as AddonContext
    addon = new LocalAuthAddon()
    recordsFixture = await withLocalAuthRecords(ctx)
    const result = await addon.initialize(recordsFixture.ctx)
    const providers = Array.isArray(result) ? result : (result?.providers ?? [])
    um = providers.find((p) => p.capability.name === 'user-management')
      ?.provider as IUserManagementProvider
    const found = getUserManagementInternal(um)
    if (found === null) throw new Error('no hub-internal surface')
    internal = found
  })

  afterEach(async () => {
    await addon.shutdown()
    fs.rmSync(dataDir, { recursive: true, force: true })
  })

  async function codeOf(p: Promise<unknown>): Promise<string | null> {
    try {
      await p
      return null
    } catch (error: unknown) {
      return readErrorI18n(error)?.code ?? 'untyped'
    }
  }

  it('disabling ends the login sessions, and enabling again does not resurrect them', async () => {
    const admin = await um.createUser({ username: 'boss', password: 'boss-pass-1', isAdmin: true })
    const bob = await um.createUser({ username: 'bob', password: 'bob-pass-1', isAdmin: false })
    const opened = await internal.sessions.create({
      userId: bob.id,
      lifetimeMs: MONTH,
      refreshable: true,
      method: 'password',
    })
    expect(internal.sessions.check(opened.session.id).state).toBe('active')

    await um.setUserDisabled({
      id: bob.id,
      disabled: true,
      caller: { userId: admin.id, isAdmin: true },
    })
    expect(internal.sessions.check(opened.session.id).state).toBe('revoked')
    expect((await um.listUsers()).find((u) => u.id === bob.id)?.disabled).toBe(true)

    await um.setUserDisabled({
      id: bob.id,
      disabled: false,
      caller: { userId: admin.id, isAdmin: true },
    })
    expect((await um.listUsers()).find((u) => u.id === bob.id)?.disabled).toBe(false)
    expect(internal.sessions.check(opened.session.id).state).toBe('revoked')
  })

  it('refuses to disable the calling admin, named by caller.userId, and keeps them enabled', async () => {
    const admin = await um.createUser({ username: 'boss', password: 'boss-pass-1', isAdmin: true })
    const code = await codeOf(
      um.setUserDisabled({
        id: admin.id,
        disabled: true,
        caller: { userId: admin.id, isAdmin: true },
      }),
    )
    expect(code).toBe('system.user-disable-self')
    expect((await um.listUsers()).find((u) => u.id === admin.id)?.disabled).toBe(false)
  })

  it('setUserProfile sets the email and the name, and null clears one without touching the other', async () => {
    const ann = await um.createUser({ username: 'ann', password: 'ann-pass-1', isAdmin: false })
    await um.setUserProfile({ id: ann.id, email: 'ann@example.com', displayName: 'Ann' })
    expect((await um.listUsers()).find((u) => u.id === ann.id)).toMatchObject({
      email: 'ann@example.com',
      displayName: 'Ann',
    })
    await um.setUserProfile({ id: ann.id, email: null })
    expect((await um.listUsers()).find((u) => u.id === ann.id)).toMatchObject({
      email: null,
      displayName: 'Ann',
    })
  })
})
