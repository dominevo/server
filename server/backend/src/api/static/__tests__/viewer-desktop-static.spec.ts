import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { desktopViewerRoot, resolveDesktopViewerFile } from '../viewer-desktop-static'

let base: string
let root: string

beforeAll(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'viewer-desktop-'))
  root = desktopViewerRoot(path.join(base, 'viewer'))
  fs.mkdirSync(path.join(root, '_expo', 'static', 'js'), { recursive: true })
  fs.writeFileSync(path.join(root, 'index.html'), '<html></html>')
  fs.writeFileSync(path.join(root, 'viewer-manifest.json'), '{}')
  fs.writeFileSync(path.join(root, '_expo', 'static', 'js', 'entry-AbCdEfGh1234.js'), 'x')
  fs.writeFileSync(path.join(base, 'secret.txt'), 'secret')
  fs.symlinkSync(path.join(base, 'secret.txt'), path.join(root, 'leak.txt'))
})
afterAll(() => fs.rmSync(base, { recursive: true, force: true }))

describe('resolveDesktopViewerFile', () => {
  it('lives next to the staged viewer directory', () => {
    expect(root).toBe(path.join(base, 'viewer-desktop'))
  })
  it('serves the manifest uncached-by-default and the shell never stored', () => {
    expect(resolveDesktopViewerFile(root, 'viewer-manifest.json')).toMatchObject({
      kind: 'file',
      contentType: 'application/json; charset=utf-8',
      cacheControl: 'no-cache',
    })
    expect(resolveDesktopViewerFile(root, 'index.html')).toMatchObject({ cacheControl: 'no-store' })
  })
  it('serves a hashed asset immutable', () => {
    expect(resolveDesktopViewerFile(root, '_expo/static/js/entry-AbCdEfGh1234.js')).toMatchObject({
      kind: 'file',
      cacheControl: 'public, max-age=31536000, immutable',
    })
  })
  it('has no SPA fallback: an unknown path is not found', () => {
    expect(resolveDesktopViewerFile(root, 'camera/12').kind).toBe('not-found')
  })
  it.each([
    '../secret.txt',
    '%2e%2e/secret.txt',
    '..%2fsecret.txt',
    'a\\b',
    '',
    '_expo/',
  ])('refuses %j', (rel) => {
    expect(resolveDesktopViewerFile(root, rel).kind).toBe('not-found')
  })
  it('does not follow a symlink out of the export', () => {
    expect(resolveDesktopViewerFile(root, 'leak.txt')).toEqual({
      kind: 'not-found',
      reason: 'outside the export',
    })
  })
})
