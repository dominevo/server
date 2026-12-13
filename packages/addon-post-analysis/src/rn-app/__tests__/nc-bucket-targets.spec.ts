import { describe, expect, it } from 'vitest'
import { BUCKET_TARGET_KIND, bucketTargetId } from '@dominevo/types/client'
import {
  bucketTargetsFrom,
  loadBucketTargets,
  PERSONAL_DEVICES_ADDON_ID,
} from '../nc-bucket-targets.js'

const bucket = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  glyph: 'bell',
  color: '#3B82F6',
  system: false,
  ownerUserId: 'u1',
  grants: [],
  createdAt: 1,
  updatedAt: 1,
  muted: false,
  customName: null,
  canManage: true,
  ...extra,
})

describe('bucket targets for the rule editor', () => {
  it('offers a bucket the person may post to, under the id a rule stores for it', () => {
    const rows = bucketTargetsFrom([bucket('b1', 'Family')], ['b1'])
    expect(rows).toEqual([
      {
        id: bucketTargetId('b1'),
        name: 'Family',
        kind: BUCKET_TARGET_KIND,
        addonId: PERSONAL_DEVICES_ADDON_ID,
        enabled: true,
        config: { glyph: 'bell', color: '#3B82F6' },
      },
    ])
  })

  it('leaves out a bucket the person only receives, which usableBy does not list', () => {
    const rows = bucketTargetsFrom(
      [bucket('b1', 'Mine'), bucket('b2', 'Theirs', { canManage: false })],
      ['b1'],
    )
    expect(rows.map((r) => r.id)).toEqual([bucketTargetId('b1')])
  })

  it('names a bucket by the person own display name when they set one', () => {
    const rows = bucketTargetsFrom([bucket('b1', 'Family', { customName: 'Home crew' })], ['b1'])
    expect(rows[0]?.name).toBe('Home crew')
  })

  it('offers nothing for an empty usable list', () => {
    expect(bucketTargetsFrom([bucket('b1', 'Family')], [])).toEqual([])
  })
})

describe('loading the bucket targets', () => {
  const list = { buckets: [bucket('b1', 'Family'), bucket('b2', 'Theirs')] }
  it('reads usableBy and list, and offers the usable ones', async () => {
    const query = async (_cap: string, method: string) =>
      method === 'usableBy' ? { bucketIds: ['b1'], targetIds: [bucketTargetId('b1')] } : list
    const rows = await loadBucketTargets({ query })
    expect(rows.map((r) => r.id)).toEqual([bucketTargetId('b1')])
  })
  it('rejects when a read fails, so buckets never look absent', async () => {
    const query = async (_cap: string, method: string) => {
      if (method === 'usableBy') throw new Error('down')
      return list
    }
    await expect(loadBucketTargets({ query })).rejects.toThrow('down')
  })
})
