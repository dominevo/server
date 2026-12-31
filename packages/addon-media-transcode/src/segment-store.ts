import { type FileHandle, mkdir, open, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { parseResource, segmentFile } from './playlist.js'

/** A stretch of subtitle text while it is read out of the film. */
const SUBTITLE_SCRATCH = /^c\d+-\d+\.(ass|srt)$/

/**
 * Whether a name is one a stream writes in its folder: a segment, whole or being written, or
 * subtitle text on its way.
 */
export const isStreamFile = (name: string): boolean =>
  parseResource(name.replace(/\.part$/, ''))?.kind === 'segment' || SUBTITLE_SCRATCH.test(name)

/**
 * The files of one stream. A segment has its name only once it is whole: it is written under
 * another one and renamed, so whoever finds it can read it to the end.
 */
export class SegmentStore {
  private readonly ready = new Map<number, number>()
  private open: { readonly index: number; readonly file: FileHandle; bytes: number } | null = null

  constructor(readonly dir: string) {}

  /** Bytes on the disk now, the unfinished segment included. */
  get bytes(): number {
    return [...this.ready.values()].reduce((a, b) => a + b, this.open?.bytes ?? 0)
  }

  has(index: number): boolean {
    return this.ready.has(index)
  }

  pathOf(index: number): string {
    return join(this.dir, segmentFile(index))
  }

  async begin(index: number): Promise<void> {
    await this.abandon()
    await mkdir(this.dir, { recursive: true })
    this.open = { index, file: await open(this.partOf(index), 'w'), bytes: 0 }
  }

  async append(bytes: Uint8Array): Promise<void> {
    const { open: current } = this
    if (current === null) throw new Error('no segment is open')
    let at = 0
    while (at < bytes.length) at += (await current.file.write(bytes, at)).bytesWritten
    current.bytes += bytes.length
  }

  async complete(): Promise<void> {
    const { open: current } = this
    if (current === null) return
    this.open = null
    await current.file.close()
    await rename(this.partOf(current.index), this.pathOf(current.index))
    this.ready.set(current.index, current.bytes)
  }

  /** Forget the segment being written: its run ended before it was whole. */
  async abandon(): Promise<void> {
    const { open: current } = this
    if (current === null) return
    this.open = null
    await current.file.close()
    await rm(this.partOf(current.index), { force: true })
  }

  /** Delete every finished segment that `keep` does not want. */
  async prune(keep: (index: number) => boolean): Promise<void> {
    const gone = [...this.ready.keys()].filter((index) => !keep(index))
    for (const index of gone) this.ready.delete(index)
    await Promise.all(gone.map((index) => rm(this.pathOf(index), { force: true })))
  }

  /** Delete the whole folder. */
  async destroy(): Promise<void> {
    try {
      await this.abandon()
    } finally {
      this.ready.clear()
      await rm(this.dir, { recursive: true, force: true })
    }
  }

  private partOf(index: number): string {
    return `${this.pathOf(index)}.part`
  }
}
