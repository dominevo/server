/**
 * The BODIES of `media` artifacts: one file per id at `<root>/<deviceId>/store/<id>`, on the hub's
 * `artifacts` storage class. The root is resolved through the storage capability by the caller
 * (`resolveRoot`), never a data dir and never a hardcoded mount: it differs per node and per
 * deployment shape. Nothing here knows how to guess a root; if the root cannot be resolved the
 * write is REFUSED (`media-unavailable`), it never falls back to another disk.
 *
 * A body is RECEIVED as a stream into a hidden temp file beside its final place, measured and
 * hashed on the way (never held whole), and ADOPTED by a rename once the row that names it is
 * about to be written. The id is checked against the artifact id pattern before it joins a path.
 */
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createWriteStream } from 'node:fs'
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Readable } from 'node:stream'
import {
  ARTIFACT_ID_PATTERN,
  ARTIFACT_VIDEO_MAX_BYTES,
  artifactMaxBytes,
  type ArtifactMime,
  type ArtifactRefusal,
} from '@dominevo/types'
import sharp from 'sharp'
import { decideMime, gifSize, SNIFF_BYTES } from './artifact-sniff.js'

/** The subdirectory of a device's bucket the artifact bodies live in. */
export const ARTIFACT_STORE_DIR = 'store'

function isMissing(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT'
}

/** A body received into a temp file, not yet an artifact. */
export interface ReceivedBody {
  readonly tmpPath: string
  readonly mime: ArtifactMime
  readonly sizeBytes: number
  readonly sha256: string
  readonly width?: number
  readonly height?: number
}

export type ReceiveOutcome =
  | { readonly ok: true; readonly body: ReceivedBody }
  | { readonly ok: false; readonly reason: ArtifactRefusal; readonly detail?: string }

export interface MediaFilesDeps {
  /** The resolved root of the `artifacts` storage location. Throws when it cannot be resolved. */
  readonly resolveRoot: () => Promise<string>
}

export class ArtifactMediaFiles {
  constructor(private readonly deps: MediaFilesDeps) {}

  /** `<root>/<deviceId>/store`, or null when the root cannot be resolved. */
  async dirOf(deviceId: number): Promise<string | null> {
    try {
      return join(await this.deps.resolveRoot(), String(deviceId), ARTIFACT_STORE_DIR)
    } catch {
      return null
    }
  }

  /** The path of one body, or null for a malformed id or an unresolvable root. */
  async pathOf(deviceId: number, id: string): Promise<string | null> {
    if (!ARTIFACT_ID_PATTERN.test(id)) return null
    const dir = await this.dirOf(deviceId)
    return dir === null ? null : join(dir, id)
  }

  /** The size of one body, or null when it is not on disk. Never opens the file. */
  async size(deviceId: number, id: string): Promise<number | null> {
    const path = await this.pathOf(deviceId, id)
    if (path === null) return null
    try {
      const info = await stat(path)
      return info.isFile() ? info.size : null
    } catch (err: unknown) {
      if (isMissing(err)) return null
      throw err
    }
  }

  /**
   * Stream a body into a temp file. The mime is decided from the first bytes (against `declared`
   * when the producer said one), the bound is the mime's, a body over it is cut AS IT ARRIVES and
   * nothing is left behind. A temp file is never an artifact: it is adopted or discarded.
   */
  async receive(
    deviceId: number,
    stream: Readable,
    declared: ArtifactMime | undefined,
  ): Promise<ReceiveOutcome> {
    const dir = await this.dirOf(deviceId)
    if (dir === null) return { ok: false, reason: 'media-unavailable' }
    await mkdir(dir, { recursive: true })
    const tmpPath = join(dir, `.${randomBytes(8).toString('hex')}.tmp`)
    const out = createWriteStream(tmpPath)
    const hash = createHash('sha256')
    let mime: ArtifactMime | null = null
    let limit = ARTIFACT_VIDEO_MAX_BYTES
    let pending: Buffer[] = []
    let pendingBytes = 0
    let size = 0
    let head = Buffer.alloc(0)
    const fail = async (reason: ArtifactRefusal, detail?: string): Promise<ReceiveOutcome> => {
      stream.destroy()
      // The file may still be opening: wait for the close, or the open lands after the rm.
      if (!out.closed) {
        const closed = once(out, 'close')
        out.destroy()
        await closed
      }
      await rm(tmpPath, { force: true })
      return { ok: false, reason, ...(detail !== undefined ? { detail } : {}) }
    }
    const write = async (chunk: Buffer): Promise<void> => {
      hash.update(chunk)
      size += chunk.length
      if (!out.write(chunk)) await once(out, 'drain')
    }
    const decide = (): ArtifactRefusal | null => {
      const decided = decideMime(head, declared)
      if (!decided.ok) return decided.reason
      mime = decided.mime
      limit = artifactMaxBytes(decided.mime)
      return null
    }
    try {
      for await (const raw of stream) {
        const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw))
        if (mime === null) {
          pending.push(chunk)
          pendingBytes += chunk.length
          head = Buffer.concat([head, chunk]).subarray(0, SNIFF_BYTES)
          if (pendingBytes < SNIFF_BYTES) continue
          const refusal = decide()
          if (refusal !== null) return await fail(refusal)
          const flushed = pending
          pending = []
          for (const piece of flushed) await write(piece)
        } else {
          await write(chunk)
        }
        if (size > limit) return await fail('too-large')
      }
      if (mime === null) {
        if (pendingBytes === 0) return await fail('empty')
        const refusal = decide()
        if (refusal !== null) return await fail(refusal)
        for (const piece of pending) await write(piece)
        if (size > limit) return await fail('too-large')
      }
    } catch (err: unknown) {
      return await fail('ticket-refused', err instanceof Error ? err.message : String(err))
    }
    try {
      await new Promise<void>((done, reject) => {
        out.once('error', reject)
        out.end(done)
      })
    } catch (err: unknown) {
      return await fail('ticket-refused', err instanceof Error ? err.message : String(err))
    }
    if (mime === null) return await fail('empty')
    const sized = await this.sizeOf(tmpPath, mime, head)
    if (sized === null) return await fail('not-an-image')
    return {
      ok: true,
      body: {
        tmpPath,
        mime,
        sizeBytes: size,
        sha256: hash.digest('hex'),
        ...(sized.width !== undefined ? { width: sized.width, height: sized.height } : {}),
      },
    }
  }

  /** The pixel size of a still or a GIF; `{}` for a clip; null when a still does not decode. */
  private async sizeOf(
    path: string,
    mime: ArtifactMime,
    head: Buffer,
  ): Promise<{ readonly width?: number; readonly height?: number } | null> {
    if (mime === 'video/mp4' || mime === 'audio/mp4') return {}
    if (mime === 'image/gif') return gifSize(head) ?? null
    try {
      const meta = await sharp(path, { limitInputPixels: 25_000_000 }).metadata()
      return meta.width !== undefined && meta.height !== undefined
        ? { width: meta.width, height: meta.height }
        : null
    } catch {
      return null
    }
  }

  /** Put the received body in its place. */
  async adopt(body: ReceivedBody, deviceId: number, id: string): Promise<void> {
    const path = await this.pathOf(deviceId, id)
    if (path === null) throw new Error(`artifact media: ${id} is not an artifact id`)
    await rename(body.tmpPath, path)
  }

  async discard(body: ReceivedBody): Promise<void> {
    await rm(body.tmpPath, { force: true })
  }

  /** Remove one body. A malformed id, an absent file and an unresolvable root are a no-op. */
  async remove(deviceId: number, id: string): Promise<void> {
    const path = await this.pathOf(deviceId, id)
    if (path !== null) await rm(path, { force: true })
  }

  /** Remove every body of a device (its `store/` directory). Returns how many files it held. */
  async removeDevice(deviceId: number): Promise<number> {
    const dir = await this.dirOf(deviceId)
    if (dir === null) return 0
    const held = await this.idsOf(deviceId)
    await rm(dir, { recursive: true, force: true })
    return held.length
  }

  /** The ids of the bodies on disk for one device. */
  async idsOf(deviceId: number): Promise<readonly string[]> {
    const dir = await this.dirOf(deviceId)
    if (dir === null) return []
    try {
      return (await readdir(dir)).filter((name) => ARTIFACT_ID_PATTERN.test(name))
    } catch (err: unknown) {
      if (isMissing(err)) return []
      throw err
    }
  }
}
