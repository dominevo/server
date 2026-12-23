/**
 * A file download in a shell window: which ones the window saves itself, under
 * which name, and what is written to the log.
 *
 * A download of the hub the window is showing runs in the window's own session,
 * so it carries the sign-in the page already has; the system browser has none.
 * The rules, all decided here and none by the page:
 *  - only the hub's own origin (and a blob the page itself made) is saved; every
 *    redirect hop must stay on it;
 *  - the shell never picks the path: the system save dialog does, and that dialog
 *    asks before it replaces a file. The page only suggests a name, and the name
 *    is reduced to a plain file name first;
 *  - a log line never carries the address, its query, a host name or a file name.
 *
 * No Electron import: the session and the item are the narrow shapes below.
 */
import { join } from 'node:path'

export type DownloadOrigin =
  | { readonly kind: 'url'; readonly origin: string }
  | { readonly kind: 'blob'; readonly origin: string }

function schemeAndHost(url: string): { readonly protocol: string; readonly origin: string } | null {
  try {
    const parsed = new URL(url)
    if (parsed.host === '') return null
    return { protocol: parsed.protocol, origin: `${parsed.protocol}//${parsed.host}` }
  } catch {
    return null
  }
}

/** The origin a download comes from: a web origin, or the page origin a blob was made on. */
export function downloadOrigin(url: string): DownloadOrigin | null {
  if (/^blob:/i.test(url)) {
    const inner = schemeAndHost(url.slice('blob:'.length))
    return inner === null ? null : { kind: 'blob', origin: inner.origin }
  }
  const parsed = schemeAndHost(url)
  if (parsed === null || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) return null
  return { kind: 'url', origin: parsed.origin }
}

/** What counts as the window's own: the hub it shows, and the page that may hand it a blob. */
export interface DownloadScope {
  readonly ownsUrl: (origin: string) => boolean
  readonly ownsBlob: (origin: string) => boolean
}

function owned(url: string, scope: DownloadScope): boolean | null {
  const from = downloadOrigin(url)
  if (from === null) return null
  return from.kind === 'url' ? scope.ownsUrl(from.origin) : scope.ownsBlob(from.origin)
}

const MAX_NAME_LENGTH = 120
const MAX_EXTENSION_LENGTH = 16
const FALLBACK_NAME = 'download'
/** Names a Windows path resolves to a device, with or without an extension. */
const DEVICE_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i
// Control characters, the characters a file name cannot hold, and the direction
// overrides that make `…gpj.exe` read as `…exe.jpg`.
// eslint-disable-next-line no-control-regex -- control characters are exactly what is removed
const UNSAFE_CHARACTERS = /[\u0000-\u001f\u007f<>:"|?*‪-‮⁦-⁩]/g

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

export interface DownloadFacts {
  /** Every address the download went through, the first one asked for, the last one answered. */
  readonly urlChain: readonly string[]
  readonly mimeType: string
  readonly contentDisposition: string
  readonly suggestedName: string
}

export type DownloadRefusal =
  | 'not-a-web-url'
  | 'outside-hub-origin'
  | 'redirected-outside-hub-origin'

export type DownloadVerdict =
  | { readonly action: 'save'; readonly fileName: string }
  | { readonly action: 'refuse'; readonly reason: DownloadRefusal }
  /** The shell asked for it on the page's behalf and the hub answered with a page. */
  | { readonly action: 'not-a-file' }

const PAGE_TYPES: ReadonlySet<string> = new Set(['text/html', 'application/xhtml+xml'])

/**
 * Judge one download. `askedByShell` is true when the shell itself started it from
 * a `window.open` or a blocked navigation: only then can the answer be a page the
 * operator wanted to OPEN, which is not saved.
 */
export function judgeDownload(
  facts: DownloadFacts,
  scope: DownloadScope,
  askedByShell: boolean,
): DownloadVerdict {
  const [first, ...hops] = facts.urlChain
  if (first === undefined) return { action: 'refuse', reason: 'not-a-web-url' }
  const firstOwned = owned(first, scope)
  if (firstOwned === null) return { action: 'refuse', reason: 'not-a-web-url' }
  if (!firstOwned) return { action: 'refuse', reason: 'outside-hub-origin' }
  if (!hops.every((hop) => owned(hop, scope) === true)) {
    return { action: 'refuse', reason: 'redirected-outside-hub-origin' }
  }
  const isAttachment = /^\s*attachment/i.test(facts.contentDisposition)
  const mime = facts.mimeType.split(';')[0]?.trim().toLowerCase() ?? ''
  if (askedByShell && !isAttachment && PAGE_TYPES.has(mime)) return { action: 'not-a-file' }
  return { action: 'save', fileName: sanitizeDownloadName(facts.suggestedName) }
}

export type DownloadState = 'completed' | 'cancelled' | 'interrupted'

/** The part of Electron's `DownloadItem` used here. There is deliberately no `setSavePath`. */
export interface DownloadItemLike {
  getURLChain(): string[]
  getMimeType(): string
  getContentDisposition(): string
  getFilename(): string
  setSaveDialogOptions(options: DownloadDialogOptions): void
  once(event: 'done', listener: (event: unknown, state: DownloadState) => void): unknown
}

export interface DownloadDialogOptions {
  readonly defaultPath: string
}

export interface DownloadEventLike {
  preventDefault(): void
}

export type WillDownloadListener = (event: DownloadEventLike, item: DownloadItemLike) => void

/** The part of Electron's `Session` used here. */
export interface DownloadSessionLike {
  on(event: 'will-download', listener: WillDownloadListener): unknown
}

export interface HubDownloadDeps {
  readonly scope: DownloadScope
  /** The folder the save dialog opens in. */
  readonly downloadsDir: () => string
  /** A download the shell asked for turned out to be a page: `url` is what the page wanted opened. */
  readonly onNotAFile: (url: string) => void
  readonly log: (message: string) => void
}

/** Requests remembered at once; past it the memory is dropped rather than grown. */
const MAX_PENDING_REQUESTS = 32

const OUTCOME: Readonly<Record<DownloadState, string>> = {
  completed: 'saved',
  cancelled: 'cancelled',
  interrupted: 'failed',
}

export class HubDownloads {
  /** Addresses the shell turned into a download, with how many are still to arrive. */
  private readonly pending = new Map<string, number>()

  constructor(private readonly deps: HubDownloadDeps) {}

  /** Judge every download of this session. Call once per session. */
  attach(session: DownloadSessionLike): void {
    session.on('will-download', (event, item) => this.onWillDownload(event, item))
  }

  /**
   * A page asked to open `url` in a new window (or to leave for it). When it is the
   * window's own, `start` downloads it in the window's session and the answer is
   * true; otherwise nothing happens here and the caller treats it as a link.
   */
  request(url: string, start: (url: string) => void): boolean {
    if (owned(url, this.deps.scope) !== true) return false
    if (this.pending.size >= MAX_PENDING_REQUESTS) this.pending.clear()
    this.pending.set(url, (this.pending.get(url) ?? 0) + 1)
    start(url)
    return true
  }

  /**
   * The same request from a window that has links too: its own address is saved,
   * any other web address is a link for the system browser, anything else is dropped.
   */
  saveOrOpen(url: string, start: (url: string) => void, openExternal: (url: string) => void): void {
    if (this.request(url, start)) return
    if (/^https?:\/\//i.test(url)) openExternal(url)
  }

  private takePending(url: string | undefined): boolean {
    if (url === undefined) return false
    const count = this.pending.get(url)
    if (count === undefined) return false
    if (count <= 1) this.pending.delete(url)
    else this.pending.set(url, count - 1)
    return true
  }

  private onWillDownload(event: DownloadEventLike, item: DownloadItemLike): void {
    const urlChain = item.getURLChain()
    const first = urlChain[0]
    const verdict = judgeDownload(
      {
        urlChain,
        mimeType: item.getMimeType(),
        contentDisposition: item.getContentDisposition(),
        suggestedName: item.getFilename(),
      },
      this.deps.scope,
      this.takePending(first),
    )
    if (verdict.action === 'refuse') {
      event.preventDefault()
      this.deps.log(`[viewer] download refused (${verdict.reason})`)
      return
    }
    if (verdict.action === 'not-a-file') {
      event.preventDefault()
      if (first !== undefined) this.deps.onNotAFile(first)
      return
    }
    // Only the dialog's starting point is set: with no save path the system dialog
    // opens, and the operator picks the place and confirms any replacement.
    item.setSaveDialogOptions({ defaultPath: join(this.deps.downloadsDir(), verdict.fileName) })
    item.once('done', (_event, state) => this.deps.log(`[viewer] download ${OUTCOME[state]}`))
  }
}
