/**
 * The desktop viewer's root web export, served at `/viewer/desktop/` (planning#1109).
 *
 * The shell downloads it file by file, so there is NO SPA fallback here: a path
 * that names no file is a 404, never the shell document. The export carries its
 * own `viewer-manifest.json` (`{version, bridgeContract, files}`), and the root
 * is the sibling `viewer-desktop/` of the staged `viewer/` directory.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { contentTypeForPath, spaAssetCacheControl } from './spa-static'

export const VIEWER_DESKTOP_MOUNT = '/viewer/desktop'

export type DesktopViewerFile =
  | {
      readonly kind: 'file'
      readonly abs: string
      readonly contentType: string
      readonly cacheControl: string
    }
  | { readonly kind: 'not-found'; readonly reason: string }

/** The directory a staged viewer's desktop export lives in, given the staged `viewer/` dir. */
export function desktopViewerRoot(viewerStaticDir: string): string {
  return path.join(path.dirname(viewerStaticDir), 'viewer-desktop')
}

/** `rel` is the URL path after `/viewer/desktop/`, still percent-encoded. */
export function resolveDesktopViewerFile(root: string, rel: string): DesktopViewerFile {
  let decoded: string
  try {
    decoded = decodeURIComponent(rel)
  } catch {
    return { kind: 'not-found', reason: 'bad encoding' }
  }
  if (decoded === '' || decoded.includes('\0') || decoded.includes('\\')) {
    return { kind: 'not-found', reason: 'empty or forbidden character' }
  }
  if (decoded.split('/').some((segment) => segment === '..' || segment === '.' || segment === '')) {
    return { kind: 'not-found', reason: 'traversal' }
  }
  const abs = path.join(root, decoded)
  if (!abs.startsWith(root + path.sep)) return { kind: 'not-found', reason: 'outside the export' }
  let real: string
  try {
    real = fs.realpathSync(abs)
    if (!fs.statSync(real).isFile()) return { kind: 'not-found', reason: 'not a file' }
  } catch {
    return { kind: 'not-found', reason: 'no such file' }
  }
  let rootReal: string
  try {
    rootReal = fs.realpathSync(root)
  } catch {
    return { kind: 'not-found', reason: 'export not staged' }
  }
  if (!real.startsWith(rootReal + path.sep))
    return { kind: 'not-found', reason: 'outside the export' }
  return {
    kind: 'file',
    abs: real,
    contentType: contentTypeForPath(decoded),
    cacheControl: spaAssetCacheControl(decoded),
  }
}
