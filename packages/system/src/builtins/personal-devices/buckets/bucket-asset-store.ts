import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  BUCKET_IMAGE_HASH_PATTERN,
  BUCKET_IMAGE_MAX_BYTES,
  BUCKET_IMAGE_MIME,
  type BucketImage,
} from '@dominevo/types'

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const FILE_SUFFIX = '.png'

/** Why a body is not an image the provider keeps. */
export type ImageRefusal = 'empty' | 'too-large' | 'not-png'

export type ImageCheck =
  | { readonly kind: 'ok'; readonly image: BucketImage }
  | { readonly kind: 'refused'; readonly reason: ImageRefusal }

/** The content address of a PNG body: the first 12 hex characters of its sha256. */
export function imageHashOf(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex').slice(0, 12)
}

/** A real PNG (its eight magic bytes), within the size limit, with its content address. */
export function checkImageBytes(bytes: Uint8Array): ImageCheck {
  if (bytes.length === 0) return { kind: 'refused', reason: 'empty' }
  if (bytes.length > BUCKET_IMAGE_MAX_BYTES) return { kind: 'refused', reason: 'too-large' }
  const head = Buffer.from(bytes.subarray(0, PNG_MAGIC.length))
  if (!head.equals(PNG_MAGIC)) return { kind: 'refused', reason: 'not-png' }
  return { kind: 'ok', image: { hash: imageHashOf(bytes), mime: BUCKET_IMAGE_MIME } }
}

/**
 * The PNG bytes of the bucket and group images, content-addressed: `<dir>/<hash12>.png`. The hash
 * is checked against the 12-hex pattern before it is ever joined to a path. A hash named by a
 * write in flight is `pending`: a sweep never removes it before the row that references it lands.
 */
export class BucketAssetStore {
  private readonly pending = new Map<string, number>()
  private writes = 0

  constructor(private readonly dir: string) {}

  async put(hash: string, bytes: Uint8Array): Promise<void> {
    const path = this.pathOf(hash)
    if (path === null) throw new Error(`bucket asset: ${hash} is not a hash`)
    await mkdir(this.dir, { recursive: true })
    const staging = `${path}.${process.pid}.${Date.now()}.tmp`
    await writeFile(staging, bytes)
    await rename(staging, path)
  }

  /** The bytes, or null for an unknown or malformed hash. */
  async get(hash: string): Promise<Buffer | null> {
    const path = this.pathOf(hash)
    if (path === null) return null
    try {
      return await readFile(path)
    } catch (err: unknown) {
      if (isMissing(err)) return null
      throw err
    }
  }

  async list(): Promise<readonly string[]> {
    let names: string[]
    try {
      names = await readdir(this.dir)
    } catch (err: unknown) {
      if (isMissing(err)) return []
      throw err
    }
    return names
      .filter((name) => name.endsWith(FILE_SUFFIX))
      .map((name) => name.slice(0, -FILE_SUFFIX.length))
      .filter((hash) => BUCKET_IMAGE_HASH_PATTERN.test(hash))
  }

  async remove(hash: string): Promise<void> {
    const path = this.pathOf(hash)
    if (path === null) return
    await rm(path, { force: true })
  }

  /**
   * Run `work` with `hash` protected from a sweep. Every start and end of such a write advances
   * {@link writeGeneration}, so a sweep can tell that a write began or landed while it was reading.
   */
  async whilePending<T>(hash: string, work: () => Promise<T>): Promise<T> {
    this.pending.set(hash, (this.pending.get(hash) ?? 0) + 1)
    this.writes += 1
    try {
      return await work()
    } finally {
      this.writes += 1
      const left = (this.pending.get(hash) ?? 1) - 1
      if (left <= 0) this.pending.delete(hash)
      else this.pending.set(hash, left)
    }
  }

  isPending(hash: string): boolean {
    return this.pending.has(hash)
  }

  /** Advances at every start and end of a write: a sweep that saw it move read a moving target. */
  writeGeneration(): number {
    return this.writes
  }

  private pathOf(hash: string): string | null {
    return BUCKET_IMAGE_HASH_PATTERN.test(hash) ? join(this.dir, `${hash}${FILE_SUFFIX}`) : null
  }
}

function isMissing(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT'
}
