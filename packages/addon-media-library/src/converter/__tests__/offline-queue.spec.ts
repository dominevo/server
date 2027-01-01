import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MediaConversionSource, MediaOfflinePlan, OfflineCopyJob } from '@dominevo/types'
import { buildOfflineCopyArgv } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { recordingLogger } from '../../__tests__/helpers.js'
import type { MakeOutcome, Maker } from '../offline/maker.js'
import { OfflineQueue, type QueueDeps } from '../offline/queue.js'

/** Holds the deletion of a failed job's files until the spec lets it go. */
const gate = vi.hoisted((): { wait: (() => Promise<void>) | null } => ({ wait: null }))
vi.mock('../offline/job-files.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../offline/job-files.js')>()
  return {
    ...real,
    dropOutputs: async (dir: string, jobId: string) => {
      await gate.wait?.()
      return real.dropOutputs(dir, jobId)
    },
  }
})

const A = 'a'.repeat(32)
const B = 'b'.repeat(32)
const PLAN: MediaOfflinePlan = {
  video: { stream: 0, codec: 'h264', audio: [{ stream: 1, convert: true, language: 'eng' }] },
  subtitles: [{ stream: 2, format: 'srt' }],
  durationSec: 100,
  size: 1000,
  mtimeMs: 5,
}
const ask = (jobId: string, userIds = ['ann']) => ({ jobId, itemId: 'm1', userIds, plan: PLAN })

interface Child {
  readonly job: OfflineCopyJob
  held: boolean
  killed: boolean
  readSec: number | null
  end(outcome?: Partial<MakeOutcome>): void
}

let dir: string
let children: Child[]
let clock: number
let wait: boolean
let enabled: boolean
let source: MediaConversionSource
let queue: OfflineQueue
let announced: string[]
/** The accounts the title is hidden from. */
let hidden: Set<string>

const make: Maker = (job) => {
  let settle: (outcome: MakeOutcome) => void = () => {}
  const done = new Promise<MakeOutcome>((resolve) => {
    settle = resolve
  })
  const child: Child = {
    job,
    held: false,
    killed: false,
    readSec: null,
    end: (outcome = {}) => {
      if (outcome.ok !== false) {
        if (job.video !== null) writeFileSync(job.video.outputPath, 'video')
        for (const track of job.subtitles)
          writeFileSync(track.outputPath, '1\n00:00:01,000 --> 00:00:02,000\nhi\n')
      }
      settle({ ok: true, exitCode: 0, words: '', ...outcome })
    },
  }
  children.push(child)
  return {
    hold: () => {
      child.held = true
      return true
    },
    release: () => {
      child.held = false
    },
    kill: () => {
      child.killed = true
      settle({ ok: false, exitCode: null, words: '' })
    },
    get readSec() {
      return child.readSec
    },
    get held() {
      return child.held
    },
    done,
  }
}

const deps = (more: Partial<QueueDeps> = {}): QueueDeps => ({
  dir,
  source: async ({ userId }) => (hidden.has(userId) ? { state: 'hidden' as const } : source),
  make,
  space: async () => ({ freeBytes: 1e12, totalBytes: 2e12 }),
  logger: recordingLogger(),
  enabled: () => enabled,
  mustWait: () => wait,
  announce: (jobId) => announced.push(jobId),
  now: () => (clock += 1),
  ...more,
})

const until = async (done: () => boolean): Promise<void> => {
  for (let n = 0; n < 500 && !done(); n += 1) await new Promise((r) => setTimeout(r, 2))
  expect(done()).toBe(true)
}
const stateOf = (jobId: string) => queue.states([jobId])[0]

describe('the queue of offline copies', () => {
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'dominevo-offline-queue-'))
    children = []
    announced = []
    hidden = new Set()
    gate.wait = null
    clock = 1_000
    wait = false
    enabled = true
    source = { state: 'visible', path: '/films/x.mkv', size: 1000, mtimeMs: 5 }
    queue = new OfflineQueue(deps())
    await queue.start()
  })
  afterEach(async () => {
    await queue.shutdown()
    rmSync(dir, { recursive: true, force: true })
  })

  it('makes one at a time, in the order asked, and is ready only when the files are whole', async () => {
    await queue.make(ask(A))
    await queue.make(ask(B))
    await queue.tick()
    await until(() => children.length === 1)
    await queue.tick()
    expect(children).toHaveLength(1)
    expect(stateOf(A)).toMatchObject({ state: 'preparing', video: null })
    expect(stateOf(B)).toMatchObject({ state: 'waiting' })
    const [first] = children
    if (first?.job.video) writeFileSync(first.job.video.outputPath, 'half')
    expect(stateOf(A)?.video).toBeNull()
    first?.end()
    await until(() => stateOf(A)?.state === 'ready')
    expect(stateOf(A)).toMatchObject({ video: { size: 5 } })
    expect(stateOf(A)?.subtitles).toHaveLength(1)
    await until(() => announced.includes(A))
    await queue.tick()
    await until(() => children.length === 2)
  })

  it('starts nothing while it must wait, and holds the running one where it is', async () => {
    wait = true
    await queue.make(ask(A))
    await queue.tick()
    // A child is spawned after the source is read: give a wrong one the time to appear.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(children).toHaveLength(0)
    wait = false
    await queue.tick()
    await until(() => children.length === 1)
    expect(queue.working).toBe(true)
    wait = true
    await queue.tick()
    expect(children[0]?.held).toBe(true)
    expect(queue.working).toBe(false)
    wait = false
    await queue.tick()
    expect(children[0]?.held).toBe(false)
  })

  it('says how far it is, and null while that is not known', async () => {
    await queue.make(ask(A))
    await queue.tick()
    await until(() => children.length === 1)
    expect(stateOf(A)?.percent).toBeNull()
    const [child] = children
    if (child !== undefined) child.readSec = 25
    expect(stateOf(A)?.percent).toBe(25)
  })

  it('keeps the queue across a restart, and drops what was half made', async () => {
    await queue.make(ask(A))
    await queue.make(ask(B))
    await queue.tick()
    await until(() => children.length === 1)
    children[0]?.end()
    await until(() => stateOf(A)?.state === 'ready')
    await queue.tick()
    await until(() => children.length === 2)
    const half = children[1]?.job.video?.outputPath ?? ''
    writeFileSync(half, 'half')
    await queue.shutdown()
    queue = new OfflineQueue(deps())
    await queue.start()
    expect(stateOf(A)?.state).toBe('ready')
    expect(stateOf(B)?.state).toBe('waiting')
    expect(existsSync(half)).toBe(false)
  })

  it('fails by name: the source changed, no room, the child failed', async () => {
    source = { state: 'visible', path: '/films/x.mkv', size: 1000, mtimeMs: 6 }
    await queue.make(ask(A))
    await queue.tick()
    await until(() => stateOf(A)?.state === 'failed')
    expect(stateOf(A)?.reason).toBe('source-changed')

    await queue.shutdown()
    queue = new OfflineQueue(deps({ limitBytes: 500 }))
    await queue.start()
    source = { state: 'visible', path: '/films/x.mkv', size: 1000, mtimeMs: 5 }
    await queue.make(ask(B))
    await queue.tick()
    await until(() => stateOf(B)?.state === 'failed')
    expect(stateOf(B)?.reason).toBe('too-large')
    expect(children).toHaveLength(0)
  })

  it('a smaller picture is told to the child, and needs the room its rendition takes', async () => {
    // A film of 40 GB: a copy of it is refused, its 480p (25 MB for 100 seconds) is made.
    const size = 40 * 1024 ** 3
    source = { state: 'visible', path: '/films/x.mkv', size, mtimeMs: 5 }
    await queue.shutdown()
    queue = new OfflineQueue(deps({ limitBytes: 30_000_000 }))
    await queue.start()
    await queue.make({ ...ask(A), plan: { ...PLAN, size } })
    await queue.tick()
    await until(() => stateOf(A)?.state === 'failed')
    expect(stateOf(A)?.reason).toBe('too-large')

    const video = { ...PLAN.video, stream: 0, codec: 'h264' as const, audio: [] }
    const small = { ...PLAN, size, video: { ...video, rendition: '480p' as const, tonemap: true } }
    await queue.make({ ...ask(B), plan: small })
    await queue.tick()
    await until(() => children.length === 1)
    expect(children[0]?.job.video).toMatchObject({ rendition: '480p', tonemap: true })
    // Each sound track kept adds its own 1.6 MB: five of them pass the limit the picture alone fits.
    const sounds = [1, 2, 3, 4, 5].map((stream) => ({ stream, convert: true, language: null }))
    await queue.remove(B)
    await queue.make({ ...ask(B), plan: { ...small, video: { ...small.video, audio: sounds } } })
    await queue.tick()
    await until(() => stateOf(B)?.state === 'failed')
    expect(stateOf(B)?.reason).toBe('too-large')
    expect(children).toHaveLength(1)
    // Its 720p is 50 MB: more than this limit.
    await queue.remove(B)
    await queue.make({
      ...ask(B),
      plan: { ...small, video: { ...small.video, rendition: '720p' } },
    })
    await queue.tick()
    await until(() => stateOf(B)?.state === 'failed')
    expect(stateOf(B)?.reason).toBe('too-large')
  })

  it('leaves nothing of a child that failed, and stops the one removed', async () => {
    await queue.make(ask(A))
    await queue.tick()
    await until(() => children.length === 1)
    const out = children[0]?.job.video?.outputPath ?? ''
    writeFileSync(out, 'half')
    children[0]?.end({ ok: false, exitCode: 1 })
    await until(() => stateOf(A)?.state === 'failed')
    expect(existsSync(out)).toBe(false)
    await queue.make(ask(B))
    await queue.tick()
    await until(() => children.length === 2)
    expect(await queue.remove(B)).toBe(true)
    expect(children[1]?.killed).toBe(true)
    expect(existsSync(join(dir, B))).toBe(false)
  })

  it('judges a shared job against everyone who holds it', async () => {
    hidden = new Set(['ann'])
    await queue.make(ask(A, ['ann']))
    await queue.make(ask(A, ['ann', 'bob']))
    await queue.tick()
    await until(() => children.length === 1)
    children[0]?.end()
    await until(() => stateOf(A)?.state === 'ready')
    hidden = new Set(['ann', 'bob'])
    await queue.make(ask(B, ['ann', 'bob']))
    await queue.tick()
    await until(() => stateOf(B)?.state === 'failed')
    expect(stateOf(B)?.reason).toBe('not-allowed')
  })

  it('does not bring back a job removed while its failure was being written', async () => {
    let release = (): void => {}
    let entered = false
    gate.wait = () => {
      entered = true
      return new Promise<void>((resolve) => {
        release = resolve
      })
    }
    await queue.make(ask(A))
    await queue.tick()
    await until(() => children.length === 1)
    children[0]?.end({ ok: false, exitCode: 1 })
    await until(() => entered)
    const removed = queue.remove(A)
    release()
    await removed
    expect(queue.states([A])).toEqual([])
    expect(existsSync(join(dir, A))).toBe(false)
  })

  it('queues nothing new while conversion is switched off', async () => {
    enabled = false
    expect(await queue.make(ask(A))).toEqual({ ok: false, reason: 'conversion-off' })
  })
})

describe('the argv of an offline copy', () => {
  it('copies the picture, converts only the marked sound, and reads only files', () => {
    const argv = buildOfflineCopyArgv({
      path: '/films/x.mkv',
      video: {
        stream: 0,
        codec: 'hevc',
        audio: [
          { stream: 1, convert: false, language: 'eng' },
          { stream: 2, convert: true, language: null },
        ],
        outputPath: '/out/video.part',
      },
      subtitles: [{ stream: 3, format: 'ass', outputPath: '/out/raw.part' }],
    }).join(' ')
    expect(argv).toContain('-protocol_whitelist file -i /films/x.mkv')
    expect(argv).toContain('-map 0:0 -c:v copy -tag:v hvc1')
    expect(argv).toContain('-c:a:0 copy')
    expect(argv).toContain('-c:a:1 aac')
    expect(argv).toContain('-movflags +faststart -f mp4 /out/video.part')
    expect(argv).toContain('-map 0:3 -c:s copy -f ass /out/raw.part')
  })
})
