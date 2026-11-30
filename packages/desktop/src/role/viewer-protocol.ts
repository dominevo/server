/**
 * The privileged scheme the shell serves the bundled viewer from:
 * `dominevo-viewer://app/…`.
 *
 * `file://` was rejected: the viewer is an expo-router SPA whose history and
 * base path need a real origin, and the hub must be able to allow exactly one
 * origin (`DESKTOP_VIEWER_ORIGIN`, the same string, on the hub's CORS list).
 *
 * `resolveViewerAsset` is the whole serving policy and is pure — the request
 * handler only feeds it the URL and answers with the file it names. It refuses
 * another host or scheme, any traversal spelling (plain, percent-encoded,
 * backslash, NUL), and never resolves outside the bundle root. A path with no
 * extension that names no file is an app route and gets the entry document.
 */
import { extname, join, resolve, sep } from 'node:path'

export const VIEWER_SCHEME = 'dominevo-viewer'
export const VIEWER_HOST = 'app'
/** The page the window loads, and the SPA fallback. */
export const VIEWER_ENTRY_URL = `${VIEWER_SCHEME}://${VIEWER_HOST}/`
const ENTRY_FILE = 'index.html'

/** What the resolver asks of the disk; injected so the policy is specced without one. */
export interface ViewerAssetFs {
  stat(absolutePath: string): 'file' | 'directory' | 'missing'
  /** The path with every symlink resolved, or null when it cannot be. */
  realpath(absolutePath: string): string | null
}

export type ViewerAssetResolution =
  | { readonly kind: 'file'; readonly path: string }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'refused'; readonly reason: string }

/** Is `url` a page of the bundled viewer (the only sender the bridge answers)? */
export function isViewerPageUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === `${VIEWER_SCHEME}:` && parsed.host === VIEWER_HOST
  } catch {
    return false
  }
}

export function resolveViewerAsset(
  root: string,
  requestUrl: string,
  fs: ViewerAssetFs,
): ViewerAssetResolution {
  // WHATWG parsing folds `%2e%2e` and `/../` away before the path is seen, so the
  // RAW text is checked too: a request that spells a traversal is refused, not
  // quietly served as some other path.
  if (/%2e|%2f|%5c|%00|\\|\/\.\.(\/|$)/i.test(requestUrl)) {
    return { kind: 'refused', reason: 'traversal' }
  }
  let url: URL
  try {
    url = new URL(requestUrl)
  } catch {
    return { kind: 'refused', reason: 'not a URL' }
  }
  if (url.protocol !== `${VIEWER_SCHEME}:`) return { kind: 'refused', reason: 'wrong scheme' }
  if (url.host !== VIEWER_HOST) return { kind: 'refused', reason: 'wrong host' }

  let decoded: string
  try {
    decoded = decodeURIComponent(url.pathname)
  } catch {
    return { kind: 'refused', reason: 'bad encoding' }
  }
  if (decoded.includes('\0') || decoded.includes('\\')) {
    return { kind: 'refused', reason: 'forbidden character' }
  }
  const segments = decoded.split('/').filter((segment) => segment !== '')
  if (segments.some((segment) => segment === '..' || segment === '.')) {
    return { kind: 'refused', reason: 'traversal' }
  }

  const rootAbs = resolve(root)
  const rootReal = fs.realpath(rootAbs) ?? rootAbs
  // A file is served from its REAL path, and only when that is still inside the
  // bundle: a symlink planted in the bundle cannot lead out of it.
  const serve = (candidate: string): ViewerAssetResolution => {
    const real = fs.realpath(candidate)
    if (real === null || !real.startsWith(rootReal + sep)) {
      return { kind: 'refused', reason: 'outside the bundle' }
    }
    return { kind: 'file', path: real }
  }
  const entry = join(rootAbs, ENTRY_FILE)
  if (segments.length === 0) {
    return fs.stat(entry) === 'file' ? serve(entry) : { kind: 'not-found' }
  }
  const candidate = resolve(rootAbs, ...segments)
  if (!candidate.startsWith(rootAbs + sep)) return { kind: 'refused', reason: 'outside the bundle' }
  const kind = fs.stat(candidate)
  if (kind === 'file') return serve(candidate)
  // A directory is not a document, whatever its name looks like.
  if (kind === 'directory') return { kind: 'not-found' }
  // An app route (`/camera/12`) has no file and no extension: the SPA owns it.
  const last = segments[segments.length - 1] ?? ''
  if (extname(last) === '' && fs.stat(entry) === 'file') return serve(entry)
  return { kind: 'not-found' }
}
