/**
 * What a CUSTOM (Hugging Face) model reference changes at the start of the engine: the projector and
 * shards it drags along, and the "additional arguments" box that must never fight the typed fields.
 * Its files and digests are `model-preparations.spec.ts`.
 *
 * No network, no child process — the supervisor and the files are fakes.
 */
import type { AiEngineRuntimeStatus, ManagedModelRef, ManagedRuntimeConfig } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { createLlmClient } from '../client/llm-client.js'
import {
  buildLlamaArgs,
  checkExtraArgs,
  type LlamaStartConfig,
} from '../runtime/llama-supervisor.js'
import { createAiEngineRuntimeProvider } from '../runtime/runtime-provider.js'
import { createTestLogger, type TestLoggerHandle } from './support/logger.js'
import { fakePreparations, roomyNode } from './support/node-models.js'

const SHA_MAIN = '1'.repeat(64)
const SHA_PROJ = '2'.repeat(64)
const SHA_SHARD = '3'.repeat(64)

/** What `aiEngines.resolveModelRef` hands back for a sharded vision model. */
function customRef(
  overrides: Partial<Extract<ManagedModelRef, { kind: 'url' }>> = {},
): ManagedModelRef {
  return {
    kind: 'url',
    url: 'https://huggingface.co/acme/X-GGUF/resolve/main/X-00001-of-00002.gguf',
    sha256: SHA_MAIN,
    label: 'X-GGUF · UD-Q4_K_M',
    sizeBytes: 1_000,
    extraFiles: [
      {
        url: 'https://huggingface.co/acme/X-GGUF/resolve/main/X-00002-of-00002.gguf',
        filename: 'X-00002-of-00002.gguf',
        sizeBytes: 500,
        sha256: SHA_SHARD,
      },
      {
        url: 'https://huggingface.co/acme/X-GGUF/resolve/main/mmproj-F16.gguf',
        filename: 'mmproj-F16.gguf',
        sizeBytes: 200,
        sha256: SHA_PROJ,
      },
    ],
    ...overrides,
  }
}

function runtimeCfg(
  model: ManagedModelRef,
  extraArgs: readonly string[] = [],
): ManagedRuntimeConfig {
  return {
    nodeId: 'hub',
    engine: 'llama-cpp',
    model,
    contextSize: 4096,
    gpuLayers: 0,
    parallel: 1,
    flashAttention: false,
    mlock: false,
    noMmap: false,
    extraArgs: [...extraArgs],
    autoStart: false,
    idleStopMinutes: 30,
  }
}

class FakeSupervisor {
  starts: LlamaStartConfig[] = []
  async start(cfg: LlamaStartConfig): Promise<AiEngineRuntimeStatus> {
    this.starts.push(cfg)
    return this.status()
  }
  async waitUntilReady(): Promise<boolean> {
    return true
  }
  async stop(): Promise<void> {}
  status(): AiEngineRuntimeStatus {
    return { nodeId: 'hub', state: 'stopped', crashesInWindow: 0 }
  }
  noteActivity(): void {}
  get port(): number | undefined {
    return 18080
  }
}

interface Harness {
  readonly provider: ReturnType<typeof createAiEngineRuntimeProvider>
  readonly supervisor: FakeSupervisor
  readonly logs: TestLoggerHandle
}

function harness(): Harness {
  const supervisor = new FakeSupervisor()
  const logs = createTestLogger()
  const provider = createAiEngineRuntimeProvider({
    nodeId: 'hub',
    modelsDir: '/models',
    ensureBinary: async () => '/bin/llama-server',
    supervisor,
    preparations: fakePreparations().preparations,
    facts: async () => roomyNode(),
    client: createLlmClient(),
    logger: logs.logger,
  })
  return { provider, supervisor, logs }
}

describe('starting an engine on a resolved Hugging Face reference', () => {
  it('passes the mmproj to llama-server by NAME, not by list position', async () => {
    // `extraFiles[0]` is a weights SHARD here. Taking index 0 would hand
    // `--mmproj` a file that is not a projector.
    const h = harness()
    await h.provider.ensureStarted({ runtime: runtimeCfg(customRef()) })
    expect(h.supervisor.starts[0]?.mmprojPath).toBe('/models/X-mmproj-F16.gguf')
  })

  it('passes a projector whose name CONTAINS the mmproj token (Prism ML shape)', async () => {
    const h = harness()
    const ref = customRef({
      extraFiles: [
        {
          url: 'https://huggingface.co/acme/X-GGUF/resolve/main/X-00002-of-00002.gguf',
          filename: 'X-00002-of-00002.gguf',
          sizeBytes: 500,
        },
        {
          url: 'https://huggingface.co/acme/X-GGUF/resolve/main/X-mmproj-Q8_0.gguf',
          filename: 'X-mmproj-Q8_0.gguf',
          sizeBytes: 200,
        },
      ],
    })
    await h.provider.ensureStarted({ runtime: runtimeCfg(ref) })
    expect(h.supervisor.starts[0]?.mmprojPath).toBe('/models/X-mmproj-Q8_0.gguf')
    expect(h.logs.entries.filter((e) => e.level === 'warn')).toEqual([])
  })

  it('LOGS, once, an extra file it cannot place instead of launching blind in silence', async () => {
    const h = harness()
    const ref = customRef({
      extraFiles: [
        {
          url: 'https://huggingface.co/acme/X-GGUF/resolve/main/X-vision-proj-f16.gguf',
          filename: 'X-vision-proj-f16.gguf',
          sizeBytes: 200,
        },
      ],
    })
    await h.provider.ensureStarted({ runtime: runtimeCfg(ref) })
    await h.provider.ensureStarted({ runtime: runtimeCfg(ref) })
    expect(h.supervisor.starts[0]?.mmprojPath).toBeUndefined()
    const warns = h.logs.entries.filter((e) => e.level === 'warn')
    expect(warns).toHaveLength(1)
    expect(warns[0]?.message).toContain('WITHOUT vision')
    expect(warns[0]?.extras?.meta).toMatchObject({ unrecognised: ['X-vision-proj-f16.gguf'] })
  })

  it('starts a text-only custom model with no projector at all', async () => {
    const h = harness()
    await h.provider.ensureStarted({ runtime: runtimeCfg(customRef({ extraFiles: [] })) })
    expect(h.supervisor.starts[0]?.mmprojPath).toBeUndefined()
  })
})

describe('extraArgs — one owner per flag', () => {
  it('accepts flags the schema does not model', () => {
    expect(checkExtraArgs(['--jinja', '--cont-batching', '--rope-scaling', 'yarn'])).toEqual({
      ok: true,
    })
  })

  it.each([
    ['-ngl', 'gpuLayers'],
    ['--ctx-size', 'contextSize'],
    ['--parallel', 'parallel'],
    ['-fa', 'flashAttention'],
    ['--cache-type-k', 'cacheTypeK'],
    ['-m', 'model'],
    ['--mmproj', 'projector'],
  ])('rejects %s because a typed field owns it', (flag, owner) => {
    const out = checkExtraArgs(['--jinja', flag, '999'])
    expect(out.ok).toBe(false)
    if (out.ok) return
    expect(out.message).toContain(flag)
    expect(out.message.toLowerCase()).toContain(owner.toLowerCase())
  })

  it('rejects the --flag=value spelling too', () => {
    expect(checkExtraArgs(['--ctx-size=32000']).ok).toBe(false)
  })

  it('refuses to START a runtime whose extraArgs collide, before any spawn', async () => {
    const h = harness()
    await expect(
      h.provider.ensureStarted({ runtime: runtimeCfg(customRef(), ['-ngl', '999']) }),
    ).rejects.toThrow(/gpuLayers/)
    expect(h.supervisor.starts).toEqual([])
  })

  it('appends extraArgs to the argv, after everything the schema owns', () => {
    const args = buildLlamaArgs(
      {
        nodeId: 'hub',
        modelId: 'm',
        modelPath: '/models/m.gguf',
        contextSize: 4096,
        gpuLayers: 0,
        parallel: 1,
        idleStopMinutes: 30,
        binaryPath: '/bin/llama-server',
        extraArgs: ['--jinja', '--cont-batching'],
      },
      18080,
    )
    expect(args.slice(-2)).toEqual(['--jinja', '--cont-batching'])
    expect(args.filter((a) => a === '-ngl')).toHaveLength(1)
  })
})
