/**
 * Every notification target has an owner (planning#946): the creator, stamped by the server; an
 * admin may name another user; a non-admin client can never set or move it.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { CapCaller } from '../../capabilities/capability-definition.js'
import type { IIntegrationInstancesProvider } from '../../capabilities/integration-instances.cap.js'
import type { IScopedLogger } from '../../interfaces/logging.js'
import type { TargetKind } from '../../capabilities/notification-output.cap.js'
import { makeInMemoryRecords } from '../../records/in-memory-records.js'
import {
  breakGlassAdminFrom,
  buildNotificationTargetInstances,
  notificationTargetKinds,
  targetOwnerOf,
} from '../notification-targets.js'

const OWNER = 'notifiers'
const ADMIN: CapCaller = { userId: 'root', isAdmin: true }
const U1: CapCaller = { userId: 'u1', isAdmin: false }

const NTFY: TargetKind = {
  kind: 'ntfy',
  label: 'ntfy',
  icon: 'ntfy',
  addonId: OWNER,
  supportsDiscovery: false,
  configSchema: {
    sections: [
      {
        id: 'ntfy',
        title: 'ntfy',
        fields: [
          { type: 'text', key: 'topic', label: 'Topic' },
          { type: 'password', key: 'token', label: 'Token' },
        ],
      },
    ],
  },
  caps: {
    attachments: { mediaTypes: [], mode: 'url', max: 0 },
    actions: 0,
    actionIcons: false,
    levels: [],
    format: ['text'],
    clickUrl: false,
    sound: false,
    ttl: false,
    bodyMaxLen: 4096,
  },
}

let seq = 0
let tested: string[] = []
let audit: Array<{ message: string; meta: unknown }> = []
let warns: Array<{ message: string; meta: unknown }> = []

function recordingLogger(): IScopedLogger {
  const logger: IScopedLogger = {
    debug: () => undefined,
    info: (message, extras) => {
      audit.push({ message, meta: extras?.meta })
    },
    warn: (message, extras) => {
      warns.push({ message, meta: extras?.meta })
    },
    error: () => undefined,
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

async function world(
  breakGlassAdmin?: () => Promise<string | null>,
): Promise<IIntegrationInstancesProvider> {
  const memory = makeInMemoryRecords(OWNER)
  const kinds = notificationTargetKinds([NTFY])
  await memory.records.declare(kinds)
  return buildNotificationTargetInstances(
    memory.records,
    {
      descriptors: [NTFY],
      kinds,
      mintId: () => `minted-${++seq}`,
      canProbe: () => true,
      probe: async (input) => {
        tested.push(input.targetId ?? 'draft')
        return { ok: true, resolvedUrl: 'x' }
      },
    },
    { logger: recordingLogger(), breakGlassAdmin: breakGlassAdmin ?? (async () => null) },
  )
}

describe('notification target owner', () => {
  let door: IIntegrationInstancesProvider
  beforeEach(async () => {
    seq = 0
    tested = []
    audit = []
    warns = []
    door = await world()
  })

  const ownerOfRow = async (id: string): Promise<unknown> =>
    (await door.getInstance({ id, caller: ADMIN }))?.formValues.ownerUserId

  it('create without owner stamps the creator, for an admin as for a user', async () => {
    const byAdmin = await door.createInstance({
      name: 'House',
      kind: 'ntfy',
      values: { topic: 'h' },
      caller: ADMIN,
    })
    const byUser = await door.createInstance({
      name: 'Phone',
      kind: 'ntfy',
      values: { topic: 'p' },
      caller: U1,
    })
    expect(await ownerOfRow(byAdmin.id)).toBe('root')
    expect(await ownerOfRow(byUser.id)).toBe('u1')
  })

  it('an admin may create a target for another user, and hand one over', async () => {
    const created = await door.createInstance({
      name: 'For Bob',
      kind: 'ntfy',
      values: { topic: 'b', ownerUserId: 'u2' },
      caller: ADMIN,
    })
    expect(await ownerOfRow(created.id)).toBe('u2')
    await door.updateInstance({
      id: created.id,
      values: { ownerUserId: 'u1' },
      caller: ADMIN,
    })
    expect(await ownerOfRow(created.id)).toBe('u1')
    // An edit that does not mention the owner keeps it; an empty owner never clears it.
    await door.updateInstance({
      id: created.id,
      values: { topic: 'x' },
      caller: ADMIN,
    })
    await door.updateInstance({
      id: created.id,
      values: { ownerUserId: '' },
      caller: ADMIN,
    })
    expect(await ownerOfRow(created.id)).toBe('u1')
  })

  it('non-admin cannot set another owner, on create or on update', async () => {
    const created = await door.createInstance({
      name: 'Mine',
      kind: 'ntfy',
      values: { topic: 'm', ownerUserId: 'u2' },
      caller: U1,
    })
    expect(await ownerOfRow(created.id)).toBe('u1')
    await door.updateInstance({
      id: created.id,
      values: { topic: 'm2', ownerUserId: 'u2' },
      caller: U1,
    })
    expect(await ownerOfRow(created.id)).toBe('u1')
  })

  it('a sessionless create (an in-process caller) stamps the break-glass admin', async () => {
    door = await world(async () => 'root')
    const created = await door.createInstance({
      name: 'Seed',
      kind: 'ntfy',
      values: { topic: 's' },
    })
    expect(await ownerOfRow(created.id)).toBe('root')
    // A client-named owner (the viewer app's own write) is kept, never overridden.
    const named = await door.createInstance({
      name: 'Named',
      kind: 'ntfy',
      values: { topic: 'n', ownerUserId: 'u2' },
    })
    expect(await ownerOfRow(named.id)).toBe('u2')
  })

  it('a sessionless create with no break-glass admin is ownerless and warns with the target id', async () => {
    for (const resolver of [
      async (): Promise<string | null> => null,
      async (): Promise<string | null> => {
        throw new Error('users unreadable')
      },
      undefined,
    ]) {
      warns = []
      door = await world(resolver)
      const created = await door.createInstance({
        name: 'Seed',
        kind: 'ntfy',
        values: { topic: 's' },
      })
      expect(await ownerOfRow(created.id)).toBeUndefined()
      expect(warns).toHaveLength(1)
      expect(warns[0]?.meta).toMatchObject({ targetId: created.id })
    }
  })

  it('targetOwnerOf reads the stored owner, null for an ownerless row', () => {
    expect(targetOwnerOf({ formValues: { ownerUserId: 'u1' } })).toBe('u1')
    expect(targetOwnerOf({ formValues: {} })).toBeNull()
    expect(targetOwnerOf({ formValues: { ownerUserId: '' } })).toBeNull()
  })
})

describe('breakGlassAdminFrom', () => {
  const api = (
    users: ReadonlyArray<{ id: string; breakGlass?: boolean; disabled?: boolean }>,
  ): Parameters<typeof breakGlassAdminFrom>[0] => ({
    userManagement: { listUsers: { query: async () => users } },
  })

  it('names the first enabled break-glass user, skipping a disabled one and a plain admin', async () => {
    const resolve = breakGlassAdminFrom(
      api([
        { id: 'plain' },
        { id: 'off', breakGlass: true, disabled: true },
        { id: 'root', breakGlass: true },
        { id: 'second', breakGlass: true },
      ]),
    )
    expect(await resolve()).toBe('root')
  })

  it('answers null when there is none, and when there is no api', async () => {
    expect(
      await breakGlassAdminFrom(
        api([{ id: 'a' }, { id: 'b', breakGlass: true, disabled: true }]),
      )(),
    ).toBeNull()
    expect(await breakGlassAdminFrom(undefined)()).toBeNull()
  })
})
