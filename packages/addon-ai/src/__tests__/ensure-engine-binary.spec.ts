import * as fs from 'node:fs'
import * as fsp from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  acceleratorsOf,
  cachedBinaryPath,
  type EngineTarget,
  type EnsureEngineBinaryDeps,
  engineAsset,
  engineSource,
  ensureEngineBinary,
} from '../runtime/ensure-engine-binary.js'
import { makeTestLogger } from './support/logger.js'

const LINUX: EngineTarget = {
  engine: 'llama-cpp',
  platform: 'linux',
  arch: 'x64',
  accelerator: 'cpu',
}
const MAC: EngineTarget = { ...LINUX, platform: 'darwin', arch: 'arm64', accelerator: 'apple' }
const WINDOWS: EngineTarget = { ...LINUX, platform: 'win32' }

let binDir: string

beforeEach(async () => {
  binDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'engine-bin-'))
})
afterEach(async () => {
  await fsp.rm(binDir, { recursive: true, force: true })
})

/** Downloads that count, an archive that unpacks to the binary, the digest that is pinned. */
function deps(overrides: Partial<EnsureEngineBinaryDeps> = {}): {
  readonly deps: EnsureEngineBinaryDeps
  readonly downloads: { readonly url: string; readonly dest: string }[]
} {
  const downloads: { url: string; dest: string }[] = []
  return {
    downloads,
    deps: {
      binDir,
      logger: makeTestLogger(),
      pathBinary: null,
      probe: async () => true,
      download: async (url, dest) => {
        downloads.push({ url, dest })
        await fsp.writeFile(dest, 'archive')
      },
      extract: async (_archive, destBin) => fsp.writeFile(destBin, 'binary'),
      fileSha256: async () => engineAsset(LINUX)?.sha256 ?? '',
      ...overrides,
    },
  }
}

describe('the pinned files of an engine', () => {
  it('one per platform and accelerator', () => {
    expect(engineAsset(LINUX)?.fileName).toContain('ubuntu-x64')
    expect(engineAsset(MAC)?.fileName).toContain('macos-arm64')
  })

  it('none where nothing is published', () => {
    expect(engineAsset(WINDOWS)).toBeNull()
    expect(engineAsset({ ...LINUX, accelerator: 'apple' })).toBeNull()
  })

  it('an Apple chip computes on its graphics part first', () => {
    expect(acceleratorsOf('darwin', 'arm64')).toEqual(['apple', 'cpu'])
    expect(acceleratorsOf('linux', 'x64')).toEqual(['cpu'])
  })
})

describe('where a machine gets an engine', () => {
  it('a pinned download, else what is installed on it, else nowhere', async () => {
    expect(await engineSource(LINUX, async () => false)).toBe('managed')
    expect(await engineSource(WINDOWS, async () => true)).toBe('system')
    expect(await engineSource(WINDOWS, async () => false)).toBeNull()
  })
})

describe('ensureEngineBinary', () => {
  it('a working binary on the PATH wins, and nothing is downloaded', async () => {
    const { deps: d, downloads } = deps({ pathBinary: 'llama-server' })
    expect(await ensureEngineBinary(LINUX, d)).toBe('llama-server')
    expect(downloads).toEqual([])
  })

  it('the cached binary of the pinned version is used again', async () => {
    const cached = cachedBinaryPath(binDir, 'llama-cpp')
    await fsp.mkdir(path.dirname(cached), { recursive: true })
    await fsp.writeFile(cached, 'binary')
    const { deps: d, downloads } = deps()
    expect(await ensureEngineBinary(LINUX, d)).toBe(cached)
    expect(downloads).toEqual([])
  })

  it('a cached binary of another version is not used', async () => {
    const stale = path.join(binDir, 'b0000', 'llama-server')
    await fsp.mkdir(path.dirname(stale), { recursive: true })
    await fsp.writeFile(stale, 'old')
    const { deps: d, downloads } = deps()
    expect(await ensureEngineBinary(LINUX, d)).toBe(cachedBinaryPath(binDir, 'llama-cpp'))
    expect(downloads).toHaveLength(1)
  })

  it('downloads the file of the machine it was asked for, and makes it runnable', async () => {
    const { deps: d, downloads } = deps({
      fileSha256: async () => engineAsset(MAC)?.sha256 ?? '',
    })
    const bin = await ensureEngineBinary(MAC, d)
    expect(downloads.map(({ url }) => url)).toEqual([engineAsset(MAC)?.url])
    expect((fs.statSync(bin).mode & 0o111) !== 0).toBe(true)
  })

  it('an archive that is not the pinned one is deleted', async () => {
    const { deps: d, downloads } = deps({ fileSha256: async () => 'deadbeef' })
    await expect(ensureEngineBinary(LINUX, d)).rejects.toThrow(/sha256/i)
    expect(fs.existsSync(downloads[0]?.dest ?? binDir)).toBe(false)
  })

  it('a binary that does not run is an error', async () => {
    const { deps: d } = deps({ probe: async () => false })
    await expect(ensureEngineBinary(LINUX, d)).rejects.toThrow(/failed to run/)
  })

  it('says so where there is no engine', async () => {
    const { deps: d, downloads } = deps()
    await expect(ensureEngineBinary(WINDOWS, d)).rejects.toThrow(/no llama-cpp engine for win32/)
    expect(downloads).toEqual([])
  })
})
