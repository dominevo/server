import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ARTIFACT_ID_PATTERN } from '@dominevo/types'

function isMissing(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT'
}

/**
 * The bytes of the artifacts: one file per id under `<dir>/<id>`, written atomically (a temp file
 * renamed into place). The id is checked against {@link ARTIFACT_ID_PATTERN} BEFORE it is joined
 * to a path, so nothing a request names ever reaches the filesystem unless it is an id this
 * store could have minted.
 */
export class ArtifactFiles {
  constructor(private readonly dir: string) {}

  async put(id: string, bytes: Uint8Array): Promise<void> {
    const path = this.pathOf(id)
    if (path === null) throw new Error(`artifact store: ${id} is not an artifact id`)
    await mkdir(this.dir, { recursive: true })
    const staging = `${path}.${process.pid}.${Date.now()}.tmp`
    await writeFile(staging, bytes)
    await rename(staging, path)
  }

  /** The bytes, or null for an unknown or malformed id. */
  async get(id: string): Promise<Buffer | null> {
    const path = this.pathOf(id)
    if (path === null) return null
    try {
      return await readFile(path)
    } catch (err: unknown) {
      if (isMissing(err)) return null
      throw err
    }
  }

  /** Remove one body. A malformed or absent id is a no-op. */
  async remove(id: string): Promise<void> {
    const path = this.pathOf(id)
    if (path === null) return
    await rm(path, { force: true })
  }

  /** Every id with bytes on disk (temp files and strangers are not ids). */
  async list(): Promise<readonly string[]> {
    try {
      return (await readdir(this.dir)).filter((name) => ARTIFACT_ID_PATTERN.test(name))
    } catch (err: unknown) {
      if (isMissing(err)) return []
      throw err
    }
  }

  private pathOf(id: string): string | null {
    return ARTIFACT_ID_PATTERN.test(id) ? join(this.dir, id) : null
  }
}
