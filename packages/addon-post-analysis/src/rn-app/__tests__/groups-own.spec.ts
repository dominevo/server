/** Which door the Groups tab uses for whom (planning#1600): a person's own groups never need an administrator. */
import type { KitCapClient } from '@dominevo/viewer-kit'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@dominevo/viewer-kit', () => ({ useCapClient: () => ({}) }))

import { createGroup, readGroupRows, removeGroup, updateGroup } from '../group-rows.js'
import { buildGroupLists } from '../groups-model.js'

const OWN = {
  id: 'g-own',
  name: 'Mine',
  enabled: true,
  glyph: 'door',
  color: '#112233',
  image: null,
  members: [{ targetId: 'dominevo-app-7', minPriority: 2 }],
  hasMagicCode: true,
}
const served = (id: string, ownerUserId: string): object => ({
  id,
  name: id,
  kind: 'group',
  allows: { edit: true, delete: true },
  formValues: { ownerUserId, members: [] },
})

function hub(isAdmin: boolean) {
  const calls: unknown[] = []
  const answer = async (cap: string, method: string, input?: unknown): Promise<unknown> => {
    calls.push([cap, method, input])
    if (cap === 'integrationInstances' && !isAdmin) throw new Error('FORBIDDEN')
    if (method === 'listOwn') return { groups: [OWN] }
    if (method === 'listInstances') return [served('g-own', 'u1'), served('g-house', 'u2')]
    return { id: 'g-new', ok: true }
  }
  const client: KitCapClient = { query: answer, mutate: answer }
  return { client, calls }
}
const VALUES = { glyph: 'car', members: [{ targetId: 'dominevo-app-7' }] }

describe('an ordinary person', () => {
  it('reads their own groups as theirs, manageable, with look, members and code', async () => {
    const { client, calls } = hub(false)
    const rows = await readGroupRows(client, false)
    expect(calls).toEqual([['notificationGroups', 'listOwn', {}]])
    expect(rows).toEqual([
      {
        id: 'g-own',
        name: 'Mine',
        kind: 'group',
        own: true,
        formValues: {
          glyph: 'door',
          color: '#112233',
          image: null,
          members: OWN.members,
          hasMagicCode: true,
        },
      },
    ])
    const lists = buildGroupLists({
      memberships: [{ groupId: 'g-house', name: 'House', unread: 1 }],
      instances: rows,
      mutes: [],
      faces: new Map(),
      userId: 'u1',
      unreadKnown: true,
    })
    expect(lists.mine).toMatchObject([{ id: 'g-own', manage: true, personal: true }])
    expect(lists.house).toMatchObject([{ id: 'g-house', manage: false, personal: false }])
  })

  it('creates, changes and deletes without the administrators’ door', async () => {
    const { client, calls } = hub(false)
    const [own] = await readGroupRows(client, false)
    if (own === undefined) throw new Error('no row')
    expect(await createGroup(client, 'New', VALUES)).toBe('g-new')
    await updateGroup(client, own, 'Renamed', VALUES)
    await removeGroup(client, own)
    expect(calls.slice(1)).toEqual([
      [
        'notificationGroups',
        'createOwn',
        { name: 'New', settings: { glyph: 'car', color: null, members: VALUES.members } },
      ],
      [
        'notificationGroups',
        'updateOwn',
        {
          groupId: 'g-own',
          name: 'Renamed',
          settings: { glyph: 'car', color: null, members: VALUES.members },
        },
      ],
      ['notificationGroups', 'deleteOwn', { groupId: 'g-own' }],
    ])
  })
})

describe('an administrator', () => {
  it('has the house groups beside their own, each written through its own door', async () => {
    const { client, calls } = hub(true)
    const rows = await readGroupRows(client, true)
    expect(rows.map((row) => [row.id, row.own])).toEqual([
      ['g-own', true],
      ['g-house', false],
    ])
    const house = rows[1]
    if (house === undefined) throw new Error('no row')
    calls.length = 0
    await updateGroup(client, house, 'House', VALUES)
    await removeGroup(client, house)
    expect(calls).toEqual([
      [
        'integrationInstances',
        'updateInstance',
        { addonId: 'core-notifier', id: 'g-house', name: 'House', values: VALUES },
      ],
      ['integrationInstances', 'deleteInstance', { addonId: 'core-notifier', id: 'g-house' }],
    ])
  })
})
