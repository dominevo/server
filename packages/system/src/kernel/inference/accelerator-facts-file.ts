/**
 * The accelerator facts file (D930): what the inference pool and the boot probe
 * published for THIS node, under the system temp dir. A kernel seam, so the
 * node-default resolver and `platform-probe.getHardware` read one list (D1137).
 *
 * A missing file and an unreadable one are `null` — not an empty list.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { AcceleratorCompute, HardwareInfo } from '@dominevo/types'
import { mergeAcceleratorFacts, parseAcceleratorFactsJson } from '@dominevo/types/node'

/** Same name `accelerator_facts.FACTS_FILENAME` writes under the system temp dir. */
export const ACCELERATOR_FACTS_FILENAME = 'dominevo-accelerator-facts.json'

export function publishedAcceleratorFactsPath(): string {
  return path.join(os.tmpdir(), ACCELERATOR_FACTS_FILENAME)
}

function jsonValue(text: string): unknown {
  // JSON.parse is typed any. The assignment is the boundary; callers narrow.
  const value: unknown = JSON.parse(text)
  return value
}

/** `null` when the file is absent, unreadable, or not a facts payload. */
export function readPublishedAcceleratorFacts(
  filePath: string,
): readonly AcceleratorCompute[] | null {
  let text: string
  try {
    text = fs.readFileSync(filePath, 'utf8')
  } catch {
    return null
  }
  try {
    return parseAcceleratorFactsJson(jsonValue(text))
  } catch {
    return null
  }
}

/**
 * Merge `facts` into the published file by `deviceKey` (the rule
 * `publish_accelerator_facts` applies), atomically. Never throws: a node whose
 * temp dir is read-only keeps the in-memory answer.
 */
export function publishAcceleratorFacts(
  filePath: string,
  facts: readonly AcceleratorCompute[],
): boolean {
  const merged = mergeAcceleratorFacts(readPublishedAcceleratorFacts(filePath) ?? [], facts) ?? []
  const tmp = `${filePath}.tmp-${process.pid}`
  try {
    fs.writeFileSync(tmp, JSON.stringify({ accelerators: merged }), 'utf8')
    fs.renameSync(tmp, filePath)
    return true
  } catch {
    return false
  }
}

/** When this process started, in epoch ms. */
export function processStartMs(): number {
  return Date.now() - process.uptime() * 1000
}

/**
 * The boot probe's own fresh truth for THIS boot: REPLACE the file, so a row from
 * a previous boot (an adapter on removed hardware) never survives a restart.
 * Pools that publish later merge into it by `deviceKey` (`publishAcceleratorFacts`).
 *
 * Race: a pool may publish BEFORE the boot probe finishes (the readiness wait
 * timed out). A file written after this process started holds current-boot rows
 * only, so it is merged into, never replaced.
 */
export function replaceAcceleratorFacts(
  filePath: string,
  facts: readonly AcceleratorCompute[],
  startMs: number = processStartMs(),
): boolean {
  let writtenThisBoot = false
  try {
    writtenThisBoot = fs.statSync(filePath).mtimeMs >= startMs
  } catch {
    writtenThisBoot = false
  }
  if (writtenThisBoot) return publishAcceleratorFacts(filePath, facts)
  const merged = mergeAcceleratorFacts([], facts) ?? []
  const tmp = `${filePath}.tmp-${process.pid}`
  try {
    fs.writeFileSync(tmp, JSON.stringify({ accelerators: merged }), 'utf8')
    fs.renameSync(tmp, filePath)
    return true
  } catch {
    return false
  }
}

/**
 * The cached boot-probe hardware with the published facts overlaid, MERGED by
 * `deviceKey`: a pool that published one runtime's facts first never drops the
 * adapter the boot probe found, and the reverse. No file ⇒ the hardware as is.
 */
export function overlayPublishedFacts(
  hardware: HardwareInfo,
  published: readonly AcceleratorCompute[] | null,
): HardwareInfo {
  if (published === null) return hardware
  const accelerators = mergeAcceleratorFacts(hardware.accelerators, published)
  return accelerators === undefined ? hardware : { ...hardware, accelerators }
}
