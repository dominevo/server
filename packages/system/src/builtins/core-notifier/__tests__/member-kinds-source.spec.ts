/**
 * The group look reads member kinds without calling itself (planning#1259, prod OOM).
 *
 * Disarm: answer core-notifier over the api again (drop the own-provider branch in
 * `memberKindsSource`) and the hub's route back into the wrapped provider recurses without end; the
 * call bound below fails.
 */
import {
  buildNotificationTargetInstances,
  DOMINEVO_APP_TARGET_KIND,
  type IIntegrationInstancesProvider,
  type InstanceApi,
  type IntegrationInstance,
  type IScopedLogger,
  listNotificationTargetsFrom,
  NOTIFIER_GROUP_ADDON_ID,
  notificationTargetKindOf,
  type TargetOwnership,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeRecordsAccessForOwner } from '../../sqlite-storage/__tests__/support/records-world.js'
import { groupRecordKinds } from '../group-descriptor.js'
import { groupInstancesSpec, refuseNestedGroups } from '../group-instances.js'
import { withGroupLook } from '../group-look-instances.js'
import { memberKindsSource } from '../member-kinds-source.js'

const quiet: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => quiet,
  withTags: () => quiet,
}
const NO_ADMIN: TargetOwnership = { logger: quiet, breakGlassAdmin: async () => null }
const OTHER_ADDON = 'notifiers'
const MAX_CALLS = 20

describe('memberKindsSource', () => {
  it('lists the wrapped provider with a bounded read when the hub routes core-notifier back into it', async () => {
    const records = await makeRecordsAccessForOwner('core-notifier')
    await records.declare(groupRecordKinds)
    const own: IIntegrationInstancesProvider = refuseNestedGroups(
      buildNotificationTargetInstances(
        records,
        groupInstancesSpec({ mintId: () => 'g-1' }),
        NO_ADMIN,
      ),
      async () => new Set<string>(),
    )
    const ownDescription = await own.describe()
    const ownKind = ownDescription.kinds[0]
    if (ownKind === undefined) throw new Error('core-notifier describes no kind')
    const appInstance: IntegrationInstance = {
      id: 'phone-1',
      name: 'Phone',
      configured: true,
      kind: DOMINEVO_APP_TARGET_KIND,
      formValues: {},
    }
    let calls = 0
    let wrapped: IIntegrationInstancesProvider | null = null
    const api: InstanceApi = {
      capabilities: {
        getCapability: {
          query: async () => ({ providers: [NOTIFIER_GROUP_ADDON_ID, OTHER_ADDON] }),
        },
      },
      integrationInstances: {
        describe: {
          query: async ({ addonId }) =>
            addonId === OTHER_ADDON
              ? {
                  ...ownDescription,
                  kinds: [{ ...ownKind, id: DOMINEVO_APP_TARGET_KIND }],
                }
              : ownDescription,
        },
        listInstances: {
          query: async ({ addonId }) => {
            calls += 1
            if (calls > MAX_CALLS) throw new Error('listInstances recursed without end')
            if (addonId === OTHER_ADDON) return [appInstance]
            if (wrapped === null) throw new Error('not wired')
            return wrapped.listInstances({})
          },
        },
      },
    }
    wrapped = withGroupLook(own, {
      readMemberKinds: async () => {
        const read = await listNotificationTargetsFrom(memberKindsSource(api, own))
        return {
          kinds: new Map(
            read.targets.map((target) => [target.id, notificationTargetKindOf(target.kind)]),
          ),
          complete: read.unreadable.length === 0,
        }
      },
      groupsWithCode: async () => new Set(),
      logger: quiet,
    })
    await wrapped.createInstance({
      name: 'G',
      kind: ownKind.id,
      values: { members: [{ targetId: 'phone-1' }] },
    })
    calls = 0

    const listed = await wrapped.listInstances({})

    expect(listed).toHaveLength(1)
    expect(listed[0]?.formValues['hasAppMember']).toBe(true)
    expect(calls).toBeLessThanOrEqual(MAX_CALLS)
    // The own holder is answered from the unwrapped provider, never over the api.
    expect(calls).toBe(1)
  })
})
