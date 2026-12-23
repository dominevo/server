/**
 * A notifier GROUP is a stored target like any other (planning#946): a create with a session is
 * owned by that user, a create with none by the break-glass admin.
 */
import {
  buildNotificationTargetInstances,
  type CapCaller,
  type IScopedLogger,
  type TargetOwnership,
  targetOwnerOf,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeRecordsAccessForOwner } from '../../sqlite-storage/__tests__/support/records-world.js'
import { groupRecordKinds } from '../group-descriptor.js'
import { groupInstancesSpec } from '../group-instances.js'

const USER: CapCaller = { userId: 'u1', isAdmin: false }

const quiet: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => quiet,
  withTags: () => quiet,
}

describe('a notifier group is owned', () => {
  it('a sessionless create is owned by the break-glass admin, a user create by the user', async () => {
    const records = await makeRecordsAccessForOwner('core-notifier')
    await records.declare(groupRecordKinds)
    let next = 0
    const ownership: TargetOwnership = {
      logger: quiet,
      breakGlassAdmin: async () => 'root',
      userScoped: false,
    }
    const provider = buildNotificationTargetInstances(
      records,
      groupInstancesSpec({ mintId: () => `g-${++next}` }),
      ownership,
    )
    const sessionless = await provider.createInstance({
      name: 'Night crew',
      kind: 'group',
      values: { members: [{ targetId: 'a' }] },
    })
    const byUser = await provider.createInstance({
      name: 'Mine',
      kind: 'group',
      values: { members: [{ targetId: 'a' }] },
      caller: USER,
    })
    const owner = async (id: string): Promise<string | null> => {
      const row = await provider.getInstance({ id })
      return row === null ? null : targetOwnerOf(row)
    }
    expect(await owner(sessionless.id)).toBe('root')
    expect(await owner(byUser.id)).toBe('u1')
  })

  it("the group door is user-scoped, and a person's group is stamped to them", async () => {
    const records = await makeRecordsAccessForOwner('core-notifier')
    await records.declare(groupRecordKinds)
    const provider = buildNotificationTargetInstances(
      records,
      groupInstancesSpec({ mintId: () => 'g-1' }),
      { logger: quiet, breakGlassAdmin: async () => 'root', userScoped: true },
    )
    expect((await provider.describe()).userScoped).toBe(true)
    const created = await provider.createInstance({
      name: 'G',
      kind: 'group',
      values: {},
      caller: USER,
    })
    expect(
      targetOwnerOf((await provider.getInstance({ id: created.id })) ?? { formValues: {} }),
    ).toBe('u1')
  })
})
