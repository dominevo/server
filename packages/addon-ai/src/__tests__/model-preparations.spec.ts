/**
 * The models of a node on their way in. The transfer is the shared `downloadFile` against a REAL
 * local HTTP server: a cut connection and a redirect cannot be faked. `127.0.0.1` on an ephemeral
 * port; nothing reaches the network.
 */
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
// eslint-disable-next-line no-restricted-imports -- the revision rule is the shared downloader's (build-time dep, as in model-preparations.ts)
import { resolveFormatRevision } from '@dominevo/server/system/addon-utils'
import type { AiModelPreparation, AiNodeFacts, ManagedModelRef } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { entryForRef, LLM_MODEL_CATALOG } from '../runtime/llm-model-catalog.js'
import {
  type FetchFile,
  ModelPreparations,
  type ModelPreparationsDeps,
} from '../runtime/model-preparations.js'
import { createTestLogger } from './support/logger.js'
import { DEFAULT_MODELS_KEEP_FREE_BYTES } from '@dominevo/types/node'
import { roomsOf, roomyNode } from './support/node-models.js'

const MAIN = Buffer.alloc(64 * 1024, 7)
const PROJECTOR = Buffer.alloc(16 * 1024, 9)
const shaOf = (body: Buffer): string => createHash('sha256').update(body).digest('hex')

let server: Server
let base: string
let dir: string
/** Kills the connection after this many bytes of the main file. */
let cutMainAfter: number | null
let mainRequests: number

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'dominevo-models-'))
  cutMainAfter = null
  mainRequests = 0
  server = createServer((req, res) => {
    // A 302 to the real location: the file host always redirects to its CDN.
    if (req.url === '/main.gguf') {
      res.writeHead(302, { location: '/cdn/main.gguf' }).end()
      return
    }
    if (req.url === '/cdn/main.gguf') {
      mainRequests += 1
      res.writeHead(200, { 'content-length': String(MAIN.length) })
      if (cutMainAfter === null) {
        res.end(MAIN)
        return
      }
      res.write(MAIN.subarray(0, cutMainAfter), () => res.socket?.destroy())
      return
    }
    if (req.url === '/unsaid.gguf') {
      // No length announced: the size is known only as it arrives.
      res.writeHead(200, { 'transfer-encoding': 'chunked' })
      res.write(MAIN.subarray(0, 1024), () => res.end(MAIN.subarray(1024)))
      return
    }
    if (req.url?.endsWith('/mmproj-F16.gguf') === true) {
      res.writeHead(200, { 'content-length': String(PROJECTOR.length) }).end(PROJECTOR)
      return
    }
    res.writeHead(404).end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  base = `http://127.0.0.1:${String(address.port)}`
})

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
  rmSync(dir, { recursive: true, force: true })
})

/** The weights and their projector, as a resolved reference pins them. */
function pinned(
  overrides: Partial<Extract<ManagedModelRef, { kind: 'url' }>> = {},
): ManagedModelRef {
  return {
    kind: 'url',
    url: `${base}/main.gguf`,
    sha256: shaOf(MAIN),
    sizeBytes: MAIN.length,
    extraFiles: [
      {
        url: `${base}/mmproj-F16.gguf`,
        filename: 'mmproj-F16.gguf',
        sizeBytes: PROJECTOR.length,
        sha256: shaOf(PROJECTOR),
      },
    ],
    ...overrides,
  }
}

/** A custom model nobody pinned: an address and nothing else. */
const unpinned = (): ManagedModelRef => ({ kind: 'url', url: `${base}/main.gguf` })

interface World {
  readonly models: ModelPreparations
  readonly logs: ReturnType<typeof createTestLogger>
  readonly engines: string[]
  now: number
}

function world(
  overrides: Partial<Omit<ModelPreparationsDeps, 'facts'>> & {
    facts?: () => Promise<AiNodeFacts>
  } = {},
): World {
  const logs = createTestLogger()
  const engines: string[] = []
  const clock = { now: 1_000_000 }
  const models = new ModelPreparations({
    nodeId: 'agent-1',
    modelsDir: dir,
    logger: logs.logger,
    ensureEngine: async (engine) => {
      engines.push(engine)
      return '/bin/engine'
    },
    facts: async () => roomyNode(),
    rooms: roomsOf(500_000_000_000),
    now: () => clock.now,
    ...overrides,
  })
  return {
    models,
    logs,
    engines,
    get now() {
      return clock.now
    },
    set now(value: number) {
      clock.now = value
    },
  }
}

/** A transfer the test finishes by hand. */
function heldFetch(): {
  readonly fetchFile: FetchFile
  readonly urls: string[]
  readonly release: () => void
} {
  const urls: string[] = []
  const waiting: (() => void)[] = []
  const fetchFile: FetchFile = (url, dest, { signal, onProgress }) =>
    new Promise((resolve, reject) => {
      urls.push(url)
      const body = url.includes('mmproj') ? PROJECTOR : MAIN
      onProgress(body.length / 2, body.length)
      signal.addEventListener('abort', () => reject(new Error('aborted')))
      waiting.push(() => {
        writeFileSync(dest, body)
        resolve()
      })
    })
  return { fetchFile, urls, release: () => waiting.splice(0).forEach((go) => go()) }
}

const files = (): string[] => readdirSync(dir).sort()

async function until(done: () => boolean): Promise<void> {
  await vi.waitFor(() => expect(done()).toBe(true), { interval: 2 })
}

describe('install', () => {
  it('follows a redirect, lands every file under its name and leaves nothing else', async () => {
    const w = world()
    expect(await w.models.install(pinned())).toEqual({ state: 'ready' })
    expect(files()).toEqual(['main-mmproj-F16.gguf', 'main.gguf'])
    expect(readFileSync(path.join(dir, 'main.gguf')).equals(MAIN)).toBe(true)
    expect(w.engines).toEqual(['llama-cpp'])
    expect(w.models.state(pinned())).toEqual({ state: 'ready' })
  })

  it('does not fetch again what is here', async () => {
    const w = world()
    await w.models.install(pinned())
    await w.models.install(pinned())
    expect(mainRequests).toBe(1)
  })

  it('an unpinned custom model works: nothing to check it against', async () => {
    const w = world()
    expect(await w.models.install(unpinned())).toEqual({ state: 'ready' })
    expect(files()).toEqual(['main.gguf'])
  })

  it('a file put on the node by hand is ready and never fetched', async () => {
    const w = world()
    const model: ManagedModelRef = { kind: 'path', path: path.join(dir, 'mine.gguf') }
    expect(w.models.state(model)).toEqual({ state: 'ready' })
    expect(await w.models.install(model)).toEqual({ state: 'ready' })
  })

  it('a companion that is not what was pinned fails the install and is dropped', async () => {
    const w = world()
    const model = pinned({
      extraFiles: [
        {
          url: `${base}/mmproj-F16.gguf`,
          filename: 'mmproj-F16.gguf',
          sizeBytes: PROJECTOR.length,
          sha256: 'd'.repeat(64),
        },
      ],
    })
    expect(await w.models.install(model)).toMatchObject({ state: 'failed', reason: 'checksum' })
    expect(files()).toEqual(['main-mmproj-F16.gguf.rejected', 'main.gguf'])
    expect(w.models.current()).toBeNull()
  })

  it('an engine that cannot be had is its own reason, and no model is fetched for it', async () => {
    const w = world({
      ensureEngine: async () => {
        throw new Error('no engine')
      },
    })
    expect(await w.models.install(pinned())).toMatchObject({ state: 'failed', reason: 'engine' })
    expect(mainRequests).toBe(0)
  })
})

describe('a use of a model that is not here', () => {
  it('starts its download and answers at once, with how far it is', async () => {
    const held = heldFetch()
    const w = world({ fetchFile: held.fetchFile })
    expect(await w.models.forUse(pinned())).toMatchObject({ state: 'preparing' })
    await until(() => held.urls.length === 1)
    const now = await w.models.forUse(pinned())
    expect(now).toMatchObject({ state: 'preparing', download: { file: 'main.gguf', fileCount: 2 } })
    if (now.state !== 'preparing') return
    expect(now.progress).toBeCloseTo(MAIN.length / 2 / (MAIN.length + PROJECTOR.length))
    held.release()
    await until(() => held.urls.length === 2)
    held.release()
    await until(() => w.models.state(pinned()).state === 'ready')
  })

  it('one download however many ask', async () => {
    const held = heldFetch()
    const w = world({ fetchFile: held.fetchFile })
    const model = pinned({ extraFiles: [] })
    const uses = Promise.all([1, 2, 3].map(() => w.models.forUse(model)))
    const installs = Promise.all([w.models.install(model), w.models.install(model)])
    await uses
    await until(() => held.urls.length > 0)
    held.release()
    expect(await installs).toEqual([{ state: 'ready' }, { state: 'ready' }])
    expect(held.urls).toHaveLength(1)
  })

  it('whoever joined a download that fails gets its failure, not a download of its own', async () => {
    let attempts = 0
    const w = world({
      fetchFile: async () => {
        attempts += 1
        throw new TypeError('fetch failed')
      },
    })
    const outcomes = await Promise.all([1, 2, 3].map(() => w.models.install(pinned())))
    expect(outcomes.map(({ state }) => state)).toEqual(['failed', 'failed', 'failed'])
    expect(attempts).toBe(1)
  })

  it('two models are fetched one after the other', async () => {
    const held = heldFetch()
    const w = world({ fetchFile: held.fetchFile })
    const first = w.models.install(pinned({ extraFiles: [] }))
    const second = w.models.install({ kind: 'url', url: `${base}/other.gguf` })
    await until(() => held.urls.length === 1)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(held.urls).toHaveLength(1)
    held.release()
    await first
    await until(() => held.urls.length === 2)
    held.release()
    await second
  })

  it('after a failure waits before it tries again, longer each time', async () => {
    let attempts = 0
    const w = world({
      fetchFile: async () => {
        attempts += 1
        throw new TypeError('fetch failed')
      },
    })
    await w.models.forUse(pinned())
    await until(() => w.models.state(pinned()).state === 'failed')
    expect(await w.models.forUse(pinned())).toMatchObject({
      state: 'failed',
      reason: 'network',
      retryAfterMs: 60_000,
    })
    expect(attempts).toBe(1)

    w.now += 60_000
    await w.models.forUse(pinned())
    await until(() => attempts === 2 && w.models.state(pinned()).state === 'failed')
    expect(w.models.state(pinned())).toMatchObject({ retryAfterMs: 120_000 })
  })

  it('an install somebody asks for does not wait', async () => {
    let attempts = 0
    const w = world({
      fetchFile: async () => {
        attempts += 1
        throw new TypeError('fetch failed')
      },
    })
    await w.models.install(pinned())
    await w.models.install(pinned())
    expect(attempts).toBe(2)
  })

  it('facts that cannot be read end as a failure, never as a use that hangs', async () => {
    const w = world({ facts: () => Promise.reject(new Error('no facts')) })
    await w.models.forUse(pinned())
    await until(() => w.models.state(pinned()).state === 'failed')
    expect(w.models.state(pinned())).toMatchObject({ message: 'no facts' })
  })
})

describe('no fit, no download', () => {
  const cases: readonly (readonly [string, Partial<AiNodeFacts>, Partial<AiModelPreparation>])[] = [
    [
      'memory',
      { availableRamBytes: 1000 },
      { reason: 'memory', needBytes: MAIN.length + PROJECTOR.length, haveBytes: 1000 },
    ],
    [
      'disk',
      { freeDiskBytes: 1000, totalDiskBytes: 1_000_000 },
      {
        reason: 'disk',
        needBytes: MAIN.length + PROJECTOR.length,
        keepFreeBytes: DEFAULT_MODELS_KEEP_FREE_BYTES,
        haveBytes: 1000,
      },
    ],
    ['engine', { engines: [] }, { reason: 'engine' }],
  ]
  it.each(cases)('%s', async (_name, facts, expected) => {
    const w = world({ facts: async () => roomyNode(facts) })
    expect(await w.models.install(pinned())).toMatchObject({ state: 'refused', ...expected })
    expect(await w.models.forUse(pinned())).toMatchObject({ state: 'refused', ...expected })
    expect(mainRequests).toBe(0)
    expect(w.engines).toEqual([])
    expect(files()).toEqual([])
    expect(w.logs.entries.some(({ level }) => level === 'warn')).toBe(true)
  })

  it('a built-in model with no build for the platform', async () => {
    const w = world({ facts: async () => roomyNode({ platform: 'win32' }) })
    const model: ManagedModelRef = { kind: 'catalog', catalogId: 'llm-qwen2.5-1.5b-instruct-q4' }
    expect(await w.models.install(model)).toMatchObject({ state: 'refused', reason: 'platform' })
  })

  it('a model that is here is used whatever the memory is now', async () => {
    const w = world()
    await w.models.install(pinned())
    const full = world({ facts: async () => roomyNode({ availableRamBytes: 0 }) })
    expect(await full.models.forUse(pinned())).toEqual({ state: 'ready' })
  })
})

describe('an interrupted download', () => {
  it('leaves nothing that passes for the model, says why, and a retry succeeds', async () => {
    cutMainAfter = 1024
    const w = world()
    expect(await w.models.install(pinned())).toMatchObject({ state: 'failed', reason: 'network' })
    expect(existsSync(path.join(dir, 'main.gguf'))).toBe(false)
    cutMainAfter = null
    expect(await w.models.install(pinned())).toEqual({ state: 'ready' })
  })

  it('after a restart the half file is not the model, and the next use fetches it whole', async () => {
    writeFileSync(path.join(dir, 'main.gguf.part.downloading'), MAIN.subarray(0, 100))
    const w = world()
    expect(w.models.state(pinned())).toMatchObject({
      state: 'failed',
      reason: 'interrupted',
      retryAfterMs: 0,
    })
    expect(await w.models.forUse(pinned())).toMatchObject({ state: 'preparing' })
    await until(() => w.models.state(pinned()).state === 'ready')
    expect(readFileSync(path.join(dir, 'main.gguf')).equals(MAIN)).toBe(true)
  })

  it('a pinned file of the wrong size under its final name is not the model', async () => {
    writeFileSync(path.join(dir, 'main.gguf'), MAIN.subarray(0, 100))
    const w = world()
    expect(w.models.state(pinned()).state).not.toBe('ready')
    expect(await w.models.install(pinned())).toEqual({ state: 'ready' })
    expect(readFileSync(path.join(dir, 'main.gguf')).equals(MAIN)).toBe(true)
  })
})

describe('remove', () => {
  it('takes the file away and fetches nothing by itself', async () => {
    const w = world()
    await w.models.install(pinned({ extraFiles: [] }))
    await w.models.remove('main.gguf')
    expect(files()).toEqual([])
    expect(w.models.state(pinned())).toEqual({ state: 'missing' })
    expect(mainRequests).toBe(1)
  })

  it('stops a download in flight and leaves none of it', async () => {
    const held = heldFetch()
    const w = world({ fetchFile: held.fetchFile })
    const installing = w.models.install(pinned())
    await until(() => held.urls.length === 1)
    writeFileSync(path.join(dir, 'main.gguf.part.downloading'), 'half')
    await w.models.remove('main.gguf')
    expect(await installing).toEqual({ state: 'missing' })
    expect(files()).toEqual([])
    expect(w.models.state(pinned())).toEqual({ state: 'missing' })
  })

  const promptly = <T>(work: Promise<T>): Promise<T | 'still waiting'> =>
    Promise.race([
      work,
      new Promise<'still waiting'>((resolve) => setTimeout(() => resolve('still waiting'), 500)),
    ])

  it('a model waiting for its turn goes at once, and the one ahead goes on', async () => {
    const held = heldFetch()
    const w = world({ fetchFile: held.fetchFile })
    const first = w.models.install(pinned({ extraFiles: [] }))
    await until(() => held.urls.length === 1)
    const second = w.models.install({ kind: 'url', url: `${base}/other.gguf` })
    // Judged by now, and waiting for the one ahead.
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(await promptly(w.models.remove('other.gguf'))).toBeUndefined()
    expect(await promptly(second)).toEqual({ state: 'missing' })
    held.release()
    expect(await first).toEqual({ state: 'ready' })
    expect(held.urls).toHaveLength(1)
  })

  it('does not wait for the engine, whose download is told to stop', async () => {
    let signal: AbortSignal | undefined
    const w = world({
      ensureEngine: (_engine, given) => {
        signal = given
        return new Promise(() => undefined)
      },
    })
    const installing = w.models.install(pinned())
    await until(() => signal !== undefined)
    expect(await promptly(w.models.remove('main.gguf'))).toBeUndefined()
    expect(signal?.aborted).toBe(true)
    expect(await promptly(installing)).toEqual({ state: 'missing' })
  })

  it('a custom model whose download failed takes its failure along', async () => {
    const w = world({
      fetchFile: async (url, dest) => {
        if (url.includes('mmproj')) throw new TypeError('fetch failed')
        writeFileSync(dest, MAIN)
      },
    })
    await w.models.install(pinned())
    expect(w.models.lastFailure()).toBeDefined()
    await w.models.remove('main.gguf')
    expect(w.models.lastFailure()).toBeUndefined()
    expect(w.models.state(pinned())).toEqual({ state: 'missing' })
    expect(files()).toEqual([])
  })

  it('takes the projector of a built-in model along', async () => {
    const model = LLM_MODEL_CATALOG.find(({ meta }) => meta.abilities.includes('pictures'))
    const names = model?.meta.builds[0]?.files.map(({ filename }) => filename) ?? []
    expect(names).toHaveLength(2)
    for (const name of names) writeFileSync(path.join(dir, name), 'x')
    await world().models.remove(names[0] ?? '')
    expect(files()).toEqual([])
  })
})

describe('room on the disk', () => {
  it('the refusal says what is fetched, what is kept free and what there is', async () => {
    const w = world({
      facts: async () => roomyNode({ freeDiskBytes: 6_000_000_000, keepFreeBytes: 10_000_000_000 }),
    })
    expect(await w.models.install(pinned())).toMatchObject({
      state: 'refused',
      message: expect.stringMatching(/to fetch, 10\.0 GB kept free, 6\.0 GB available/),
    })
  })

  it('a size nobody pinned counts from what the server announces, before a byte is written', async () => {
    const free = DEFAULT_MODELS_KEEP_FREE_BYTES + MAIN.length - 1
    const w = world({
      facts: async () => roomyNode({ freeDiskBytes: free, totalDiskBytes: null }),
      rooms: roomsOf(free),
    })
    expect(await w.models.install(unpinned())).toMatchObject({
      state: 'failed',
      reason: 'disk-full',
      message: expect.stringContaining('5.0 GB must stay free'),
    })
    expect(mainRequests).toBe(1)
    expect(files()).toEqual([])
  })

  it('a size nobody says is judged on the space kept free, before and while it is written', async () => {
    const model: ManagedModelRef = { kind: 'url', url: `${base}/unsaid.gguf` }
    const answers = [DEFAULT_MODELS_KEEP_FREE_BYTES, DEFAULT_MODELS_KEEP_FREE_BYTES - 1]
    const w = world({
      diskCheckEveryBytes: 1024,
      rooms: {
        ...roomsOf(null),
        disk: async () => ({
          freeBytes: answers.shift() ?? DEFAULT_MODELS_KEEP_FREE_BYTES - 1,
          totalBytes: null,
        }),
      },
    })
    expect(await w.models.install(model)).toMatchObject({ state: 'failed', reason: 'disk-full' })
    expect(answers).toEqual([])
    expect(files()).toEqual([])

    const roomy = world({
      rooms: roomsOf(DEFAULT_MODELS_KEEP_FREE_BYTES),
    })
    expect(await roomy.models.install(model)).toEqual({ state: 'ready' })
  })

  it('the limit an administrator set holds while a file is fetched', async () => {
    const limit = 20 * 1024 ** 3
    const tight = world({ rooms: roomsOf(limit + MAIN.length - 1, limit) })
    expect(await tight.models.install(unpinned())).toMatchObject({
      state: 'failed',
      reason: 'disk-full',
      message: expect.stringContaining('20.0 GB must stay free'),
    })
    const wide = world({ rooms: roomsOf(MAIN.length, 0) })
    expect(await wide.models.install(unpinned())).toEqual({ state: 'ready' })
  })

  it('a disk that cannot be read refuses nothing', async () => {
    const w = world({ rooms: roomsOf(null) })
    expect(await w.models.install(unpinned())).toEqual({ state: 'ready' })
  })

  it('what a crash left is removed before the room is judged', async () => {
    writeFileSync(path.join(dir, 'main.gguf.part.downloading'), Buffer.alloc(4096))
    writeFileSync(path.join(dir, 'another.gguf.part'), Buffer.alloc(4096))
    const w = world({
      facts: async () => {
        const left = files().some((name) => name.includes('.part'))
        return roomyNode(left ? { freeDiskBytes: 0 } : {})
      },
    })
    expect((await w.models.forUse(pinned())).state).toBe('preparing')
    await until(() => w.models.state(pinned()).state === 'ready')
    expect(files()).toEqual(['main-mmproj-F16.gguf', 'main.gguf'])
  })

  it('but not the file another model is being written to', async () => {
    const part = path.join(dir, 'main.gguf.part')
    let release: () => void = () => undefined
    const w = world({
      fetchFile: async (_url, dest) => {
        writeFileSync(dest, MAIN)
        await new Promise<void>((resolve) => {
          release = resolve
        })
      },
    })
    const first = w.models.install(pinned({ extraFiles: [] }))
    await until(() => existsSync(part))
    void w.models.forUse({ kind: 'url', url: `${base}/other.gguf` })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(existsSync(part)).toBe(true)
    release()
    expect(await first).toEqual({ state: 'ready' })
    release()
    await w.models.remove('other.gguf')
  })
})

describe('a model an earlier version put on the node', () => {
  const OLD = 'mmproj-F16.gguf'
  const NEW = 'main-mmproj-F16.gguf'
  const full = () =>
    world({ facts: async () => roomyNode({ availableRamBytes: 0, freeDiskBytes: 0 }) })

  it('keeps its projector under the new name, and is never judged again', async () => {
    writeFileSync(path.join(dir, 'main.gguf'), MAIN)
    writeFileSync(path.join(dir, OLD), PROJECTOR)
    const w = full()
    expect(await w.models.forUse(pinned())).toEqual({ state: 'ready' })
    expect(files()).toEqual([NEW, 'main.gguf'])
    expect(w.logs.entries.some(({ message }) => message.includes('kept'))).toBe(true)
  })

  it('the same when it is only looked at', async () => {
    writeFileSync(path.join(dir, 'main.gguf'), MAIN)
    writeFileSync(path.join(dir, OLD), PROJECTOR)
    const w = full()
    await w.models.adopt(pinned())
    expect(w.models.state(pinned())).toEqual({ state: 'ready' })
  })

  it('another projector of that name and size is left alone, and read once', async () => {
    writeFileSync(path.join(dir, 'main.gguf'), MAIN)
    writeFileSync(path.join(dir, OLD), Buffer.alloc(PROJECTOR.length, 1))
    const hashed: string[] = []
    const w = world({
      fetchFile: async () => {
        throw new TypeError('fetch failed')
      },
      fileSha256: async (file) => {
        hashed.push(path.basename(file))
        return shaOf(readFileSync(file))
      },
    })
    await w.models.install(pinned())
    await w.models.install(pinned())
    expect(files()).toEqual(['main.gguf', OLD])
    expect(hashed).toEqual([OLD])
  })

  it('two models of one repository both keep the projector they shared', async () => {
    for (const name of ['a.gguf', 'b.gguf']) writeFileSync(path.join(dir, name), MAIN)
    writeFileSync(path.join(dir, OLD), PROJECTOR)
    const w = full()
    expect(await w.models.forUse(pinned({ url: `${base}/a.gguf` }))).toEqual({ state: 'ready' })
    expect(await w.models.forUse(pinned({ url: `${base}/b.gguf` }))).toEqual({ state: 'ready' })
    expect(files()).toEqual(['a-mmproj-F16.gguf', 'a.gguf', 'b-mmproj-F16.gguf', 'b.gguf'])
    // One file on the disk under two names, not two copies.
    const inode = (name: string): number => statSync(path.join(dir, name)).ino
    expect(inode('a-mmproj-F16.gguf')).toBe(inode('b-mmproj-F16.gguf'))
  })

  it('the same when both are used at the same moment, and nothing is reported', async () => {
    for (const name of ['a.gguf', 'b.gguf']) writeFileSync(path.join(dir, name), MAIN)
    writeFileSync(path.join(dir, OLD), PROJECTOR)
    const w = world({
      facts: async () => roomyNode({ availableRamBytes: 0, freeDiskBytes: 0 }),
      fileSha256: async (file) => {
        // As long as a large file takes: without waiting for each other both would be reading it.
        await new Promise((resolve) => setTimeout(resolve, 20))
        return shaOf(readFileSync(file))
      },
    })
    const uses = ['a', 'b'].map((name) => w.models.forUse(pinned({ url: `${base}/${name}.gguf` })))
    expect(await Promise.all(uses)).toEqual([{ state: 'ready' }, { state: 'ready' }])
    expect(files()).toEqual(['a-mmproj-F16.gguf', 'a.gguf', 'b-mmproj-F16.gguf', 'b.gguf'])
    expect(w.logs.entries.filter(({ level }) => level === 'warn')).toEqual([])
  })
})

describe('two custom models whose projectors have one name', () => {
  it('each keeps its own: going back and forth fetches nothing', async () => {
    const urls: string[] = []
    const w = world({
      fetchFile: async (url, dest) => {
        urls.push(url)
        writeFileSync(
          dest,
          url.includes('/two/') ? Buffer.alloc(99, 3) : url.includes('mmproj') ? PROJECTOR : MAIN,
        )
      },
    })
    const one = pinned({ url: `${base}/one.gguf` })
    const other = Buffer.alloc(99, 3)
    const two: ManagedModelRef = {
      kind: 'url',
      url: `${base}/two/two.gguf`,
      sizeBytes: 99,
      sha256: shaOf(other),
      extraFiles: [
        {
          url: `${base}/two/mmproj-F16.gguf`,
          filename: 'mmproj-F16.gguf',
          sizeBytes: 99,
          sha256: shaOf(other),
        },
      ],
    }
    for (const model of [one, two, one, two]) {
      expect(await w.models.install(model)).toEqual({ state: 'ready' })
    }
    expect(urls).toHaveLength(4)
    // The files the engine is started on are the files that were fetched.
    const extras = [one, two].map((model) => entryForRef(model)?.entry.extraFiles?.[0]?.filename)
    expect(extras).toEqual(['one-mmproj-F16.gguf', 'two-mmproj-F16.gguf'])
    for (const name of extras) expect(files()).toContain(name)
  })
})

describe('a file that is not the pinned one', () => {
  const bad = () => pinned({ sha256: 'd'.repeat(64), extraFiles: [] })
  const REJECTED = { state: 'failed', reason: 'checksum', retryAfterMs: null }

  it('is not fetched again by a use, however long after, nor after a restart', async () => {
    const w = world()
    expect(await w.models.install(bad())).toMatchObject(REJECTED)
    w.now += 24 * 60 * 60_000
    expect(await w.models.forUse(bad())).toMatchObject(REJECTED)
    const restarted = world()
    expect(restarted.models.state(bad())).toMatchObject(REJECTED)
    expect(await restarted.models.forUse(bad())).toMatchObject(REJECTED)
    expect(mainRequests).toBe(1)
  })

  it('is when an administrator asks, and once good nothing is left of it', async () => {
    const w = world()
    await w.models.install(bad())
    await w.models.install(bad())
    expect(mainRequests).toBe(2)
    expect(await w.models.install(pinned({ extraFiles: [] }))).toEqual({ state: 'ready' })
    expect(files()).toEqual(['main.gguf'])
  })

  it('and is forgotten when the model is removed', async () => {
    const w = world()
    await w.models.install(bad())
    await w.models.remove('main.gguf')
    expect(files()).toEqual([])
    expect(world().models.state(bad())).toEqual({ state: 'missing' })
  })
})

// D744: a GGUF format that RESOLVED a revision would read stale forever, because nothing here writes
// a revision record: these files are checked by their own sha256.
describe('the built-in models carry no revision', () => {
  it('no GGUF format resolves one', () => {
    const withRevision = LLM_MODEL_CATALOG.filter(({ entry }) => {
      const { gguf } = entry.formats
      return gguf !== undefined && resolveFormatRevision(gguf) !== undefined
    }).map(({ meta }) => meta.id)
    expect(withRevision).toEqual([])
  })
})
