/**
 * The local file a user pastes a secret into (D1143). The MCP never takes a secret as a tool argument
 * and never prints one: it creates a 0600 file in a per-user 0700 directory, the user pastes the value
 * and saves, and the apply step reads the file and writes the value to the hub itself.
 *
 * What a drop is BOUND to (hub, entry, field) lives only in this process's memory, never in the file,
 * so editing the file cannot retarget it. A drop is single-use, expires, and is shredded on apply, on
 * expiry and on exit.
 */
import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { unlinkSync } from 'node:fs'
import { chmod, mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** What the secret belongs to: the same two doors the admin UI writes through. */
export type SecretTarget =
  | { readonly kind: 'instance'; readonly addonId: string; readonly instanceId: string }
  | { readonly kind: 'device'; readonly deviceId: number }

export interface SecretDrop {
  readonly id: string
  /** The hub the drop was requested against; an apply on another hub is refused. */
  readonly hub: string
  readonly target: SecretTarget
  readonly field: string
  readonly fieldLabel: string
  readonly entryLabel: string
  /** Only a field whose schema is multi-line (a key, JSON) may hold more than one line. */
  readonly multiline: boolean
  readonly path: string
  readonly expiresAt: number
}

/** What the file holds, said without the value. */
export type DropRead =
  | { readonly state: 'filled'; readonly value: string }
  | { readonly state: 'empty' }
  | { readonly state: 'unreadable'; readonly reason: string }

export interface SecretDropOptions {
  /** Where drops are written; absent means `~/.dominevo/secret-drop`. */
  readonly dir?: string
  /** Opens a file in the default editor; false when nothing could be opened. Absent means the OS opener. */
  readonly open?: (path: string) => Promise<boolean>
  readonly now?: () => number
  readonly ttlMs?: number
}

export const DEFAULT_TTL_MS = 10 * 60 * 1000
/** Larger than any key or token; a bigger file is not a pasted secret. */
const MAX_FILE_BYTES = 64 * 1024

/** The line after which the value starts: a value may begin with `#`, so the header ends at a marker. */
export const DROP_MARKER = '# ===== PASTE THE VALUE BELOW THIS LINE, THEN SAVE THE FILE ====='

export function dropTemplate(
  drop: Pick<SecretDrop, 'hub' | 'entryLabel' | 'field' | 'fieldLabel'>,
  ttlMs: number,
): string {
  return [
    '# Dominevo secret drop',
    `# Hub:   ${drop.hub}`,
    `# Entry: ${drop.entryLabel}`,
    `# Field: ${drop.fieldLabel} (${drop.field})`,
    '# The assistant never sees what you paste: the MCP reads this file and sends the value to the hub.',
    `# The file is deleted once applied, after ${Math.round(ttlMs / 60000)} minutes, or when the MCP exits.`,
    DROP_MARKER,
    '',
  ].join('\n')
}

/** The value below the marker. Pure: the unchanged template is `empty`, a missing marker is `unreadable`. */
export function parseDrop(content: string, multiline: boolean): DropRead {
  const lines = content.split('\n').map((line) => line.replace(/\r$/, ''))
  const at = lines.indexOf(DROP_MARKER)
  if (at < 0) return { state: 'unreadable', reason: 'the marker line was removed from the file' }
  const value = lines
    .slice(at + 1)
    .join('\n')
    .replace(/\n+$/, '')
  if (value.trim() === '') return { state: 'empty' }
  if (!multiline && value.includes('\n')) {
    return { state: 'unreadable', reason: 'this field takes a single line; the file holds several' }
  }
  return { state: 'filled', value }
}

/** Default editor launch per OS. No desktop session on Linux means nothing is opened. */
export async function openInEditor(
  path: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): Promise<boolean> {
  const plan = openerFor(path, platform, env)
  if (plan === null) return false
  return new Promise((resolve) => {
    try {
      const child = spawn(plan.cmd, plan.args, { detached: true, stdio: 'ignore' })
      child.once('error', () => resolve(false))
      child.once('spawn', () => {
        child.unref()
        resolve(true)
      })
    } catch {
      resolve(false)
    }
  })
}

export function openerFor(
  path: string,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
): { readonly cmd: string; readonly args: readonly string[] } | null {
  if (platform === 'darwin') return { cmd: 'open', args: ['-t', path] }
  if (platform === 'win32') return { cmd: 'cmd', args: ['/c', 'start', '""', path] }
  const desktop = (env['DISPLAY'] ?? '') !== '' || (env['WAYLAND_DISPLAY'] ?? '') !== ''
  return desktop ? { cmd: 'xdg-open', args: [path] } : null
}

const stores = new Set<SecretDropStore>()
let exitHooked = false

function hookExit(): void {
  if (exitHooked) return
  exitHooked = true
  process.once('exit', () => {
    for (const store of stores) store.removeAllSync()
  })
}

export class SecretDropStore {
  private readonly drops = new Map<string, SecretDrop>()
  private readonly timers = new Map<string, NodeJS.Timeout>()
  private readonly dir: string
  private readonly now: () => number
  readonly ttlMs: number
  readonly open: (path: string) => Promise<boolean>

  constructor(options: SecretDropOptions = {}) {
    this.dir = options.dir ?? join(homedir(), '.dominevo', 'secret-drop')
    this.now = options.now ?? Date.now
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS
    this.open = options.open ?? ((path) => openInEditor(path))
    stores.add(this)
    hookExit()
  }

  async create(input: Omit<SecretDrop, 'id' | 'path' | 'expiresAt'>): Promise<SecretDrop> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    await chmod(this.dir, 0o700)
    const id = randomBytes(12).toString('hex')
    const drop: SecretDrop = {
      ...input,
      id,
      path: join(this.dir, id),
      expiresAt: this.now() + this.ttlMs,
    }
    await writeFile(drop.path, dropTemplate(drop, this.ttlMs), { flag: 'wx', mode: 0o600 })
    this.drops.set(id, drop)
    const timer = setTimeout(() => void this.discard(id), this.ttlMs)
    timer.unref()
    this.timers.set(id, timer)
    return drop
  }

  /** A live drop; an expired one is shredded on the way and reads as absent. */
  async get(id: string): Promise<SecretDrop | undefined> {
    const drop = this.drops.get(id)
    if (drop === undefined) return undefined
    if (this.now() >= drop.expiresAt) {
      await this.discard(id)
      return undefined
    }
    return drop
  }

  async read(drop: SecretDrop): Promise<DropRead> {
    try {
      const info = await stat(drop.path)
      if (info.size > MAX_FILE_BYTES)
        return { state: 'unreadable', reason: 'the file is too large to be a secret' }
      return parseDrop(await readFile(drop.path, 'utf8'), drop.multiline)
    } catch {
      return {
        state: 'unreadable',
        reason: 'the file could not be read (deleted or permissions changed)',
      }
    }
  }

  /** Overwrite with zeros, delete, forget. Never throws: a missing file is already gone. */
  async discard(id: string): Promise<void> {
    const drop = this.drops.get(id)
    this.drops.delete(id)
    const timer = this.timers.get(id)
    if (timer !== undefined) clearTimeout(timer)
    this.timers.delete(id)
    if (drop === undefined) return
    try {
      const info = await stat(drop.path)
      await writeFile(drop.path, Buffer.alloc(info.size))
    } catch {
      // already gone
    }
    try {
      await unlink(drop.path)
    } catch {
      // already gone
    }
  }

  /** The exit hook: synchronous work only. */
  removeAllSync(): void {
    for (const drop of this.drops.values()) {
      try {
        unlinkSync(drop.path)
      } catch {
        // already gone
      }
    }
    this.drops.clear()
  }
}
