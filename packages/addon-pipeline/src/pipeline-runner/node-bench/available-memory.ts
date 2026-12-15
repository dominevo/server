/**
 * Available RAM, measured per platform, for the benchmark's free-RAM limit.
 *
 * `os.freemem()` is the wrong number on a desktop OS: macOS keeps inactive,
 * purgeable and speculative pages as file cache and counts none of them as
 * free, so a healthy 16 GB Mac reads 6-7% "free" and the decode phase was
 * refused. Here the figure is what an allocation could actually get:
 *   darwin: `vm_stat` free + inactive + speculative pages (purgeable pages sit inside active/inactive, so they are not added again);
 *   linux:  `MemAvailable` from /proc/meminfo;
 *   other:  `os.freemem()` (the platform's own definition of free).
 * A measurement that failed is `null`, never `0` (D393): the caller decides
 * what a missing figure means and says so.
 */
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import os from 'node:os'

const VM_STAT_TIMEOUT_MS = 2000
/** A cached figure older than this is re-measured in the background. */
const PROBE_MAX_AGE_MS = 1000

const PAGE_SIZE_RE = /page size of (\d+) bytes/

function readPages(output: string, label: string): number | null {
  const match = output.match(new RegExp(`^${label}:\\s+(\\d+)\\.?\\s*$`, 'm'))
  return match ? parseInt(match[1]!, 10) : null
}

/** Bytes an allocation could get on macOS, from `vm_stat`; null when unreadable. */
export function parseVmStatAvailableBytes(output: string): number | null {
  const pageSize = parseInt(output.match(PAGE_SIZE_RE)?.[1] ?? '', 10)
  if (!Number.isFinite(pageSize) || pageSize <= 0) return null
  const free = readPages(output, 'Pages free')
  const inactive = readPages(output, 'Pages inactive')
  const speculative = readPages(output, 'Pages speculative')
  // Purgeable pages are already counted inside active/inactive: adding them would count them twice.
  if (free === null || inactive === null || speculative === null) return null
  return (free + inactive + speculative) * pageSize
}

/** `MemAvailable` of /proc/meminfo, in bytes; null when absent. */
export function parseMeminfoAvailableBytes(text: string): number | null {
  const match = text.match(/^MemAvailable:\s+(\d+)\s*kB\s*$/m)
  return match ? parseInt(match[1]!, 10) * 1024 : null
}

export interface AvailableMemoryDeps {
  readonly platform: NodeJS.Platform
  readonly totalBytes: number
  readonly freeBytes: () => number
  readonly vmStat: () => Promise<string>
  readonly meminfo: () => Promise<string>
}

function runVmStat(): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('vm_stat', [], { timeout: VM_STAT_TIMEOUT_MS }, (error, stdout) =>
      error ? reject(error) : resolve(stdout),
    )
  })
}

const REAL_DEPS: AvailableMemoryDeps = {
  platform: process.platform,
  totalBytes: os.totalmem(),
  freeBytes: () => os.freemem(),
  vmStat: runVmStat,
  meminfo: () => readFile('/proc/meminfo', 'utf8'),
}

/** Available RAM as a percentage of the total; null when it could not be measured. */
export async function measureAvailableRamPct(
  deps: AvailableMemoryDeps = REAL_DEPS,
): Promise<number | null> {
  if (deps.totalBytes <= 0) return null
  let bytes: number | null
  try {
    if (deps.platform === 'darwin') bytes = parseVmStatAvailableBytes(await deps.vmStat())
    else if (deps.platform === 'linux') bytes = parseMeminfoAvailableBytes(await deps.meminfo())
    else bytes = deps.freeBytes()
  } catch {
    return null
  }
  if (bytes === null) return null
  const pct = Math.round((Math.min(bytes, deps.totalBytes) / deps.totalBytes) * 1000) / 10
  return pct
}

export interface RamProbe {
  /** Measure now (awaited once before a run so the first judgement has a figure). */
  readonly warm: () => Promise<void>
  /** The last figure; refreshes in the background when stale. null = unmeasured. */
  readonly freePct: () => number | null
}

export function createRamProbe(
  measure: () => Promise<number | null> = () => measureAvailableRamPct(),
  now: () => number = Date.now,
): RamProbe {
  let last: number | null = null
  let at = Number.NEGATIVE_INFINITY
  let inFlight: Promise<void> | null = null
  const refresh = (): Promise<void> => {
    inFlight ??= measure()
      .then((pct) => {
        last = pct
        at = now()
      })
      .catch(() => {
        last = null
        at = now()
      })
      .finally(() => {
        inFlight = null
      })
    return inFlight
  }
  return {
    warm: refresh,
    freePct: () => {
      if (now() - at > PROBE_MAX_AGE_MS) void refresh()
      return last
    },
  }
}

export interface RamLimitVerdict {
  readonly fail: boolean
  /** Why it failed, or why it could not judge; null when it passed. */
  readonly reason: string | null
}

/**
 * The free-RAM limit. An unmeasured figure does NOT fail the step: a refusal
 * we cannot back with a number would abort a run for a probe fault, so the
 * limit is skipped and the reason is returned for the caller to log.
 */
export function judgeRamFree(freePct: number | null, minPct: number): RamLimitVerdict {
  if (freePct === null) {
    return {
      fail: false,
      reason: 'available RAM could not be measured; the free-RAM limit was not applied',
    }
  }
  if (freePct < minPct)
    return {
      fail: true,
      reason: `ram free ${Math.round(freePct)}% < ${minPct}%`,
    }
  return { fail: false, reason: null }
}
