/**
 * The rows of a storage type the SYSTEM keeps, one per node (`perNode` in its declaration, D1322).
 *
 * The hub asks each node which folder it uses and writes the row; a node keeps no location table of
 * its own. Rows are found by `nodeId`, never by reading the id. An administrator changes the free
 * space limit and the name, nothing else: `perNodeSaveRefusal` is that rule, asked by the one door
 * every save goes through.
 *
 * The rows do not come from `seedDefaults`: an install older than the seed memory is never seeded
 * again, and a declaration does not know the path a node uses.
 */
import type { IScopedLogger, StorageLocation, StorageLocationDeclaration } from '@dominevo/types'
import { resolveLocationMode, withLocationMode } from '@dominevo/types'
import { DEFAULT_MODELS_KEEP_FREE_GB, isKeepFreeBytes } from '@dominevo/types/node'
import type { LocationOwnedBytes } from './location-occupancy-slice.js'
import type { LocationVolumeCapacity } from './location-protection.js'

const HUB_NODE_ID = 'hub'
/** The provider of every node's own disk. */
const NODE_DISK_PROVIDER = 'filesystem-storage'
const PATH_KEY = 'basePath'
const LIMIT_KEY = 'minFreeGb'
/** How old the figures of a node may be before a page asks for new ones. */
const FRESH_MS = 60_000
/** A node that does not answer must not hold the rows of the others. */
const READ_WAIT_MS = 10_000

/** What a node says of its own folder; `null` is a figure it could not read (D393). */
export interface NodeFolderReport {
  readonly path: string
  readonly totalBytes: number | null
  readonly freeBytes: number | null
  readonly volumeId: string | null
  readonly heldBytes: number | null
}

/** A node, with the name people gave it; `null` = not known now. */
export interface StorageNode {
  readonly id: string
  readonly name: string | null
}

export type LocationDraft = Omit<StorageLocation, 'createdAt' | 'updatedAt'>

const nodeOf = (row: Pick<StorageLocation, 'nodeId'>): string =>
  row.nodeId === undefined || row.nodeId === '' ? HUB_NODE_ID : row.nodeId

const limitOf = (config: Readonly<Record<string, unknown>>): number => {
  const raw = config[LIMIT_KEY]
  return isKeepFreeBytes(raw) ? raw : DEFAULT_MODELS_KEEP_FREE_GB
}

/**
 * Why a save of a system-kept row is refused, or `null`. `modeChanges` is judged by the caller,
 * which owns how an upsert resolves its mode (D385).
 */
export function perNodeSaveRefusal(
  declaration: StorageLocationDeclaration,
  existing: StorageLocation | undefined,
  input: LocationDraft,
  modeChanges: boolean,
): string | null {
  const refused = (why: string): string => `${declaration.displayName} (${input.id}): ${why}`
  if (existing === undefined) return refused('the system makes one row for each node')
  if (input.type !== existing.type) return refused('its type cannot change')
  if (modeChanges) return refused('it is always active: these files are never drained or evicted')
  if (input.providerId !== existing.providerId || nodeOf(input) !== nodeOf(existing)) {
    return refused('it is the disk of its node and cannot move')
  }
  if (input.config[PATH_KEY] !== existing.config[PATH_KEY]) {
    return refused('its folder is chosen by the node and cannot change')
  }
  const unknown = Object.keys(input.config).find((key) => key !== PATH_KEY && key !== LIMIT_KEY)
  if (unknown !== undefined) return refused(`'${unknown}' is not a setting of it`)
  const limit = input.config[LIMIT_KEY]
  if (limit !== undefined && !isKeepFreeBytes(limit)) {
    return refused('the space to keep free must be a number of GB, zero or more')
  }
  return null
}

/** The config a system-kept row stores: the folder, and a limit that is always written down. */
export function perNodeConfig(
  config: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  return { [PATH_KEY]: config[PATH_KEY], [LIMIT_KEY]: limitOf(config) }
}

type RowName = Pick<StorageLocation, 'displayName' | 'namedBySystem'>

/** `AI models (Attic)`, following the node until a person renames the row. */
function nameFor(
  { displayName }: StorageLocationDeclaration,
  existing: RowName | undefined,
  { id, name }: StorageNode,
): RowName {
  if (existing === undefined) {
    return { displayName: `${displayName} (${name ?? id})`, namedBySystem: true }
  }
  // A row older than the stored fact has the name of the type when nobody named it.
  const bySystem = existing.namedBySystem ?? existing.displayName === displayName
  if (!bySystem || name === null) return existing
  return { displayName: `${displayName} (${name})`, namedBySystem: true }
}

/** Who named the row after a save: the system, until the name changes. */
export function namedBySystemAfter(
  existing: RowName | undefined,
  displayName: string,
): boolean | undefined {
  return existing?.displayName === displayName ? existing.namedBySystem : false
}

function freeIdFor(type: string, nodeId: string, taken: ReadonlySet<string>): string {
  const reserved = `${type}:default`
  if (nodeId === HUB_NODE_ID && !taken.has(reserved)) return reserved
  const slug = nodeId
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  const base = `${type}:${slug.length > 0 ? slug : 'node'}`
  for (let n = 1; ; n += 1) {
    const candidate = n === 1 ? base : `${base}-${n}`
    if (candidate !== reserved && !taken.has(candidate)) return candidate
  }
}

/** The row a node's report asks for, or `null` when the stored one already says it. */
function rowFor(
  declaration: StorageLocationDeclaration,
  rows: readonly StorageLocation[],
  node: StorageNode,
  path: string,
  now: number,
): StorageLocation | null {
  const nodeId = node.id
  const existing = rows.find((row) => nodeOf(row) === nodeId)
  const config = perNodeConfig({ ...existing?.config, [PATH_KEY]: path })
  const { displayName, namedBySystem } = nameFor(declaration, existing, node)
  if (
    existing !== undefined &&
    existing.nodeId === nodeId &&
    existing.displayName === displayName &&
    existing.providerId === NODE_DISK_PROVIDER &&
    resolveLocationMode(existing) === 'active' &&
    Object.keys(existing.config).length === Object.keys(config).length &&
    Object.entries(config).every(([key, value]) => existing.config[key] === value)
  ) {
    return null
  }
  return withLocationMode(
    {
      id: existing?.id ?? freeIdFor(declaration.id, nodeId, new Set(rows.map((row) => row.id))),
      type: declaration.id,
      displayName,
      ...(namedBySystem === undefined ? {} : { namedBySystem }),
      providerId: NODE_DISK_PROVIDER,
      nodeId,
      config,
      isSystem: false,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    },
    'active',
  )
}

/** The part of the location service the rows are kept through. */
export interface PerNodeRowStore {
  readonly locationsAuthoritative: () => boolean
  readonly listDeclarations: () => readonly StorageLocationDeclaration[]
  readonly listLocations: (filter: { readonly type: string }) => readonly StorageLocation[]
  /** Write the row `build` makes from the rows as they are at that moment; `null` = none written. */
  readonly writeSystemRow: (
    type: string,
    build: (rows: readonly StorageLocation[]) => StorageLocation | null,
  ) => Promise<StorageLocation | null>
}

export interface PerNodeLocationsDeps {
  readonly type: string
  readonly service: PerNodeRowStore
  /** The nodes that can answer now, the hub included; `null` = the list could not be read (D315). */
  readonly nodes: () => Promise<readonly StorageNode[] | null>
  readonly read: (nodeId: string) => Promise<NodeFolderReport | null>
  readonly logger: Pick<IScopedLogger, 'debug' | 'info' | 'warn'>
  readonly onChanged: (row: StorageLocation) => void
  readonly now?: () => number
}

interface Reading {
  readonly report: NodeFolderReport
  readonly atMs: number
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

export class PerNodeLocations {
  private readonly readings = new Map<string, Reading>()
  /** Bumped when a node leaves, so an answer already on its way does not bring its figures back. */
  private readonly departures = new Map<string, number>()
  private running: Promise<void> | null = null
  private again = false
  private passedAt: number | null = null

  constructor(private readonly deps: PerNodeLocationsDeps) {}

  /** Ask every node and bring the rows up to date. One pass at a time; a call during one runs after it. */
  pass(): Promise<void> {
    if (this.running !== null) {
      this.again = true
      return this.running
    }
    const run = async (): Promise<void> => {
      do {
        this.again = false
        await this.passOnce()
      } while (this.again)
    }
    this.running = run().finally(() => {
      this.running = null
    })
    return this.running
  }

  /** For a read: answer from what is known and refresh behind it when it is old (D388). */
  serveAndRevalidate(): void {
    if (this.running !== null) return
    if (this.passedAt !== null && this.now() - this.passedAt < FRESH_MS) return
    void this.pass()
  }

  /** The pass in flight, for a caller that must see its end. */
  async settled(): Promise<void> {
    await this.running
  }

  nodeOffline(nodeId: string): void {
    this.readings.delete(nodeId)
    this.departures.set(nodeId, (this.departures.get(nodeId) ?? 0) + 1)
  }

  capacityOf(nodeId: string): (LocationVolumeCapacity & { readonly volumeId?: string }) | null {
    const report = this.readings.get(nodeId)?.report
    if (report === undefined || report.totalBytes === null || report.freeBytes === null) return null
    return {
      totalBytes: report.totalBytes,
      availableBytes: report.freeBytes,
      ...(report.volumeId === null ? {} : { volumeId: report.volumeId }),
    }
  }

  ownedOf(nodeId: string): LocationOwnedBytes | undefined {
    const reading = this.readings.get(nodeId)
    if (reading === undefined || reading.report.heldBytes === null) return undefined
    return { bytes: reading.report.heldBytes, measuredAtMs: reading.atMs }
  }

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }

  private async passOnce(): Promise<void> {
    const { service, logger, type } = this.deps
    try {
      const declaration = service.listDeclarations().find((one) => one.id === type)
      // Rows written before the store answered could shadow the administrator's (D49).
      if (declaration?.perNode !== true || !service.locationsAuthoritative()) return
      const departures = new Map(this.departures)
      // The hub is always here, also when nobody can say who else is.
      const nodes = (await this.deps.nodes()) ?? [{ id: HUB_NODE_ID, name: null }]
      const reports = await Promise.all(nodes.map(({ id }) => this.readNode(id, departures)))
      for (const [index, node] of nodes.entries()) {
        const report = reports[index] ?? null
        if (report !== null) await this.keepRow(declaration, node, report, departures)
      }
      this.passedAt = this.now()
    } catch (err) {
      logger.warn('storage-orchestrator: the rows of the nodes could not be refreshed', {
        meta: { type, error: messageOf(err) },
      })
    }
  }

  private hasLeft(nodeId: string, since: ReadonlyMap<string, number>): boolean {
    return this.departures.get(nodeId) !== since.get(nodeId)
  }

  private async readNode(
    nodeId: string,
    departures: ReadonlyMap<string, number>,
  ): Promise<NodeFolderReport | null> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const report = await Promise.race([
        this.deps.read(nodeId),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('no answer in time')), READ_WAIT_MS)
        }),
      ])
      if (this.hasLeft(nodeId, departures)) return null
      if (report === null) this.readings.delete(nodeId)
      else this.readings.set(nodeId, { report, atMs: this.now() })
      return report
    } catch (err) {
      this.readings.delete(nodeId)
      this.deps.logger.debug('storage-orchestrator: a node did not say where its folder is', {
        meta: { type: this.deps.type, nodeId, error: messageOf(err) },
      })
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * The reads of the other nodes may have taken a while: a node that was removed meanwhile must not
   * get its row back, which would be in use again and could not be deleted.
   */
  private async keepRow(
    declaration: StorageLocationDeclaration,
    node: StorageNode,
    report: NodeFolderReport,
    departures: ReadonlyMap<string, number>,
  ): Promise<void> {
    const { service, logger, type } = this.deps
    const build = (rows: readonly StorageLocation[]): StorageLocation | null =>
      this.hasLeft(node.id, departures)
        ? null
        : rowFor(declaration, rows, node, report.path, this.now())
    try {
      if (build(service.listLocations({ type })) === null) return
      // Its offline event may have been lost, so the node list is asked too. Only a list that was
      // read can say that the node left.
      const online = await this.deps.nodes()
      if (online !== null && !online.some(({ id }) => id === node.id)) {
        logger.debug('storage-orchestrator: a node left before its row was written', {
          meta: { type, nodeId: node.id },
        })
        return
      }
      const row = await service.writeSystemRow(type, build)
      if (row === null) return
      logger.info('storage-orchestrator: the row of a node was written', {
        meta: { id: row.id, nodeId: node.id, path: report.path },
      })
      this.deps.onChanged(row)
    } catch (err) {
      logger.warn('storage-orchestrator: the row of a node could not be saved', {
        meta: { type, nodeId: node.id, error: messageOf(err) },
      })
    }
  }
}
