/**
 * group-looks — the look of the groups a person receives through (planning#1600). A group whose row the hub serves
 * (`integrationInstances`: theirs, or any for an administrator) carries its look there. A house group's row is not
 * served to a member; its look is the `face` the hub lists for each of the person's own phones in it
 * (`personalDeviceApp.listMyGroups`). A group reached through neither has no look here, and none is made up.
 */

import { type KitCapClient, useCapClient } from '@dominevo/viewer-kit'
import { useMemo } from 'react'
import { z } from 'zod'
import {
  GroupInstanceSchema,
  type GroupLook,
  lookOf,
  type MuteScope,
  MuteScopeSchema,
  type PersonalDeviceRow,
  PersonalDeviceRowSchema,
} from './groups-model.js'
import { useNcRead } from './nc-api.js'
import { NOTIFIER_GROUP_ADDON_ID, NOTIFIER_GROUP_KIND } from './nc-model.js'

export type GroupLooks = ReadonlyMap<string, GroupLook>
const NO_LOOKS: GroupLooks = new Map()

export async function readMuteScopes(
  client: KitCapClient,
  deviceId: number,
): Promise<readonly MuteScope[]> {
  return z
    .array(MuteScopeSchema)
    .parse(await client.query('personalDeviceApp', 'listMyGroups', { deviceId }))
}

/** The looks of `missing`, asked phone by phone until all are known. A phone that does not answer is passed over. */
export async function readFaces(input: {
  readonly missing: readonly string[]
  readonly devices: readonly PersonalDeviceRow[]
  readonly scopesOf: (deviceId: number) => Promise<readonly MuteScope[]>
}): Promise<GroupLooks> {
  let looks: GroupLooks = NO_LOOKS
  for (const { deviceId } of input.devices) {
    const wanted = input.missing.filter((id) => !looks.has(id))
    if (wanted.length === 0) break
    const scopes = await input.scopesOf(deviceId).catch((): readonly MuteScope[] => [])
    const found = scopes
      .filter((s) => s.kind === 'group' && wanted.includes(s.scopeId))
      .map((s): readonly [string, GroupLook] => [s.scopeId, lookOf(s.face ?? {})])
    looks = new Map([...looks, ...found])
  }
  return looks
}

async function loadLooks(client: KitCapClient, groupIds: readonly string[]): Promise<GroupLooks> {
  const served = await client
    .query('integrationInstances', 'listInstances', { addonId: NOTIFIER_GROUP_ADDON_ID })
    .then((raw) => z.array(GroupInstanceSchema).parse(raw))
    .catch(() => [])
  const own: GroupLooks = new Map(
    served
      .filter((row) => row.kind === NOTIFIER_GROUP_KIND)
      .map((row): readonly [string, GroupLook] => [row.id, lookOf(row.formValues)]),
  )
  const missing = groupIds.filter((id) => !own.has(id))
  if (missing.length === 0) return own
  const devices = z
    .array(PersonalDeviceRowSchema)
    .parse(await client.query('personalDeviceApp', 'listMine', {}))
  const faces = await readFaces({
    missing,
    devices,
    scopesOf: (deviceId) => readMuteScopes(client, deviceId),
  })
  return new Map([...own, ...faces])
}

/** The looks of these groups; a group that is absent has no known look (yet, or at all). */
export function useGroupLooks(groupIds: readonly string[]): GroupLooks {
  const client = useCapClient()
  const ids = useMemo(() => [...new Set(groupIds)].sort(), [groupIds])
  const read = useNcRead(ids.length === 0 ? null : `group-looks:${ids.join('|')}`, () =>
    loadLooks(client, ids),
  )
  return read.data ?? NO_LOOKS
}
