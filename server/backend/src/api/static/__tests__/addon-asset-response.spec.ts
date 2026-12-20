import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  readAddonAssetResponse,
  resolveAddonAssetFile,
  type AddonAssetRoot,
} from '../addon-asset-response'

describe('readAddonAssetResponse', () => {
  let dir: string
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'addon-asset-'))
  })
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  const write = (name: string, content: string): string => {
    const file = path.join(dir, name)
    fs.writeFileSync(file, content)
    return file
  }

  it('an svg revalidates on every use and carries a strong ETag', () => {
    const res = readAddonAssetResponse(write('icon.svg', '<svg/>'), undefined)
    expect(res.status).toBe(200)
    expect(res.headers['cache-control']).toBe('no-cache')
    expect(res.headers['content-type']).toBe('image/svg+xml')
    expect(res.headers['etag']).toMatch(/^"[0-9a-f]{40}"$/)
    expect(res.body?.toString()).toBe('<svg/>')
  })

  it('the same ETag gets a 304 with no body', () => {
    const file = write('icon.png', 'pixels')
    const first = readAddonAssetResponse(file, undefined)
    const second = readAddonAssetResponse(file, first.headers['etag'])
    expect(second.status).toBe(304)
    expect(second.body).toBeUndefined()
    expect(second.headers['etag']).toBe(first.headers['etag'])
    expect(second.headers['cache-control']).toBe('no-cache')
  })

  it('a changed file gets a new ETag and a full answer to the old one', () => {
    const file = write('icon.svg', '<svg>old</svg>')
    const old = readAddonAssetResponse(file, undefined)
    fs.writeFileSync(file, '<svg>new</svg>')
    const next = readAddonAssetResponse(file, old.headers['etag'])
    expect(next.status).toBe(200)
    expect(next.headers['etag']).not.toBe(old.headers['etag'])
    expect(next.body?.toString()).toBe('<svg>new</svg>')
  })

  it('a plugin .js bundle keeps the day cache and no ETag', () => {
    const res = readAddonAssetResponse(write('plugin.js', 'x'), undefined)
    expect(res.headers['cache-control']).toBe('public, max-age=86400')
    expect(res.headers['etag']).toBeUndefined()
  })
})

describe('resolveAddonAssetFile', () => {
  let pkg: string
  beforeEach(() => {
    pkg = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'addon-root-')))
    fs.mkdirSync(path.join(pkg, 'assets', 'calendars', 'rn-app'), {
      recursive: true,
    })
    fs.mkdirSync(path.join(pkg, 'dist'), { recursive: true })
    fs.writeFileSync(path.join(pkg, 'package.json'), '{}')
    fs.writeFileSync(path.join(pkg, 'dist', 'x.js'), 'x')
    fs.writeFileSync(path.join(pkg, 'assets', 'calendars', 'icon.svg'), '<svg/>')
    fs.writeFileSync(path.join(pkg, 'assets', 'calendars', 'rn-app', 'index.native.js'), 'app')
  })
  afterEach(() => {
    fs.rmSync(pkg, { recursive: true, force: true })
  })
  const builtin = (): AddonAssetRoot => ({
    baseDir: pkg,
    confineDir: path.join(pkg, 'assets', 'calendars'),
  })

  it('a builtin serves an asset under its own assets directory', () => {
    const r = resolveAddonAssetFile(builtin(), 'assets/calendars/icon.svg')
    expect(r).toEqual({
      ok: true,
      file: path.join(pkg, 'assets', 'calendars', 'icon.svg'),
    })
    expect(resolveAddonAssetFile(builtin(), 'assets/calendars/rn-app/index.native.js').ok).toBe(
      true,
    )
  })

  it.each([
    'package.json',
    '../dist/x.js',
    'dist/x.js',
    '%2e%2e/dist/x.js',
    'assets/calendars/../../package.json',
    'assets/calendars/%2e%2e/%2e%2e/package.json',
    '/etc/passwd',
    'assets/other/icon.svg',
    'assets/calendars/icon.svg\0.png',
  ])('a builtin refuses %s', (p) => {
    expect(resolveAddonAssetFile(builtin(), p).ok).toBe(false)
  })

  it('refuses a symlink that leaves the root', () => {
    fs.symlinkSync(
      path.join(pkg, 'package.json'),
      path.join(pkg, 'assets', 'calendars', 'leak.json'),
    )
    expect(resolveAddonAssetFile(builtin(), 'assets/calendars/leak.json').ok).toBe(false)
  })

  it('an installed addon keeps the whole package directory', () => {
    const root: AddonAssetRoot = { baseDir: pkg, confineDir: pkg }
    expect(resolveAddonAssetFile(root, 'dist/x.js').ok).toBe(true)
    expect(resolveAddonAssetFile(root, '../x').ok).toBe(false)
  })
})
