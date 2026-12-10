/** The disk and hash ports of the viewer OTA (`viewer-ota.ts`), on Node's fs. */
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { ViewerOtaFs } from './viewer-ota'

export const nodeViewerOtaFs: ViewerOtaFs = {
  readBytes: (path) => {
    try {
      return new Uint8Array(readFileSync(path))
    } catch {
      return null
    }
  },
  // Written beside the target and renamed, so a reader never sees half a file.
  writeBytes: (path, bytes) => {
    mkdirSync(dirname(path), { recursive: true })
    const part = `${path}.part`
    writeFileSync(part, bytes)
    renameSync(part, path)
  },
  rename: (from, to) => renameSync(from, to),
  remove: (path) => rmSync(path, { recursive: true, force: true }),
  listDirs: (path) => {
    try {
      return readdirSync(path, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
    } catch {
      return []
    }
  },
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}
