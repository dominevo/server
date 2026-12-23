import { describe, expect, it } from 'vitest'
import { NcHistoryEntrySchema } from '@dominevo/types/client'
import { cardFiles, type ActivityFile, type ActivityItem } from '../activity-model.js'
import {
  canDeleteFiles,
  fileOfGalleryItem,
  galleryItems,
  type GalleryFormat,
} from '../gallery-model.js'

const FMT: GalleryFormat = {
  when: (ms) => `t${ms}`,
  size: (b) => `${b}B`,
  source: 'Front door',
  resolve: (path) => ({ url: `https://hub${path}`, headers: { authorization: 'x' } }),
  missingReason: (r) => `reason:${r}`,
  unknownLabel: 'File',
}

function file(id: string, extra: Partial<ActivityFile> = {}): ActivityFile {
  return {
    id,
    kind: 'event-still',
    mediaType: 'image',
    mime: 'image/jpeg',
    sizeBytes: 10,
    createdAt: 5,
    capturedAt: 5,
    deviceId: 7,
    downloadPath: `/f/${id}`,
    ...extra,
  }
}

function item(extra: Partial<ActivityItem> = {}): ActivityItem {
  return {
    id: 'delivery:d1',
    type: 'delivery',
    kind: 'object-event',
    atMs: 100,
    deviceId: 7,
    title: 'Person',
    body: undefined,
    ruleId: 'r1',
    ruleName: 'Front',
    targetId: 't1',
    status: 'sent',
    error: undefined,
    files: cardFiles(extra.attached ?? []),
    missingFileIds: [],
    filesUnknown: false,
    attached: [],
    filesLoad: 'ready',
    outside: [],
    missingFiles: [],
    entry: undefined,
    export: undefined,
    fileOnly: false,
    ...extra,
  }
}

describe('galleryItems', () => {
  it("shows every attached file by its own kind, and a clip's poster is not an extra still", () => {
    const items = galleryItems(
      item({
        attached: [
          file('s'),
          file('c', {
            kind: 'event-clip',
            mediaType: 'video',
            mime: 'video/mp4',
            posterArtifactId: 's',
          }),
          file('g', { kind: 'event-gif', mediaType: 'gif', mime: 'image/gif' }),
          file('a', { kind: 'event-audio', mediaType: 'audio', mime: 'audio/mp4' }),
        ],
      }),
      FMT,
    )
    expect(items.map((i) => [i.id, i.kind])).toEqual([
      ['c', 'clip'],
      ['g', 'gif'],
      ['a', 'audio'],
    ])
    expect(items[0]).toMatchObject({
      url: 'https://hub/f/c',
      headers: { authorization: 'x' },
      source: 'Front door',
      size: '10B',
    })
  })

  it('a clip borrows its poster for the tile, audio has none', () => {
    const items = galleryItems(
      item({
        attached: [
          file('s'),
          file('c', {
            kind: 'event-clip',
            mediaType: 'video',
            mime: 'video/mp4',
            posterArtifactId: 's',
            downloadPath: '/x/nc/c',
          }),
          file('a', { kind: 'event-audio', mediaType: 'audio', mime: 'audio/mp4' }),
        ],
      }),
      FMT,
    )
    expect(items[0]?.thumbUrl).toBe('https://hub/x/nc/s')
    expect(items[1]).not.toHaveProperty('thumbUrl')
  })

  it('tells a crop from the still through what the send recorded', () => {
    const entry = NcHistoryEntrySchema.parse({
      id: 'd1',
      ruleId: 'r1',
      ruleName: 'Front',
      delivery: 'immediate',
      targetId: 't1',
      deviceId: 7,
      recordKind: 'object-event',
      recordId: 'rec',
      status: 'sent',
      attempts: 1,
      createdAt: 1,
      updatedAt: 1,
      subject: { className: 'person', zones: [], timestamp: 1 },
      attachments: [{ kind: 'crop', cropOf: 'face', artifactId: 'p' }],
    })
    const items = galleryItems(item({ attached: [file('p')], entry }), FMT)
    expect(items[0]).toMatchObject({ kind: 'crop', cropOf: 'face' })
  })

  it('a file that is not there keeps its kind and says why; one with no recorded kind is labelled', () => {
    const items = galleryItems(
      item({
        missingFiles: [
          { kind: 'clip', reason: 'gone' },
          { kind: undefined, reason: 'gone' },
          { kind: 'crop', cropOf: 'person', reason: 'not-stored' },
        ],
      }),
      FMT,
    )
    expect(items).toEqual([
      {
        id: 'missing:0',
        kind: 'clip',
        time: 't100',
        source: 'Front door',
        missing: { reason: 'reason:gone' },
      },
      {
        id: 'missing:1',
        kind: 'still',
        label: 'File',
        time: 't100',
        source: 'Front door',
        missing: { reason: 'reason:gone' },
      },
      {
        id: 'missing:2',
        kind: 'crop',
        cropOf: 'person',
        time: 't100',
        source: 'Front door',
        missing: { reason: 'reason:not-stored' },
      },
    ])
  })

  it('has no live tile: a past notification is not live', () => {
    expect(galleryItems(item({ attached: [file('s')] }), FMT).some((i) => i.kind === 'live')).toBe(
      false,
    )
  })

  it('draws no item while the files are loading or could not be read', () => {
    const withFile = {
      attached: [file('s')],
      missingFiles: [{ kind: 'clip' as const, reason: 'not-stored' as const }],
    }
    expect(galleryItems(item({ ...withFile, filesLoad: 'loading' }), FMT)).toEqual([])
    expect(galleryItems(item({ ...withFile, filesLoad: 'unknown' }), FMT)).toEqual([])
  })
})

describe('deleting', () => {
  it('an administrator may try any file, a person only those of their own deliveries', () => {
    expect(canDeleteFiles(item({ fileOnly: true, type: 'file' }), true)).toBe(true)
    expect(canDeleteFiles(item(), false)).toBe(true)
    expect(canDeleteFiles(item({ fileOnly: true, type: 'file' }), false)).toBe(false)
  })

  it('finds the file behind a gallery item, none for a missing one', () => {
    const it = item({ attached: [file('s')] })
    expect(fileOfGalleryItem(it, 's')?.id).toBe('s')
    expect(fileOfGalleryItem(it, 'missing:0')).toBeUndefined()
  })
})
