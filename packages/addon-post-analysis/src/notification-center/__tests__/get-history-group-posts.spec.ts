/**
 * The admin History page lists an external post to a notifier group (planning#1259 S2.3b) through
 * the same merge as an external group post; a failed read must not take the page down.
 *
 * Disarm: drop `host.deps.listGroupPosts` from the `withGroupPosts` call in rules-provider
 * `getHistory` -> the first case fails.
 */
import type { GroupPost } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import type { GroupPostReader } from '../group-post-history.js'
import { NotificationCenter } from '../index.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const centers: NotificationCenter[] = []
afterEach(async () => {
  await Promise.all(centers.splice(0).map((c) => c.stop()))
})

const POST: GroupPost = {
  id: 'g1',
  groupId: 'grp-1',
  groupName: 'Ops',
  senderUserId: 'root',
  title: 'CI',
  body: 'green',
  priority: 4,
  createdAt: 5_000,
  members: [
    { targetId: 'phone-a', status: 'sent' },
    { targetId: 'chat', status: 'failed', detail: 'down' },
  ],
}

async function providerWith(listGroupPosts?: GroupPostReader) {
  const center = new NotificationCenter({
    deviceSettings: makeFakeDeviceSettings(),
    records: makeNcRecords().records,
    logger: makeSilentLogger(),
    pruneWindows: async () => ({
      outboxMs: null,
      timelapseExportMs: null,
      artifactShelfMs: null,
      summaryMosaicMs: null,
    }),
    dispatcher: {
      listTargets: async () => [],
      send: async () => ({ success: true }),
      getMediaForOwner: async () => [],
      getDeviceName: async () => null,
    },
    listObjectEventsSince: async () => [],
    listRecentTracks: async () => [],
    listDeviceIdentities: async () => [],
    now: () => 10_000,
    drainIntervalMs: 3_600_000,
    ruleReloadIntervalMs: 3_600_000,
    ...(listGroupPosts !== undefined ? { listGroupPosts } : {}),
  })
  centers.push(center)
  await center.start({ evaluation: false })
  return center.buildProvider()
}

describe('getHistory and group posts', () => {
  it('lists an external post to a group as a row of the group, every member visible', async () => {
    const provider = await providerWith(async () => [POST])
    const { entries } = await provider.getHistory({
      caller: { userId: 'admin', isAdmin: true },
      filter: { limit: 10 },
    })
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      id: 'group-post:g1',
      ruleId: 'group-post',
      ruleName: 'Ops',
      targetId: 'grp-1',
      deviceId: 0,
      status: 'sent',
      title: 'CI',
      body: 'green',
      groupPost: {
        groupId: 'grp-1',
        priority: 4,
        members: [
          { targetId: 'phone-a', status: 'sent' },
          { targetId: 'chat', status: 'failed', reason: 'down' },
        ],
      },
    })
  })

  it('a post no member took is a dead row', async () => {
    const provider = await providerWith(async () => [
      { ...POST, members: [{ targetId: 'chat', status: 'failed', detail: 'down' }] },
    ])
    const { entries } = await provider.getHistory({
      caller: { userId: 'admin', isAdmin: true },
      filter: { limit: 10 },
    })
    expect(entries[0]).toMatchObject({ status: 'dead', error: 'down' })
  })

  it('a rule filter leaves the post out, and a failing read serves the page without it', async () => {
    const provider = await providerWith(async () => [POST])
    expect(
      (
        await provider.getHistory({
          caller: { userId: 'admin', isAdmin: true },
          filter: { ruleId: 'r1', limit: 10 },
        })
      ).entries,
    ).toEqual([])
    const broken = await providerWith(async () => {
      throw new Error('cap down')
    })
    expect(
      (
        await broken.getHistory({
          caller: { userId: 'admin', isAdmin: true },
          filter: { limit: 10 },
        })
      ).entries,
    ).toEqual([])
  })
})
