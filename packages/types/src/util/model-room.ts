/**
 * Whether there is room for a model on a node: the ONE rule every writer of the models folder asks
 * (D1322). The administrator sets how much of the disk stays free; a download that would leave less
 * is refused, and nothing is ever deleted to make room.
 *
 * A disk that cannot be read refuses nothing and is logged (D393). Node-only: `@dominevo/types/node`.
 */
import { mkdir, statfs } from 'node:fs/promises'
import { type NodePinnedRequestOptions, nodePin, toNodeId } from '../cap-call-context.js'
import type { AddonContext } from '../interfaces/addon.js'
import type { IScopedLogger } from '../interfaces/logging.js'
import { gbToBytes } from '../interfaces/storage-location.js'
import { MODELS_LOCATION_TYPE } from '../interfaces/storage-location-declaration.js'

/** The limit of a node nobody edited, in the unit of the Storage page. */
export const DEFAULT_MODELS_KEEP_FREE_GB = 5
export const DEFAULT_MODELS_KEEP_FREE_BYTES = gbToBytes(DEFAULT_MODELS_KEEP_FREE_GB)
/** What a model in use leaves free whatever the limit says. */
export const MODEL_IN_USE_FLOOR_BYTES = gbToBytes(1)

const LIMIT_FRESH_MS = 30_000
const LIMIT_WAIT_MS = 5_000
const CHECK_EVERY_BYTES = 64 * 1024 * 1024

/** `running`: something the node does now needs it. `requested`: somebody asked for it to be there. */
export type ModelUse = 'running' | 'requested'

/** THE policy: what a download for `use` leaves free under the administrator's limit. */
export function leftFreeFor(use: ModelUse, keepFreeBytes: number): number {
  return use === 'running' ? Math.min(keepFreeBytes, MODEL_IN_USE_FLOOR_BYTES) : keepFreeBytes
}

/** THE rule, shared with whoever judges a node from its reported figures. */
export function hasRoomFor(needBytes: number, keepFreeBytes: number, freeBytes: number): boolean {
  return needBytes + keepFreeBytes <= freeBytes
}

/** A limit another process sent; anything but a finite figure of zero or more is refused. */
export function isKeepFreeBytes(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

export interface DiskSpace {
  readonly freeBytes: number
  readonly totalBytes: number | null
}

/** In MB below 0.1 GB, where one decimal of a GB would say nothing is needed. */
function sizeText(bytes: number): string {
  const gb = bytes / 1024 ** 3
  if (gb >= 0.1 || bytes <= 0) return `${gb.toFixed(1)} GB`
  return `${Math.max(0.1, bytes / 1024 ** 2).toFixed(1)} MB`
}

export interface ModelFolderFullFacts {
  readonly model: string
  readonly nodeId: string
  readonly needBytes: number
  readonly keepFreeBytes: number
  readonly freeBytes: number
}

const FULL = 'ModelFolderFullError'

export class ModelFolderFullError extends Error {
  readonly needBytes: number
  readonly keepFreeBytes: number
  readonly freeBytes: number
  readonly nodeId: string

  constructor({ model, nodeId, needBytes, keepFreeBytes, freeBytes }: ModelFolderFullFacts) {
    super(
      `no room for ${model} on node ${nodeId}: it needs ${sizeText(needBytes)}, ` +
        `${sizeText(keepFreeBytes)} must stay free and ${sizeText(freeBytes)} is free`,
    )
    this.name = FULL
    this.needBytes = needBytes
    this.keepFreeBytes = keepFreeBytes
    this.freeBytes = freeBytes
    this.nodeId = nodeId
  }
}

/** By name: an addon carries its own copy of this module, so `instanceof` fails across the two. */
export function isModelFolderFullError(err: unknown): err is ModelFolderFullError {
  return err instanceof Error && err.name === FULL
}

/** The volume `dir` is on; `null` = it could not be read, and the log says why. */
export async function readModelsDisk(
  dir: string,
  nodeId: string,
  logger: Pick<IScopedLogger, 'warn'>,
): Promise<DiskSpace | null> {
  try {
    await mkdir(dir, { recursive: true })
    const { bavail, blocks, bsize } = await statfs(dir)
    return { freeBytes: bavail * bsize, totalBytes: blocks * bsize }
  } catch (err) {
    logger.warn('free disk of the models folder could not be read', {
      meta: { nodeId, error: err instanceof Error ? err.message : String(err) },
    })
    return null
  }
}

/** What one download asks. */
export interface ModelRoom {
  /** Only a model in use falls back to the copy it has; one somebody asked for is told refused. */
  readonly use: ModelUse
  /** Throws {@link ModelFolderFullError} when `needBytes` more would leave too little free. */
  readonly ensure: (needBytes: number) => Promise<void>
  /**
   * What was missing had no room, and the complete copy that was there stays in use. `missing` names
   * the extra files that are not on the disk. Throwing here refuses the copy ({@link roomNeeding}).
   */
  readonly keptOldCopy: (
    file: string,
    err: ModelFolderFullError,
    missing: readonly string[],
  ) => void
}

/**
 * `room` for a caller that cannot run a model without some of its extra files, its labels for one:
 * when such a file is missing and has no room, the model is refused for it, by its name.
 */
export function roomNeeding(room: ModelRoom, isNeeded: (file: string) => boolean): ModelRoom {
  return {
    ...room,
    keptOldCopy: (file, err, missing) => {
      const needed = missing.filter(isNeeded)
      if (needed.length === 0) return room.keptOldCopy(file, err, missing)
      const { nodeId, needBytes, keepFreeBytes, freeBytes } = err
      throw new ModelFolderFullError({
        model: needed.join(', '),
        nodeId,
        needBytes,
        keepFreeBytes,
        freeBytes,
      })
    },
  }
}

export interface ModelRoomDeps {
  readonly nodeId: string
  readonly logger: Pick<IScopedLogger, 'warn'>
  readonly disk: () => Promise<DiskSpace | null>
  readonly keepFreeBytes: () => Promise<number>
}

export function createModelRoom(deps: ModelRoomDeps, use: ModelUse, model: string): ModelRoom {
  const { nodeId, logger } = deps
  let warned = false
  return {
    use,
    ensure: async (needBytes) => {
      const disk = await deps.disk()
      if (disk === null) return
      const { freeBytes } = disk
      const limitBytes = await deps.keepFreeBytes()
      const keepFreeBytes = leftFreeFor(use, limitBytes)
      if (!hasRoomFor(needBytes, keepFreeBytes, freeBytes)) {
        throw new ModelFolderFullError({ model, nodeId, needBytes, keepFreeBytes, freeBytes })
      }
      if (warned || hasRoomFor(needBytes, limitBytes, freeBytes)) return
      warned = true
      logger.warn('a model in use is fetched below the free space limit of the models folder', {
        meta: { nodeId, model, needBytes, limitBytes, keepFreeBytes, freeBytes },
      })
    },
    keptOldCopy: (file, err, missing) =>
      logger.warn('no room to bring a model up to date: the copy on this node stays in use', {
        meta: {
          nodeId,
          model,
          file,
          ...(missing.length > 0 ? { missing } : {}),
          error: err.message,
        },
      }),
  }
}

/** The `beforeWrite` of a download: asked before the first byte and again as the file grows. */
export function roomBeforeWrite(
  room: Pick<ModelRoom, 'ensure'>,
  sizeBytes: number | null = null,
  everyBytes: number = CHECK_EVERY_BYTES,
): (written: number, total: number | null) => Promise<void> {
  let nextCheck = 0
  return async (written, announced) => {
    if (written < nextCheck) return
    nextCheck = written + everyBytes
    const total = announced ?? sizeBytes
    await room.ensure(total === null ? 0 : Math.max(0, total - written))
  }
}

/** The part of a storage location the limit is read from. */
export interface ModelsLocationRow {
  readonly nodeId?: string | undefined
  readonly config: Readonly<Record<string, unknown>>
}

/** The limit a row carries; one nobody can use is the default. */
export function keepFreeBytesOfRow(row: ModelsLocationRow): number {
  const raw = row.config['minFreeGb']
  return isKeepFreeBytes(raw) ? gbToBytes(raw) : DEFAULT_MODELS_KEEP_FREE_BYTES
}

export interface ModelRoomsDeps {
  readonly modelsDir: string
  /** The node, or the runner on it. */
  readonly nodeId: string
  readonly logger: Pick<IScopedLogger, 'warn'>
  /**
   * `storage.listLocations({ type: 'models' })` with the options given. They pin the call to the
   * hub: an agent hosts a `storage` of its own, whose rows are defaults (D1322).
   */
  readonly locations: (options: NodePinnedRequestOptions) => Promise<readonly ModelsLocationRow[]>
  readonly disk?: () => Promise<DiskSpace | null>
  readonly now?: () => number
  readonly limitWaitMs?: number
}

/** The room of the models folder of this node, for every writer of an addon. */
export interface ModelRooms {
  /** The limit of this node: the hub's, else the last one it gave, else the default. */
  readonly keepFreeBytes: () => Promise<number>
  readonly disk: () => Promise<DiskSpace | null>
  readonly of: (use: ModelUse, model: string) => ModelRoom
}

export function createModelRooms(deps: ModelRoomsDeps): ModelRooms {
  const nodeId = toNodeId(deps.nodeId)
  const now = deps.now ?? Date.now
  const waitMs = deps.limitWaitMs ?? LIMIT_WAIT_MS
  let known: number | null = null
  let askedAt: number | null = null
  let asking: Promise<void> | null = null
  let asked = 0
  let answered = 0
  let toldNoRow = false

  /** Takes a late answer too, unless a newer question was answered before it. */
  const read = async (): Promise<void> => {
    const question = ++asked
    const rows = await deps.locations(nodePin('hub'))
    const row = rows.find((candidate) => candidate.nodeId === nodeId)
    if (question < answered) return
    if (row === undefined) {
      if (toldNoRow) return
      toldNoRow = true
      deps.logger.warn('the hub has no row for the models folder of this node', {
        meta: { nodeId, usedBytes: known ?? DEFAULT_MODELS_KEEP_FREE_BYTES },
      })
      return
    }
    toldNoRow = false
    answered = question
    known = keepFreeBytesOfRow(row)
  }

  const ask = async (): Promise<void> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    // A hub that does not answer must not hold a download: what is known is used.
    const bound = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('no answer in time')), waitMs)
    })
    try {
      await Promise.race([read(), bound])
    } catch (err) {
      deps.logger.warn('the free space limit of the models folder could not be read from the hub', {
        meta: {
          nodeId,
          usedBytes: known ?? DEFAULT_MODELS_KEEP_FREE_BYTES,
          error: err instanceof Error ? err.message : String(err),
        },
      })
    } finally {
      clearTimeout(timer)
      askedAt = now()
      asking = null
    }
  }

  const keepFreeBytes = async (): Promise<number> => {
    if (askedAt === null || now() - askedAt >= LIMIT_FRESH_MS) asking ??= ask()
    if (asking !== null) await asking
    return known ?? DEFAULT_MODELS_KEEP_FREE_BYTES
  }

  const disk = deps.disk ?? (() => readModelsDisk(deps.modelsDir, nodeId, deps.logger))
  const roomDeps: ModelRoomDeps = { nodeId, logger: deps.logger, disk, keepFreeBytes }
  return { keepFreeBytes, disk, of: (use, model) => createModelRoom(roomDeps, use, model) }
}

/** What an addon's context gives to {@link modelRoomsFor}. */
export interface ModelRoomsContext {
  readonly api: Pick<AddonContext['api'], 'storage'>
  readonly kernel?: Pick<AddonContext['kernel'], 'localNodeId'>
  readonly logger: Pick<IScopedLogger, 'warn'>
}

/** The rooms of an addon: the limit comes from the hub's row of the node the addon runs on. */
export function modelRoomsFor(ctx: ModelRoomsContext, modelsDir: string): ModelRooms {
  return createModelRooms({
    modelsDir,
    nodeId: ctx.kernel?.localNodeId ?? 'hub',
    logger: ctx.logger,
    locations: (options) =>
      ctx.api.storage.listLocations.query({ type: MODELS_LOCATION_TYPE }, options),
  })
}
