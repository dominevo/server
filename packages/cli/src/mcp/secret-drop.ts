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
import { constants, lstatSync, readdirSync, unlinkSync } from 'node:fs'
import { chmod, lstat, mkdir, open, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * An integration instance, written through `integrationInstances.updateInstance` (the door the admin UI's
 * instance editor uses; its records door keeps a secret field in the keychain).
 */
export interface InstanceSecretTarget {
  readonly kind: 'instance'
  readonly addonId: string
  readonly instanceId: string
}

/**
 * A device that does not exist yet (planning#1206, D1179): bound to the provider, the device type and the
 * form field, not to a device, so one pasted password serves a whole confirmed batch. It is read by
 * `configure_camera_adopt` / `configure_camera_probe`, never applied by itself.
 */
export interface DeviceCreationSecretTarget {
  readonly kind: 'device-creation'
  readonly addonId: string
  readonly deviceType: string
}

/**
 * What the secret belongs to. A secret of an EXISTING device is not offered: `deviceManager.updateConfig`
 * is not the admin UI's device door (D787).
 */
export type SecretTarget = InstanceSecretTarget | DeviceCreationSecretTarget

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

/** A label the hub supplied, as one header line: control characters and line breaks become spaces. */
export function headerText(label: string): string {
  let out = ''
  for (const ch of label) {
    const code = ch.codePointAt(0) ?? 0
    const control =
      code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029
    out += control ? ' ' : ch
  }
  return out
}

export function dropTemplate(
  drop: Pick<SecretDrop, 'hub' | 'entryLabel' | 'field' | 'fieldLabel'>,
  ttlMs: number,
): string {
  return [
    '# Dominevo secret drop',
    `# Hub:   ${headerText(drop.hub)}`,
    `# Entry: ${headerText(drop.entryLabel)}`,
    `# Field: ${headerText(drop.fieldLabel)} (${headerText(drop.field)})`,
    '# The assistant never sees what you paste: the MCP reads this file and sends the value to the hub.',
    `# The file is deleted once applied, after ${Math.round(ttlMs / 60000)} minutes, or when the MCP exits (best effort).`,
    DROP_MARKER,
    '',
  ].join('\n')
}

/** The value below the marker. Pure: the unchanged template is `empty`, a missing marker is `unreadable`. */
export function parseDrop(content: string, multiline: boolean): DropRead {
  const lines = content.split('\n').map((line) => line.replace(/\r$/, ''))
  const at = lines.indexOf(DROP_MARKER)
  if (at < 0)
    return {
      state: 'unreadable',
      reason: 'the marker line was removed from the file',
    }
  const value = lines
    .slice(at + 1)
    .join('\n')
    .replace(/\n+$/, '')
  if (value.trim() === '') return { state: 'empty' }
  if (!multiline && value.includes('\n')) {
    return {
      state: 'unreadable',
      reason: 'this field takes a single line; the file holds several',
    }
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
      const child = spawn(plan.cmd, plan.args, {
        detached: true,
        stdio: 'ignore',
      })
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
  if (platform === 'win32') return { cmd: 'explorer.exe', args: [path] }
  const desktop = (env['DISPLAY'] ?? '') !== '' || (env['WAYLAND_DISPLAY'] ?? '') !== ''
  return desktop ? { cmd: 'xdg-open', args: [path] } : null
}

const stores = new Set<SecretDropStore>()
let exitHooked = false

/** The slice of `process` the cleanup hooks need; a spec passes a fake. */
export interface CleanupProcess {
  once(event: string, listener: () => void): unknown
  listenerCount(event: string): number
  kill(pid: number, signal: NodeJS.Signals): unknown
  readonly pid: number
}

const CLEANUP_SIGNALS: readonly NodeJS.Signals[] = ['SIGINT', 'SIGTERM']

/**
 * Remove every live drop on exit and on SIGINT / SIGTERM. A signal handler replaces the default
 * termination, so once the files are gone the signal is raised again when nobody else handles it.
 */
export function hookProcessCleanup(proc: CleanupProcess = process): void {
  proc.once('exit', () => {
    for (const store of stores) store.removeAllSync()
  })
  for (const signal of CLEANUP_SIGNALS) {
    proc.once(signal, () => {
      for (const store of stores) store.removeAllSync()
      if (proc.listenerCount(signal) === 0) proc.kill(proc.pid, signal)
    })
  }
}

function hookExit(): void {
  if (exitHooked) return
  exitHooked = true
  hookProcessCleanup()
}

/** The drop directory could not be used safely; the message is for the user and carries no value. */
export class DropDirectoryError extends Error {}

const POSIX = process.platform !== 'win32'
/** `O_NOFOLLOW` does not exist on Windows; there a link is not followed by an open without a flag either. */
const NOFOLLOW = constants.O_NOFOLLOW ?? 0

/**
 * Crash leftovers: a drop outlives its process only when the process was killed without a handler.
 * Everything in the drop directory is removed at store creation (a second MCP process running at the
 * same moment loses its open drops and reads `unreadable` - the safe failure). Never through a link.
 */
function sweepSync(dir: string): void {
  try {
    if (!lstatSync(dir).isDirectory()) return
    for (const name of readdirSync(dir)) {
      try {
        unlinkSync(join(dir, name))
      } catch {
        // already gone, or not ours to remove
      }
    }
  } catch {
    // no directory yet
  }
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
    sweepSync(this.dir)
    stores.add(this)
    hookExit()
  }

  async create(input: Omit<SecretDrop, 'id' | 'path' | 'expiresAt'>): Promise<SecretDrop> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    // A link in place of the directory would send the chmod and every file somewhere else.
    const dirInfo = await lstat(this.dir)
    if (dirInfo.isSymbolicLink() || !dirInfo.isDirectory()) {
      throw new DropDirectoryError('the secret-drop directory is a link or not a directory')
    }
    if (POSIX && dirInfo.uid !== process.getuid?.()) {
      throw new DropDirectoryError('the secret-drop directory belongs to another user')
    }
    await chmod(this.dir, 0o700)
    const id = randomBytes(12).toString('hex')
    const drop: SecretDrop = {
      ...input,
      id,
      path: join(this.dir, `${id}.txt`),
      expiresAt: this.now() + this.ttlMs,
    }
    await writeFile(drop.path, dropTemplate(drop, this.ttlMs), {
      flag: 'wx',
      mode: 0o600,
    })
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

  /**
   * Read the file through ONE descriptor opened without following a link, then judge what it is: a regular
   * file, ours, closed to group and others (POSIX; on Windows the mode bits mean nothing and the profile
   * ACL is the protection), and small.
   */
  async read(drop: SecretDrop): Promise<DropRead> {
    try {
      const handle = await open(drop.path, constants.O_RDONLY | NOFOLLOW)
      try {
        const info = await handle.stat()
        if (!info.isFile())
          return {
            state: 'unreadable',
            reason: 'the drop is not a regular file',
          }
        if (POSIX && info.uid !== process.getuid?.()) {
          return {
            state: 'unreadable',
            reason: 'the file belongs to another user',
          }
        }
        if (POSIX && (info.mode & 0o077) !== 0) {
          return {
            state: 'unreadable',
            reason: 'the file is readable by other users',
          }
        }
        if (info.size > MAX_FILE_BYTES) {
          return {
            state: 'unreadable',
            reason: 'the file is too large to be a secret',
          }
        }
        return parseDrop(await handle.readFile('utf8'), drop.multiline)
      } finally {
        await handle.close()
      }
    } catch {
      return {
        state: 'unreadable',
        reason: 'the file could not be read (deleted, replaced by a link, or permissions changed)',
      }
    }
  }

  /**
   * Overwrite with zeros, delete, forget. Best effort: an SSD, a copy-on-write filesystem or an editor's
   * swap and backup copy can keep what was written. Never throws: a missing file is already gone.
   */
  async discard(id: string): Promise<void> {
    const drop = this.drops.get(id)
    this.drops.delete(id)
    const timer = this.timers.get(id)
    if (timer !== undefined) clearTimeout(timer)
    this.timers.delete(id)
    if (drop === undefined) return
    try {
      const handle = await open(drop.path, constants.O_WRONLY | NOFOLLOW)
      try {
        const info = await handle.stat()
        if (info.isFile()) await handle.write(Buffer.alloc(info.size), 0, info.size, 0)
      } finally {
        await handle.close()
      }
    } catch {
      // already gone, or replaced by a link: the unlink below removes the name only
    }
    try {
      await unlink(drop.path)
    } catch {
      // already gone
    }
  }

  /** Discard several drops: a batch that used them is over. */
  async consume(ids: readonly string[]): Promise<void> {
    for (const id of ids) await this.discard(id)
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
