/**
 * The post history read is bounded: when the bound cuts it, the log says what was cut.
 *
 * Disarm: drop the `warn` in `BucketPostStore.read` -> the "says what was cut" case fails.
 */
import { makeInMemoryRecords } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { personalDeviceBucketRecordKinds } from '../buckets/bucket-records.js'
import { BucketPostStore, SCAN_MAX } from '../buckets/bucket-post-store.js'
import { spyLogger } from './push-test-support.js'

async function storeWith(count: number, logger = spyLogger()) {
  const memory = makeInMemoryRecords('provider-personal-devices', {
    now: () => 1_000,
  })
  await memory.records.declare(personalDeviceBucketRecordKinds)
  const store = BucketPostStore.of(memory.records, logger)
  for (let i = 0; i < count; i++) {
    await store.put({
      id: `p${String(i).padStart(5, '0')}`,
      bucketId: 'fam',
      bucketName: 'Family',
      senderUserId: 'bob',
      body: 'x',
      priority: 3,
      createdAt: 10_000 + i,
      recipients: [],
    })
  }
  return { store, logger }
}

const stranger = {
  kind: 'person' as const,
  person: { userId: 'nobody', isAdmin: false },
}

describe('BucketPostStore.read bound', () => {
  it('says what was cut when the scan stops at its bound', async () => {
    const { store, logger } = await storeWith(SCAN_MAX + 300)
    expect(await store.read(stranger, { limit: 10 })).toEqual([])
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('scan hit its bound'),
      expect.objectContaining({
        meta: expect.objectContaining({ scanned: SCAN_MAX }),
      }),
    )
  })

  it('stays quiet when the whole history was read', async () => {
    const { store, logger } = await storeWith(5)
    await store.read(stranger, { limit: 10 })
    expect(logger.warn).not.toHaveBeenCalled()
  })
})
