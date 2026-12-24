/**
 * The node's own npm cache, and the one place that bounds it.
 *
 * No npm child used to be told where its cache is, so each used npm's default,
 * the runtime user's home. In a container that is the writable layer: it kept
 * every server update and addon install, no storage page showed it and nothing
 * emptied it. On a desktop or a developer machine the same default is the
 * person's own cache, which this product must never delete.
 *
 * So the node owns a directory, `<data root>/.npm-cache`:
 *  - `withNodeNpmCache` points an npm child's environment at it. It is applied
 *    by `buildNpmChildEnv`, the environment builder of every npm child;
 *  - `trackNpmChild` wraps the run of one npm child. It counts the children in
 *    flight and, after an install that succeeded, asks for a cleanup;
 *  - `cleanNpmDownloadStore` empties npm's download store (`_cacache`, never
 *    `_npx` or `_logs`) when it is over the limit, by renaming it aside and
 *    deleting the renamed copy, so an install that starts meanwhile finds an
 *    empty cache and not a half-deleted one.
 *
 * The cleanup never runs while an npm child of this node is in flight. Three
 * kinds of process start npm on one node: the launcher (first-boot installs and
 * the closure update, before the server is up), the node's main process, and a
 * forked addon runner installing its native dependencies. So the count is kept
 * twice: in memory for this process, and as one marker file per child under
 * `.in-flight/` for the others.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import type { IScopedLogger } from '@dominevo/types'
import { errMsg } from '@dominevo/types/addon'
import { DEFAULT_DATA_PATH } from '../default-data-path.js'

/** The node's npm cache directory, directly under the node data root. */
export const NPM_CACHE_DIR_NAME = '.npm-cache'

/** Above this the download store is emptied after an install. */
export const NPM_CACHE_LIMIT_BYTES: number = 1024 ** 3

/** npm's download store inside its cache directory: the only part ever emptied. */
const NPM_DOWNLOAD_STORE_NAME = '_cacache'

/** Prefix of a download store renamed aside for deletion. */
const EVICTED_STORE_PREFIX = `${NPM_DOWNLOAD_STORE_NAME}.evict-`

/** Where each process of the node marks its npm children in flight. */
const IN_FLIGHT_DIR_NAME = '.in-flight'

/**
 * A marker older than this is stale whatever its process id says (ids are
 * reused). Twice the longest ceiling an install is given (3 h).
 */
const IN_FLIGHT_MARKER_MAX_AGE_MS = 6 * 60 * 60 * 1000

/** npm subcommands that download packages: a success of one asks for a cleanup. */
const INSTALLING_COMMANDS: ReadonlySet<string> = new Set(['install', 'i', 'ci', 'pack'])

const NPM_CACHE_ENV_NAME = 'npm_config_cache'

/** The node-wide data root every process of a node agrees on. */
export function resolveNodeDataRoot(env: NodeJS.ProcessEnv = process.env): string {
  // An empty value is not a place: `path.resolve('')` is the working directory,
  // and the cache would land beside whatever the process was started from.
  const named = [env['DOMINEVO_DATA'], env['DOMINEVO_DATA_DIR']].find(
    (value) => value !== undefined && value.length > 0,
  )
  return path.resolve(named ?? DEFAULT_DATA_PATH)
}

/** `<data root>/.npm-cache`: the cache of every npm child this node starts. */
export function resolveNodeNpmCacheDir(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(resolveNodeDataRoot(env), NPM_CACHE_DIR_NAME)
}

/**
 * The environment of an npm child, with the cache set to the node's own
 * directory. npm reads `npm_config_*` case-insensitively, so every other
 * spelling the caller inherited is dropped rather than left to compete.
 */
export function withNodeNpmCache(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const kept = Object.entries(env).filter(([name]) => name.toLowerCase() !== NPM_CACHE_ENV_NAME)
  return { ...Object.fromEntries(kept), [NPM_CACHE_ENV_NAME]: resolveNodeNpmCacheDir(env) }
}

function errorCode(err: unknown): string | null {
  if (typeof err !== 'object' || err === null || !('code' in err)) return null
  return typeof err.code === 'string' ? err.code : null
}

/**
 * Bytes of the files under `dir`, read with async calls only (no shell, no
 * synchronous walk). A directory that does not exist holds nothing: `0`. A
 * tree that cannot be read to the end is `null`, never a partial sum.
 */
export async function measureDirBytes(dir: string): Promise<number | null> {
  let total = 0
  const pending: string[] = [dir]
  try {
    for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
      const handle = await fs.promises.opendir(current)
      for await (const entry of handle) {
        const full = path.join(current, entry.name)
        if (entry.isDirectory()) pending.push(full)
        else total += (await fs.promises.lstat(full)).size
      }
    }
    return total
  } catch (err) {
    // Only the root can be missing without the answer being lost: then it holds nothing.
    if (errorCode(err) === 'ENOENT' && !(await pathExists(dir))) return 0
    return null
  }
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.promises.lstat(target)
    return true
  } catch {
    return false
  }
}

export type NpmCacheCleanupOutcome =
  | 'emptied'
  | 'under-limit'
  | 'busy'
  | 'unreadable'
  | 'refused'
  | 'failed'

export interface NpmCacheCleanupResult {
  readonly outcome: NpmCacheCleanupOutcome
  readonly beforeBytes: number | null
  readonly afterBytes: number | null
}

export type NpmStoreRename = (from: string, to: string) => Promise<void>
export type NpmStoreMeasure = (dir: string) => Promise<number | null>

export interface NpmCacheCleanupInput {
  readonly cacheDir: string
  /** Nothing outside this directory is ever deleted. */
  readonly dataRoot: string
  readonly limitBytes: number
  readonly logger: IScopedLogger
  /** Why the cleanup was asked for; written on the info line. */
  readonly reason: string
  /** True while this process has an npm child in flight. */
  readonly isBusy: () => boolean
  /** Marker files of this process's own children, by name. */
  readonly ownMarkers?: ReadonlySet<string>
  /** Test seams; production callers omit them. */
  readonly renameStore?: NpmStoreRename
  readonly measure?: NpmStoreMeasure
}

function isInside(parent: string, child: string): boolean {
  const relative = path.relative(parent, child)
  return relative.length > 0 && !relative.startsWith('..') && !path.isAbsolute(relative)
}

/**
 * The download store to empty, or `null` when it is not provably this node's:
 * the cache directory must resolve, links followed, to a place under the data
 * root, and the store must be a real directory in it.
 */
async function ownedStorePath(cacheDir: string, dataRoot: string): Promise<string | null> {
  const realRoot = await fs.promises.realpath(dataRoot)
  const realCache = await fs.promises.realpath(cacheDir)
  if (!isInside(realRoot, realCache)) return null
  if (path.basename(realCache) !== NPM_CACHE_DIR_NAME) return null
  const store = path.join(realCache, NPM_DOWNLOAD_STORE_NAME)
  try {
    const stat = await fs.promises.lstat(store)
    return stat.isDirectory() ? store : null
  } catch (err) {
    if (errorCode(err) === 'ENOENT') return store
    throw err
  }
}

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    // No permission to signal it means it exists.
    return errorCode(err) === 'EPERM'
  }
}

/**
 * True when another process of this node has an npm child in flight. Markers
 * of a process that is gone, or too old to be believed, are removed.
 */
async function otherProcessBusy(cacheDir: string, own: ReadonlySet<string>): Promise<boolean> {
  const dir = path.join(cacheDir, IN_FLIGHT_DIR_NAME)
  let names: readonly string[]
  try {
    names = await fs.promises.readdir(dir)
  } catch (err) {
    if (errorCode(err) === 'ENOENT') return false
    throw err
  }
  let busy = false
  for (const name of names) {
    if (own.has(name)) continue
    const file = path.join(dir, name)
    const pid = Number.parseInt(name.split('-')[0] ?? '', 10)
    const stat = await fs.promises.lstat(file).catch(() => null)
    if (stat === null) continue
    const fresh = Date.now() - stat.mtimeMs < IN_FLIGHT_MARKER_MAX_AGE_MS
    const live = Number.isInteger(pid) && pid !== process.pid && fresh && processIsAlive(pid)
    if (live) busy = true
    else await fs.promises.rm(file, { force: true })
  }
  return busy
}

async function removeEvictedStores(cacheDir: string): Promise<void> {
  const names = await fs.promises.readdir(cacheDir)
  for (const name of names) {
    if (!name.startsWith(EVICTED_STORE_PREFIX)) continue
    await fs.promises.rm(path.join(cacheDir, name), { recursive: true, force: true })
  }
}

let evictionSeq = 0

/**
 * Empty the node's npm download store when it is over `limitBytes`. Never
 * throws: every way of not emptying it is an outcome, and the ones that drop
 * the work say so in the log.
 */
export async function cleanNpmDownloadStore(
  input: NpmCacheCleanupInput,
): Promise<NpmCacheCleanupResult> {
  const { cacheDir, limitBytes, logger, reason } = input
  const measure = input.measure ?? measureDirBytes
  const rename = input.renameStore ?? fs.promises.rename
  const own = input.ownMarkers ?? new Set<string>()
  const skip = (
    outcome: NpmCacheCleanupOutcome,
    beforeBytes: number | null,
  ): NpmCacheCleanupResult => ({ outcome, beforeBytes, afterBytes: beforeBytes })
  let beforeBytes: number | null = null
  try {
    if (!(await pathExists(cacheDir))) return skip('under-limit', 0)
    const store = await ownedStorePath(cacheDir, input.dataRoot)
    if (store === null) {
      logger.warn('npm cache not emptied: it is not inside this node’s data directory', {
        meta: { outcome: 'refused', cacheDir, dataRoot: input.dataRoot, reason },
      })
      return skip('refused', null)
    }
    // Files first, memory last: the count of this process is read after the
    // await, so a child that started during the directory read is seen.
    const busy = async (): Promise<boolean> =>
      (await otherProcessBusy(path.dirname(store), own)) || input.isBusy()
    if (await busy()) {
      logger.info('npm cache not emptied: another npm command of this node is running', {
        meta: { outcome: 'busy', cacheDir, reason },
      })
      return skip('busy', null)
    }
    await removeEvictedStores(path.dirname(store))
    beforeBytes = await measure(store)
    if (beforeBytes === null) {
      logger.warn('npm cache not emptied: its size could not be read', {
        meta: { outcome: 'unreadable', cacheDir, reason },
      })
      return skip('unreadable', null)
    }
    if (beforeBytes <= limitBytes) {
      logger.debug('npm cache under the limit', { meta: { cacheDir, beforeBytes, limitBytes } })
      return skip('under-limit', beforeBytes)
    }
    // Measuring took time: look again right before the rename.
    if (await busy()) {
      logger.info('npm cache not emptied: another npm command of this node is running', {
        meta: { outcome: 'busy', cacheDir, beforeBytes, reason },
      })
      return skip('busy', beforeBytes)
    }
    evictionSeq += 1
    const aside = `${store}.evict-${process.pid}-${Date.now()}-${evictionSeq}`
    await rename(store, aside)
    await fs.promises.rm(aside, { recursive: true, force: true })
    const afterBytes = await measure(store)
    logger.info('npm cache emptied', {
      meta: { cacheDir, beforeBytes, afterBytes, limitBytes, reason },
    })
    return { outcome: 'emptied', beforeBytes, afterBytes }
  } catch (err) {
    logger.warn('npm cache cleanup failed', {
      meta: { outcome: 'failed', cacheDir, beforeBytes, reason, error: errMsg(err) },
    })
    return skip('failed', beforeBytes)
  }
}

interface PendingCleanup {
  readonly logger: IScopedLogger
  readonly reason: string
  readonly dataRoot: string
  readonly limitBytes: number
  readonly renameStore: NpmStoreRename | undefined
}

/** What this process knows about one cache directory. */
interface NpmCacheState {
  inFlight: number
  readonly markers: Set<string>
  pending: PendingCleanup | null
  running: Promise<void> | null
}

const states = new Map<string, NpmCacheState>()
let markerSeq = 0

function stateOf(cacheDir: string): NpmCacheState {
  const existing = states.get(cacheDir)
  if (existing !== undefined) return existing
  const created: NpmCacheState = { inFlight: 0, markers: new Set(), pending: null, running: null }
  states.set(cacheDir, created)
  return created
}

export interface NpmChildContext {
  /** The npm arguments, subcommand first. */
  readonly args: readonly string[]
  readonly logger: IScopedLogger
  /** Defaults: this node's cache and data root, and the one-gigabyte limit. */
  readonly cacheDir?: string
  readonly dataRoot?: string
  readonly limitBytes?: number
  /** Test seam. */
  readonly renameStore?: NpmStoreRename
}

async function writeMarker(
  cacheDir: string,
  state: NpmCacheState,
  logger: IScopedLogger,
): Promise<string | null> {
  markerSeq += 1
  const name = `${process.pid}-${markerSeq}`
  state.markers.add(name)
  try {
    const dir = path.join(cacheDir, IN_FLIGHT_DIR_NAME)
    await fs.promises.mkdir(dir, { recursive: true })
    await fs.promises.writeFile(path.join(dir, name), '')
    return name
  } catch (err) {
    // The install matters more than the marker: without it only the other
    // processes of the node cannot see this child. Said aloud, because a
    // cleanup of theirs could then run under it.
    state.markers.delete(name)
    logger.warn('npm child not marked in flight: other processes of this node cannot see it', {
      meta: { cacheDir, error: errMsg(err) },
    })
    return null
  }
}

async function removeMarker(
  cacheDir: string,
  state: NpmCacheState,
  name: string | null,
): Promise<void> {
  if (name === null) return
  await fs.promises
    .rm(path.join(cacheDir, IN_FLIGHT_DIR_NAME, name), { force: true })
    .catch(() => undefined)
  state.markers.delete(name)
}

function startPendingCleanup(cacheDir: string, state: NpmCacheState): void {
  const pending = state.pending
  if (pending === null || state.inFlight > 0 || state.running !== null) return
  state.pending = null
  state.running = cleanNpmDownloadStore({
    cacheDir,
    dataRoot: pending.dataRoot,
    limitBytes: pending.limitBytes,
    logger: pending.logger,
    reason: pending.reason,
    isBusy: () => state.inFlight > 0,
    ownMarkers: state.markers,
    ...(pending.renameStore !== undefined ? { renameStore: pending.renameStore } : {}),
  })
    // Detached: a rejection here would be unhandled, and that can end the
    // process. Nothing the cleanup does may reach the node that way, not even a
    // logger that throws.
    .catch(() => undefined)
    .then(() => {
      state.running = null
      startPendingCleanup(cacheDir, state)
    })
}

/**
 * Run one npm child of this node. Every place that starts npm goes through
 * here, so the cleanup can know that none is in flight.
 *
 * After a command that installed something and succeeded, a cleanup is asked
 * for. It starts when no child of this process is in flight, runs detached
 * (the caller has its result first) and cannot fail the caller.
 */
export async function trackNpmChild<T>(ctx: NpmChildContext, run: () => Promise<T>): Promise<T> {
  const cacheDir = ctx.cacheDir ?? resolveNodeNpmCacheDir()
  const state = stateOf(cacheDir)
  state.inFlight += 1
  const marker = await writeMarker(cacheDir, state, ctx.logger)
  let succeeded = false
  try {
    const result = await run()
    succeeded = true
    return result
  } finally {
    await removeMarker(cacheDir, state, marker)
    state.inFlight -= 1
    const command = ctx.args[0]
    if (succeeded && command !== undefined && INSTALLING_COMMANDS.has(command)) {
      state.pending = {
        logger: ctx.logger,
        reason: `over the limit after npm ${command}`,
        dataRoot: ctx.dataRoot ?? resolveNodeDataRoot(),
        limitBytes: ctx.limitBytes ?? NPM_CACHE_LIMIT_BYTES,
        renameStore: ctx.renameStore,
      }
    }
    startPendingCleanup(cacheDir, state)
  }
}

/** Test-only: resolves when no cleanup of `cacheDir` is running in this process. */
export async function __npmCacheCleanupSettled(cacheDir: string): Promise<void> {
  for (let running = states.get(cacheDir)?.running; running != null; ) {
    await running
    running = states.get(cacheDir)?.running
  }
}
