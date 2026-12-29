/**
 * `ai-engine-runtime` provider — the node-side managed executor: the files of the models
 * (`ModelPreparations`), the `LlamaSupervisor` for the llama-server child, and the SHARED
 * {@link LlmClient} for the local inference wire (only lifecycle + locality differ — spec §2). A use
 * of a model that is not here starts its download and says so; it never waits for the files.
 * Usage rows are written hub-side only (single accounting point).
 */
import * as fsp from 'node:fs/promises'
import * as path from 'node:path'
import type {
  AiEngineRuntimeCompleteInput,
  AiEngineRuntimeDiskUsage,
  AiEngineRuntimeStatus,
  AiModelPreparation,
  AiNodeFacts,
  IAiEngineRuntimeProvider,
  IScopedLogger,
  LlmGenerateResult,
  LlmNodeModel,
  LlmProfile,
  ManagedModelRef,
  ManagedRuntimeConfig,
  ModelCatalogEntry,
} from '@dominevo/types'
import { LlmTimeoutDefaults } from '@dominevo/types'
import type { LlmClient } from '../client/llm-client.js'
import type { AppleFmBackend } from './apple/afm-backend.js'
import { CancelRegistry } from './cancel-registry.js'
import { shardInfoOf } from './hf-ref.js'
import { checkExtraArgs, type LlamaStartConfig, type LlamaSupervisor } from './llama-supervisor.js'
import { catalogById, entryForRef } from './llm-model-catalog.js'
import { type ProjectorScan, scanExtraFiles } from './mmproj.js'
import { catalogPlanOfFile, planOf, weightsPathOf } from './model-plan.js'
import type { ModelPreparations } from './model-preparations.js'

/** The slice of `LlamaSupervisor` this provider drives — a seam, so a test
 *  can supply one without a cast. */
export type RuntimeSupervisor = Pick<
  LlamaSupervisor,
  'start' | 'waitUntilReady' | 'stop' | 'status' | 'noteActivity' | 'port'
>

/** The slice of `ModelPreparations` this provider drives. */
export type NodePreparations = Pick<
  ModelPreparations,
  'state' | 'adopt' | 'forUse' | 'install' | 'remove' | 'current' | 'lastFailure'
>

export interface AiEngineRuntimeProviderDeps {
  readonly nodeId: string
  readonly modelsDir: string
  readonly ensureBinary: () => Promise<string>
  readonly supervisor: RuntimeSupervisor
  readonly preparations: NodePreparations
  readonly facts: () => Promise<AiNodeFacts>
  readonly client: LlmClient
  readonly logger: IScopedLogger
  /** Apple Foundation Models on this node. Absent = never wired (answers unknown). */
  readonly apple?: AppleFmBackend
}

/** What the shared client answers when its caller's signal aborts. */
const CANCELLED_RESULT: LlmGenerateResult = {
  ok: false,
  code: 'timeout',
  message: 'the call was cancelled',
}

function basename(url: string): string {
  const clean = url.split('?')[0] ?? url
  return clean.slice(clean.lastIndexOf('/') + 1)
}

/**
 * The projector among the extra files — matched by NAME (`mmproj` as a token
 * anywhere in it, `mmproj.ts`), not by position.
 *
 * `extraFiles[0]` was safe while the only extra a GGUF entry ever had was an
 * mmproj. A split GGUF puts shards 2..N in the same list, so index 0 is now
 * routinely a weights shard, and passing one to `--mmproj` starts llama-server
 * against a file that is not a projector.
 */
function projectorScan(entry: ModelCatalogEntry): ProjectorScan {
  return scanExtraFiles(entry.extraFiles, (name) => shardInfoOf(name) !== null)
}

/** A catalogue entry that is SOLD as vision: launching it without a projector is a defect, not a choice. */
function declaresVision(model: ManagedModelRef): boolean {
  return (
    model.kind === 'catalog' &&
    catalogById(model.catalogId)?.meta.abilities.includes('pictures') === true
  )
}

type NotReady = Exclude<AiModelPreparation, { state: 'ready' }>

/** Why a model that is not here answers nothing now. */
function notReadyMessage(modelId: string, nodeId: string, now: NotReady): string {
  switch (now.state) {
    case 'preparing': {
      const done = now.progress === null ? '' : ` (${String(Math.floor(now.progress * 100))} %)`
      return `model ${modelId} is being prepared on node ${nodeId}${done}`
    }
    case 'missing':
      return `model ${modelId} is not installed on node ${nodeId}`
    case 'failed':
      return `model ${modelId} is not on node ${nodeId}, and its download failed: ${now.message}`
    case 'refused':
      return now.message
  }
}

export function createAiEngineRuntimeProvider(
  deps: AiEngineRuntimeProviderDeps,
): IAiEngineRuntimeProvider {
  /** `llm.cancel` forwarded from the hub lands here, by `requestId`. */
  const cancels = new CancelRegistry()

  /** Model ids whose projector gap was already logged by this provider: once per model, not per call. */
  const projectorGapsReported = new Set<string>()

  /**
   * D391: a launch that silently drops vision is a branch that accepts work
   * and produces nothing. Say so — once per model — when a vision catalogue
   * entry has no projector, or when an extra file is neither a projector nor
   * a shard (an unrecognised projector is exactly how vision used to vanish).
   */
  function reportProjectorGap(modelId: string, scan: ProjectorScan, visionDeclared: boolean): void {
    const missingProjector = scan.projector === undefined && visionDeclared
    if (!missingProjector && scan.unrecognised.length === 0) return
    if (projectorGapsReported.has(modelId)) return
    projectorGapsReported.add(modelId)
    deps.logger.warn(
      scan.projector === undefined
        ? 'llm model launches WITHOUT vision: no multimodal projector (mmproj) among its files'
        : 'llm model has extra files that are neither its projector nor a shard; they are not passed to llama-server',
      {
        meta: {
          nodeId: deps.nodeId,
          modelId,
          visionDeclared,
          ...(scan.projector !== undefined ? { projector: scan.projector } : {}),
          unrecognised: scan.unrecognised,
        },
      },
    )
  }

  function resolvePaths(runtime: ManagedRuntimeConfig): {
    modelId: string
    modelPath: string
    mmprojPath?: string
  } {
    const plan = planOf(runtime.model)
    const entry = entryForRef(runtime.model)?.entry
    if (plan === null || entry === undefined) throw new Error('unknown model reference')
    const scan = projectorScan(entry)
    reportProjectorGap(plan.modelId, scan, declaresVision(runtime.model))
    const mmproj = scan.projector
    return {
      modelId: plan.modelId,
      modelPath: weightsPathOf(plan, deps.modelsDir),
      ...(mmproj !== undefined ? { mmprojPath: path.join(deps.modelsDir, mmproj) } : {}),
    }
  }

  async function startConfigOf(runtime: ManagedRuntimeConfig): Promise<LlamaStartConfig> {
    // Before the binary: a duplicated flag is a config error and must not cost a spawn to discover.
    const argCheck = checkExtraArgs(runtime.extraArgs)
    if (!argCheck.ok) throw new Error(argCheck.message)
    const binaryPath = await deps.ensureBinary()
    const paths = resolvePaths(runtime)
    return {
      nodeId: deps.nodeId,
      modelId: paths.modelId,
      modelPath: paths.modelPath,
      ...(paths.mmprojPath !== undefined ? { mmprojPath: paths.mmprojPath } : {}),
      contextSize: runtime.contextSize,
      gpuLayers: runtime.gpuLayers,
      ...(runtime.threads !== undefined ? { threads: runtime.threads } : {}),
      parallel: runtime.parallel,
      ...(runtime.batchSize !== undefined ? { batchSize: runtime.batchSize } : {}),
      ...(runtime.ubatchSize !== undefined ? { ubatchSize: runtime.ubatchSize } : {}),
      flashAttention: runtime.flashAttention,
      mlock: runtime.mlock,
      noMmap: runtime.noMmap,
      ...(runtime.cacheTypeK !== undefined ? { cacheTypeK: runtime.cacheTypeK } : {}),
      ...(runtime.cacheTypeV !== undefined ? { cacheTypeV: runtime.cacheTypeV } : {}),
      extraArgs: runtime.extraArgs,
      idleStopMinutes: runtime.idleStopMinutes,
      binaryPath,
    }
  }

  /** The engine as it is, and what is being fetched for it. */
  function status(): AiEngineRuntimeStatus {
    const base = deps.supervisor.status()
    const fetching = deps.preparations.current()
    const lastError = base.lastError ?? deps.preparations.lastFailure()
    return {
      ...base,
      nodeId: deps.nodeId,
      ...(fetching !== null && base.state === 'stopped' ? { state: 'downloading' } : {}),
      ...(fetching?.progress != null ? { downloadProgress: fetching.progress } : {}),
      ...(fetching?.download !== undefined ? { download: fetching.download } : {}),
      ...(lastError !== undefined ? { lastError } : {}),
    }
  }

  async function completeOnLocalServer(
    input: AiEngineRuntimeCompleteInput,
    signal: AbortSignal,
  ): Promise<LlmGenerateResult> {
    const startCfg = await startConfigOf(input.runtime)
    await deps.supervisor.start(startCfg)
    const ready = await deps.supervisor.waitUntilReady(startCfg, signal)
    if (signal.aborted) return CANCELLED_RESULT
    if (!ready) {
      const why = deps.supervisor.status().lastError ?? 'it stopped while it was loading'
      return {
        ok: false,
        code: 'unavailable',
        message: `the engine of model ${startCfg.modelId} on node ${deps.nodeId} did not start: ${why}`,
      }
    }
    const port = deps.supervisor.port
    if (port === undefined) {
      return { ok: false, code: 'unavailable', message: 'llama-server has no port' }
    }
    const paths = resolvePaths(input.runtime)
    const timeoutMs = input.timeoutMs ?? 120_000
    // An ephemeral profile describing the child we just started. It goes
    // through the SAME client as every other openai-compatible endpoint —
    // a llama-server on loopback is not a special wire, and routing it here
    // is what gives the managed path structured output and abort for free.
    const localProfile: LlmProfile = {
      id: 'managed-local',
      name: 'managed-local',
      kind: 'openai-compatible',
      addonId: 'ai',
      enabled: true,
      model: paths.modelId,
      providerConfig: { baseUrl: `http://127.0.0.1:${String(port)}/v1` },
      // Nothing reads them here: the hub decided what this model may be asked.
      abilities: [],
      timeoutMs,
      connectTimeoutMs: LlmTimeoutDefaults.connectMs,
      firstTokenTimeoutMs: LlmTimeoutDefaults.firstTokenMs,
      idleTimeoutMs: LlmTimeoutDefaults.idleMs,
      // The node-side call is already the innermost hop; a retry here would
      // stack under whatever the hub decided. The hub owns retry policy.
      retry: { enabled: false, maxAttempts: 1 },
      toolsEnabled: false,
    }
    const result = await deps.client.generate(
      {
        profile: localProfile,
        ...(input.system !== undefined ? { system: input.system } : {}),
        prompt: input.prompt,
        ...(input.images !== undefined ? { images: input.images } : {}),
        ...(input.jsonSchema !== undefined ? { jsonSchema: input.jsonSchema } : {}),
        ...(input.maxTokens !== undefined ? { maxTokens: input.maxTokens } : {}),
        ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
        ...(input.topP !== undefined ? { topP: input.topP } : {}),
        ...(input.topK !== undefined ? { topK: input.topK } : {}),
        ...(input.reasoningEffort !== undefined ? { reasoningEffort: input.reasoningEffort } : {}),
        signal,
      },
      timeoutMs,
    )
    deps.supervisor.noteActivity()
    return result
  }

  return {
    complete: async (input: AiEngineRuntimeCompleteInput) => {
      const now = await deps.preparations.forUse(input.runtime.model)
      if (now.state !== 'ready') {
        const modelId = planOf(input.runtime.model)?.modelId ?? 'unknown'
        return {
          ok: false,
          code: now.state === 'preparing' ? 'preparing' : 'unavailable',
          message: notReadyMessage(modelId, deps.nodeId, now),
          preparation: now,
        }
      }
      // Registered BEFORE the boot: a cancel that lands while llama-server is
      // still loading must stop the generation it would otherwise start.
      const handle = cancels.begin(input.requestId)
      try {
        // Tombstoned before it arrived: not worth a cold multi-GB model load.
        if (handle.signal.aborted) return CANCELLED_RESULT
        return await completeOnLocalServer(input, handle.signal)
      } finally {
        handle.end()
      }
    },

    cancel: async ({ requestId }) => {
      if (cancels.cancel(requestId)) {
        deps.logger.debug('ai-engine-runtime generation cancelled by its caller', {
          meta: { nodeId: deps.nodeId, requestId },
        })
      }
    },

    appleAvailability: async () =>
      deps.apple?.availability() ?? {
        state: 'unknown',
        error: 'the Apple backend is not wired on this node',
      },

    completeApple: async (input) => {
      if (deps.apple === undefined) {
        return {
          ok: false,
          code: 'unavailable',
          message: 'the Apple backend is not wired on this node',
        }
      }
      const handle = cancels.begin(input.requestId)
      try {
        if (handle.signal.aborted) return CANCELLED_RESULT
        return await deps.apple.complete(input, handle.signal)
      } finally {
        handle.end()
      }
    },

    ensureStarted: async ({ runtime }) => {
      const now = await deps.preparations.forUse(runtime.model)
      if (now.state !== 'ready') {
        const modelId = planOf(runtime.model)?.modelId ?? 'unknown'
        return {
          ...status(),
          state: now.state === 'preparing' ? 'downloading' : 'stopped',
          ...(now.state === 'preparing'
            ? {}
            : { lastError: notReadyMessage(modelId, deps.nodeId, now) }),
        }
      }
      return deps.supervisor.start(await startConfigOf(runtime))
    },

    stop: async () => {
      await deps.supervisor.stop()
    },

    status: async () => status(),

    facts: () => deps.facts(),

    modelState: async ({ model }) => {
      await deps.preparations.adopt(model)
      return deps.preparations.state(model)
    },

    installModel: ({ model }) => deps.preparations.install(model),

    deleteModel: async ({ file }) => {
      const loaded = deps.supervisor.status()
      const running = loaded.state !== 'stopped' && loaded.state !== 'failed'
      if (running && loaded.modelPath !== undefined && basename(loaded.modelPath) === file) {
        throw new Error(`cannot delete ${file}: loaded by the running runtime`)
      }
      await deps.preparations.remove(file)
    },

    listLocalModels: async (): Promise<LlmNodeModel[]> => {
      const files = await listGgufFiles(deps.modelsDir)
      return files.map((f) => {
        const catalogId = catalogPlanOfFile(f.file)?.modelId
        return {
          file: f.file,
          sizeBytes: f.sizeBytes,
          path: path.join(deps.modelsDir, f.file),
          ...(catalogId !== undefined ? { catalogId } : {}),
        }
      })
    },

    getDiskUsage: async (): Promise<AiEngineRuntimeDiskUsage> => {
      const files = await listGgufFiles(deps.modelsDir)
      const modelsBytes = files.reduce((sum, f) => sum + f.sizeBytes, 0)
      return { nodeId: deps.nodeId, modelsBytes }
    },
  }
}

async function listGgufFiles(dir: string): Promise<Array<{ file: string; sizeBytes: number }>> {
  let names: string[]
  try {
    names = await fsp.readdir(dir)
  } catch {
    return []
  }
  const out: Array<{ file: string; sizeBytes: number }> = []
  for (const name of names) {
    if (!name.endsWith('.gguf')) continue
    try {
      const stat = await fsp.stat(path.join(dir, name))
      out.push({ file: name, sizeBytes: stat.size })
    } catch {
      // ignore
    }
  }
  return out
}
