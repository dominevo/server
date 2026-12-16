import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type IScopedLogger, makeInMemoryRecords } from '@dominevo/types'
import sharp from 'sharp'
import { afterEach } from 'vitest'
import { artifactRecordKinds } from '../artifact-records.js'
import { ArtifactService } from '../artifact-service.js'
import { ArtifactFiles } from '../artifact-store.js'

export interface LoggedLine {
  readonly level: string
  readonly message: string
  readonly tags?: Record<string, unknown>
}

/** A logger that keeps what it was told. */
export function recordingLogger(lines: LoggedLine[]): IScopedLogger {
  const make = (): IScopedLogger => {
    const line =
      (level: string) =>
      (message: string, extra?: { tags?: Record<string, unknown> }): void => {
        lines.push({ level, message, ...(extra?.tags !== undefined ? { tags: extra.tags } : {}) })
      }
    const logger: IScopedLogger = {
      debug: line('debug'),
      info: line('info'),
      warn: line('warn'),
      error: line('error'),
      child: () => logger,
      withTags: () => logger,
    }
    return logger
  }
  return make()
}

const dirs: string[] = []
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

export interface World {
  readonly dir: string
  readonly files: ArtifactFiles
  readonly service: ArtifactService
  readonly lines: LoggedLine[]
  clock: number
}

/** A service over a real temp dir and the in-memory records engine, with a clock the spec moves. */
export async function makeWorld(): Promise<World> {
  const dir = await mkdtemp(join(tmpdir(), 'artifacts-spec-'))
  dirs.push(dir)
  const mem = makeInMemoryRecords('artifacts')
  await mem.records.declare(artifactRecordKinds)
  const files = new ArtifactFiles(join(dir, 'bytes'))
  const lines: LoggedLine[] = []
  const world: World = {
    dir,
    files,
    lines,
    clock: 1_000_000,
    service: new ArtifactService({
      files,
      rows: mem.records.kind(artifactRecordKinds.artifacts),
      now: () => world.clock,
      logger: recordingLogger(lines),
    }),
  }
  return world
}

/** A real image of the given format, `width` x `height`, a flat colour. */
export async function imageOf(
  format: 'png' | 'jpeg' | 'webp',
  width = 64,
  height = 64,
  channels: 3 | 4 = 3,
): Promise<Buffer> {
  const base = sharp({
    create: { width, height, channels, background: { r: 20, g: 120, b: 200 } },
  })
  return format === 'png'
    ? base.png().toBuffer()
    : format === 'jpeg'
      ? base.jpeg().toBuffer()
      : base.webp().toBuffer()
}
