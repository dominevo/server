/**
 * The stamp beside a materialised build: which SOURCE and which COMPILER made
 * `dist/block.js`. It lets a node boot without recompiling every block (a
 * bundle costs about half a second; a node carries dozens) and lets a launch
 * whose compile fails run the last good build of the SAME source.
 *
 * Written AFTER the output (and removed BEFORE it is rewritten), so a stamp on
 * disk always describes a complete `block.js`. A build with no stamp — one a
 * previous release wrote — is unknown, and is always recompiled.
 */
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'

export const BUILD_STAMP_FILE = 'block.stamp.json'

export interface BuildStamp {
  /** sha256 of the source the build came from. */
  readonly source: string
  /** `blockCompilerStamp()` at the time: the compiler revision and the types version it inlined. */
  readonly compiler: string
}

export interface BlockSourceInput {
  readonly code: string
  readonly files?: Readonly<Record<string, string>> | undefined
  readonly entry?: string | undefined
}

export function blockSourceHash(input: BlockSourceInput): string {
  const files = Object.entries(input.files ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return createHash('sha256')
    .update(JSON.stringify({ code: input.code, files, entry: input.entry ?? null }))
    .digest('hex')
}

export function buildStampPath(addonDir: string): string {
  return path.join(addonDir, 'dist', BUILD_STAMP_FILE)
}

/** The stamp on disk, or null when there is none or it does not parse. Never throws. */
export async function readBuildStamp(addonDir: string): Promise<BuildStamp | null> {
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(buildStampPath(addonDir), 'utf-8'))
    if (typeof parsed !== 'object' || parsed === null) return null
    const source: unknown = Reflect.get(parsed, 'source')
    const compiler: unknown = Reflect.get(parsed, 'compiler')
    return typeof source === 'string' && typeof compiler === 'string' ? { source, compiler } : null
  } catch {
    return null
  }
}

export async function writeBuildStamp(addonDir: string, stamp: BuildStamp): Promise<void> {
  await fs.writeFile(buildStampPath(addonDir), JSON.stringify(stamp), 'utf-8')
}

export async function removeBuildStamp(addonDir: string): Promise<void> {
  await fs.rm(buildStampPath(addonDir), { force: true })
}

/** The materialised bundle, or null when it is not on disk. */
export async function readBuiltJs(addonDir: string): Promise<string | null> {
  try {
    const js = await fs.readFile(path.join(addonDir, 'dist', 'block.js'), 'utf-8')
    return js.trim().length > 0 ? js : null
  } catch {
    return null
  }
}
