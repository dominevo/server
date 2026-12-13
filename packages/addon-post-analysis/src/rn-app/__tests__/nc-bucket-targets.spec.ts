import { describe, expect, it, vi } from 'vitest'
import {
  BUCKET_TARGET_KIND,
  SYSTEM_BUCKET_IDS,
  audienceTargetId,
  bucketTargetId,
} from '@dominevo/types/client'
import {
  bucketNameMap,
  bucketTargetsFrom,
  composeTargetList,
  selectsBucketTarget,
  settleBucketTargets,
  loadBucketNames,
  targetNameOf,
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

  it('offers the audiences usableBy lists, before the groups, and never a system bucket row', () => {
    const rows = bucketTargetsFrom(
      [bucket('b1', 'Family'), bucket(SYSTEM_BUCKET_IDS.alarm, 'Alarm')],
      ['b1', SYSTEM_BUCKET_IDS.alarm],
      [
        audienceTargetId('device'),
        audienceTargetId('default'),
        audienceTargetId('admins'),
        bucketTargetId('b1'),
      ],
    )
    expect(rows.map((r) => [r.id, r.name])).toEqual([
      [audienceTargetId('default'), 'Dominevo'],
      [audienceTargetId('admins'), 'Admins only'],
      [audienceTargetId('device'), 'Whoever sees the device'],
      [bucketTargetId('b1'), 'Family'],
    ])
  })

  it('offers no audience to a person usableBy does not offer one', () => {
    expect(
      bucketTargetsFrom([bucket('b1', 'Family')], ['b1'], [bucketTargetId('b1')]).map((r) => r.id),
    ).toEqual([bucketTargetId('b1')])
  })

  it('counts an audience as a bucket target for the save gate', () => {
    expect(selectsBucketTarget([audienceTargetId('admins')])).toBe(true)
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

describe('naming a target id', () => {
  const notifiers = [{ id: 'ntfy-1', name: 'My phone' }]
  const names = bucketNameMap([
    bucket('b1', 'Family'),
    bucket('b2', 'Alarm', { customName: 'Siren', canManage: false }),
  ])
  it('names an own notifier first, then any bucket the person can see (receive-only too)', () => {
    expect(targetNameOf('ntfy-1', notifiers, names, '?')).toBe('My phone')
    expect(targetNameOf(bucketTargetId('b1'), notifiers, names, '?')).toBe('Family')
    expect(targetNameOf(bucketTargetId('b2'), notifiers, names, '?')).toBe('Siren')
  })
  it('keeps the fallback shown today while names are unknown, never an empty name', () => {
    expect(targetNameOf(bucketTargetId('b1'), notifiers, new Map(), 'Other')).toBe('Other')
  })
  it('reads names through list only, and rejects on a failed read', async () => {
    const ok = await loadBucketNames({ query: async () => ({ buckets: [bucket('b1', 'Family')] }) })
    expect(ok.get(bucketTargetId('b1'))).toBe('Family')
    await expect(
      loadBucketNames({
        query: async () => {
          throw new Error('down')
        },
      }),
    ).rejects.toThrow('down')
  })
})

describe('a failed bucket read degrades the picker, it does not empty it', () => {
  const own = [
    {
      id: 'n1',
      name: 'Phone',
      kind: 'push',
      addonId: 'notifiers',
      enabled: true,
      config: {},
    },
  ]
  it('keeps the own notifiers and flags the buckets when the read failed', async () => {
    const reader = {
      query: async (): Promise<unknown> => {
        throw new Error('no provider')
      },
    }
    const outcome = await settleBucketTargets(reader)
    expect(outcome).toEqual({ ok: false })
    expect(composeTargetList(own, outcome)).toEqual({ targets: own, bucketsFailed: true })
  })
  it('appends the bucket rows when it succeeded', () => {
    const rows = bucketTargetsFrom([bucket('b1', 'Family')], ['b1'])
    const composed = composeTargetList(own, { ok: true, targets: rows })
    expect(composed.bucketsFailed).toBe(false)
    expect(composed.targets.map((t) => t.id)).toEqual(['n1', bucketTargetId('b1')])
  })
  it('names the failure instead of swallowing it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await settleBucketTargets({
      query: async (): Promise<unknown> => {
        throw new Error('boom')
      },
    })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('boom'))
    warn.mockRestore()
  })
  it('recognises a bucket target id in a selection', () => {
    expect(selectsBucketTarget(['n1', bucketTargetId('b1')])).toBe(true)
    expect(selectsBucketTarget(['n1'])).toBe(false)
  })
})
