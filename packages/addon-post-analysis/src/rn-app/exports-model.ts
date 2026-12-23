/**
 * exports-model — the "Exports and files" page of Settings (planning#1426), pure. Two kinds of card the History
 * inbox does not carry: a recording export (a rendered clip of footage) and a file nobody was sent (a
 * timelapse, a summary mosaic). The permissions are the old Activity's: an export opens and downloads once it
 * is ready and only an administrator deletes it; a file is deleted by an administrator, or by the person it
 * was delivered to (the hub still refuses a file that is not theirs).
 */
import { z } from 'zod'
import { NcActivityFileSchema, type ActivityFile } from './artifact-files.js'

/** The file kinds this page lists: the ones that are a card of their own. */
export const EXPORT_FILE_KINDS: readonly string[] = ['timelapse', 'summary-mosaic']

export const ExportStateSchema = z.enum([
  'queued',
  'rendering',
  'ready',
  'failed',
  'expired',
  'deleted',
])
export type ExportState = z.infer<typeof ExportStateSchema>

/** The fields of `recordingExport.listExports` this page reads. */
export const ExportRecordSchema = z.object({
  id: z.string().min(1),
  deviceId: z.number(),
  profile: z.string(),
  fromMs: z.number(),
  toMs: z.number(),
  state: ExportStateSchema,
  fileBytes: z.number().nullable(),
  createdAt: z.number(),
  error: z.string().nullable(),
})
export type ExportRecord = z.infer<typeof ExportRecordSchema>

export const ExportListSchema = z.array(ExportRecordSchema)
export const FilesAnswerSchema = z.object({
  artifacts: z.array(NcActivityFileSchema),
  total: z.number(),
  hasMore: z.boolean(),
})
export type FilesAnswer = z.infer<typeof FilesAnswerSchema>

/** A malformed answer throws: the page shows a failed state, never an empty one. */
export function parseExports(raw: unknown): readonly ExportRecord[] {
  return ExportListSchema.parse(raw)
}

/** The old rule: an administrator tries any file; anyone else the files of their own deliveries. */
export function canDeleteFiles(item: { readonly fileOnly: boolean }, isAdmin: boolean): boolean {
  return isAdmin || !item.fileOnly
}

export interface ExportActions {
  readonly open: boolean
  readonly download: boolean
  readonly remove: boolean
}

export function exportActions(record: ExportRecord, isAdmin: boolean): ExportActions {
  const ready = record.state === 'ready'
  return { open: ready, download: ready, remove: isAdmin }
}

export function fileActions(isAdmin: boolean): ExportActions {
  return { open: true, download: true, remove: canDeleteFiles({ fileOnly: true }, isAdmin) }
}

/** The reason the hub gave for a failed export. */
export function failureReason(record: ExportRecord): string | undefined {
  return record.state === 'failed' && record.error !== null && record.error !== ''
    ? record.error
    : undefined
}

/** How the viewer shows a file: a clip plays, a picture or a gif is drawn. */
export function viewerKindOf(file: ActivityFile): 'video' | 'image' {
  return file.mediaType === 'video' ? 'video' : 'image'
}

export type ExportRow =
  | {
      readonly kind: 'export'
      readonly id: string
      readonly atMs: number
      readonly record: ExportRecord
    }
  | {
      readonly kind: 'file'
      readonly id: string
      readonly atMs: number
      readonly file: ActivityFile
    }

/** Exports (by creation) and files (by capture), newest first. */
export function exportRows(
  exports: readonly ExportRecord[],
  files: readonly ActivityFile[],
): readonly ExportRow[] {
  const rows: readonly ExportRow[] = [
    ...exports.map(
      (record): ExportRow => ({
        kind: 'export',
        id: `export:${record.id}`,
        atMs: record.createdAt,
        record,
      }),
    ),
    ...files.map(
      (file): ExportRow => ({ kind: 'file', id: `file:${file.id}`, atMs: file.capturedAt, file }),
    ),
  ]
  return [...rows].sort((a, b) => b.atMs - a.atMs)
}

/** The most pages of files one read takes; the files of one hub are few, and a bound keeps a read finite. */
export const EXPORT_FILES_PAGE = 100
export const EXPORT_FILES_MAX_PAGES = 5

export type ExportsPart = 'exports' | 'files'

export interface ExportsSource {
  readonly listExports: () => Promise<unknown>
  readonly listFiles: (offset: number) => Promise<unknown>
}

export interface ExportsRead {
  readonly rows: readonly ExportRow[]
  /** The halves that could not be read; the other half is still shown. */
  readonly failed: readonly ExportsPart[]
}

async function readFiles(source: ExportsSource): Promise<readonly ActivityFile[]> {
  const files: ActivityFile[] = []
  for (let page = 0; page < EXPORT_FILES_MAX_PAGES; page++) {
    const answer = FilesAnswerSchema.parse(await source.listFiles(files.length))
    files.push(...answer.artifacts)
    if (!answer.hasMore) break
  }
  return files
}

/** Both halves are asked; one that fails is named, both failing throws (never an empty list). */
export async function readExportRows(source: ExportsSource): Promise<ExportsRead> {
  const [exports, files] = await Promise.allSettled([
    source.listExports().then(parseExports),
    readFiles(source),
  ])
  if (exports.status === 'rejected' && files.status === 'rejected') throw exports.reason
  return {
    rows: exportRows(
      exports.status === 'fulfilled' ? exports.value : [],
      files.status === 'fulfilled' ? files.value : [],
    ),
    failed: [
      ...(exports.status === 'rejected' ? (['exports'] as const) : []),
      ...(files.status === 'rejected' ? (['files'] as const) : []),
    ],
  }
}
