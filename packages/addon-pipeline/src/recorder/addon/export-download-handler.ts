/**
 * The export MP4 download handler: `/<exportId>.mp4`, traversal-guarded by the id pattern and the
 * row's own path, with HTTP `Range`. A dedicated handler and not the generic file server, so it can
 * see the FINAL byte leave and report the download (`deleteAfterDownload`).
 *
 * It answers the person who asked for the export, or an administrator, and names the export's
 * camera on every answer that comes from a row: the hub judges it before relaying a byte.
 */
import { createReadStream, promises as fs } from 'node:fs'
import {
  type DataPlaneHandler,
  dataPlaneCallerOf,
  type ExportRecord,
  type IScopedLogger,
  MEDIA_DEVICE_HEADER,
} from '@dominevo/types'
import { contentTypeFor, parseRangeHeader } from '@dominevo/server/system/addon-utils'
import { mayDownload } from './export-access.js'

/** Only `.mp4` export ids matching this shape are servable (traversal guard). */
const EXPORT_FILENAME_RE = /^([A-Za-z0-9][A-Za-z0-9_-]*)\.mp4$/

export interface ExportDownloadDeps {
  readonly record: (exportId: string) => Promise<ExportRecord | null>
  /** Throws while the exports location is not resolved. */
  readonly outPath: (rec: ExportRecord) => string
  /** The last byte of the file was delivered. */
  readonly onDownloaded: (exportId: string) => void
  readonly logger: Pick<IScopedLogger, 'warn'>
}

export function createExportDownloadHandler(deps: ExportDownloadDeps): DataPlaneHandler {
  return async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end()
      return
    }
    const urlPath = (req.url ?? '/').split('?')[0] ?? '/'
    const match = EXPORT_FILENAME_RE.exec(urlPath.replace(/^\/+/, ''))
    const exportId = match?.[1]
    if (exportId === undefined) {
      res.writeHead(404).end()
      return
    }
    const rec = await deps.record(exportId)
    if (!rec || rec.state !== 'ready') {
      res.writeHead(404).end()
      return
    }
    if (!mayDownload(rec, dataPlaneCallerOf(req))) {
      // The answer of an export that does not exist.
      deps.logger.warn('export download refused: not an export of this person', {
        tags: { deviceId: rec.deviceId },
        meta: { exportId },
      })
      res.writeHead(404).end()
      return
    }
    let absPath: string
    try {
      absPath = deps.outPath(rec)
    } catch {
      // The exports location is not resolved — refusal, not absence (D341).
      res.writeHead(503).end()
      return
    }
    let size: number
    try {
      const st = await fs.stat(absPath)
      if (!st.isFile()) {
        res.writeHead(404).end()
        return
      }
      size = st.size
    } catch {
      res.writeHead(404).end()
      return
    }

    const baseHeaders: Record<string, string> = {
      'content-type': contentTypeFor(absPath),
      'accept-ranges': 'bytes',
      [MEDIA_DEVICE_HEADER]: String(rec.deviceId),
      'cache-control': 'no-cache',
    }
    const range = parseRangeHeader(req.headers.range, size)
    // The download counts as complete once the final byte is delivered: a full
    // GET, or a range whose end reaches the last byte.
    const servesFinalByte = range ? range.end === size - 1 : true
    const recordDownloadOnFinish = (): void => {
      if (req.method !== 'GET' || !servesFinalByte) return
      res.once('finish', () => deps.onDownloaded(exportId))
    }

    if (range) {
      res.writeHead(206, {
        ...baseHeaders,
        'content-range': `bytes ${range.start}-${range.end}/${size}`,
        'content-length': String(range.end - range.start + 1),
      })
      if (req.method === 'HEAD') {
        res.end()
        return
      }
      recordDownloadOnFinish()
      createReadStream(absPath, { start: range.start, end: range.end }).pipe(res)
      return
    }
    res.writeHead(200, { ...baseHeaders, 'content-length': String(size) })
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    recordDownloadOnFinish()
    createReadStream(absPath).pipe(res)
  }
}
