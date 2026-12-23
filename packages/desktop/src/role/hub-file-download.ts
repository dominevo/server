/**
 * A hub file the bundled viewer's page asks the shell to save (bridge
 * `downloadHubFile`, API 4).
 *
 * The page is signed in to the hub with a token it sends as `Authorization`; the
 * window's session holds no hub cookie the download could ride on, and the system
 * browser holds neither. So the page hands the shell the address and that one
 * header, and the shell fetches the file itself:
 *  - only an http(s) address on an origin `prepareHub` answered `ready` for, and
 *    only an `Authorization` header;
 *  - no redirect is followed (the injected `fetch` must not follow one), so the
 *    header is never sent anywhere but to the address the page named;
 *  - the save dialog opens only after the hub answered 2xx with a body. Any other
 *    answer goes back to the caller with its status, and its body is never saved;
 *  - the operator picks the place; the bytes go to a sibling temporary file that
 *    replaces the chosen one only when it is complete;
 *  - a log line never carries the address, the header, a host name or a file name.
 *
 * No Electron import: the fetch, the dialog and the window are ports.
 */
import { randomBytes } from 'node:crypto'
import { open, rename, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { DesktopHubFileRefusal, DesktopHubFileResult } from '@dominevo/viewer-bridge'
import { sanitizeDownloadName } from './hub-download'

export interface ValidHubFileRequest {
  readonly url: string
  readonly authorization: string | null
  readonly suggestedName: string | null
}

export type HubFileRequestVerdict =
  | { readonly ok: true; readonly request: ValidHubFileRequest }
  | { readonly ok: false; readonly reason: DesktopHubFileRefusal }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const MAX_HEADER_LENGTH = 8192

type HeaderVerdict =
  | { readonly ok: true; readonly authorization: string | null }
  | { readonly ok: false }

/** `Authorization` and nothing else, as one line of printable text. */
function judgeHeaders(headers: Record<string, unknown>): HeaderVerdict {
  let authorization: string | null = null
  for (const [name, value] of Object.entries(headers)) {
    if (name.toLowerCase() !== 'authorization' || authorization !== null) return { ok: false }
    if (typeof value !== 'string' || value === '' || value.length > MAX_HEADER_LENGTH) {
      return { ok: false }
    }
    // eslint-disable-next-line no-control-regex -- a control character is exactly what is refused
    if (/[\u0000-\u001f\u007f]/.test(value)) return { ok: false }
    authorization = value
  }
  return { ok: true, authorization }
}

/** Judge a page's request. Everything in it is untrusted. */
export function judgeHubFileRequest(
  raw: unknown,
  isPreparedOrigin: (origin: string) => boolean,
): HubFileRequestVerdict {
  if (!isRecord(raw)) return { ok: false, reason: 'invalid-request' }
  const { url, headers, suggestedName } = raw
  if (typeof url !== 'string') return { ok: false, reason: 'invalid-request' }
  if (suggestedName !== undefined && typeof suggestedName !== 'string') {
    return { ok: false, reason: 'invalid-request' }
  }
  if (headers !== undefined && !isRecord(headers)) return { ok: false, reason: 'invalid-request' }
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return { ok: false, reason: 'not-a-web-url' }
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, reason: 'not-a-web-url' }
  }
  if (!isPreparedOrigin(parsed.origin)) return { ok: false, reason: 'origin-not-prepared' }
  const judged = judgeHeaders(headers ?? {})
  if (!judged.ok) return { ok: false, reason: 'header-not-allowed' }
  return {
    ok: true,
    request: { url, authorization: judged.authorization, suggestedName: suggestedName ?? null },
  }
}

/** The file name a `Content-Disposition` header carries, or null. */
export function fileNameFromDisposition(header: string | null): string | null {
  if (header === null) return null
  const encoded = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header)?.[1]
  if (encoded !== undefined) {
    try {
      return decodeURIComponent(encoded.trim())
    } catch {
      return null
    }
  }
  const plain = /filename\s*=\s*(?:"([^"]*)"|([^;]+))/i.exec(header)
  const name = plain?.[1] ?? plain?.[2]
  return name === undefined ? null : name.trim()
}

function nameFromUrl(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '')
  } catch {
    return ''
  }
}

export interface HubFileChunk {
  readonly done: boolean
  readonly value?: Uint8Array
}

export interface HubFileReader {
  read(): Promise<HubFileChunk>
  cancel(): Promise<void>
}

/** The part of a response body used here (a web `ReadableStream` fits). */
export interface HubFileBody {
  getReader(): HubFileReader
}

export interface HubFileResponse {
  readonly status: number
  readonly contentDisposition: string | null
  readonly body: HubFileBody | null
}

/** The request headers the shell sends: `Authorization`, or none. */
export type HubFileHeaders = Readonly<Record<string, string>>

export interface HubFileDownloadDeps {
  readonly isPreparedOrigin: (origin: string) => boolean
  /** Whether there is a window to show the save dialog on. */
  readonly hasWindow: () => boolean
  /** GET `url` with these headers. Must NOT follow a redirect: it answers with the 3xx, or rejects. */
  readonly fetch: (url: string, headers: HubFileHeaders) => Promise<HubFileResponse>
  /** The system save dialog, opened at `defaultPath`; null when the operator closed it. */
  readonly chooseSavePath: (defaultPath: string) => Promise<string | null>
  readonly save: (path: string, body: HubFileBody) => Promise<void>
  readonly downloadsDir: () => string
  readonly log: (message: string) => void
}

function discard(body: HubFileBody | null): void {
  if (body === null) return
  // The answer is not wanted; a body that cannot be cancelled is already gone.
  body
    .getReader()
    .cancel()
    .catch(() => undefined)
}

/** Fetch one hub file and save it where the operator says. Never throws. */
export async function downloadHubFile(
  raw: unknown,
  deps: HubFileDownloadDeps,
): Promise<DesktopHubFileResult> {
  const refuse = (reason: DesktopHubFileRefusal): DesktopHubFileResult => {
    deps.log(`[viewer] hub file refused (${reason})`)
    return { status: 'refused', reason }
  }
  const fail = (httpStatus: number | null, why: string): DesktopHubFileResult => {
    deps.log(`[viewer] hub file failed (${why})`)
    return { status: 'failed', httpStatus }
  }
  const verdict = judgeHubFileRequest(raw, deps.isPreparedOrigin)
  if (!verdict.ok) return refuse(verdict.reason)
  if (!deps.hasWindow()) return refuse('no-window')
  const { url, authorization, suggestedName } = verdict.request

  let response: HubFileResponse
  try {
    response = await deps.fetch(url, authorization === null ? {} : { Authorization: authorization })
  } catch {
    // The error text can carry the address: it is not logged.
    return fail(null, 'no answer')
  }
  if (response.status < 200 || response.status >= 300 || response.body === null) {
    discard(response.body)
    return fail(response.status, `HTTP ${response.status}`)
  }

  const proposed =
    suggestedName ?? fileNameFromDisposition(response.contentDisposition) ?? nameFromUrl(url)
  let chosen: string | null
  try {
    chosen = await deps.chooseSavePath(join(deps.downloadsDir(), sanitizeDownloadName(proposed)))
  } catch {
    discard(response.body)
    return fail(null, 'no save dialog')
  }
  if (chosen === null) {
    discard(response.body)
    deps.log('[viewer] hub file cancelled')
    return { status: 'cancelled' }
  }
  try {
    await deps.save(chosen, response.body)
  } catch {
    return fail(null, 'not written')
  }
  deps.log('[viewer] hub file saved')
  return { status: 'saved' }
}

/**
 * Write a body to `path` through a sibling temporary file: the chosen file is
 * replaced only by a complete one, and a broken answer leaves no partial file.
 */
export async function writeDownload(path: string, body: HubFileBody): Promise<void> {
  const partial = join(dirname(path), `.${basename(path)}.${randomBytes(6).toString('hex')}.part`)
  const reader = body.getReader()
  const handle = await open(partial, 'wx')
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      if (chunk.value !== undefined) await handle.writeFile(chunk.value)
    }
    await handle.close()
    await rename(partial, path)
  } catch (err) {
    await handle.close().catch(() => undefined)
    await rm(partial, { force: true })
    reader.cancel().catch(() => undefined)
    throw err
  }
}
