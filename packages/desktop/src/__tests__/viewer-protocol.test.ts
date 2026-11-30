import { join, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  isViewerPageUrl,
  resolveViewerAsset,
  VIEWER_ENTRY_URL,
  type ViewerAssetFs,
  VIEWER_SCHEME,
} from '../role/viewer-protocol'

const ROOT = join(sep, 'bundle', 'viewer-web')
const FILES = new Set([
  join(ROOT, 'index.html'),
  join(ROOT, '_expo', 'static', 'app.js'),
  join(ROOT, 'settings', 'index.html'),
])
const DIRS = new Set([join(ROOT, 'settings'), join(ROOT, '_expo')])
/** Symlinks in the fake disk: path -> where it really lands. */
const LINKS = new Map<string, string>([
  [join(ROOT, 'leak.js'), join(sep, 'etc', 'passwd')],
  [join(ROOT, 'ok-link.js'), join(ROOT, '_expo', 'static', 'app.js')],
])
const fakeFs: ViewerAssetFs = {
  stat: (p) => {
    if (FILES.has(p) || LINKS.has(p)) return 'file'
    return DIRS.has(p) ? 'directory' : 'missing'
  },
  realpath: (p) => (p === ROOT ? ROOT : (LINKS.get(p) ?? (FILES.has(p) ? p : null))),
}
const resolve = (url: string) => resolveViewerAsset(ROOT, url, fakeFs)

describe('resolveViewerAsset', () => {
  it('serves the entry document for the origin root', () => {
    expect(VIEWER_ENTRY_URL).toBe('dominevo-viewer://app/')
    expect(resolve('dominevo-viewer://app/')).toEqual({
      kind: 'file',
      path: join(ROOT, 'index.html'),
    })
    expect(resolve('dominevo-viewer://app')).toEqual({
      kind: 'file',
      path: join(ROOT, 'index.html'),
    })
  })

  it('serves an existing file, and ignores the query and fragment', () => {
    expect(resolve('dominevo-viewer://app/_expo/static/app.js?v=3#x')).toEqual({
      kind: 'file',
      path: join(ROOT, '_expo', 'static', 'app.js'),
    })
  })

  it('falls back to index.html for an app route (no extension, no such file)', () => {
    expect(resolve('dominevo-viewer://app/camera/12')).toEqual({
      kind: 'file',
      path: join(ROOT, 'index.html'),
    })
  })

  it('answers not-found for a missing file that has an extension', () => {
    expect(resolve('dominevo-viewer://app/_expo/static/gone.js')).toEqual({ kind: 'not-found' })
  })

  it('refuses a symlink whose real path leaves the bundle, and serves one that stays inside', () => {
    expect(resolve('dominevo-viewer://app/leak.js')).toEqual({
      kind: 'refused',
      reason: 'outside the bundle',
    })
    expect(resolve('dominevo-viewer://app/ok-link.js')).toEqual({
      kind: 'file',
      path: join(ROOT, '_expo', 'static', 'app.js'),
    })
  })

  it('answers not-found for a directory, never a file read of it', () => {
    expect(resolve('dominevo-viewer://app/settings')).toEqual({ kind: 'not-found' })
    expect(resolve('dominevo-viewer://app/_expo')).toEqual({ kind: 'not-found' })
  })

  it('refuses every traversal spelling, plain and encoded', () => {
    for (const url of [
      'dominevo-viewer://app/%2e%2e/%2e%2e/etc/passwd',
      'dominevo-viewer://app/%2e%2e%2f%2e%2e%2fetc/passwd',
      'dominevo-viewer://app/..%5c..%5cetc/passwd',
      'dominevo-viewer://app/a/%2E%2E/%2E%2E/secret',
      'dominevo-viewer://app/ok%00.js',
      'dominevo-viewer://app/%',
    ]) {
      expect(resolve(url), url).toMatchObject({ kind: 'refused' })
    }
  })

  it('never resolves outside the root, whatever the path looks like', () => {
    for (const url of [
      'dominevo-viewer://app/../../etc/passwd',
      'dominevo-viewer://app//etc/passwd',
      'dominevo-viewer://app///etc/passwd.txt',
    ]) {
      const result = resolve(url)
      if (result.kind === 'file') {
        expect(result.path.startsWith(ROOT + sep), url).toBe(true)
      }
    }
  })

  it('refuses another host or scheme', () => {
    expect(resolve('dominevo-viewer://evil/index.html')).toMatchObject({ kind: 'refused' })
    expect(resolve('dominevo-viewer://app.evil/index.html')).toMatchObject({ kind: 'refused' })
    expect(resolve('https://app/index.html')).toMatchObject({ kind: 'refused' })
    expect(resolve('file:///etc/passwd')).toMatchObject({ kind: 'refused' })
    expect(resolve('not a url')).toMatchObject({ kind: 'refused' })
  })
})

describe('isViewerPageUrl', () => {
  it('is true only for a page of the bundled viewer', () => {
    expect(VIEWER_SCHEME).toBe('dominevo-viewer')
    expect(isViewerPageUrl('dominevo-viewer://app/')).toBe(true)
    expect(isViewerPageUrl('dominevo-viewer://app/camera/1?x=1')).toBe(true)
    expect(isViewerPageUrl('dominevo-viewer://evil/')).toBe(false)
    expect(isViewerPageUrl('https://hub.lan:4443/viewer/dominevo/')).toBe(false)
    expect(isViewerPageUrl('')).toBe(false)
  })
})
