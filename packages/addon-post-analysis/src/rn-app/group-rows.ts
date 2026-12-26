/**
 * group-rows — the notification group rows a person sees whole, and the writes on them (planning#1600). A person's
 * own groups go through `notificationGroups.*Own`, where the hub takes the person from the call. An administrator
 * also has the house groups, through `integrationInstances`, which refuses everybody else: an ordinary person's app
 * never asks it. No React, no host module.
 */
import type { KitCapClient } from '@dominevo/viewer-kit'
import { z } from 'zod'
import { GroupInstanceSchema, type GroupInstance } from './groups-model.js'
import { NOTIFIER_GROUP_ADDON_ID, NOTIFIER_GROUP_KIND } from './nc-model.js'

const OWN = 'notificationGroups'
const HOUSE = 'integrationInstances'

type GroupFormValues = Readonly<Record<string, unknown>>

const CreatedSchema = z.object({ id: z.string().min(1) })

const OwnGroupsSchema = z.object({
  groups: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      glyph: z.unknown(),
      color: z.unknown(),
      image: z.unknown(),
      members: z.array(z.unknown()),
      hasMagicCode: z.boolean().optional(),
    }),
  ),
})

async function readOwn(client: KitCapClient): Promise<readonly GroupInstance[]> {
  const { groups } = OwnGroupsSchema.parse(await client.query(OWN, 'listOwn', {}))
  return groups.map(
    ({ id, name, ...formValues }): GroupInstance => ({
      id,
      name,
      kind: NOTIFIER_GROUP_KIND,
      own: true,
      formValues,
    }),
  )
}

async function readHouse(client: KitCapClient): Promise<readonly GroupInstance[]> {
  const rows = z
    .array(GroupInstanceSchema)
    .parse(await client.query(HOUSE, 'listInstances', { addonId: NOTIFIER_GROUP_ADDON_ID }))
  return rows.filter((row) => row.kind === NOTIFIER_GROUP_KIND)
}

/** The person's own groups and, for an administrator, every other one. Fails when either read fails. */
export async function readGroupRows(
  client: KitCapClient,
  isAdmin: boolean,
): Promise<readonly GroupInstance[]> {
  const [own, all] = await Promise.all([readOwn(client), isAdmin ? readHouse(client) : []])
  const ownIds = new Set(own.map((row) => row.id))
  return [...own, ...all.filter((row) => !ownIds.has(row.id))]
}

/** What a person sets on their own group: a look that was taken off is said (`null`), an absent key is kept. */
function ownSettings(values: GroupFormValues): GroupFormValues {
  return {
    glyph: values['glyph'] ?? null,
    color: values['color'] ?? null,
    members: values['members'],
  }
}

/** A new group is always the person's own. Answers its id. */
export async function createGroup(
  client: KitCapClient,
  name: string,
  values: GroupFormValues,
): Promise<string> {
  const made = await client.mutate(OWN, 'createOwn', { name, settings: ownSettings(values) })
  return CreatedSchema.parse(made).id
}

export async function updateGroup(
  client: KitCapClient,
  { id, own }: GroupInstance,
  name: string,
  values: GroupFormValues,
): Promise<void> {
  await (own
    ? client.mutate(OWN, 'updateOwn', { groupId: id, name, settings: ownSettings(values) })
    : client.mutate(HOUSE, 'updateInstance', {
        addonId: NOTIFIER_GROUP_ADDON_ID,
        id,
        name,
        values,
      }))
}

export async function removeGroup(client: KitCapClient, { id, own }: GroupInstance): Promise<void> {
  await (own
    ? client.mutate(OWN, 'deleteOwn', { groupId: id })
    : client.mutate(HOUSE, 'deleteInstance', { addonId: NOTIFIER_GROUP_ADDON_ID, id }))
}
