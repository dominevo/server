/**
 * `check-no-notification-buckets` — which lines name the deleted bucket path (D1195), and which
 * files may.
 */
import { describe, expect, it } from 'vitest'
import { findRetiredBucketNames, isAllowed, isExternalProductFile } from '../check-no-notification-buckets.js'

const lines = (src: string, file = 'packages/x/src/a.ts'): readonly number[] =>
  findRetiredBucketNames(src, file).map((f) => f.line)

describe('what names the deleted bucket path', () => {
  it('refuses the cap, its router, its target kind, its asset directory and its history block', () => {
    expect(lines("name: 'notification-buckets',")).toEqual([1])
    expect(lines('await api.notificationBuckets.list.query({})')).toEqual([1])
    expect(lines("const id = `dominevo-bucket-${bucketId}`")).toEqual([1])
    expect(lines("join(dataDir, 'bucket-assets')")).toEqual([1])
    expect(lines('row.bucketPost?.bucketName')).toEqual([1])
    expect(lines("const bi = 'asset:abc'\nconst wire = 'bi=asset:abc'")).toEqual([2])
  })

  it('refuses the rest of the retired vocabulary, and a notification bucketId', () => {
    expect(lines('kind: BUCKET_TARGET_KIND')).toEqual([1])
    expect(lines("const id = 'dominevo-audience-7'")).toEqual([1])
    expect(lines('const route = legacySystemBucketRoute(x)')).toEqual([1])
    expect(lines('readonly bucketId?: string')).toEqual([1])
    expect(lines('"app.phone.bucketId": "x"', 'packages/addon-post-analysis/i18n/en.json')).toEqual([1])
  })

  it('leaves the sealed push keys alone', () => {
    expect(lines("expect(plain).toMatchObject({ bid: 'b-1', bn: 'Family', bi: 'glyph:home', bc: '#112233' })")).toEqual([])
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

describe('an external notifier product keeps its own bucketId', () => {
  it('only inside the notifiers addon, in a file that names the product', () => {
    expect(isExternalProductFile('packages/addon-notifiers/src/adapters/zentik.ts', '')).toBe(true)
    expect(
      isExternalProductFile('packages/addon-notifiers/i18n/en.json', '"zentikConfig.bucketId.label"'),
    ).toBe(true)
    expect(isExternalProductFile('packages/addon-notifiers/src/other.ts', 'bucketId')).toBe(false)
    expect(isExternalProductFile('packages/viewer-kit/index.d.ts', 'zentik bucketId')).toBe(false)
    expect(lines('bucketId: 1', 'packages/addon-notifiers/src/adapters/zentik.ts')).toEqual([])
    expect(lines('bucketId: 1', 'packages/addon-post-analysis/src/rn-app/x.ts')).toEqual([1])
  })
})
