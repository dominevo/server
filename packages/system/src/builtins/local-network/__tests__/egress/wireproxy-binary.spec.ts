import { createHash } from 'node:crypto'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { gzipSync } from 'node:zlib'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  ensureWireproxyBinary,
  resolveWireproxyTarget,
  UnsupportedWireproxyPlatformError,
  WireproxyChecksumError,
  WIREPROXY_PIN,
  type WireproxyPin,
} from '../../egress/wireproxy-binary.js'

const logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
}

function tarOf(name: string, body: Buffer): Buffer {
  const header = Buffer.alloc(512)
  header.write(name, 0)
  header.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124)
  header.write('0', 156)
  const padded = Buffer.alloc(Math.ceil(body.length / 512) * 512)
  body.copy(padded)
  return Buffer.concat([header, padded, Buffer.alloc(1024)])
}

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')

let dir: string
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'egress-bin-'))
})

function pinFor(tarball: Buffer): WireproxyPin {
  const asset = { file: 'x.tar.gz', sha256: sha(tarball) }
  return {
    version: 'v0.0.1',
    baseUrl: 'https://example.invalid/dl',
    assets: { 'linux-x64': asset, 'linux-arm64': asset },
  }
}

describe('resolveWireproxyTarget', () => {
  it('serves linux x64 and arm64 and refuses every other platform by name', () => {
    expect(resolveWireproxyTarget('linux', 'x64')).toBe('linux-x64')
    expect(resolveWireproxyTarget('linux', 'arm64')).toBe('linux-arm64')
    expect(() => resolveWireproxyTarget('darwin', 'arm64')).toThrow(
      UnsupportedWireproxyPlatformError,
    )
    expect(() => resolveWireproxyTarget('win32', 'x64')).toThrow(/win32\/x64/)
    expect(() => resolveWireproxyTarget('linux', 'ia32')).toThrow(/linux\/ia32/)
  })

  it('pins a sha256 for both linux builds', () => {
    for (const asset of Object.values(WIREPROXY_PIN.assets))
      expect(asset.sha256).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('ensureWireproxyBinary', () => {
  const exe = Buffer.from('#!/bin/sh\necho fake\n')
  const tarball = gzipSync(tarOf('wireproxy', exe))

  it('verifies the tarball, installs an executable and reuses it without downloading again', async () => {
    let downloads = 0
    const opts = {
      binDir: path.join(dir, 'bin'),
      platform: 'linux',
      arch: 'x64',
      pin: pinFor(tarball),
      logger,
      download: async (url: string) => {
        downloads += 1
        expect(url).toBe('https://example.invalid/dl/x.tar.gz')
        return tarball
      },
    }
    const file = await ensureWireproxyBinary(opts)
    expect(await fs.readFile(file)).toEqual(exe)
    expect((await fs.stat(file)).mode & 0o111).not.toBe(0)
    await ensureWireproxyBinary(opts)
    expect(downloads).toBe(1)
  })

  it('fetches again when the installed file no longer matches what was written', async () => {
    let downloads = 0
    const opts = {
      binDir: path.join(dir, 'bin'),
      platform: 'linux',
      arch: 'arm64',
      pin: pinFor(tarball),
      logger,
      download: async () => {
        downloads += 1
        return tarball
      },
    }
    const file = await ensureWireproxyBinary(opts)
    await fs.writeFile(file, 'tampered')
    await ensureWireproxyBinary(opts)
    expect(downloads).toBe(2)
    expect(await fs.readFile(file)).toEqual(exe)
  })

  it('discards a download whose sha256 is not the pinned one, before unpacking anything', async () => {
    const pin = pinFor(tarball)
    await expect(
      ensureWireproxyBinary({
        binDir: path.join(dir, 'bin'),
        platform: 'linux',
        arch: 'x64',
        pin,
        logger,
        download: async () => gzipSync(tarOf('wireproxy', Buffer.from('evil'))),
      }),
    ).rejects.toThrow(WireproxyChecksumError)
    await expect(fs.stat(path.join(dir, 'bin', 'wireproxy'))).rejects.toThrow()
  })

  it('refuses an unsupported platform without downloading', async () => {
    let downloads = 0
    await expect(
      ensureWireproxyBinary({
        binDir: dir,
        platform: 'darwin',
        arch: 'arm64',
        logger,
        download: async () => {
          downloads += 1
          return tarball
        },
      }),
    ).rejects.toThrow(UnsupportedWireproxyPlatformError)
    expect(downloads).toBe(0)
  })
})
