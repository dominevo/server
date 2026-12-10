import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  ViewerOta,
  type ViewerOtaFetchResult,
  type ViewerOtaFs,
  type ViewerOtaPorts,
} from '../role/viewer-ota'
import { MAX_VIEWER_MANIFEST_BYTES } from '../role/viewer-ota-policy'

const ROOT = '/data/viewer-ota'
const PACKED = '/app/viewer-web'
const HUB = 'https://hub.example.test'
const enc = new TextEncoder()
const dec = new TextDecoder()
const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

class MemoryFs implements ViewerOtaFs {
  readonly files = new Map<string, Uint8Array>()
  readBytes(path: string): Uint8Array | null {
    return this.files.get(path) ?? null
  }
  writeBytes(path: string, bytes: Uint8Array): void {
    this.files.set(path, bytes)
  }
  rename(from: string, to: string): void {
    for (const [path, bytes] of [...this.files]) {
      if (path.startsWith(`${from}/`)) {
        this.files.delete(path)
        this.files.set(`${to}${path.slice(from.length)}`, bytes)
      }
    }
  }
  remove(path: string): void {
    for (const key of [...this.files.keys()]) {
      if (key === path || key.startsWith(`${path}/`)) this.files.delete(key)
    }
  }
  listDirs(path: string): readonly string[] {
    const names = new Set<string>()
    for (const key of this.files.keys()) {
      if (key.startsWith(`${path}/`)) {
        const rest = key.slice(path.length + 1)
        if (rest.includes('/')) names.add(rest.split('/')[0] ?? '')
      }
    }
    return [...names]
  }
}

interface HubBundle {
  readonly version: string
  readonly contract?: number
  readonly files: Record<string, string>
}

function manifestBody(bundle: HubBundle): string {
  return JSON.stringify({
    version: bundle.version,
    ...(bundle.contract === undefined ? {} : { bridgeContract: bundle.contract }),
    files: Object.entries(bundle.files).map(([path, text]) => ({
      path,
      size: enc.encode(text).length,
      sha256: sha(enc.encode(text)),
    })),
  })
}

function setup(hub: { bundle: HubBundle | null; corrupt?: string; oversize?: string }) {
  const fs = new MemoryFs()
  fs.writeBytes(join(PACKED, 'index.html'), enc.encode('packed-index'))
  fs.writeBytes(join(PACKED, 'app.js'), enc.encode('packed-app'))
  const log: string[] = []
  const requested: string[] = []
  const limits = new Map<string, number>()
  const timers: Array<() => void> = []
  let now = 1_000
  let rolledBack = 0
  const ports: ViewerOtaPorts = {
    root: ROOT,
    packedRoot: PACKED,
    packedVersion: '0.1.57',
    supportedContract: 3,
    fs,
    fetchBytes: (url, maxBytes): Promise<ViewerOtaFetchResult> => {
      requested.push(url)
      limits.set(url.slice(`${HUB}/viewer/desktop/`.length), maxBytes)
      const { bundle } = hub
      if (bundle === null) return Promise.resolve({ status: 404, bytes: new Uint8Array() })
      const path = url.slice(`${HUB}/viewer/desktop/`.length)
      if (path === 'viewer-manifest.json') {
        return Promise.resolve({ status: 200, bytes: enc.encode(manifestBody(bundle)) })
      }
      // Same length on purpose: only the digest can tell it apart.
      const text =
        path === hub.corrupt ? bundle.files[path]?.replace(/.$/, 'X') : bundle.files[path]
      if (text === undefined) return Promise.resolve({ status: 404, bytes: new Uint8Array() })
      const body = path === hub.oversize ? `${text}-and-a-lot-more` : text
      // A real port refuses a body past its limit before buffering it.
      if (enc.encode(body).length > maxBytes) {
        return Promise.reject(
          new Error(`${path}: the response passed the limit of ${maxBytes} bytes`),
        )
      }
      return Promise.resolve({ status: 200, bytes: enc.encode(body) })
    },
    sha256: sha,
    now: () => now,
    schedule: (callback) => {
      timers.push(callback)
    },
    onRolledBack: () => {
      rolledBack += 1
    },
    log: (line) => log.push(line),
  }
  return {
    fs,
    log,
    requested,
    limits,
    timers,
    ports,
    advance: (ms: number) => {
      now += ms
    },
    rolledBack: () => rolledBack,
  }
}

const NEW: HubBundle = {
  version: '0.1.71',
  files: { 'index.html': 'new-index', 'app.js': 'packed-app', 'extra.js': 'extra' },
}

describe('ViewerOta: check and download', () => {
  it('downloads only the changed files, reuses the rest, verifies, and stages it as pending', async () => {
    const env = setup({ bundle: NEW })
    const ota = new ViewerOta(env.ports)
    const outcome = await ota.check(HUB)
    expect(outcome).toEqual({ kind: 'downloaded', version: '0.1.71' })
    const fetched = env.requested.map((u) => u.slice(`${HUB}/viewer/desktop/`.length))
    expect(fetched).toEqual(['viewer-manifest.json', 'index.html', 'extra.js'])
    expect(dec.decode(env.fs.readBytes(join(ROOT, '0.1.71', 'app.js')) ?? new Uint8Array())).toBe(
      'packed-app',
    )
    expect(
      dec.decode(env.fs.readBytes(join(ROOT, '0.1.71', 'index.html')) ?? new Uint8Array()),
    ).toBe('new-index')
    expect(env.fs.readBytes(join(ROOT, '0.1.71', 'viewer-manifest.json'))).not.toBeNull()
    expect(ota.activeRoot()).toBe(PACKED)
    expect(env.log.join('\n')).toMatch(/downloaded 0\.1\.71: 2 file\(s\) fetched, 1 reused/)
  })

  it('refuses a file whose bytes do not match the manifest and leaves nothing behind', async () => {
    const env = setup({ bundle: NEW, corrupt: 'extra.js' })
    const outcome = await new ViewerOta(env.ports).check(HUB)
    expect(outcome.kind).toBe('failed')
    expect([...env.fs.files.keys()].filter((k) => k.startsWith(ROOT))).toEqual([])
    expect(env.log.join('\n')).toMatch(/abandoned: extra\.js: sha256/)
  })

  it('skips, logging why, a bundle that needs a newer bridge', async () => {
    const env = setup({ bundle: { ...NEW, contract: 4 } })
    const outcome = await new ViewerOta(env.ports).check(HUB)
    expect(outcome).toEqual({ kind: 'skipped', reason: 'bridge-contract-too-new' })
    expect(env.requested).toHaveLength(1)
    expect(env.log.join('\n')).toMatch(/skipped \(bridge-contract-too-new\).*bridge 4/)
  })

  it('skips when the hub has no desktop manifest', async () => {
    const env = setup({ bundle: null })
    const outcome = await new ViewerOta(env.ports).check(HUB)
    expect(outcome.kind).toBe('skipped')
    expect(env.log.join('\n')).toMatch(/answered 404/)
  })

  it('skips a version that is not newer than the packed one', async () => {
    const env = setup({ bundle: { ...NEW, version: '0.1.57' } })
    expect((await new ViewerOta(env.ports).check(HUB)).kind).toBe('skipped')
  })
})

describe('ViewerOta: bounded downloads', () => {
  it('asks the port to stop at the manifest size, per file, and at the manifest cap for the manifest', async () => {
    const env = setup({ bundle: NEW })
    await new ViewerOta(env.ports).check(HUB)
    expect(env.limits.get('extra.js')).toBe(5)
    expect(env.limits.get('index.html')).toBe(9)
    expect(env.limits.get('viewer-manifest.json')).toBe(MAX_VIEWER_MANIFEST_BYTES)
  })

  it('abandons a file whose body outgrows its declared size', async () => {
    const env = setup({ bundle: NEW, oversize: 'extra.js' })
    const outcome = await new ViewerOta(env.ports).check(HUB)
    expect(outcome.kind).toBe('failed')
    expect(env.log.join('\n')).toMatch(/passed the limit of 5 bytes/)
  })
})

describe('ViewerOta: apply and rollback', () => {
  async function withPending() {
    const env = setup({ bundle: NEW })
    const ota = new ViewerOta(env.ports)
    await ota.check(HUB)
    return { env, ota }
  }

  it('applies a pending bundle on the next document request, not on an asset request', async () => {
    const { ota } = await withPending()
    ota.onRequest('dominevo-viewer://app/_expo/static/js/app.js')
    expect(ota.activeRoot()).toBe(PACKED)
    ota.onRequest('dominevo-viewer://app/')
    expect(ota.activeRoot()).toBe(join(ROOT, '0.1.71'))
  })

  it('does not apply a bundle on an extensionless fetch that is not a document', async () => {
    const { ota } = await withPending()
    ota.onRequest('dominevo-viewer://app/api/prefetch')
    ota.onRequest('dominevo-viewer://app/camera/12', 'empty')
    expect(ota.activeRoot()).toBe(PACKED)
    ota.onRequest('dominevo-viewer://app/camera/12', 'document')
    expect(ota.activeRoot()).toBe(join(ROOT, '0.1.71'))
  })

  it('does not apply a second pending bundle while the first is unproven', async () => {
    const hub: { bundle: HubBundle | null } = { bundle: NEW }
    const env = setup(hub)
    const ota = new ViewerOta(env.ports)
    await ota.check(HUB)
    ota.onRequest('dominevo-viewer://app/')
    hub.bundle = { ...NEW, version: '0.1.72' }
    await ota.check(HUB)
    ota.onRequest('dominevo-viewer://app/')
    expect(ota.activeRoot()).toBe(join(ROOT, '0.1.71'))
    ota.reportReady()
    ota.onRequest('dominevo-viewer://app/')
    expect(ota.activeRoot()).toBe(join(ROOT, '0.1.72'))
  })

  it('keeps a bundle that reaches ready inside the window', async () => {
    const { env, ota } = await withPending()
    ota.onRequest('dominevo-viewer://app/')
    ota.reportReady()
    env.advance(25_000)
    env.timers[0]?.()
    expect(ota.activeRoot()).toBe(join(ROOT, '0.1.71'))
    expect(env.rolledBack()).toBe(0)
  })

  it('rolls back and blacklists a bundle with no ready signal after 20 s', async () => {
    const { env, ota } = await withPending()
    ota.onRequest('dominevo-viewer://app/')
    env.advance(20_000)
    env.timers[0]?.()
    expect(ota.activeRoot()).toBe(PACKED)
    expect(env.rolledBack()).toBe(1)
    expect(env.log.join('\n')).toMatch(/rolled back 0\.1\.71/)
    // The same version is never fetched again.
    const again = await ota.check(HUB)
    expect(again).toEqual({ kind: 'skipped', reason: 'blacklisted' })
  })

  it('rolls back at once when the page fails to load', async () => {
    const { env, ota } = await withPending()
    ota.onRequest('dominevo-viewer://app/')
    ota.reportFailed('did-fail-load')
    expect(ota.activeRoot()).toBe(PACKED)
    expect(env.rolledBack()).toBe(1)
  })

  it('does not roll back before the window ends', async () => {
    const { env, ota } = await withPending()
    ota.onRequest('dominevo-viewer://app/')
    env.advance(5_000)
    env.timers[0]?.()
    expect(ota.activeRoot()).toBe(join(ROOT, '0.1.71'))
  })

  it('keeps a bundle when the app was quit at 5 s (clean quit, not counted)', async () => {
    const { env, ota } = await withPending()
    ota.onRequest('dominevo-viewer://app/')
    env.advance(5_000)
    ota.noteShutdown()
    const relaunched = new ViewerOta(env.ports)
    expect(relaunched.activeRoot()).toBe(join(ROOT, '0.1.71'))
    expect(env.log.join('\n')).toMatch(/clean quit; kept, not counted/)
  })

  it('does not count clean quits, however many', async () => {
    const { env, ota } = await withPending()
    ota.onRequest('dominevo-viewer://app/')
    ota.noteShutdown()
    for (let i = 0; i < 3; i += 1) {
      const launch = new ViewerOta(env.ports)
      launch.noteShutdown()
    }
    expect(new ViewerOta(env.ports).activeRoot()).toBe(join(ROOT, '0.1.71'))
  })

  it('gives up on the second unproven launch (a crash), not the first', async () => {
    const { env, ota } = await withPending()
    ota.onRequest('dominevo-viewer://app/') // run 1 applies it, then dies unnoticed
    const second = new ViewerOta(env.ports) // run 2 finds it unproven: kept
    expect(second.activeRoot()).toBe(join(ROOT, '0.1.71'))
    const third = new ViewerOta(env.ports) // run 3 finds it unproven again: given up
    expect(third.activeRoot()).toBe(PACKED)
    expect(env.log.join('\n')).toMatch(/two launches in a row ended before it reached ready/)
    expect(await third.check(HUB)).toEqual({ kind: 'skipped', reason: 'blacklisted' })
  })

  it('keeps the applied bundle across a launch once it was proven', async () => {
    const { env, ota } = await withPending()
    ota.onRequest('dominevo-viewer://app/')
    ota.reportReady()
    expect(new ViewerOta(env.ports).activeRoot()).toBe(join(ROOT, '0.1.71'))
  })

  it('keeps the previous version and prunes older ones', async () => {
    const hub: { bundle: HubBundle | null } = { bundle: null }
    const env = setup(hub)
    const ota = new ViewerOta(env.ports)
    for (const version of ['0.1.71', '0.1.72', '0.1.73']) {
      hub.bundle = { ...NEW, version, files: { ...NEW.files, 'index.html': `index-${version}` } }
      await ota.check(HUB)
      ota.onRequest('dominevo-viewer://app/')
      ota.reportReady()
    }
    expect([...env.fs.listDirs(ROOT)].sort()).toEqual(['0.1.72', '0.1.73'])
  })
})
