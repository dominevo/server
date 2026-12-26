/**
 * groups-api — the Groups tab's reads and writes (planning#1426, #1259). Reads: the person's memberships and unread
 * counts (`notificationOwnHistory.getOwnUnread`), the group rows the hub serves them (`group-rows`), their
 * own devices and what this phone mutes (`personalDeviceApp`). A read that failed is not an empty list: the page says
 * so. Writes go through the door each row came from; the hub decides who may.
 */
import { useMemo } from 'react'
import { z } from 'zod'
import { useCapClient, useKitPushStatus } from '@dominevo/viewer-kit'
import {
  MuteResultSchema,
  PersonalDeviceRowSchema,
  buildGroupLists,
  phoneOf,
  type GroupInstance,
  type GroupLists,
  type MuteInputWire,
  type PhoneState,
  type PersonalDeviceRow,
  type MuteScope,
} from './groups-model.js'
import { InboxUnreadSchema } from './inbox-schemas.js'
import { useNcRead, type NcData } from './nc-api.js'
import { readFaces, readMuteScopes } from './group-looks.js'
import { createGroup, readGroupRows, removeGroup, updateGroup } from './group-rows.js'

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

export function useGroups(userId: string, isAdmin: boolean): NcData<GroupsData> {
  const client = useCapClient()
  const push = useKitPushStatus()
  const phoneName = push.deviceName
  const key = `groups:${userId}:${isAdmin ? 'admin' : 'person'}:${phoneName ?? ''}`
  return useNcRead(key, async (): Promise<GroupsData> => {
    const [unread, instances, devices] = await Promise.allSettled([
      client.query(OWN_HISTORY, 'getOwnUnread', {}),
      readGroupRows(client, isAdmin),
      client.query('personalDeviceApp', 'listMine', {}),
    ])
    const unreadAnswer =
      unread.status === 'fulfilled' ? InboxUnreadSchema.safeParse(unread.value) : null
    // Without the memberships AND the served rows there is no list to show: that is a failure, not "no groups".
    if (!(unreadAnswer?.success ?? false) && instances.status === 'rejected') {
      throw new Error(String(instances.reason))
    }
    const deviceRows =
      devices.status === 'fulfilled'
        ? z.array(PersonalDeviceRowSchema).safeParse(devices.value)
        : null
    const deviceList = deviceRows?.success === true ? deviceRows.data : []
    let phone: PhoneState =
      deviceRows?.success === true ? phoneOf(deviceList, phoneName) : { kind: 'failed' }
    let mutes: readonly MuteScope[] = []
    if (phone.kind === 'found') {
      try {
        mutes = await readMuteScopes(client, phone.deviceId)
      } catch {
        // What this phone mutes is unknown: the page says so and offers a retry instead of a control that claims "not muted".
        phone = { kind: 'failed' }
      }
    }
    const groupInstances = instances.status === 'fulfilled' ? instances.value : []
    const unreadKnown = unreadAnswer?.success === true
    const memberships = unreadKnown ? unreadAnswer.data.groups : []
    const phoneId = phone.kind === 'found' ? phone.deviceId : null
    const faces = await readFaces({
      missing: memberships
        .map((m) => m.groupId)
        .filter((id) => !groupInstances.some((row) => row.id === id)),
      // This phone first: its list is already read.
      devices: [
        ...deviceList.filter((d) => d.deviceId === phoneId),
        ...deviceList.filter((d) => d.deviceId !== phoneId),
      ],
      scopesOf: async (deviceId) =>
        deviceId === phoneId ? mutes : readMuteScopes(client, deviceId),
    })
    return {
      lists: buildGroupLists({
        memberships,
        instances: groupInstances,
        mutes,
        faces,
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
  /** The new group's id. */
  readonly create: (name: string, values: Readonly<Record<string, unknown>>) => Promise<string>
  readonly update: (
    instance: GroupInstance,
    name: string,
    values: Readonly<Record<string, unknown>>,
  ) => Promise<void>
  readonly remove: (instance: GroupInstance) => Promise<void>
}

/** The writes throw on failure: the screen says what could not be done and keeps the form. */
export function useGroupWrites(): GroupWrites {
  const client = useCapClient()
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
      create: (name, values) => createGroup(client, name, values),
      update: (instance, name, values) => updateGroup(client, instance, name, values),
      remove: (instance) => removeGroup(client, instance),
    }),
    [client],
  )
}
