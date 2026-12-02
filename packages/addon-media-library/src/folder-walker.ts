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
  /** False when the ROOT itself could not be listed: nothing may be pruned from this walk (D49). */
  readonly complete: boolean
}

export type FolderWalker = (root: string) => Promise<WalkResult>

const MAX_DEPTH = 12

export const walkFolder: FolderWalker = async (root) => {
  const files: WalkedFile[] = []
  try {
    if (!(await stat(root)).isDirectory()) return { files, complete: false }
  } catch {
    return { files, complete: false }
  }
  const visit = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH) return
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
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
  return { files, complete: true }
}
