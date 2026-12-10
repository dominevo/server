import { describe, expect, it } from 'vitest'
import {
  compareVersions,
  decideRollback,
  decideUpdate,
  diffManifest,
  isDocumentRequest,
  MAX_VIEWER_BUNDLE_BYTES,
  parseViewerManifest,
  type ViewerManifest,
} from '../role/viewer-ota-policy'

const SHA_A = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)

function manifest(overrides: Partial<ViewerManifest> = {}): ViewerManifest {
  return {
    version: '0.1.71',
    bridgeContract: 1,
    files: [{ path: 'index.html', size: 10, sha256: SHA_A }],
    ...overrides,
  }
}

describe('parseViewerManifest', () => {
  const good = {
    version: '0.1.71',
    bridgeContract: 2,
    files: [
      { path: 'index.html', size: 10, sha256: SHA_A },
      { path: '_expo/static/js/app.js', size: 5, sha256: SHA_B.toUpperCase() },
    ],
  }

  it('accepts a well formed manifest and lowercases the digests', () => {
    const parsed = parseViewerManifest(good)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(parsed.manifest.bridgeContract).toBe(2)
      expect(parsed.manifest.files[1]?.sha256).toBe(SHA_B)
    }
  })

  it('treats a missing bridgeContract as 1', () => {
    const { bridgeContract: _omit, ...rest } = good
    const parsed = parseViewerManifest(rest)
    expect(parsed.ok && parsed.manifest.bridgeContract).toBe(1)
  })

  it.each([
    [
      'a traversal path',
      { ...good, files: [{ path: '../x', size: 1, sha256: SHA_A }, good.files[0]] },
    ],
    [
      'an absolute path',
      { ...good, files: [{ path: '/etc/x', size: 1, sha256: SHA_A }, good.files[0]] },
    ],
    [
      'a backslash path',
      { ...good, files: [{ path: 'a\\b', size: 1, sha256: SHA_A }, good.files[0]] },
    ],
    ['a short digest', { ...good, files: [{ path: 'index.html', size: 1, sha256: 'abc' }] }],
    ['no index.html', { ...good, files: [{ path: 'a.js', size: 1, sha256: SHA_A }] }],
    ['a duplicate path', { ...good, files: [good.files[0], good.files[0]] }],
    ['a non-numeric version', { ...good, version: 'latest' }],
    ['a zero contract', { ...good, bridgeContract: 0 }],
    ['no files', { ...good, files: [] }],
    [
      'a total size above the cap',
      {
        ...good,
        files: [{ path: 'index.html', size: MAX_VIEWER_BUNDLE_BYTES + 1, sha256: SHA_A }],
      },
    ],
  ])('refuses %s', (_name, raw) => {
    expect(parseViewerManifest(raw).ok).toBe(false)
  })
})

describe('compareVersions', () => {
  it('orders numerically, not lexically', () => {
    expect(compareVersions('0.1.70', '0.1.9')).toBeGreaterThan(0)
    expect(compareVersions('0.1.71', '0.1.71')).toBe(0)
    expect(compareVersions('0.2', '0.1.99')).toBeGreaterThan(0)
  })
  it('is null for a non-version', () => {
    expect(compareVersions('abc', '0.1.1')).toBeNull()
  })
})

describe('decideUpdate', () => {
  const base = {
    remote: manifest(),
    servedVersion: '0.1.57',
    packedVersion: '0.1.57',
    pendingVersion: null,
    blacklist: [],
    supportedContract: 3,
  }

  it('downloads a newer, compatible bundle', () => {
    expect(decideUpdate(base)).toEqual({ action: 'download', version: '0.1.71' })
  })
  it('skips a bundle that needs a newer bridge than the shell has, naming both', () => {
    const decision = decideUpdate({ ...base, remote: manifest({ bridgeContract: 4 }) })
    expect(decision).toMatchObject({ action: 'skip', reason: 'bridge-contract-too-new' })
    expect(decision.action === 'skip' && decision.detail).toContain('bridge 4')
  })
  it('accepts a bundle needing exactly the shell contract', () => {
    expect(decideUpdate({ ...base, remote: manifest({ bridgeContract: 3 }) }).action).toBe(
      'download',
    )
  })
  it('skips a version that is not newer than the served one', () => {
    expect(decideUpdate({ ...base, servedVersion: '0.1.71' })).toMatchObject({
      reason: 'not-newer',
    })
  })
  it('skips a version not newer than the packed one even when the served one is older', () => {
    expect(
      decideUpdate({ ...base, servedVersion: '0.1.50', packedVersion: '0.1.80' }),
    ).toMatchObject({
      reason: 'not-newer',
    })
  })
  it('skips a blacklisted version', () => {
    expect(decideUpdate({ ...base, blacklist: ['0.1.71'] })).toMatchObject({
      reason: 'blacklisted',
    })
  })
  it('skips what is already waiting for a reload', () => {
    expect(decideUpdate({ ...base, pendingVersion: '0.1.71' })).toMatchObject({
      reason: 'already-pending',
    })
  })
  it('downloads a version newer than the pending one', () => {
    expect(decideUpdate({ ...base, pendingVersion: '0.1.70' }).action).toBe('download')
  })
})

describe('diffManifest', () => {
  it('reuses only files whose digest matches and downloads the rest', () => {
    const remote = manifest({
      files: [
        { path: 'index.html', size: 1, sha256: SHA_A },
        { path: 'same.js', size: 1, sha256: SHA_A },
        { path: 'changed.js', size: 1, sha256: SHA_B },
        { path: 'new.js', size: 1, sha256: SHA_B },
      ],
    })
    const have = new Map([
      ['index.html', SHA_B],
      ['same.js', SHA_A],
      ['changed.js', SHA_A],
    ])
    const diff = diffManifest(remote, have)
    expect(diff.reuse.map((f) => f.path)).toEqual(['same.js'])
    expect(diff.download.map((f) => f.path)).toEqual(['index.html', 'changed.js', 'new.js'])
  })
})

describe('decideRollback', () => {
  const at = { appliedAtMs: 1_000, ready: false, failed: false }
  it('keeps a version that reached ready, even late', () => {
    expect(decideRollback({ ...at, ready: true, nowMs: 99_000 })).toBe('keep')
  })
  it('waits inside the 20 s window', () => {
    expect(decideRollback({ ...at, nowMs: 20_999 })).toBe('wait')
  })
  it('rolls back at 20 s without ready', () => {
    expect(decideRollback({ ...at, nowMs: 21_000 })).toBe('rollback')
  })
  it('rolls back at once on a failed load', () => {
    expect(decideRollback({ ...at, failed: true, nowMs: 1_500 })).toBe('rollback')
  })
})

describe('isDocumentRequest', () => {
  it.each([
    ['dominevo-viewer://app/', undefined, true],
    ['dominevo-viewer://app/index.html', undefined, true],
    ['dominevo-viewer://app/camera/12', undefined, false],
    ['dominevo-viewer://app/camera/12', 'empty', false],
    ['dominevo-viewer://app/camera/12', 'document', true],
    ['dominevo-viewer://app/_expo/static/js/app.js', 'document', false],
    ['dominevo-viewer://app/favicon.ico', undefined, false],
  ])('%s (%s) -> %s', (url, destination, expected) => {
    expect(isDocumentRequest(url, destination)).toBe(expected)
  })
})
