import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'

export const VIDEO_EXTENSIONS: ReadonlySet<string> = new Set([
  '.mkv',
  '.mp4',
  '.m4v',
  '.avi',
  '.mov',
  '.ts',
  '.webm',
])

export interface WalkedFile {
  readonly path: string
}

export interface WalkResult {
  readonly files: readonly WalkedFile[]
  /** False when any directory of the walk could not be listed: nothing may be pruned from it (D49). */
  readonly complete: boolean
  /** Every directory the walk could not read, with the error code, for the scanner to log (D391). */
  readonly unreadable: readonly UnreadableDir[]
}

export interface UnreadableDir {
  readonly dir: string
  readonly reason: string
}

export type FolderWalker = (root: string) => Promise<WalkResult>

const MAX_DEPTH = 12

function errorCode(error: unknown): string {
  if (error instanceof Error && 'code' in error && typeof error.code === 'string') return error.code
  return error instanceof Error ? error.message : String(error)
}

export const walkFolder: FolderWalker = async (root) => {
  const files: WalkedFile[] = []
  const unreadable: UnreadableDir[] = []
  try {
    if (!(await stat(root)).isDirectory()) {
      return {
        files,
        complete: false,
        unreadable: [{ dir: root, reason: 'not-a-directory' }],
      }
    }
  } catch (error) {
    return {
      files,
      complete: false,
      unreadable: [{ dir: root, reason: errorCode(error) }],
    }
  }
  const visit = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH) {
      unreadable.push({ dir, reason: 'too-deep' })
      return
    }
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch (error) {
      unreadable.push({ dir, reason: errorCode(error) })
      return
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) await visit(full, depth + 1)
      else if (
        entry.isFile() &&
        VIDEO_EXTENSIONS.has(entry.name.slice(entry.name.lastIndexOf('.')).toLowerCase())
      ) {
        files.push({ path: full })
      }
    }
  }
  await visit(root, 0)
  return { files, complete: unreadable.length === 0, unreadable }
}
