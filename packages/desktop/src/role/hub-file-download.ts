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
 *  - no redirect is followed (`hubFileFetchInit`), so the header is never sent
 *    anywhere but to the address the page named; an answer that says it was
 *    redirected, or came from another origin, is refused as well;
 *  - closing the window or quitting stops the download, and so does an answer
 *    that stops arriving; each ends as a typed failure with nothing left behind;
 *  - the save dialog opens only after the hub answered 2xx with a body. Any other
 *    answer goes back to the caller with its status, and its body is never saved;
 *  - the operator picks the place; the bytes go to a sibling temporary file that
 *    replaces the chosen one only when it is complete;
 *  - a log line never carries the address, the header, a host name or a file name.
 *
 * No Electron import: the fetch, the dialog and the window are ports.
 */
import { randomBytes } from 'node:crypto'
import { type FileHandle, open, rename, rm } from 'node:fs/promises'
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
  /** The fetch followed a redirect to get this answer. */
  readonly redirected: boolean
  /** The address the answer came from, or null when the fetch does not report one. */
  readonly url: string | null
}

/** The request headers the shell sends: `Authorization`, or none. */
export type HubFileHeaders = Readonly<Record<string, string>>

/** The options of the one fetch the shell makes for a hub file. */
export interface HubFileFetchInit {
  readonly headers: Record<string, string>
  readonly redirect: 'error'
  readonly signal: AbortSignal
}

/**
 * How the file is asked for. `redirect: 'error'` is what keeps the page's header
 * from travelling: a redirect fails the fetch before another request is made.
 */
export function hubFileFetchInit(headers: HubFileHeaders, signal: AbortSignal): HubFileFetchInit {
  return { headers: { ...headers }, redirect: 'error', signal }
}

/** A wait for the next bytes of the answer outlasted the idle time. */
export class HubFileStalledError extends Error {
  constructor() {
    super('stalled')
    this.name = 'HubFileStalledError'
  }
}

/**
 * The longest wait for the next bytes of an answer. It bounds each wait, not the
 * whole download: a recording of several gigabytes takes as long as it takes.
 */
export const HUB_FILE_IDLE_TIMEOUT_MS = 60_000

/** The downloads in flight, so that closing the window or quitting stops them. */
export class ActiveHubFileDownloads {
  private readonly running = new Set<AbortController>()

  begin(): AbortController {
    const controller = new AbortController()
    this.running.add(controller)
    return controller
  }

  end(controller: AbortController): void {
    this.running.delete(controller)
  }

  /** Stop every download still running; answers how many there were. */
  stopAll(): number {
    const stopped = this.running.size
    for (const controller of this.running) controller.abort()
    this.running.clear()
    return stopped
  }
}

export interface HubFileDownloadDeps {
  readonly isPreparedOrigin: (origin: string) => boolean
  /** Whether there is a window to show the save dialog on. */
  readonly hasWindow: () => boolean
  /**
   * GET `url` with these headers (`hubFileFetchInit`). Must NOT follow a redirect:
   * it answers with the 3xx, or rejects. Rejects when `signal` aborts.
   */
  readonly fetch: (
    url: string,
    headers: HubFileHeaders,
    signal: AbortSignal,
  ) => Promise<HubFileResponse>
  /** The system save dialog, opened at `defaultPath`; null when the operator closed it. */
  readonly chooseSavePath: (defaultPath: string) => Promise<string | null>
  /** Write the body to `path`; rejects, leaving nothing behind, when `signal` aborts. */
  readonly save: (path: string, body: HubFileBody, signal: AbortSignal) => Promise<void>
  readonly downloadsDir: () => string
  /** Aborted when the window closes or the app quits: the download ends there. */
  readonly signal: AbortSignal
  readonly log: (message: string) => void
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

/**
 * Whether the answer came from somewhere else than the address asked for. The
 * fetch already refuses to follow a redirect; this is the second look, on what
 * the answer itself says.
 */
function wasRedirected(response: HubFileResponse, requestedUrl: string): boolean {
  if (response.redirected) return true
  return response.url !== null && originOf(response.url) !== originOf(requestedUrl)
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
    response = await deps.fetch(
      url,
      authorization === null ? {} : { Authorization: authorization },
      deps.signal,
    )
  } catch {
    // The error text can carry the address: it is not logged.
    return fail(null, deps.signal.aborted ? 'stopped' : 'no answer')
  }
  if (wasRedirected(response, url)) {
    discard(response.body)
    return fail(null, 'redirected')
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
  // The window closed while the dialog was open: nothing is written.
  if (deps.signal.aborted) {
    discard(response.body)
    return fail(null, 'stopped')
  }
  try {
    await deps.save(chosen, response.body, deps.signal)
  } catch (err) {
    if (deps.signal.aborted) return fail(null, 'stopped')
    return fail(null, err instanceof HubFileStalledError ? 'stalled' : 'not written')
  }
  deps.log('[viewer] hub file saved')
  return { status: 'saved' }
}

export interface WriteDownloadOptions {
  /** Aborted to stop the write: the reader is cancelled and the partial file removed. */
  readonly signal: AbortSignal
  /** The longest wait for the next bytes (`HUB_FILE_IDLE_TIMEOUT_MS`). */
  readonly idleTimeoutMs: number
}

/** The next chunk, unless the wait outlasts the idle time or the download is stopped. */
function readNext(reader: HubFileReader, options: WriteDownloadOptions): Promise<HubFileChunk> {
  return new Promise((resolve, reject) => {
    const onStop = (): void => settle(() => reject(new Error('stopped')))
    const timer = setTimeout(
      () => settle(() => reject(new HubFileStalledError())),
      options.idleTimeoutMs,
    )
    const settle = (outcome: () => void): void => {
      clearTimeout(timer)
      options.signal.removeEventListener('abort', onStop)
      outcome()
    }
    if (options.signal.aborted) {
      onStop()
      return
    }
    options.signal.addEventListener('abort', onStop, { once: true })
    reader.read().then(
      (chunk) => settle(() => resolve(chunk)),
      (err: unknown) => settle(() => reject(err instanceof Error ? err : new Error(String(err)))),
    )
  })
}

/**
 * Write a body to `path` through a sibling temporary file, `<name>.<hex>.part`:
 * the chosen file is replaced only by a complete one. A broken, stalled or
 * stopped answer cancels the reader and removes the partial file. Only a crash
 * or a kill of the app can leave one, and its name is visible on purpose.
 *
 * When the partial cannot be created (a folder that takes no new file), the
 * write fails even if the chosen file itself is writable: writing into it
 * directly would destroy the old file whenever the answer broke half way.
 */
export async function writeDownload(
  path: string,
  body: HubFileBody,
  options: WriteDownloadOptions,
): Promise<void> {
  const partial = join(dirname(path), `${basename(path)}.${randomBytes(6).toString('hex')}.part`)
  if (options.signal.aborted) {
    discard(body)
    throw new Error('stopped')
  }
  // The partial comes first: an answer nobody can store is let go, not left open.
  let handle: FileHandle
  try {
    handle = await open(partial, 'wx')
  } catch (err) {
    discard(body)
    throw err
  }
  const reader = body.getReader()
  try {
    for (;;) {
      const chunk = await readNext(reader, options)
      if (chunk.done) break
      if (chunk.value !== undefined) await handle.writeFile(chunk.value)
    }
    await handle.close()
    await rename(partial, path)
  } catch (err) {
    await handle.close().catch(() => undefined)
    reader.cancel().catch(() => undefined)
    await rm(partial, { force: true })
    throw err
  }
}
