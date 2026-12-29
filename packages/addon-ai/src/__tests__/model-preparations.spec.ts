/**
 * The models of a node on their way in. The transfer is the shared `downloadFile` against a REAL
 * local HTTP server: a cut connection and a redirect cannot be faked. `127.0.0.1` on an ephemeral
 * port; nothing reaches the network.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
// eslint-disable-next-line no-restricted-imports -- the revision rule is the shared downloader's (build-time dep, as in model-preparations.ts)
import { resolveFormatRevision } from '@dominevo/server/system/addon-utils'
import type { AiModelPreparation, AiNodeFacts, ManagedModelRef } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LLM_MODEL_CATALOG } from '../runtime/llm-model-catalog.js'
import {
  type FetchFile,
  ModelPreparations,
  type ModelPreparationsDeps,
} from '../runtime/model-preparations.js'
import { createTestLogger } from './support/logger.js'
import { roomyNode } from './support/node-models.js'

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
    if (req.url === '/mmproj-F16.gguf') {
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
    expect(files()).toEqual(['main.gguf', 'mmproj-F16.gguf'])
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
    expect(files()).toEqual(['main.gguf'])
    expect(w.models.current()).toBeNull()
  })

  it('drops a relayed file that is not the pinned one, only when asked to look', async () => {
    writeFileSync(path.join(dir, 'main.gguf'), Buffer.alloc(MAIN.length, 1))
    const w = world()
    const model = pinned({ extraFiles: [] })
    expect(await w.models.install(model)).toEqual({ state: 'ready' })
    expect(mainRequests).toBe(0)
    expect(await w.models.install(model, true)).toEqual({ state: 'ready' })
    expect(readFileSync(path.join(dir, 'main.gguf')).equals(MAIN)).toBe(true)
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
      { freeDiskBytes: 1000 },
      { reason: 'disk', needBytes: MAIN.length + PROJECTOR.length, haveBytes: 1000 },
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

  it('takes the projector of a built-in model along', async () => {
    const model = LLM_MODEL_CATALOG.find(({ meta }) => meta.abilities.includes('pictures'))
    const names = model?.meta.builds[0]?.files.map(({ filename }) => filename) ?? []
    expect(names).toHaveLength(2)
    for (const name of names) writeFileSync(path.join(dir, name), 'x')
    await world().models.remove(names[0] ?? '')
    expect(files()).toEqual([])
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
