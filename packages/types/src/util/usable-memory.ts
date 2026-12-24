/**
 * The memory this process may really use: the smaller of the machine's total
 * and the container limit.
 *
 * `os.totalmem()` is the MACHINE's memory. Inside a container with a memory
 * limit it is the wrong number to size anything from: a node limited to 11 GB
 * on a 27 GB machine derived a 13.9 GB decode budget and stalled when its
 * workers grew past the limit. Anything that sizes a budget, an admission or a
 * pool from "how much memory is there" reads it here; a DISPLAY of the
 * machine's memory keeps `os.totalmem()`.
 *
 * Where the limit comes from, tightest wins:
 *  - `process.constrainedMemory()` — 0 means "none or unknown" and a value
 *    near 2^64 means "a mechanism exists, nothing is set", so neither is a
 *    limit. Always 0 on macOS and Windows; absent on an older runtime.
 *  - Linux only: the cgroup files, read from the process's own cgroup UP to
 *    the cgroup root, because a limit set on a parent group binds the child
 *    and the child's own file still says `max`. v2 `memory.max`, v1
 *    `memory.limit_in_bytes`.
 *
 * A limit set ABOVE the cgroup namespace root (a limited outer container
 * around an unlimited inner one) is invisible from inside: no file shows it.
 *
 * A limit that could not be READ is `unknown`, never 0 (D393): the figure
 * falls back to the machine total and {@link createUsableMemoryReader} says so
 * once. Nothing is cached — a limit changed on a running container is seen at
 * the next read.
 */
import { readFileSync } from 'node:fs'
import os from 'node:os'
import { posix } from 'node:path'
import type { LogExtras } from '../interfaces/logging.js'

const BYTES_PER_MB = 1024 * 1024
/** cgroup v1 reports "unlimited" as a value near 2^63; the runtime as one near 2^64. */
const UNLIMITED_BYTES = 2 ** 60

const PROC_SELF_CGROUP = '/proc/self/cgroup'
const CGROUP_V2_ROOT = '/sys/fs/cgroup'
const CGROUP_V2_FILE = 'memory.max'
const CGROUP_V1_ROOT = '/sys/fs/cgroup/memory'
const CGROUP_V1_FILE = 'memory.limit_in_bytes'

/** `limited`: a limit was read. `none`: read, and there is none. `unknown`: could not be read. */
export type MemoryLimitState = 'limited' | 'none' | 'unknown'
export type UsableMemoryDecidedBy = 'machine-total' | 'container-limit'

export interface UsableMemory {
  /** `min(totalBytes, limitBytes)`; the total when there is no readable limit. */
  readonly usableBytes: number
  /** The machine's memory (`os.totalmem()`). */
  readonly totalBytes: number
  /** The tightest container limit read, or `null` when none / unknown. */
  readonly limitBytes: number | null
  readonly limitState: MemoryLimitState
  /** Which of the two numbers `usableBytes` is. */
  readonly decidedBy: UsableMemoryDecidedBy
  /** Why the limit is unknown; `null` in every other state. */
  readonly unknownReason: string | null
}

export interface UsableMemoryDeps {
  readonly platform: NodeJS.Platform
  readonly totalBytes: () => number
  /** `process.constrainedMemory`, or `null` on a runtime that lacks it. */
  readonly constrainedBytes: (() => number) | null
  /** The file's text; `null` when it does not exist; throws on any other failure. */
  readonly readFile: (path: string) => string | null
}

type LimitReading =
  | { readonly kind: 'limit'; readonly bytes: number }
  | { readonly kind: 'none' }
  | { readonly kind: 'unknown'; readonly reason: string }

const NO_LIMIT: LimitReading = { kind: 'none' }

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function isMissingFile(err: unknown): boolean {
  return err instanceof Error && 'code' in err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')
}

function readTextFile(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch (err) {
    if (isMissingFile(err)) return null
    throw err
  }
}

const REAL_DEPS: UsableMemoryDeps = {
  platform: process.platform,
  totalBytes: () => os.totalmem(),
  constrainedBytes:
    typeof process.constrainedMemory === 'function' ? () => process.constrainedMemory() : null,
  readFile: readTextFile,
}

function readRuntimeLimit(constrainedBytes: (() => number) | null): LimitReading {
  if (constrainedBytes === null) return NO_LIMIT
  try {
    const bytes = constrainedBytes()
    return Number.isFinite(bytes) && bytes > 0 && bytes < UNLIMITED_BYTES
      ? { kind: 'limit', bytes }
      : NO_LIMIT
  } catch (err) {
    return { kind: 'unknown', reason: `process.constrainedMemory(): ${errorText(err)}` }
  }
}

function readLimitFile(deps: UsableMemoryDeps, file: string): LimitReading {
  let raw: string | null
  try {
    raw = deps.readFile(file)
  } catch (err) {
    return { kind: 'unknown', reason: `${file}: ${errorText(err)}` }
  }
  if (raw === null) return NO_LIMIT
  const text = raw.trim()
  if (text === 'max') return NO_LIMIT
  if (!/^[0-9]+$/.test(text)) return { kind: 'unknown', reason: `${file}: not a number` }
  const bytes = Number(text)
  if (bytes <= 0) return { kind: 'unknown', reason: `${file}: a limit of ${text} bytes` }
  return bytes < UNLIMITED_BYTES ? { kind: 'limit', bytes } : NO_LIMIT
}

/** Every limit file from the group `cgroupPath` up to `root`, never outside `root`. */
function limitFilesUpToRoot(root: string, cgroupPath: string, file: string): readonly string[] {
  const files: string[] = []
  // Normalising an absolute path clamps every `..` at `/`, so a path that climbs stays under `root`.
  let dir = posix.normalize(`/${cgroupPath}`)
  while (true) {
    files.push(posix.join(root, dir, file))
    if (dir === '/') return files
    dir = posix.dirname(dir)
  }
}

/** The limit files that bind this process, from the text of `/proc/self/cgroup`. */
function cgroupLimitFiles(procSelfCgroup: string | null): readonly string[] {
  // No /proc/self/cgroup: the mount roots are still the process's own groups in a container.
  if (procSelfCgroup === null) {
    return [posix.join(CGROUP_V2_ROOT, CGROUP_V2_FILE), posix.join(CGROUP_V1_ROOT, CGROUP_V1_FILE)]
  }
  const files: string[] = []
  for (const line of procSelfCgroup.split('\n')) {
    const [id, controllers, ...rest] = line.trim().split(':')
    if (id === undefined || controllers === undefined || rest.length === 0) continue
    const cgroupPath = rest.join(':')
    if (id === '0' && controllers === '') {
      files.push(...limitFilesUpToRoot(CGROUP_V2_ROOT, cgroupPath, CGROUP_V2_FILE))
    } else if (controllers.split(',').includes('memory')) {
      files.push(...limitFilesUpToRoot(CGROUP_V1_ROOT, cgroupPath, CGROUP_V1_FILE))
    }
  }
  return files
}

function readCgroupLimits(deps: UsableMemoryDeps): readonly LimitReading[] {
  let procSelfCgroup: string | null
  try {
    procSelfCgroup = deps.readFile(PROC_SELF_CGROUP)
  } catch (err) {
    return [{ kind: 'unknown', reason: `${PROC_SELF_CGROUP}: ${errorText(err)}` }]
  }
  return cgroupLimitFiles(procSelfCgroup).map((file) => readLimitFile(deps, file))
}

/** Read it now. Never throws; an unreadable limit is `unknown` and the total stands. */
export function readUsableMemory(deps: UsableMemoryDeps = REAL_DEPS): UsableMemory {
  const totalBytes = deps.totalBytes()
  const readings: readonly LimitReading[] = [
    readRuntimeLimit(deps.constrainedBytes),
    ...(deps.platform === 'linux' ? readCgroupLimits(deps) : []),
  ]
  const limits = readings.flatMap((r) => (r.kind === 'limit' ? [r.bytes] : []))
  if (limits.length > 0) {
    const limitBytes = Math.min(...limits)
    const limitDecides = limitBytes < totalBytes || totalBytes <= 0
    return {
      usableBytes: limitDecides ? limitBytes : totalBytes,
      totalBytes,
      limitBytes,
      limitState: 'limited',
      decidedBy: limitDecides ? 'container-limit' : 'machine-total',
      unknownReason: null,
    }
  }
  const reasons = readings.flatMap((r) => (r.kind === 'unknown' ? [r.reason] : []))
  return {
    usableBytes: totalBytes,
    totalBytes,
    limitBytes: null,
    limitState: reasons.length > 0 ? 'unknown' : 'none',
    decidedBy: 'machine-total',
    unknownReason: reasons.length > 0 ? reasons.join('; ') : null,
  }
}

/** The log fields every consumer uses: both numbers and which one decided. */
export interface UsableMemoryLogMeta {
  readonly totalMemMb: number
  /** `null` when there is no limit or it is unknown — see `memoryLimit`. */
  readonly memoryLimitMb: number | null
  readonly memoryLimit: MemoryLimitState
  readonly usableMemMb: number
  readonly memoryDecidedBy: UsableMemoryDecidedBy
}

export function usableMemoryLogMeta(memory: UsableMemory): UsableMemoryLogMeta {
  return {
    totalMemMb: Math.round(memory.totalBytes / BYTES_PER_MB),
    memoryLimitMb: memory.limitBytes === null ? null : Math.round(memory.limitBytes / BYTES_PER_MB),
    memoryLimit: memory.limitState,
    usableMemMb: Math.round(memory.usableBytes / BYTES_PER_MB),
    memoryDecidedBy: memory.decidedBy,
  }
}

/** The one logger call the reader makes; `IScopedLogger.warn` fits it. */
export type UsableMemoryWarn = (message: string, extras: LogExtras) => void

export interface UsableMemoryReaderOptions {
  readonly warn: UsableMemoryWarn
  readonly read?: () => UsableMemory
}

/** A reader that says an unknown limit ONCE, and reads fresh every time. */
export function createUsableMemoryReader(options: UsableMemoryReaderOptions): () => UsableMemory {
  const read = options.read ?? (() => readUsableMemory())
  let unknownSaid = false
  return () => {
    const memory = read()
    if (memory.limitState === 'unknown' && !unknownSaid) {
      unknownSaid = true
      options.warn('container memory limit unreadable — sizing from the machine total', {
        meta: { ...usableMemoryLogMeta(memory), reason: memory.unknownReason },
      })
    }
    return memory
  }
}
