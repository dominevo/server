import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  type IScopedLogger,
  type ModelCatalogEntry,
  type ModelDistributeInput,
  readErrorI18n,
  type StorageLocation,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type AgentModelPayload,
  buildModelDistributorProvider,
  distributeModelWith,
  MAX_MODEL_ARCHIVE_BYTES,
  type ModelDistributorSeam,
  modelsLimitOf,
  tarModelFiles,
} from '../model-distributor.js'

const entry: ModelCatalogEntry = {
  id: 'ov-model',
  name: 'OV',
  description: '',
  inputSize: { width: 640, height: 640 },
  labels: [],
  formats: {
    openvino: {
      url: 'http://x/dominevo-ov-model.xml',
      sizeMB: 1,
      files: ['dominevo-ov-model.bin'],
    },
  },
}

function baseSeam(over: Partial<ModelDistributorSeam> = {}): ModelDistributorSeam {
  return {
    modelsDir: '/data/models',
    isPresent: () => true,
    bytesOf: () => 1,
    tar: async () => Buffer.from('tgz'),
    stage: async () => ({
      url: 'https://hub/api/addons/deploy-bundle/x',
      token: 't',
      sha256: 'abc',
      bytes: 3,
    }),
    callAgent: async () => ({ path: '/data/models' }),
    keepFreeBytesOf: async () => 7,
    reportAbsent: () => undefined,
    ...over,
  }
}

function makeSilentLogger(): IScopedLogger {
  const logger: IScopedLogger = {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

const input: ModelDistributeInput = {
  targetNodeId: 'agent-a',
  modelId: 'ov-model',
  format: 'openvino',
  entry,
}

describe('distributeModelWith', () => {
  it('tells the node how much must stay free and what the archive unpacks to', async () => {
    const callAgent = vi.fn(async (_nodeId: string, _payload: AgentModelPayload) => ({}))
    await distributeModelWith(baseSeam({ callAgent, bytesOf: () => 50 }), input)
    expect(callAgent.mock.calls[0]?.[1]).toMatchObject({ keepFreeBytes: 7, unpackedBytes: 100 })
  })

  it('names no limit when it could not be read: the node uses its default', async () => {
    const callAgent = vi.fn(async (_nodeId: string, _payload: AgentModelPayload) => ({}))
    await distributeModelWith(baseSeam({ callAgent, keepFreeBytesOf: async () => null }), input)
    expect(callAgent.mock.calls[0]?.[1]).not.toHaveProperty('keepFreeBytes')
  })

  it('no-ops for the hub target (already resident)', async () => {
    const callAgent = vi.fn()
    const res = await distributeModelWith(baseSeam({ callAgent }), {
      ...input,
      targetNodeId: 'hub',
    })
    expect(res).toEqual({
      ok: true,
      sha256: '',
      bytes: 0,
      path: '/data/models',
    })
    expect(callAgent).not.toHaveBeenCalled()
  })

  it('throws when the format is not present on the hub', async () => {
    await expect(distributeModelWith(baseSeam({ isPresent: () => false }), input)).rejects.toThrow(
      /not present on hub/,
    )
  })

  it('tars + stages + triggers the agent pull and returns the staged digest', async () => {
    const tar = vi.fn(async () => Buffer.from('tgz'))
    const callAgent = vi.fn(async () => ({ path: '/agent/data/models' }))
    const res = await distributeModelWith(baseSeam({ tar, callAgent }), input)
    expect(tar).toHaveBeenCalledWith(['dominevo-ov-model.xml', 'dominevo-ov-model.bin'])
    expect(callAgent).toHaveBeenCalledWith('agent-a', {
      modelId: 'ov-model',
      format: 'openvino',
      source: expect.objectContaining({ sha256: 'abc', bytes: 3 }),
      unpackedBytes: 2,
      keepFreeBytes: 7,
    })
    expect(res).toEqual({
      ok: true,
      sha256: 'abc',
      bytes: 3,
      path: '/agent/data/models',
    })
  })
})

const [XML, BIN] = ['dominevo-ov-model.xml', 'dominevo-ov-model.bin']

describe('a file the hub does not have', () => {
  it('is named in the log, and the others are sent', async () => {
    const tar = vi.fn(async () => Buffer.from('tgz'))
    const reportAbsent = vi.fn()
    const bytesOf = (rel: string): number | null => (rel === BIN ? null : 1)
    await distributeModelWith(baseSeam({ tar, reportAbsent, bytesOf }), input)
    expect(tar).toHaveBeenCalledWith([XML])
    expect(reportAbsent).toHaveBeenCalledWith([BIN])
  })
})

describe('a model that is too large to send', () => {
  const GIB = 1024 ** 3

  it('is refused before anything is packed, with its size and the limit', async () => {
    const tar = vi.fn(async () => Buffer.from('tgz'))
    // Each file alone is under the limit: the sum counts.
    const seam = baseSeam({ tar, bytesOf: (rel) => (rel === BIN ? GIB : GIB / 2) })
    const refusal: unknown = await distributeModelWith(seam, input).catch((err: unknown) => err)
    expect(refusal).toBeInstanceOf(Error)
    expect(String(refusal)).toMatch(/1\.50 GiB.*1 GiB/)
    expect(readErrorI18n(refusal)).toEqual({
      code: 'model.too-large-to-send',
      params: { model: 'ov-model', size: '1.50', limit: '1' },
    })
    expect(tar).not.toHaveBeenCalled()
  })

  it('one of exactly the limit is sent', async () => {
    expect(MAX_MODEL_ARCHIVE_BYTES).toBe(GIB)
    const seam = baseSeam({ bytesOf: () => GIB / 2 })
    expect(await distributeModelWith(seam, input)).toMatchObject({ ok: true })
  })
})

describe('the size of a model on the disk of the hub', () => {
  let dataDir: string
  beforeEach(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'model-distributor-size-'))
    vi.stubEnv('DOMINEVO_DATA', dataDir)
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    fs.rmSync(dataDir, { recursive: true, force: true })
  })

  it('counts everything inside a model that is a folder', async () => {
    const weights = path.join(dataDir, 'models', 'big.mlpackage', 'Data', 'weights')
    fs.mkdirSync(weights, { recursive: true })
    // The manifest takes it just over 2 GiB. Sparse: 2 GiB to whoever asks for the size, nothing on the disk.
    fs.writeFileSync(path.join(weights, 'weight.bin'), '')
    fs.truncateSync(path.join(weights, 'weight.bin'), 2 * 1024 ** 3)
    fs.writeFileSync(path.join(dataDir, 'models', 'big.mlpackage', 'Manifest.json'), '{}')
    const provider = buildModelDistributorProvider(
      null,
      { createLogger: () => makeSilentLogger() },
      async () => 'http://hub.example:4443',
      () => null,
    )
    await expect(
      provider.distributeModel({
        targetNodeId: 'agent-a',
        modelId: 'big',
        format: 'coreml',
        entry: {
          ...entry,
          id: 'big',
          formats: { coreml: { url: 'http://x/big.mlpackage', sizeMB: 1, isDirectory: true } },
        },
      }),
    ).rejects.toThrow(/2\.01 GiB/)
  })
})

describe('modelsLimitOf', () => {
  const row = (nodeId: string, minFreeGb: number): StorageLocation => ({
    id: `models:${nodeId}`,
    type: 'models',
    displayName: nodeId,
    providerId: 'filesystem-storage',
    nodeId,
    config: { minFreeGb },
    isSystem: true,
    createdAt: 0,
    updatedAt: 0,
  })

  it('is the limit of the row of that node, not of the hub', async () => {
    const storage = { listLocations: async () => [row('hub', 5), row('agent-a', 20)] }
    expect(await modelsLimitOf('agent-a', storage, makeSilentLogger())).toBe(20 * 1024 ** 3)
  })

  it('is null, and says so, without a row or without an answer', async () => {
    const logger = { warn: vi.fn() }
    expect(await modelsLimitOf('agent-a', { listLocations: async () => [] }, logger)).toBeNull()
    const failing = {
      listLocations: async () => {
        throw new Error('no answer')
      },
    }
    expect(await modelsLimitOf('agent-a', failing, logger)).toBeNull()
    expect(logger.warn).toHaveBeenCalledTimes(2)
  })
})

describe('tarModelFiles', () => {
  it('produces a gzip tar that round-trips the files', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-tar-'))
    try {
      fs.writeFileSync(path.join(dir, 'a.xml'), 'AAA')
      fs.writeFileSync(path.join(dir, 'a.bin'), 'BBB')
      const buf = await tarModelFiles(dir, ['a.xml', 'a.bin'])
      expect(buf.length).toBeGreaterThan(0)
      const out = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-untar-'))
      fs.writeFileSync(path.join(out, 'b.tgz'), buf)
      execFileSync('tar', ['-xzf', path.join(out, 'b.tgz'), '-C', out])
      expect(fs.readFileSync(path.join(out, 'a.xml'), 'utf8')).toBe('AAA')
      expect(fs.readFileSync(path.join(out, 'a.bin'), 'utf8')).toBe('BBB')
      fs.rmSync(out, { recursive: true, force: true })
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
