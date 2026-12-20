import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IScopedLogger } from '@dominevo/types'
import sharp from 'sharp'
import { afterEach } from 'vitest'
import { BoundedDiskCache } from '../bounded-disk-cache.js'
import { TileClient } from '../tile-client.js'

export interface LoggedLine {
  readonly level: string
  readonly message: string
  readonly tags?: Record<string, unknown>
}

export function recordingLogger(lines: LoggedLine[]): IScopedLogger {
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

const dirs: string[] = []
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

export async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'map-provider-spec-'))
  dirs.push(dir)
  return dir
}

/** A flat 256 px PNG tile of one colour. */
export function tilePng(color: { r: number; g: number; b: number }): Promise<Buffer> {
  return sharp({ create: { width: 256, height: 256, channels: 3, background: color } })
    .png()
    .toBuffer()
}

export interface UpstreamReply {
  readonly status?: number
  readonly cacheControl?: string
  readonly contentType?: string
}

export const TEMPLATE = 'https://tiles.example.test/{z}/{x}/{y}.png'

export async function makeTileWorld(options: {
  readonly reply?: (url: string) => UpstreamReply
  readonly maxBytes?: number
  readonly color?: { r: number; g: number; b: number }
}) {
  const dir = await tempDir()
  const clock = { now: 1_000_000 }
  const lines: LoggedLine[] = []
  const requests: { url: string; userAgent: string | null }[] = []
  const body = await tilePng(options.color ?? { r: 120, g: 180, b: 120 })
  const fetchFn: typeof fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    requests.push({ url, userAgent: new Headers(init?.headers).get('user-agent') })
    const reply = options.reply?.(url) ?? {}
    const headers: Record<string, string> = { 'content-type': reply.contentType ?? 'image/png' }
    if (reply.cacheControl !== undefined) headers['cache-control'] = reply.cacheControl
    return Promise.resolve(new Response(new Uint8Array(body), { status: reply.status ?? 200, headers }))
  }
  const cache = new BoundedDiskCache({
    dir: join(dir, 'tile'),
    maxBytes: options.maxBytes ?? 10_000_000,
    now: () => clock.now,
  })
  const pictures = new BoundedDiskCache({
    dir: join(dir, 'picture'),
    maxBytes: 10_000_000,
    now: () => clock.now,
  })
  const client = new TileClient({
    cache,
    fetchFn,
    readTemplate: () => Promise.resolve(TEMPLATE),
    logger: recordingLogger(lines),
  })
  return { dir, clock, lines, requests, cache, pictures, client, body }
}
