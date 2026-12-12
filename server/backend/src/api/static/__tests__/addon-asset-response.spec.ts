import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readAddonAssetResponse } from '../addon-asset-response'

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
