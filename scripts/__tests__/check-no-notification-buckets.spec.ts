/**
 * `check-no-notification-buckets` — which lines name the deleted bucket path (D1195), and which
 * files may.
 */
import { describe, expect, it } from 'vitest'
import { findRetiredBucketNames, isAllowed } from '../check-no-notification-buckets.js'

const lines = (src: string): readonly number[] => findRetiredBucketNames(src).map((f) => f.line)

describe('what names the deleted bucket path', () => {
  it('refuses the cap, its router, its target kind, its asset directory and its history block', () => {
    expect(lines("name: 'notification-buckets',")).toEqual([1])
    expect(lines('await api.notificationBuckets.list.query({})')).toEqual([1])
    expect(lines("const id = `dominevo-bucket-${bucketId}`")).toEqual([1])
    expect(lines("join(dataDir, 'bucket-assets')")).toEqual([1])
    expect(lines('row.bucketPost?.bucketName')).toEqual([1])
    expect(lines("const bi = 'asset:abc'\nconst wire = 'bi=asset:abc'")).toEqual([2])
  })

  it('reports the line, over several', () => {
    expect(lines('const a = 1\nconst b = NotificationBucket\nconst c = 3')).toEqual([2])
  })

  it('leaves a group post, a token bucket and a histogram bucket alone', () => {
    expect(lines('groupPost: { groupId }')).toEqual([])
    expect(lines('const tokens = new Map<string, Tokens>() // a token bucket')).toEqual([])
    expect(lines('bucketCounts: [0, 1]')).toEqual([])
  })
})

describe('who may name it', () => {
  it('the one-shot purge and its spec only', () => {
    expect(
      isAllowed('packages/system/src/builtins/personal-devices/retired/retired-bucket-purge.ts'),
    ).toBe(true)
    expect(isAllowed('packages/system/src/builtins/personal-devices/personal-devices.addon.ts')).toBe(
      false,
    )
  })
})
