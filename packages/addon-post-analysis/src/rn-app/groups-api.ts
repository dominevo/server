/**
 * groups-api — the Groups tab's reads and writes (planning#1426, #1259). Reads: the person's memberships and unread
 * counts (`notificationOwnHistory.getOwnUnread`), the group rows the hub serves them (`integrationInstances`), their
 * own devices and what this phone mutes (`personalDeviceApp`). A read that failed is not an empty list: the page says
 * so. Writes go through the same doors a manager already has; the hub decides who may.
 */
import { useCallback, useMemo } from 'react'
import { z } from 'zod'
import { useCapClient, useKitPushStatus } from '@dominevo/viewer-kit'
import {
  GroupInstanceSchema,
  MuteResultSchema,
  MuteScopeSchema,
  PersonalDeviceRowSchema,
  buildGroupLists,
  phoneOf,
  type GroupInstance,
  type GroupLists,
  type MuteInputWire,
  type PhoneState,
  type PersonalDeviceRow,
} from './groups-model.js'
import { InboxUnreadSchema } from './inbox-schemas.js'
import { useNcRead, type NcData } from './nc-api.js'
import { NOTIFIER_GROUP_ADDON_ID, NOTIFIER_GROUP_KIND } from './nc-model.js'

const OWN_HISTORY = 'notificationOwnHistory'

export interface GroupsData {
  readonly lists: GroupLists
  readonly instances: readonly GroupInstance[]
  readonly devices: readonly PersonalDeviceRow[]
  /** This phone among the person's devices, or why it is not offered a mute. */
  readonly phone: PhoneState
  /** The unread counts could not be read: rows show no number. */
  readonly unreadKnown: boolean
}

export function useGroups(userId: string): NcData<GroupsData> {
  const client = useCapClient()
  const push = useKitPushStatus()
  const phoneName = push.deviceName
  return useNcRead(`groups:${userId}:${phoneName ?? ''}`, async (): Promise<GroupsData> => {
    const [unread, instances, devices] = await Promise.allSettled([
      client.query(OWN_HISTORY, 'getOwnUnread', {}),
      client.query('integrationInstances', 'listInstances', { addonId: NOTIFIER_GROUP_ADDON_ID }),
      client.query('personalDeviceApp', 'listMine', {}),
    ])
    const unreadAnswer =
      unread.status === 'fulfilled' ? InboxUnreadSchema.safeParse(unread.value) : null
    const instanceRows =
      instances.status === 'fulfilled'
        ? z.array(GroupInstanceSchema).safeParse(instances.value)
        : null
    // Without the memberships AND the served rows there is no list to show: that is a failure, not "no groups".
    if (!(unreadAnswer?.success ?? false) && !(instanceRows?.success ?? false)) {
      throw new Error(
        instances.status === 'rejected' ? String(instances.reason) : 'The groups could not be read',
      )
    }
    const deviceRows =
      devices.status === 'fulfilled'
        ? z.array(PersonalDeviceRowSchema).safeParse(devices.value)
        : null
    const deviceList = deviceRows?.success === true ? deviceRows.data : []
    let phone: PhoneState =
      deviceRows?.success === true ? phoneOf(deviceList, phoneName) : { kind: 'failed' }
    let mutes: z.infer<typeof MuteScopeSchema>[] = []
    if (phone.kind === 'found') {
      try {
        mutes = z
          .array(MuteScopeSchema)
          .parse(
            await client.query('personalDeviceApp', 'listMyGroups', { deviceId: phone.deviceId }),
          )
      } catch {
        // What this phone mutes is unknown: the page says so and offers a retry instead of a control that claims "not muted".
        phone = { kind: 'failed' }
      }
    }
    const groupInstances = (instanceRows?.success === true ? instanceRows.data : []).filter(
      (row) => row.kind === NOTIFIER_GROUP_KIND,
    )
    const unreadKnown = unreadAnswer?.success === true
    return {
      lists: buildGroupLists({
        memberships: unreadKnown ? unreadAnswer.data.groups : [],
        instances: groupInstances,
        mutes,
        userId,
        unreadKnown,
      }),
      instances: groupInstances,
      devices: deviceList,
      phone,
      unreadKnown,
    }
  })
}

export interface GroupWrites {
  readonly mute: (deviceId: number, groupId: string, input: MuteInputWire) => Promise<void>
  readonly create: (name: string, values: Readonly<Record<string, unknown>>) => Promise<void>
  readonly update: (
    id: string,
    name: string,
    values: Readonly<Record<string, unknown>>,
  ) => Promise<void>
  readonly remove: (id: string) => Promise<void>
}

/** The writes throw on failure: the screen says what could not be done and keeps the form. */
export function useGroupWrites(): GroupWrites {
  const client = useCapClient()
  const mutate = useCallback(
    (method: string, input: Readonly<Record<string, unknown>>) =>
      client.mutate('integrationInstances', method, { addonId: NOTIFIER_GROUP_ADDON_ID, ...input }),
    [client],
  )
  return useMemo(
    () => ({
      mute: async (deviceId, groupId, input) => {
        MuteResultSchema.parse(
          await client.mutate('personalDeviceApp', 'setGroupMute', {
            deviceId,
            scopeId: groupId,
            mute: input,
          }),
        )
      },
      create: async (name, values) => {
        await mutate('createInstance', { name, kind: NOTIFIER_GROUP_KIND, values })
      },
      update: async (id, name, values) => {
        await mutate('updateInstance', { id, name, values })
      },
      remove: async (id) => {
        await mutate('deleteInstance', { id })
      },
    }),
    [client, mutate],
  )
}
