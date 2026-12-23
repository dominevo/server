import { describe, expect, it } from 'vitest'
import type { ActivityFile } from '../artifact-files.js'
import {
  EXPORT_FILE_KINDS,
  canDeleteFiles,
  exportActions,
  exportRows,
  failureReason,
  fileActions,
  parseExports,
  readExportRows,
  type ExportRecord,
  viewerKindOf,
} from '../exports-model.js'

const EXPORT: ExportRecord = {
  id: 'x1',
  deviceId: 4,
  profile: 'high',
  fromMs: 1000,
  toMs: 2000,
  state: 'ready',
  fileBytes: 10,
  createdAt: 5000,
  error: null,
}
const FILE: ActivityFile = {
  id: 'f1',
  kind: 'timelapse',
  mediaType: 'video',
  mime: 'video/mp4',
  sizeBytes: 20,
  createdAt: 1,
  capturedAt: 3000,
  deviceId: 4,
  downloadPath: '/artifacts/f1',
}

describe('canDeleteFiles (the old Activity rule)', () => {
  it('lets an administrator try any file', () => {
    expect(canDeleteFiles({ fileOnly: true }, true)).toBe(true)
    expect(canDeleteFiles({ fileOnly: false }, true)).toBe(true)
  })
  it('lets anyone else try the files of their own deliveries only', () => {
    expect(canDeleteFiles({ fileOnly: false }, false)).toBe(true)
    expect(canDeleteFiles({ fileOnly: true }, false)).toBe(false)
  })
})

describe('exportActions', () => {
  it('opens and downloads only a ready export, and only an administrator deletes it', () => {
    expect(exportActions(EXPORT, true)).toEqual({ open: true, download: true, remove: true })
    expect(exportActions(EXPORT, false)).toEqual({ open: true, download: true, remove: false })
    expect(exportActions({ ...EXPORT, state: 'rendering' }, true)).toEqual({
      open: false,
      download: false,
      remove: true,
    })
  })
})

describe('fileActions', () => {
  it('a file opens and downloads like a ready export, and deleting follows the file rule', () => {
    expect(fileActions(true)).toEqual({ open: true, download: true, remove: true })
    expect(fileActions(false)).toEqual({ open: true, download: true, remove: false })
  })
})

describe('failureReason', () => {
  it('is the hub reason of a failed export, and nothing otherwise', () => {
    expect(failureReason({ ...EXPORT, state: 'failed', error: 'No footage' })).toBe('No footage')
    expect(failureReason({ ...EXPORT, state: 'failed', error: null })).toBeUndefined()
    expect(failureReason({ ...EXPORT, state: 'ready', error: 'stale' })).toBeUndefined()
  })
})

describe('viewerKindOf', () => {
  it('a clip plays, a picture shows', () => {
    expect(viewerKindOf(FILE)).toBe('video')
    expect(viewerKindOf({ ...FILE, mediaType: 'image' })).toBe('image')
    expect(viewerKindOf({ ...FILE, mediaType: 'gif' })).toBe('image')
  })
})

describe('exportRows', () => {
  it('lists exports and timelapse/summary files newest first', () => {
    const rows = exportRows([EXPORT, { ...EXPORT, id: 'x2', createdAt: 9000 }], [FILE])
    expect(rows.map((r) => r.id)).toEqual(['export:x2', 'export:x1', 'file:f1'])
    expect(rows[2]).toMatchObject({ kind: 'file', atMs: 3000 })
  })
  it('the file kinds are the two the page covers', () => {
    expect(EXPORT_FILE_KINDS).toEqual(['timelapse', 'summary-mosaic'])
  })
})

describe('parseExports', () => {
  it('throws on a malformed answer so the page shows a failed state', () => {
    expect(() => parseExports({})).toThrow()
    expect(parseExports([EXPORT])).toHaveLength(1)
  })
})

describe('readExportRows', () => {
  const files = (hasMore: boolean, ids: readonly string[]): unknown => ({
    artifacts: ids.map((id) => ({ ...FILE, id })),
    total: ids.length,
    hasMore,
  })
  it('pages the files and joins them with the exports', async () => {
    const offsets: number[] = []
    const read = await readExportRows({
      listExports: async () => [EXPORT],
      listFiles: async (offset) => {
        offsets.push(offset)
        return offset === 0 ? files(true, ['a', 'b']) : files(false, ['c'])
      },
    })
    expect(offsets).toEqual([0, 2])
    expect(read.rows).toHaveLength(4)
    expect(read.failed).toEqual([])
  })
  it('one failed half is named and the other still shows', async () => {
    const read = await readExportRows({
      listExports: async () => {
        throw new Error('down')
      },
      listFiles: async () => files(false, ['a']),
    })
    expect(read.failed).toEqual(['exports'])
    expect(read.rows.map((r) => r.id)).toEqual(['file:a'])
  })
  it('both halves failing is a failure, never an empty list', async () => {
    const fail = async (): Promise<unknown> => {
      throw new Error('down')
    }
    await expect(readExportRows({ listExports: fail, listFiles: fail })).rejects.toThrow('down')
  })
})
