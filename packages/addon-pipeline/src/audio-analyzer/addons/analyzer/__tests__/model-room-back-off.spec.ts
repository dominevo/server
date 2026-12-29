/**
 * An audio model without room is asked for under a back-off, never once per window (D1322). The
 * real addon, provider and downloader; the hub, the disk and the network are fakes.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { AddonContext, AudioChunkInput, IScopedLogger } from '@dominevo/types'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const GIB = 1024 ** 3
const h = vi.hoisted(() => ({ freeBytes: 0 }))

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return { ...actual, statfs: async () => ({ bavail: h.freeBytes, blocks: h.freeBytes, bsize: 1 }) }
})
// The model and its labels are really fetched; only the subprocess is not started.
vi.mock('../../../audio-pipeline.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../audio-pipeline.js')>()
  return {
    ...actual,
    createAudioPipeline: vi.fn(
      async (modelsDir: string, _logger: unknown, options?: { room?: (id: string) => never }) => ({
        initialize: async () => {
          await actual.ensureYamnetFiles(modelsDir, options?.room?.('yamnet-onnx'))
        },
        classify: async () => ({ classifications: [], inferenceMs: 1 }),
        dispose: async () => undefined,
        getPid: () => null,
      }),
    ),
  }
})

import { AudioAnalyzerAddon } from '../index.js'

const lines: string[] = []
/** What an attempt writes; the format of a camera's first window is a line of its own. */
const line = (message: string) => {
  if (message !== 'audio window format') lines.push(message)
}
const logger: IScopedLogger = {
  debug: () => undefined,
  info: line,
  warn: line,
  error: line,
  child: () => logger,
  withTags: () => logger,
}
const window: AudioChunkInput = {
  data: new Uint8Array(new Float32Array(16_000).buffer),
  sampleRate: 16_000,
  channels: 1,
  timestamp: 1,
  deviceId: 7,
}
const settings = { minConfidence: 0.3, allowedClasses: [] }

let root = ''
let addon: AudioAnalyzerAddon
const limits = vi.fn(async () => [{ nodeId: 'attic', config: { minFreeGb: 5 } }])
const request = vi.fn(async (url: string | URL) => {
  return new Response(String(url).endsWith('.json') ? '[]' : 'weights')
})

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'audio-room-'))
  lines.length = 0
  h.freeBytes = GIB / 2
  limits.mockClear()
  request.mockClear()
  vi.stubGlobal('fetch', request)
  vi.useFakeTimers({ toFake: ['Date'] })
  addon = new AudioAnalyzerAddon()
})
afterEach(async () => {
  await addon.shutdown()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  fs.rmSync(root, { recursive: true, force: true })
})

it('asks nobody during the back-off, writes one line per attempt, and heals', async () => {
  const store: Record<string, unknown> = { 'audioBackend@attic': 'yamnet-onnx' }
  const ctx = {
    id: 'audio-analyzer',
    logger,
    eventBus: { emit: () => undefined, subscribe: () => () => undefined, getRecent: () => [] },
    addonConfig: {},
    dataDir: root,
    nodeDataDir: root,
    kernel: { localNodeId: 'attic' },
    deps: { ensurePython: async () => 'python3', installPythonRequirements: async () => undefined },
    api: {
      storage: { listLocations: { query: limits } },
      nodes: { topology: { query: async () => [] } },
    },
    settings: {
      readAddonStore: async () => ({ ...store }),
      writeAddonStore: async (patch: Record<string, unknown>) => void Object.assign(store, patch),
    },
  }
  // Documented type boundary: the addon reads only the fields assembled above.
  await addon.initialize(ctx as unknown as AddonContext)
  const provider = addon['provider']
  if (provider === null) throw new Error('no provider')
  provider['desiredBackend'] = 'yamnet-onnx'
  const hear = async (windows: number) => {
    const outcomes = new Set<string>()
    for (let i = 0; i < windows; i += 1) {
      const result = await provider.analyseChunk({ chunk: window, settings })
      outcomes.add(result?.classifyOutcome?.state ?? 'none')
    }
    return [...outcomes]
  }
  lines.length = 0

  expect(await hear(1)).toEqual(['not-classified'])
  expect(limits).toHaveBeenCalledTimes(1)
  const asked = request.mock.calls.length
  expect(lines).toEqual([expect.stringMatching(/no room for the audio model/)])

  expect(await hear(20)).toEqual(['not-classified'])
  expect(request).toHaveBeenCalledTimes(asked)
  expect(lines).toHaveLength(1)

  // The second attempt remembers the limit of the hub; the wait after it is twice as long.
  vi.setSystemTime(Date.now() + 5_000)
  await hear(20)
  expect(limits).toHaveBeenCalledTimes(1)
  expect(lines).toHaveLength(2)
  vi.setSystemTime(Date.now() + 9_000)
  await hear(20)
  expect(lines).toHaveLength(2)

  h.freeBytes = 100 * GIB
  vi.setSystemTime(Date.now() + 1_000)
  expect(await hear(1)).toEqual(['classified'])
})
