/**
 * The admin History page reads `notificationRules.getHistory`: an external bucket post must be there
 * too, through the same merge `nc.listHistory` uses, and a failed read must not take the page down.
 *
 * Disarm: drop the `withBucketPosts` call in rules-provider `getHistory` -> the first case fails.
 */
import type { BucketPostView } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import type { BucketPostReader } from '../bucket-post-history.js'
import { NotificationCenter } from '../index.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const centers: NotificationCenter[] = []
afterEach(async () => {
  await Promise.all(centers.splice(0).map((c) => c.stop()))
})

const POST: BucketPostView = {
  id: 'p1',
  bucketId: 'fam',
  bucketName: 'Family',
  senderUserId: 'bob',
  title: 'Dinner',
  body: 'ready',
  priority: 3,
  createdAt: 5_000,
  mine: null,
  recipients: [{ userId: 'alice', status: 'sent' }],
}

async function providerWith(listBucketPosts?: BucketPostReader) {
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
    ...(listBucketPosts !== undefined ? { listBucketPosts } : {}),
  })
  centers.push(center)
  await center.start({ evaluation: false })
  return center.buildProvider()
}

describe('getHistory and bucket posts', () => {
  it('lists an external post as a row of the bucket, every recipient visible, asked as admin', async () => {
    const asked: Parameters<BucketPostReader>[0][] = []
    const provider = await providerWith(async (q) => {
      asked.push(q)
      return [POST]
    })
    const { entries } = await provider.getHistory({ filter: { limit: 10 } })
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      id: 'bucket-post:p1',
      ruleName: 'Family',
      deviceId: 0,
      title: 'Dinner',
      body: 'ready',
      bucketPost: { priority: 3 },
    })
    expect(asked[0]).toMatchObject({ all: true })
  })

  it('a rule or camera filter leaves the post out', async () => {
    const provider = await providerWith(async () => [POST])
    expect((await provider.getHistory({ filter: { ruleId: 'r1', limit: 10 } })).entries).toEqual([])
    expect((await provider.getHistory({ filter: { deviceId: 7, limit: 10 } })).entries).toEqual([])
  })

  it('a failing post read serves the page without them', async () => {
    const provider = await providerWith(async () => {
      throw new Error('cap down')
    })
    expect((await provider.getHistory({ filter: { limit: 10 } })).entries).toEqual([])
  })
})
