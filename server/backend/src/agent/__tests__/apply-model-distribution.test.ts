import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { DEFAULT_MODELS_KEEP_FREE_BYTES } from '@dominevo/types/node'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applyModelDistribution,
  type DistributeModelParams,
  type ModelDistributionSeam,
} from '../apply-model-distribution.js'

const params: DistributeModelParams = {
  modelId: 'ov-model',
  format: 'openvino',
  source: { url: 'https://hub/api/addons/deploy-bundle/x', token: 't', sha256: 'abc', bytes: 3 },
}

const GB = 1024 ** 3

let modelsDir: string
beforeEach(() => {
  modelsDir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'relay-')), 'models')
})
afterEach(() => {
  fs.rmSync(path.dirname(modelsDir), { recursive: true, force: true })
})

/** An archive that unpacks to `files`. */
function seam(
  files: Readonly<Record<string, string>>,
  over: Partial<ModelDistributionSeam> = {},
): ModelDistributionSeam {
  return {
    modelsDir,
    nodeId: 'agent-a',
    logger: { warn: () => undefined },
    disk: async () => ({ freeBytes: 100 * GB, totalBytes: 200 * GB }),
    fetchBundle: async () => Buffer.from('tgz'),
    extract: async (_tgz, destDir) => {
      for (const [name, body] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(destDir, name)), { recursive: true })
        fs.writeFileSync(path.join(destDir, name), body)
      }
    },
    ...over,
  }
}

const read = (name: string): string => fs.readFileSync(path.join(modelsDir, name), 'utf8')

describe('applyModelDistribution', () => {
  const withFree = (freeBytes: number) => {
    const fetchBundle = vi.fn(async () => Buffer.from('tgz'))
    const bundle = seam(
      { 'a.gguf': 'A' },
      {
        fetchBundle,
        disk: async () => ({ freeBytes, totalBytes: 200 * GB }),
      },
    )
    return { bundle, fetchBundle }
  }

  it('refuses a model that does not fit above the limit, before it touches the folder', async () => {
    const { bundle, fetchBundle } = withFree(12 * GB)
    const big = { ...params, source: { ...params.source, bytes: GB }, unpackedBytes: 2 * GB }
    await expect(
      applyModelDistribution(bundle, { ...big, keepFreeBytes: 10 * GB }),
    ).rejects.toThrow(/no room for ov-model on node agent-a/)
    expect(fetchBundle).not.toHaveBeenCalled()
    expect(fs.existsSync(modelsDir)).toBe(false)
    await expect(
      applyModelDistribution(bundle, { ...big, keepFreeBytes: 9 * GB }),
    ).resolves.toMatchObject({ success: true })
  })

  it('keeps the default free when the hub names no limit', async () => {
    const { bundle } = withFree(DEFAULT_MODELS_KEEP_FREE_BYTES)
    await expect(applyModelDistribution(bundle, params)).rejects.toThrow(/no room/)
  })

  it.each([
    -1,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    '5',
    null,
  ])('refuses %s as a limit', async (keepFreeBytes) => {
    const { bundle, fetchBundle } = withFree(100 * GB)
    await expect(applyModelDistribution(bundle, { ...params, keepFreeBytes })).rejects.toThrow(
      /keepFreeBytes is not a number of bytes/,
    )
    expect(fetchBundle).not.toHaveBeenCalled()
  })

  it('lands the files under their names, leaves nothing else and reports success', async () => {
    const res = await applyModelDistribution(seam({ 'a.xml': 'A', 'a.bin': 'B' }), params)
    expect(fs.readdirSync(modelsDir).sort()).toEqual(['a.bin', 'a.xml'])
    expect(read('a.bin')).toBe('B')
    expect(res).toEqual({
      success: true,
      modelId: 'ov-model',
      format: 'openvino',
      path: modelsDir,
    })
  })

  it('a file has its name only when it is whole', async () => {
    const seen: string[][] = []
    const bundle = seam({ 'a.gguf': 'whole' })
    await applyModelDistribution(
      {
        ...bundle,
        extract: async (tgz, destDir) => {
          fs.writeFileSync(path.join(destDir, 'a.gguf'), 'ha')
          seen.push(fs.readdirSync(modelsDir).filter((name) => name.endsWith('.gguf')))
          await bundle.extract(tgz, destDir)
        },
      },
      params,
    )
    expect(seen).toEqual([[]])
    expect(read('a.gguf')).toBe('whole')
  })

  it('an unpacking that fails leaves the node as it was', async () => {
    fs.mkdirSync(modelsDir)
    fs.writeFileSync(path.join(modelsDir, 'a.gguf'), 'old')
    const broken = seam(
      {},
      {
        extract: async (_tgz, destDir) => {
          fs.writeFileSync(path.join(destDir, 'a.gguf'), 'ha')
          throw new Error('no space left')
        },
      },
    )
    await expect(applyModelDistribution(broken, params)).rejects.toThrow('no space left')
    expect(fs.readdirSync(modelsDir)).toEqual(['a.gguf'])
    expect(read('a.gguf')).toBe('old')
  })

  it('replaces a model that is a folder', async () => {
    fs.mkdirSync(path.join(modelsDir, 'a.mlpackage'), { recursive: true })
    fs.writeFileSync(path.join(modelsDir, 'a.mlpackage', 'old.json'), 'old')
    await applyModelDistribution(seam({ 'a.mlpackage/Manifest.json': '{}' }), params)
    expect(fs.readdirSync(path.join(modelsDir, 'a.mlpackage'))).toEqual(['Manifest.json'])
  })

  it('removes what a relay that was cut off left, not what one at work writes', async () => {
    fs.mkdirSync(path.join(modelsDir, '.relay-dead'), { recursive: true })
    fs.writeFileSync(path.join(modelsDir, '.relay-dead', 'b.gguf'), 'ha')
    let release: () => void = () => undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const slow = seam({ 'slow.gguf': 'S' })
    const first = applyModelDistribution(
      {
        ...slow,
        extract: async (tgz, destDir) => {
          await slow.extract(tgz, destDir)
          await held
        },
      },
      params,
    )
    await vi.waitFor(() => expect(fs.readdirSync(modelsDir)).not.toContain('.relay-dead'))
    await applyModelDistribution(seam({ 'fast.gguf': 'F' }), params)
    release()
    await first
    expect(fs.readdirSync(modelsDir).sort()).toEqual(['fast.gguf', 'slow.gguf'])
  })

  it('a bundle that cannot be fetched or checked is never unpacked', async () => {
    const extract = vi.fn()
    const fetchBundle = async (): Promise<Buffer> => {
      throw new Error('bundle sha256 mismatch')
    }
    await expect(
      applyModelDistribution(seam({}, { fetchBundle, extract }), params),
    ).rejects.toThrow(/sha256 mismatch/)
    expect(extract).not.toHaveBeenCalled()
  })
})
