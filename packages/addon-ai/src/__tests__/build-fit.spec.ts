/** Whether a model runs on a node: a typed reason when it does not, and what nobody knows when it does. */
import type { AiNodeFacts, ManagedModelBuild } from '@dominevo/types'
import { DEFAULT_MODELS_KEEP_FREE_BYTES } from '@dominevo/types/node'
import { describe, expect, it } from 'vitest'
import { buildFit } from '../runtime/build-fit.js'
import { roomyNode } from './support/node-models.js'

const build = (overrides: Partial<ManagedModelBuild> = {}): ManagedModelBuild => ({
  id: 'm@linux/x64',
  engine: 'llama-cpp',
  platform: 'linux/x64',
  accelerator: 'cpu',
  quantization: 'Q4_K_M',
  files: [
    {
      role: 'model',
      filename: 'm.gguf',
      url: 'https://example.com/m.gguf',
      sizeBytes: 1000,
      sha256: 'a'.repeat(64),
    },
  ],
  ...overrides,
})

const fit = (facts: Partial<AiNodeFacts>, of: Partial<ManagedModelBuild> = {}) =>
  buildFit(build(of), roomyNode(facts))

describe('buildFit', () => {
  it('fits, and says that the memory it needs was never measured', () => {
    expect(fit({})).toEqual({ fits: true, unknown: ['memory-needed'] })
    expect(fit({}, { minRamBytes: 2000 })).toEqual({ fits: true, unknown: [] })
  })

  it('what the node could not measure never refuses, and is named', () => {
    expect(fit({ availableRamBytes: null, freeDiskBytes: null })).toEqual({
      fits: true,
      unknown: ['memory-needed', 'memory-available', 'disk-free'],
    })
  })

  it.each<[string, Partial<AiNodeFacts>, Partial<ManagedModelBuild>, object]>([
    ['another platform', { platform: 'darwin', arch: 'arm64' }, {}, { reason: 'platform' }],
    ['no engine', { engines: [] }, {}, { reason: 'engine' }],
    ['no such accelerator', {}, { accelerator: 'apple' }, { reason: 'accelerator' }],
    [
      'files larger than the memory',
      { availableRamBytes: 999 },
      {},
      { reason: 'memory', needBytes: 1000, haveBytes: 999 },
    ],
    [
      'less memory than was measured for it',
      { availableRamBytes: 1500 },
      { minRamBytes: 2000 },
      { reason: 'memory', needBytes: 2000, haveBytes: 1500 },
    ],
    [
      'no room on the disk',
      { freeDiskBytes: 10, totalDiskBytes: 1_000_000 },
      {},
      {
        reason: 'disk',
        needBytes: 1000,
        keepFreeBytes: DEFAULT_MODELS_KEEP_FREE_BYTES,
        haveBytes: 10,
      },
    ],
    [
      'room for the files alone, and none left for the rest of the machine',
      { freeDiskBytes: DEFAULT_MODELS_KEEP_FREE_BYTES + 999, totalDiskBytes: 1_000_000 },
      {},
      {
        reason: 'disk',
        needBytes: 1000,
        keepFreeBytes: DEFAULT_MODELS_KEEP_FREE_BYTES,
        haveBytes: DEFAULT_MODELS_KEEP_FREE_BYTES + 999,
      },
    ],
  ])('%s', (_name, facts, of, expected) => {
    expect(fit(facts, of)).toEqual({ fits: false, ...expected })
  })

  it('files and the space kept free, to the byte', () => {
    expect(
      fit({ freeDiskBytes: DEFAULT_MODELS_KEEP_FREE_BYTES + 1000, totalDiskBytes: 1_000_000 }),
    ).toMatchObject({ fits: true })
  })

  it('uses the limit of the node, however large the volume is', () => {
    const volume = { freeDiskBytes: 100_000_000_000, totalDiskBytes: 4_000_000_000_000 }
    expect(fit(volume)).toMatchObject({ fits: true })
    expect(fit({ ...volume, keepFreeBytes: 99_999_999_001 })).toEqual({
      fits: false,
      reason: 'disk',
      needBytes: 1000,
      keepFreeBytes: 99_999_999_001,
      haveBytes: 100_000_000_000,
    })
    expect(fit({ freeDiskBytes: 1000, keepFreeBytes: 0 })).toMatchObject({ fits: true })
  })

  it('a model that is here is never judged on memory or disk again', () => {
    const full = roomyNode({ freeDiskBytes: 0, availableRamBytes: 0 })
    expect(buildFit(build(), full, [])).toMatchObject({ fits: true })
    expect(buildFit(build({ minRamBytes: 2000 }), full, [])).toMatchObject({ fits: true })
  })

  it('weights that are here are not judged on memory because their projector is missing', () => {
    const node = roomyNode({ availableRamBytes: 0 })
    const projector = { filename: 'm-mmproj.gguf', sizeBytes: 10 }
    expect(buildFit(build(), node, [projector])).toMatchObject({ fits: true })
    expect(buildFit(build(), roomyNode({ freeDiskBytes: 5 }), [projector])).toMatchObject({
      fits: false,
      reason: 'disk',
      needBytes: 10,
    })
  })

  it('an engine the machine brought itself runs a build published for another platform', () => {
    expect(
      fit({ platform: 'win32', engines: [{ engine: 'llama-cpp', source: 'system' }] }),
    ).toMatchObject({ fits: true })
  })
})
