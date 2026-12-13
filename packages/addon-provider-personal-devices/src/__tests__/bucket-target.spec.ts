/**
 * The `dominevo-bucket` target kind (planning#1042): bucket instances are derived from the bucket
 * rows, carry NO owner key (an owner's personal snooze must not silence the bucket for everyone),
 * are read-only, and a send to one fans out and returns the members. Disarm: put
 * `TARGET_OWNER_KEY` on `bucketInstance` and the "no owner key" row fails; route `dispatch` past
 * `dispatchBucket` and the fan-out row fails.
 */
import {
  type CapCaller,
  type Notification,
  type NotificationBucket,
  BUCKET_TARGET_KIND,
  SYSTEM_BUCKET_IDS,
  TARGET_OWNER_KEY,
  bucketTargetId,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import type { BucketDeliveryReport } from '../buckets/bucket-fanout.js'
import { buildAppNotificationOutput } from '../notify/app-notification-output.js'
import { buildAppTargetInstances } from '../notify/app-target-instances.js'
import { spyLogger } from './push-test-support.js'

const admin: CapCaller = { userId: 'root', isAdmin: true }
const alice: CapCaller = { userId: 'alice', isAdmin: false }

const BUCKET: NotificationBucket = {
  id: SYSTEM_BUCKET_IDS.alarm,
  name: 'Alarm',
  glyph: 'alarm',
  color: '#DC2626',
  system: true,
  ownerUserId: null,
  grants: [],
  createdAt: 1,
  updatedAt: 1,
}

function instances() {
  return buildAppTargetInstances({
    logger: spyLogger(),
    registrations: async () => [],
    device: async () => null,
    test: async () => ({ success: true }),
    buckets: async () => [BUCKET],
  })
}

describe('dominevo-bucket instances', () => {
  it('lists a bucket as a read-only target with no owner key', async () => {
    const list = await instances().listInstances({ caller: admin })
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({
      id: bucketTargetId(BUCKET.id),
      kind: BUCKET_TARGET_KIND,
    })
    expect(list[0]?.formValues).not.toHaveProperty(TARGET_OWNER_KEY)
    await expect(
      instances().deleteInstance({
        id: bucketTargetId(BUCKET.id),
        caller: admin,
      }),
    ).rejects.toThrow()
  })

  it('hides it from a non-admin: the owner key it lacks is what lists a target to a person', async () => {
    expect(await instances().listInstances({ caller: alice })).toEqual([])
  })

  it('names the kind in describe', async () => {
    const d = await instances().describe()
    expect(d.kinds?.map((k) => k.id)).toContain(BUCKET_TARGET_KIND)
  })
})

describe('dominevo-bucket output', () => {
  const NOTIFICATION: Notification = {
    title: 'Door',
    body: 'A person',
    format: 'text',
    priority: 3,
  }
  const report: BucketDeliveryReport = {
    success: true,
    members: [{ targetId: 'dominevo-app-7', status: 'sent' }],
    summary: { sent: 1, failed: 0, muted: 0, skipped: 0 },
  }

  function output(found: NotificationBucket | null) {
    const deliver = vi.fn(async () => report)
    const provider = buildAppNotificationOutput({
      addonId: 'provider-personal-devices',
      logger: spyLogger(),
      send: async () => ({ status: 'sent', trimmed: false }),
      buckets: { get: async () => found, deliver },
    })
    return { provider, deliver }
  }

  it('fans a send out to the bucket and returns its members', async () => {
    const { provider, deliver } = output(BUCKET)
    const result = await provider.send({
      targetId: bucketTargetId(BUCKET.id),
      notification: NOTIFICATION,
    })
    expect(deliver).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ success: true, members: report.members })
  })

  it('refuses a bucket that is gone', async () => {
    const { provider, deliver } = output(null)
    const result = await provider.send({
      targetId: bucketTargetId('nope'),
      notification: NOTIFICATION,
    })
    expect(result.success).toBe(false)
    expect(deliver).not.toHaveBeenCalled()
  })

  it('lists the bucket kind beside the app kind', async () => {
    const kinds = await output(BUCKET).provider.listTargetKinds({})
    expect(kinds.map((k) => k.kind)).toEqual(['dominevo-app', BUCKET_TARGET_KIND])
  })
})
