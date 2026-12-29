import { spawn } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { collectModelFiles, isModelDownloaded } from '@dominevo/server/system'
import {
  type IModelDistributorProvider,
  type IScopedLogger,
  type IStorageCapProvider,
  MODELS_LOCATION_TYPE,
  type ModelCatalogEntry,
  type ModelDistributeInput,
  type ModelDistributeResult,
  type ModelFormat,
  userError,
} from '@dominevo/types'
import { keepFreeBytesOfRow } from '@dominevo/types/node'
import type { LoggingService } from '../core/logging/logging.service'
import type { MoleculerService } from '../core/moleculer/moleculer.service'
import { buildHubHttpSource } from './addon-upload.js'
import type { ClusterBaseUrlResolver } from './hub-cluster-url.js'

const AGENT_DISTRIBUTE_TIMEOUT_MS = 60_000

const GIB = 1024 ** 3

/**
 * The most one model may be. The archive is built, hashed and served from memory, and the node has
 * `AGENT_DISTRIBUTE_TIMEOUT_MS` to fetch and unpack it. Detection models are far below this.
 */
export const MAX_MODEL_ARCHIVE_BYTES = GIB

function hubModelsDir(): string {
  return path.join(process.env['DOMINEVO_DATA'] ?? 'dominevo-data', 'models')
}

/** The bytes of a file, or of all the files in a folder; `null` = there is nothing. */
function bytesOnDisk(target: string): number | null {
  const found = fs.statSync(target, { throwIfNoEntry: false })
  if (found === undefined) return null
  if (!found.isDirectory()) return found.size
  return fs
    .readdirSync(target)
    .reduce((sum, name) => sum + (bytesOnDisk(path.join(target, name)) ?? 0), 0)
}

/**
 * `tar -czf -` the given files relative to `cwd`, buffering the gzip stream.
 * Async (spawn, not execFileSync) so a large model doesn't block the event
 * loop. The agent untars this exact buffer into its own modelsDir.
 */
export function tarModelFiles(cwd: string, files: readonly string[]): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const child = spawn('tar', ['-czf', '-', '-C', cwd, ...files])
    const chunks: Buffer[] = []
    const errChunks: Buffer[] = []
    child.stdout.on('data', (c: Buffer) => chunks.push(c))
    child.stderr.on('data', (c: Buffer) => errChunks.push(c))
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve(Buffer.concat(chunks))
      else
        reject(
          new Error(`tar exited ${code}: ${Buffer.concat(errChunks).toString().slice(0, 300)}`),
        )
    })
  })
}

/** What the node is told to fetch, and the room it has to keep while it does (D1322). */
export interface AgentModelPayload {
  readonly modelId: string
  readonly format: ModelFormat
  readonly source: unknown
  /** What the archive unpacks to. */
  readonly unpackedBytes: number
  /** The limit of the node's models folder; absent = it could not be read, the node uses the default. */
  readonly keepFreeBytes?: number
}

/** Injectable seam — lets the orchestration be unit-tested without fs/tar/broker. */
export interface ModelDistributorSeam {
  readonly modelsDir: string
  isPresent(entry: ModelCatalogEntry, format: ModelFormat): boolean
  /** The size of a file, or of a model that is a folder; `null` = the hub does not have it. */
  bytesOf(rel: string): number | null
  tar(files: readonly string[]): Promise<Buffer>
  stage(buffer: Buffer): Promise<{ url: string; token: string; sha256: string; bytes: number }>
  callAgent(nodeId: string, payload: AgentModelPayload): Promise<{ path?: string }>
  /** The free space limit of the models folder of a node; `null` = it could not be read. */
  keepFreeBytesOf(nodeId: string): Promise<number | null>
  /** Files of the model that are not sent, because the hub does not have them. */
  reportAbsent(files: readonly string[]): void
}

function tooLarge(model: string, bytes: number): Error {
  // Rounded up: a size just over the limit never reads as the limit.
  const size = (Math.ceil((bytes / GIB) * 100) / 100).toFixed(2)
  const limit = String(MAX_MODEL_ARCHIVE_BYTES / GIB)
  return userError(
    'model.too-large-to-send',
    { model, size, limit },
    `Model "${model}" is ${size} GiB: the hub sends models of up to ${limit} GiB to a node`,
  )
}

/**
 * Core distribution logic (pure orchestration over the seam):
 * precondition-check → collect → size check → tar → stage → trigger the agent pull.
 * `nodeId === 'hub'` is a no-op (the artifact is already resident). A file the hub
 * does not have is named in the log, never dropped in silence.
 */
export async function distributeModelWith(
  seam: ModelDistributorSeam,
  input: ModelDistributeInput,
): Promise<ModelDistributeResult> {
  const { targetNodeId, modelId, format, entry } = input
  if (targetNodeId === 'hub') {
    return { ok: true, sha256: '', bytes: 0, path: seam.modelsDir }
  }
  if (!seam.isPresent(entry, format)) {
    throw new Error(`model ${modelId}/${format} not present on hub — download or convert it first`)
  }
  const sized = collectModelFiles(entry, format).map((file) => ({
    file,
    bytes: seam.bytesOf(file),
  }))
  const absent = sized.flatMap(({ file, bytes }) => (bytes === null ? [file] : []))
  if (absent.length > 0) seam.reportAbsent(absent)
  const files = sized.flatMap(({ file, bytes }) => (bytes === null ? [] : [file]))
  if (files.length === 0) {
    throw new Error(`model ${modelId}/${format} resolved no files to distribute`)
  }
  const total = sized.reduce((sum, { bytes }) => sum + (bytes ?? 0), 0)
  if (total > MAX_MODEL_ARCHIVE_BYTES) throw tooLarge(modelId, total)
  const tgz = await seam.tar(files)
  const source = await seam.stage(tgz)
  const keepFreeBytes = await seam.keepFreeBytesOf(targetNodeId)
  const res = await seam.callAgent(targetNodeId, {
    modelId,
    format,
    source,
    unpackedBytes: total,
    ...(keepFreeBytes !== null ? { keepFreeBytes } : {}),
  })
  return { ok: true, sha256: source.sha256, bytes: source.bytes, path: res.path ?? '' }
}

/** The free space limit the hub's `models` row of a node carries; `null` = there is none to read. */
export async function modelsLimitOf(
  nodeId: string,
  storage: Pick<IStorageCapProvider, 'listLocations'> | null,
  logger: Pick<IScopedLogger, 'warn'>,
): Promise<number | null> {
  try {
    const rows = await storage?.listLocations({ type: MODELS_LOCATION_TYPE })
    const row = rows?.find((candidate) => candidate.nodeId === nodeId)
    if (row !== undefined) return keepFreeBytesOfRow(row)
    logger.warn('The models folder of a node has no row yet: it keeps the default free', {
      meta: { nodeId },
    })
  } catch (err) {
    logger.warn('The free space limit of a node could not be read: it keeps the default free', {
      meta: { nodeId, error: err instanceof Error ? err.message : String(err) },
    })
  }
  return null
}

/**
 * Build the hub-resident `model-distributor` singleton provider. Mounted as a
 * service-backed cap override in `trpc.router.ts` because it needs the
 * Moleculer broker + the deploy-stage registry, which a forked addon can't
 * reach.
 */
export function buildModelDistributorProvider(
  moleculer: MoleculerService | null,
  loggingService: Pick<LoggingService, 'createLogger'>,
  /** The `local-network` cap's cluster address (`hub-cluster-url.ts`). */
  resolveClusterBaseUrl: ClusterBaseUrlResolver,
  /** The hub's storage, whose `models` row of a node carries that node's limit. */
  storage: () => Pick<IStorageCapProvider, 'listLocations'> | null,
): IModelDistributorProvider {
  const logger = loggingService.createLogger('model-distributor')
  const modelsDir = hubModelsDir()
  const seam: ModelDistributorSeam = {
    modelsDir,
    isPresent: (entry, format) => isModelDownloaded(modelsDir, entry, format),
    bytesOf: (rel) => bytesOnDisk(path.join(modelsDir, rel)),
    tar: (files) => tarModelFiles(modelsDir, files),
    stage: async (buffer) => buildHubHttpSource(buffer, await resolveClusterBaseUrl(), logger),
    callAgent: async (nodeId, payload) => {
      const broker = moleculer?.broker
      if (!broker) throw new Error('model-distributor: Moleculer broker unavailable')
      const raw = await broker.call('$agent.distributeModel', payload, {
        nodeID: nodeId,
        timeout: AGENT_DISTRIBUTE_TIMEOUT_MS,
      })
      return (raw ?? {}) as { path?: string }
    },
    keepFreeBytesOf: (nodeId) => modelsLimitOf(nodeId, storage(), logger),
    reportAbsent: (files) =>
      logger.warn('Model files the hub does not have were not sent', { meta: { files } }),
  }
  return {
    distributeModel: async (input) => {
      logger.info('Distributing model to node', {
        meta: { modelId: input.modelId, format: input.format, nodeId: input.targetNodeId },
      })
      return distributeModelWith(seam, input)
    },
  }
}
