/**
 * Two read-only questions apply asks before it touches anything:
 *
 *  - is the node stopped? The server writes NO pid file or lock (checked in
 *    `server/backend`), so the proof is "no process holds a file of this data
 *    dir open". Never answered by opening the database.
 *  - is the backup real? It exists, is not empty, is readable, and is not
 *    inside the tree the migration is about to rename.
 */
import { execFile } from 'node:child_process'
import { closeSync, existsSync, openSync, readdirSync, readlinkSync, readSync, statSync } from 'node:fs'
import path from 'node:path'

export type HolderProbe =
  | { readonly status: 'free' }
  | { readonly status: 'held'; readonly pids: readonly number[] }
  | { readonly status: 'unknown'; readonly reason: string }

/** Injectable so a spec can say "held" without a real process. */
export interface ProcessProbe {
  holders(root: string, files: readonly string[]): Promise<HolderProbe>
}

function underRoot(target: string, root: string): boolean {
  return target === root || target.startsWith(root.endsWith(path.sep) ? root : root + path.sep)
}

function procHolders(root: string, files: ReadonlySet<string>): HolderProbe {
  const pids: number[] = []
  let unreadable = 0
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue
    const pid = Number(entry)
    if (pid === process.pid) continue
    let fds: string[]
    try {
      fds = readdirSync(`/proc/${entry}/fd`)
    } catch {
      unreadable += 1
      continue
    }
    for (const fd of fds) {
      let target: string
      try {
        target = readlinkSync(`/proc/${entry}/fd/${fd}`)
      } catch {
        continue
      }
      if (files.has(target) || underRoot(target, root)) {
        pids.push(pid)
        break
      }
    }
  }
  if (pids.length > 0) return { status: 'held', pids }
  if (unreadable > 0 && process.getuid?.() !== 0) {
    return {
      status: 'unknown',
      reason: `${unreadable} processes could not be inspected; run the MCP as root or as the data directory's owner`,
    }
  }
  return { status: 'free' }
}

function lsof(args: readonly string[]): Promise<HolderProbe> {
  return new Promise((resolve) => {
    execFile('lsof', ['-t', ...args], { timeout: 20_000 }, (error, stdout) => {
      const pids = stdout
        .split('\n')
        .map((line) => Number(line.trim()))
        .filter((n) => Number.isInteger(n) && n > 0 && n !== process.pid)
      if (pids.length > 0) return resolve({ status: 'held', pids })
      if (error === null) return resolve({ status: 'free' })
      // lsof exits 1 with no output when nothing matched; anything else is not an answer.
      const code: unknown = Reflect.get(error, 'code')
      if (code === 1) return resolve({ status: 'free' })
      return resolve({ status: 'unknown', reason: `lsof is not usable here (${String(code)})` })
    })
  })
}

export const realProcessProbe: ProcessProbe = {
  async holders(root, files) {
    if (existsSync('/proc/self/fd')) return procHolders(root, new Set(files))
    const existing = files.filter((file) => existsSync(file))
    const byFile = existing.length > 0 ? await lsof(['--', ...existing]) : { status: 'free' as const }
    if (byFile.status !== 'free') return byFile
    return lsof(['+d', root])
  },
}

// ── backup ─────────────────────────────────────────────────────────────────

export type BackupVerdict =
  | { readonly ok: true; readonly kind: 'directory' | 'archive' | 'sqlite-file'; readonly bytes: number }
  | { readonly ok: false; readonly reason: string }

const SQLITE_MAGIC = 'SQLite format 3\u0000'
const MAX_BACKUP_ENTRIES = 50_000

function directoryBytes(dir: string): { files: number; bytes: number } {
  let files = 0
  let bytes = 0
  const stack = [dir]
  while (stack.length > 0 && files < MAX_BACKUP_ENTRIES) {
    const current = stack.pop()
    if (current === undefined) break
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (entry.isFile()) {
        files += 1
        bytes += statSync(full).size
      }
    }
  }
  return { files, bytes }
}

function firstBytes(file: string, n: number): string {
  const fd = openSync(file, 'r')
  try {
    const buf = Buffer.alloc(n)
    const read = readSync(fd, buf, 0, n, 0)
    return buf.subarray(0, read).toString('latin1')
  } finally {
    closeSync(fd)
  }
}

function tarListing(file: string): Promise<boolean> {
  return new Promise((resolve) => {
    execFile('tar', ['-tf', file], { timeout: 120_000, maxBuffer: 256 * 1024 * 1024 }, (error, out) => {
      resolve(error === null && out.length > 0)
    })
  })
}

/** Exists, non-empty, readable (a directory with files, a tar archive that lists, or a SQLite file), outside `root`. */
export async function verifyBackup(backupPath: string, root: string): Promise<BackupVerdict> {
  const resolved = path.resolve(backupPath)
  if (underRoot(resolved, path.resolve(root))) {
    return { ok: false, reason: 'the backup is inside the directory being migrated; copy it elsewhere' }
  }
  let stat
  try {
    stat = statSync(resolved)
  } catch {
    return { ok: false, reason: 'the backup path does not exist' }
  }
  try {
    if (stat.isDirectory()) {
      const { files, bytes } = directoryBytes(resolved)
      if (files === 0 || bytes === 0) return { ok: false, reason: 'the backup directory is empty' }
      return { ok: true, kind: 'directory', bytes }
    }
    if (!stat.isFile() || stat.size === 0) return { ok: false, reason: 'the backup file is empty' }
    if (firstBytes(resolved, 16) === SQLITE_MAGIC) {
      return { ok: true, kind: 'sqlite-file', bytes: stat.size }
    }
    if (await tarListing(resolved)) return { ok: true, kind: 'archive', bytes: stat.size }
    return { ok: false, reason: 'the backup file is not a readable archive (tar -tf failed)' }
  } catch (error) {
    return {
      ok: false,
      reason: `the backup could not be read: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
}
