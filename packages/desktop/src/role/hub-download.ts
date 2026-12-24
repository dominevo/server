/**
 * A download the page itself starts in a shell session (an anchor with
 * `download`, an `attachment` answer, a blob or `data:` address): the name the
 * save dialog proposes, and what is written to the log.
 *
 * Such a download already runs in the page's own session, so it carries whatever
 * sign-in that session has. Nothing is refused here: what the session could save
 * before, it still saves. What this adds:
 *  - the shell never picks the path. Only the save dialog's starting point is set
 *    (the downloads folder and a name), so the system dialog opens, the operator
 *    picks the place, and the dialog asks before it replaces a file;
 *  - the proposed name is reduced to a plain file name first;
 *  - a log line says how the download ended and never carries the address, its
 *    query, a host name or a file name.
 *
 * A framed app view also turns a `window.open` on its own hub origin into a
 * download of that view (`start`), because a framed page opens no window. When
 * the hub answers such a request with a page, nothing is saved.
 *
 * A file the bundled viewer's page wants from a hub does NOT come through here:
 * that page holds a token, not a cookie, so it asks through the bridge
 * (`hub-file-download.ts`).
 *
 * No Electron import: the session and the item are the narrow shapes below.
 */
import { join } from 'node:path'

function webOrigin(url: string): string | null {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.origin : null
  } catch {
    return null
  }
}

/** A web address on `origin`, or a blob a page of `origin` built. */
export function isSameOriginDownload(url: string, origin: string): boolean {
  const target = /^blob:/i.test(url) ? url.slice('blob:'.length) : url
  return webOrigin(target) === origin
}

const MAX_NAME_LENGTH = 120
const MAX_EXTENSION_LENGTH = 16
const FALLBACK_NAME = 'download'
/** Names a Windows path resolves to a device, with or without an extension. */
const DEVICE_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i
/**
 * Control characters, the characters a file name cannot hold, the direction
 * overrides (U+202A to U+202E, U+2066 to U+2069) that make a name read backwards,
 * and the zero-width characters (U+200B to U+200F, U+FEFF) that hide in one.
 * Built from escapes in a string so no invisible character sits in this file.
 */
const UNSAFE_CHARACTERS = new RegExp(
  // eslint-disable-next-line no-control-regex -- control characters are exactly what is removed
  '[\\u0000-\\u001f\\u007f<>:"|?*\\u200b-\\u200f\\u202a-\\u202e\\u2066-\\u2069\\ufeff]',
  'g',
)

/** Reduce a suggested name to a plain file name: no directory, no hidden file, no device, bounded. */
export function sanitizeDownloadName(suggested: string): string {
  const lastSegment = suggested.replace(/\\/g, '/').split('/').pop() ?? ''
  const plain = lastSegment
    .normalize('NFC')
    .replace(UNSAFE_CHARACTERS, '')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+/, '')
    .replace(/[.\s]+$/, '')
  if (plain === '') return FALLBACK_NAME
  const safe = DEVICE_NAME.test(plain) ? `_${plain}` : plain
  if (safe.length <= MAX_NAME_LENGTH) return safe
  const dot = safe.lastIndexOf('.')
  const extension = dot > 0 && safe.length - dot <= MAX_EXTENSION_LENGTH ? safe.slice(dot) : ''
  return `${safe.slice(0, MAX_NAME_LENGTH - extension.length)}${extension}`
}

const PAGE_TYPES: ReadonlySet<string> = new Set(['text/html', 'application/xhtml+xml'])

/** An answer meant to be shown, not saved: HTML the server did not mark as an attachment. */
export function isPageAnswer(mimeType: string, contentDisposition: string): boolean {
  if (/^\s*attachment/i.test(contentDisposition)) return false
  return PAGE_TYPES.has(mimeType.split(';')[0]?.trim().toLowerCase() ?? '')
}

export type DownloadState = 'completed' | 'cancelled' | 'interrupted'

export interface DownloadDialogOptions {
  readonly defaultPath: string
}

/** The part of Electron's `DownloadItem` used here. There is deliberately no `setSavePath`. */
export interface DownloadItemLike {
  getURLChain(): string[]
  getMimeType(): string
  getContentDisposition(): string
  getFilename(): string
  setSaveDialogOptions(options: DownloadDialogOptions): void
  once(event: 'done', listener: (event: unknown, state: DownloadState) => void): unknown
}

export interface DownloadEventLike {
  preventDefault(): void
}

export type WillDownloadListener = (event: DownloadEventLike, item: DownloadItemLike) => void

/** The part of Electron's `Session` used here. */
export interface DownloadSessionLike {
  on(event: 'will-download', listener: WillDownloadListener): unknown
}

export interface SessionDownloadDeps {
  /** The folder the save dialog opens in. */
  readonly downloadsDir: () => string
  /** A download asked for through `start` was answered with a page; nothing was saved. */
  readonly onNotAFile: () => void
  readonly log: (message: string) => void
}

/** Addresses remembered at once; past it the memory is dropped rather than grown. */
const MAX_STARTED = 32

const OUTCOME: Readonly<Record<DownloadState, string>> = {
  completed: 'saved',
  cancelled: 'cancelled',
  interrupted: 'failed',
}

export class SessionDownloads {
  /** Addresses `start` asked for, with how many are still to arrive. */
  private readonly started = new Map<string, number>()

  constructor(private readonly deps: SessionDownloadDeps) {}

  /** Name and log every download of this session. Call once per session. */
  attach(session: DownloadSessionLike): void {
    session.on('will-download', (event, item) => this.onWillDownload(event, item))
  }

  /**
   * Download `url` on the page's behalf (a `window.open` that cannot open). It is
   * remembered so that a page answer is recognised and not saved.
   */
  start(url: string, download: (url: string) => void): void {
    if (this.started.size >= MAX_STARTED) this.started.clear()
    this.started.set(url, (this.started.get(url) ?? 0) + 1)
    download(url)
  }

  private wasStarted(url: string | undefined): boolean {
    if (url === undefined) return false
    const count = this.started.get(url)
    if (count === undefined) return false
    if (count <= 1) this.started.delete(url)
    else this.started.set(url, count - 1)
    return true
  }

  private onWillDownload(event: DownloadEventLike, item: DownloadItemLike): void {
    const startedHere = this.wasStarted(item.getURLChain()[0])
    if (startedHere && isPageAnswer(item.getMimeType(), item.getContentDisposition())) {
      event.preventDefault()
      this.deps.onNotAFile()
      return
    }
    // Only the dialog's starting point is set: with no save path the system dialog
    // opens, and the operator picks the place and confirms any replacement.
    const fileName = sanitizeDownloadName(item.getFilename())
    item.setSaveDialogOptions({ defaultPath: join(this.deps.downloadsDir(), fileName) })
    item.once('done', (_event, state) => this.deps.log(`[viewer] download ${OUTCOME[state]}`))
  }
}
