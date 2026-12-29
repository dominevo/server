import * as fsp from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import type {
  AiEngineRuntimeCompleteInput,
  AiEngineRuntimeStatus,
  AiModelPreparation,
  IAiEngineRuntimeProvider,
  LlmGenerateResult,
  ManagedRuntimeConfig,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LlmCallRequest, LlmClient } from '../client/llm-client.js'
import type { LlamaStartConfig } from '../runtime/llama-supervisor.js'
import { catalogById } from '../runtime/llm-model-catalog.js'
import {
  createAiEngineRuntimeProvider,
  type NodePreparations,
} from '../runtime/runtime-provider.js'
import { makeTestLogger } from './support/logger.js'
import { fakePreparations, roomyNode } from './support/node-models.js'

function runtimeCfg(catalogId = 'llm-qwen2.5-1.5b-instruct-q4'): ManagedRuntimeConfig {
  return {
    nodeId: 'hub',
    engine: 'llama-cpp',
    model: { kind: 'catalog', catalogId },
    contextSize: 4096,
    gpuLayers: 0,
    parallel: 1,
    flashAttention: false,
    mlock: false,
    noMmap: false,
    extraArgs: [],
    autoStart: false,
    idleStopMinutes: 30,
  }
}

class FakeSupervisor {
  starts: LlamaStartConfig[] = []
  private _port: number | undefined
  private _state: AiEngineRuntimeStatus['state'] = 'stopped'
  loadedModelPath: string | undefined
  activities = 0
  /** Whether a started engine finishes loading; a spec may hold the answer. */
  loading: Promise<boolean> = Promise.resolve(true)
  lastError: string | undefined

  async start(cfg: LlamaStartConfig): Promise<AiEngineRuntimeStatus> {
    this.starts.push(cfg)
    this._port = 18080
    this._state = 'ready'
    this.loadedModelPath = cfg.modelPath
    return this.status()
  }
  waitUntilReady(): Promise<boolean> {
    return this.loading
  }
  async stop(): Promise<void> {
    this._state = 'stopped'
    this._port = undefined
  }
  status(): AiEngineRuntimeStatus {
    return {
      nodeId: 'hub',
      state: this._state,
      ...(this.loadedModelPath !== undefined ? { modelPath: this.loadedModelPath } : {}),
      ...(this.lastError !== undefined ? { lastError: this.lastError } : {}),
      crashesInWindow: 0,
    }
  }
  noteActivity(): void {
    this.activities++
  }
  get port(): number | undefined {
    return this._port
  }
}

/**
 * The node-side transport, scripted. `calls[i].request.profile.providerConfig.baseUrl` is what
 * used to be asserted as a plan URL — same fact, one layer up.
 */
function scriptedClient(result?: LlmGenerateResult): {
  client: LlmClient
  calls: LlmCallRequest[]
} {
  const calls: LlmCallRequest[] = []
  const client: LlmClient = {
    supports: (kind) => kind === 'openai' || kind === 'openai-compatible',
    generate: async (request) => {
      calls.push(request)
      return (
        result ?? {
          ok: true,
          text: 'local answer',
          model: 'q',
          usage: { inputTokens: 3, outputTokens: 2 },
          truncated: false,
          latencyMs: 1,
        }
      )
    },
    openStream: async () => ({ kind: 'unsupported' }),
  }
  return { client, calls }
}

function provider(
  opts: { supervisor?: FakeSupervisor; preparations?: NodePreparations; client?: LlmClient } = {},
): IAiEngineRuntimeProvider {
  return createAiEngineRuntimeProvider({
    nodeId: 'hub',
    modelsDir,
    ensureBinary: async () => '/bin/llama-server',
    supervisor: opts.supervisor ?? new FakeSupervisor(),
    preparations: opts.preparations ?? fakePreparations().preparations,
    facts: async () => roomyNode(),
    client: opts.client ?? scriptedClient().client,
    logger: makeTestLogger(),
  })
}

const completeInput = (runtime = runtimeCfg()): AiEngineRuntimeCompleteInput => ({
  consumer: 'adhoc-ui',
  prompt: 'q',
  runtime,
})

let modelsDir: string
beforeEach(async () => {
  modelsDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'llm-models-'))
})
afterEach(async () => {
  await fsp.rm(modelsDir, { recursive: true, force: true })
})

const PREPARING: AiModelPreparation = { state: 'preparing', progress: 0.42 }

describe('ai-engine-runtime provider', () => {
  it('a model on its way answers "preparing" with how far it is, and starts no engine', async () => {
    const supervisor = new FakeSupervisor()
    const { preparations } = fakePreparations({ forUse: async () => PREPARING })
    const result = await provider({ supervisor, preparations }).complete(completeInput())
    expect(result).toMatchObject({ ok: false, code: 'preparing', preparation: PREPARING })
    if (!result.ok) {
      expect(result.message).toContain('llm-qwen2.5-1.5b-instruct-q4')
      expect(result.message).toContain('hub')
      expect(result.message).toContain('42 %')
    }
    expect(supervisor.starts).toHaveLength(0)
  })

  it.each<AiModelPreparation>([
    { state: 'refused', reason: 'memory', message: 'does not fit the memory' },
    { state: 'failed', reason: 'network', message: 'fetch failed', retryAfterMs: 5 },
  ])('a model that cannot come ($state) is unavailable and says why', async (preparation) => {
    const { preparations } = fakePreparations({ forUse: async () => preparation })
    const result = await provider({ preparations }).complete(completeInput())
    expect(result).toMatchObject({ ok: false, code: 'unavailable', preparation })
    if (!result.ok && 'message' in preparation) {
      expect(result.message).toContain(preparation.message)
    }
  })

  it('complete with the model installed → starts supervisor, dispatches local wire, notes activity', async () => {
    const supervisor = new FakeSupervisor()
    const { client, calls } = scriptedClient()
    const result = await provider({ supervisor, client }).complete(completeInput())
    expect(result).toMatchObject({ ok: true, text: 'local answer' })
    expect(supervisor.starts).toHaveLength(1)
    expect(calls[0]!.profile.providerConfig.baseUrl).toBe('http://127.0.0.1:18080/v1')
    expect(supervisor.activities).toBe(1)
  })

  it('a question asked while the engine loads waits for it', async () => {
    const supervisor = new FakeSupervisor()
    let loaded: (ready: boolean) => void = () => undefined
    supervisor.loading = new Promise((resolve) => {
      loaded = resolve
    })
    const { client, calls } = scriptedClient()
    const answer = provider({ supervisor, client }).complete(completeInput())
    await vi.waitFor(() => expect(supervisor.starts).toHaveLength(1))
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(calls).toHaveLength(0)
    loaded(true)
    expect(await answer).toMatchObject({ ok: true, text: 'local answer' })
  })

  it('an engine that does not come up is unavailable, with its reason and no question sent', async () => {
    const supervisor = new FakeSupervisor()
    supervisor.loading = Promise.resolve(false)
    supervisor.lastError = 'health gate timed out after 120000ms'
    const { client, calls } = scriptedClient()
    const result = await provider({ supervisor, client }).complete(completeInput())
    expect(result).toMatchObject({ ok: false, code: 'unavailable' })
    expect(result.ok ? '' : result.message).toContain('health gate timed out')
    expect(calls).toHaveLength(0)
  })

  it('a built-in model that sees threads its own projector into the start config', async () => {
    const supervisor = new FakeSupervisor()
    const files = catalogById('llm-qwen3-vl-2b-instruct-q4')?.meta.builds[0]?.files ?? []
    await provider({ supervisor }).complete(
      completeInput(runtimeCfg('llm-qwen3-vl-2b-instruct-q4')),
    )
    expect(supervisor.starts[0]!.modelPath).toBe(path.join(modelsDir, files[0]!.filename))
    expect(supervisor.starts[0]!.mmprojPath).toBe(path.join(modelsDir, files[1]!.filename))
  })

  it('ensureStarted with a model on its way → downloading, no start', async () => {
    const supervisor = new FakeSupervisor()
    const { preparations } = fakePreparations({ forUse: async () => PREPARING })
    const status = await provider({ supervisor, preparations }).ensureStarted({
      runtime: runtimeCfg(),
    })
    expect(status.state).toBe('downloading')
    expect(supervisor.starts).toHaveLength(0)
  })

  it('ensureStarted with a model that does not fit → stopped + lastError, no start', async () => {
    const supervisor = new FakeSupervisor()
    const { preparations } = fakePreparations({
      forUse: async () => ({ state: 'refused', reason: 'disk', message: 'no room on the disk' }),
    })
    const status = await provider({ supervisor, preparations }).ensureStarted({
      runtime: runtimeCfg(),
    })
    expect(status).toMatchObject({ state: 'stopped', lastError: 'no room on the disk' })
    expect(supervisor.starts).toHaveLength(0)
  })

  it('the status shows what is being fetched, and the last failure', async () => {
    const { preparations } = fakePreparations({
      current: () => ({
        progress: 0.5,
        download: {
          phase: 'downloading',
          file: 'a.gguf',
          fileIndex: 1,
          fileCount: 1,
          downloadedBytes: 1,
        },
      }),
      lastFailure: () => 'the one before failed',
    })
    expect(await provider({ preparations }).status({})).toMatchObject({
      state: 'downloading',
      downloadProgress: 0.5,
      download: { file: 'a.gguf' },
      lastError: 'the one before failed',
    })
  })

  it('modelState takes over the files of an earlier version before it answers', async () => {
    let adopted = false
    const { preparations } = fakePreparations({
      adopt: async () => {
        adopted = true
      },
      state: () => (adopted ? { state: 'ready' } : { state: 'missing' }),
    })
    const { model } = runtimeCfg()
    expect(await provider({ preparations }).modelState({ model })).toEqual({ state: 'ready' })
  })

  it('installModel hands the model on and answers its outcome', async () => {
    const { preparations, installed } = fakePreparations()
    const model = runtimeCfg().model
    const p = provider({ preparations })
    expect(await p.installModel({ model })).toEqual({ state: 'ready' })
    expect(installed).toEqual([model])
  })

  it('listLocalModels lists *.gguf files with sizes, back-mapping catalog ids', async () => {
    await fsp.writeFile(path.join(modelsDir, 'qwen2.5-1.5b-instruct-q4_k_m.gguf'), 'x'.repeat(100))
    await fsp.writeFile(path.join(modelsDir, 'random.gguf'), 'y'.repeat(10))
    await fsp.writeFile(path.join(modelsDir, 'half.gguf.part'), 'y'.repeat(10))
    await fsp.writeFile(path.join(modelsDir, 'not-a-model.txt'), 'z')
    const models = await provider().listLocalModels({})
    expect(models.map((m) => m.file).sort()).toEqual([
      'qwen2.5-1.5b-instruct-q4_k_m.gguf',
      'random.gguf',
    ])
    const qwen = models.find((m) => m.file.startsWith('qwen'))
    expect(qwen?.catalogId).toBe('llm-qwen2.5-1.5b-instruct-q4')
    expect(qwen?.sizeBytes).toBe(100)
  })

  it('deleteModel refuses the file the running engine holds, and removes any other', async () => {
    const supervisor = new FakeSupervisor()
    const { preparations, removed } = fakePreparations()
    const p = provider({ supervisor, preparations })
    await p.ensureStarted({ runtime: runtimeCfg() })
    await expect(p.deleteModel({ file: 'qwen2.5-1.5b-instruct-q4_k_m.gguf' })).rejects.toThrow(
      /loaded/,
    )
    await p.deleteModel({ file: 'other.gguf' })
    await p.stop({})
    await p.deleteModel({ file: 'qwen2.5-1.5b-instruct-q4_k_m.gguf' })
    expect(removed).toEqual(['other.gguf', 'qwen2.5-1.5b-instruct-q4_k_m.gguf'])
  })

  it('getDiskUsage sums gguf bytes', async () => {
    await fsp.writeFile(path.join(modelsDir, 'a.gguf'), 'x'.repeat(50))
    await fsp.writeFile(path.join(modelsDir, 'b.gguf'), 'y'.repeat(70))
    expect((await provider().getDiskUsage({})).modelsBytes).toBe(120)
  })
})
