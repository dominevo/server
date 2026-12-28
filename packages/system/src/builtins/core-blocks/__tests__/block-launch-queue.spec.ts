/**
 * The order in which a pass starts the blocks (planning#1686). A link between two devices is dead
 * until its block runs, so the untouched links go first and several at a time; everything else
 * follows as it always did, one after another by name.
 *
 * Every launch here is held at `spawn` and let go by hand: the order is the spec's, not the clock's.
 */
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  builtinAutomationTemplate,
  type CoreBlock,
  generateAutomationBlock,
  instantiateAutomationTemplate,
  LINKED_TRIGGER_TEMPLATE_ID,
  linkedTriggerValues,
} from '@dominevo/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { blockAddonId, blockIdFromAddonId } from '../block-package.js'
import { isUntouchedLink } from '../automation-template-instances.js'
import { LINK_LAUNCH_LANES, summarizeLaunches } from '../block-launch-queue.js'
import {
  type BlockProcessHost,
  type BlockRunnerSnapshot,
  type BlockStoreView,
  BlockSupervisor,
  TEMPLATES_WAIT_MS,
} from '../block-supervisor.js'
import { recordingLogger, type RecordingLogger } from './fixtures.js'

function codeBlock(id: string, over: Partial<CoreBlock> = {}): CoreBlock {
  return {
    id,
    name: id,
    code: `export default () => {} // ${id}`,
    enabled: true,
    createdAt: 1,
    updatedAt: 1,
    createdBy: 'test',
    status: 'stopped',
    lastChangedAt: 1,
    ...over,
  }
}

function link(id: string, over: Partial<CoreBlock> = {}): CoreBlock {
  const payload = builtinAutomationTemplate(LINKED_TRIGGER_TEMPLATE_ID)?.payload
  if (payload === undefined) throw new Error('setup: linked-trigger is not shipped')
  const made = instantiateAutomationTemplate(
    LINKED_TRIGGER_TEMPLATE_ID,
    payload,
    linkedTriggerValues({
      targetDeviceId: 2,
      action: 'on',
      sources: [{ kind: 'device-fired', deviceId: 1 }],
    }),
  )
  if (!made.ok) throw new Error('setup: the instance does not expand')
  return codeBlock(id, {
    code: generateAutomationBlock({ name: id, recipe: made.recipe }),
    ...over,
  })
}

class MemoryStore implements BlockStoreView {
  private blocks: readonly CoreBlock[] = []
  /** Blocks whose status cannot be written. */
  unwritable: ReadonlySet<string> = new Set()

  set(blocks: readonly CoreBlock[]): void {
    this.blocks = blocks
  }
  patch(id: string, patch: Partial<CoreBlock>): void {
    this.blocks = this.blocks.map((b) => (b.id === id ? { ...b, ...patch } : b))
  }
  remove(id: string): void {
    this.blocks = this.blocks.filter((b) => b.id !== id)
  }
  list(): readonly CoreBlock[] {
    return this.blocks.toSorted((a, b) => a.name.localeCompare(b.name))
  }
  get(id: string): CoreBlock | null {
    return this.blocks.find((b) => b.id === id) ?? null
  }
  unreadableCompositions(): readonly [] {
    return []
  }
  async setStatus(id: string, status: CoreBlock['status']): Promise<void> {
    if (this.unwritable.has(id)) throw new Error('SQLITE_BUSY')
    this.patch(id, { status })
  }
}

interface Held {
  readonly id: string
  readonly finish: (error?: Error) => void
}

/** Every spawn waits until the spec lets it go. */
class HeldHost implements BlockProcessHost {
  runners: BlockRunnerSnapshot[] = []
  /** Block ids in the order their spawn was asked for. */
  readonly asked: string[] = []
  readonly stopped: string[] = []
  private waiting: readonly Held[] = []

  async list(): Promise<readonly BlockRunnerSnapshot[]> {
    return this.runners
  }
  spawn(input: { runnerId: string }): Promise<void> {
    const id = blockIdFromAddonId(input.runnerId) ?? input.runnerId
    this.asked.push(id)
    return new Promise((resolve, reject) => {
      const finish = (error?: Error): void => {
        this.waiting = this.waiting.filter((held) => held.id !== id)
        if (error !== undefined) return reject(error)
        this.runners = [...this.runners, { name: input.runnerId, state: 'running' }]
        resolve()
      }
      this.waiting = [...this.waiting, { id, finish }]
    })
  }
  async stop(runnerId: string): Promise<void> {
    this.stopped.push(blockIdFromAddonId(runnerId) ?? runnerId)
    this.runners = this.runners.filter((r) => r.name !== runnerId)
  }
  held(): readonly string[] {
    return this.waiting.map((h) => h.id)
  }
  finish(id: string, error?: Error): void {
    const one = this.waiting.find((h) => h.id === id)
    if (one === undefined) throw new Error(`setup: "${id}" is not being launched`)
    one.finish(error)
  }
}

let root: string
let store: MemoryStore
let host: HeldHost
let log: RecordingLogger
let compiled: string[]
/** Runs inside the compile of a block, before it answers. */
let whileCompiling: () => void

function makeSupervisor(): BlockSupervisor {
  return new BlockSupervisor({
    nodeId: 'hub',
    root,
    store,
    host,
    composer: null,
    integrationId: () => null,
    storeLoaded: () => true,
    loadStore: async () => {},
    compile: async (source) => {
      compiled.push(source.code)
      whileCompiling()
      return { ok: true, js: source.code }
    },
    logger: log.logger,
  })
}

const holding = (ids: readonly string[]): Promise<void> =>
  vi.waitFor(() => expect(host.held().toSorted()).toEqual(ids.toSorted()), { interval: 1 })

/** Let every launch go as it arrives, until the pass ends. */
async function letAllGo(pass: Promise<void>): Promise<void> {
  let done = false
  const ended = pass.then(() => {
    done = true
  })
  await vi.waitFor(
    () => {
      for (const id of host.held()) host.finish(id)
      expect(done).toBe(true)
    },
    { interval: 1, timeout: 5_000 },
  )
  await ended
}

const CUT_SHORT = 'core blocks start before the templates reached their instances'

const linesOf = (message: string) => log.lines.filter((l) => l.message === message)

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'core-blocks-queue-'))
  store = new MemoryStore()
  host = new HeldHost()
  log = recordingLogger()
  compiled = []
  whileCompiling = () => {}
})

describe('what counts as an untouched link', () => {
  it('is an instance of the built-in link template whose code is still the generated one', () => {
    expect(isUntouchedLink(link('l'))).toBe(true)
  })

  it('is not one whose code was edited by hand, nor any other block', () => {
    const made = link('l')
    expect(isUntouchedLink({ ...made, code: `${made.code}\n// mine` })).toBe(false)
    expect(isUntouchedLink(codeBlock('c'))).toBe(false)
  })

  it('is not one that carries a second source file', () => {
    const made = link('l')
    const files = { 'index.ts': made.code, 'extra.ts': 'export const a = 1' }
    expect(isUntouchedLink({ ...made, files })).toBe(false)
  })
})

describe('the launch queue', () => {
  it('starts the links before every other block, whatever their names', async () => {
    store.set([codeBlock('a-script'), codeBlock('b-script'), link('y-link'), link('z-link')])
    const pass = makeSupervisor().converge()

    await holding(['y-link', 'z-link'])
    host.finish('y-link')
    await holding(['z-link'])
    // One link is still starting: no other block has been asked for.
    expect(host.asked.toSorted()).toEqual(['y-link', 'z-link'])
    host.finish('z-link')

    await holding(['a-script'])
    host.finish('a-script')
    await holding(['b-script'])
    host.finish('b-script')
    await pass
    expect(host.asked.slice(2)).toEqual(['a-script', 'b-script'])
  })

  it('never has more links starting than the lanes, and one that ends lets the next in', async () => {
    const ids = Array.from({ length: LINK_LAUNCH_LANES + 2 }, (_, i) => `link-${i + 10}`)
    store.set(ids.map((id) => link(id)))
    const pass = makeSupervisor().converge()

    await holding(ids.slice(0, LINK_LAUNCH_LANES))
    expect(compiled).toHaveLength(LINK_LAUNCH_LANES)
    host.finish('link-13')
    await holding([
      ...ids.slice(0, LINK_LAUNCH_LANES).filter((id) => id !== 'link-13'),
      ids[LINK_LAUNCH_LANES] ?? '',
    ])
    await letAllGo(pass)
    expect(host.asked.toSorted()).toEqual(ids)
  })

  it('a launch that fails, even while its failure is written, stops no other block', async () => {
    store.set([link('l1'), link('l2'), codeBlock('script')])
    store.unwritable = new Set(['l1'])
    const pass = makeSupervisor().converge()

    await holding(['l1', 'l2'])
    host.finish('l1', new Error('ENOSPC'))
    host.finish('l2')
    await holding(['script'])
    host.finish('script')
    await pass
    expect(store.get('l2')?.status).toBe('starting')
    expect(store.get('script')?.status).toBe('starting')
    expect(linesOf('core block launch failed, the queue goes on')).toHaveLength(1)
  })

  it('a runner the breaker gave up on is reported, not launched again', async () => {
    store.set([link('dead'), link('fresh')])
    const sup = makeSupervisor()
    await letAllGo(sup.converge())
    host.runners = [{ name: blockAddonId('dead'), state: 'failed' }]
    const second = sup.converge()
    await holding(['fresh'])
    host.finish('fresh')
    await second
    expect(host.asked.filter((id) => id === 'dead')).toHaveLength(1)
    expect(store.get('dead')?.status).toBe('failed')
  })
})

describe('what changes while the queue runs', () => {
  it('a block disabled before its turn is never started', async () => {
    store.set([link('l'), codeBlock('script', { status: 'running' })])
    const pass = makeSupervisor().converge()
    await holding(['l'])
    store.patch('script', { enabled: false, updatedAt: 2 })
    host.finish('l')
    await pass
    expect(host.asked).toEqual(['l'])
    // The row still said what the previous start left there.
    expect(store.get('script')?.status).toBe('stopped')
  })

  it('a block disabled while it compiles is never started', async () => {
    store.set([link('l', { status: 'running' })])
    whileCompiling = () => store.patch('l', { enabled: false, updatedAt: 2 })
    await letAllGo(makeSupervisor().converge())
    expect(host.asked).toEqual([])
    expect(store.get('l')?.status).toBe('stopped')
  })

  it('a status that cannot be written costs no other block its start', async () => {
    store.set([codeBlock('up'), link('l')])
    host.runners = [{ name: blockAddonId('up'), state: 'running' }]
    const sup = makeSupervisor()
    await letAllGo(sup.converge())
    store.set([...store.list(), link('new')])
    store.unwritable = new Set(['up'])
    await letAllGo(sup.converge())
    expect(host.asked).toContain('new')
  })

  it('a block deleted before its turn is never started', async () => {
    store.set([link('l'), codeBlock('script')])
    const pass = makeSupervisor().converge()
    await holding(['l'])
    store.remove('script')
    host.finish('l')
    await pass
    expect(host.asked).toEqual(['l'])
  })

  it('a block saved before its turn starts once, on the saved code', async () => {
    store.set([link('l'), codeBlock('script')])
    const sup = makeSupervisor()
    const pass = sup.converge()
    await holding(['l'])
    store.patch('script', { code: 'export default () => 2', updatedAt: 2 })
    const afterSave = sup.converge()
    host.finish('l')
    await holding(['script'])
    host.finish('script')
    await pass
    await afterSave
    expect(host.asked).toEqual(['l', 'script'])
    expect(host.stopped).toEqual([])
    expect(compiled.at(-1)).toBe('export default () => 2')
  })

  it('a block saved while it starts is restarted on the saved code by the pass that follows', async () => {
    store.set([link('l')])
    const sup = makeSupervisor()
    const pass = sup.converge()
    await holding(['l'])
    store.patch('l', { code: 'export default () => 2', updatedAt: 2 })
    const afterSave = sup.converge()
    host.finish('l')
    await pass
    await letAllGo(afterSave)
    expect(host.stopped).toEqual(['l'])
    expect(host.asked).toEqual(['l', 'l'])
    expect(linesOf('core block runner spawned').map((l) => l.extras?.meta?.['restarted'])).toEqual([
      false,
      true,
    ])
  })

  it('a hub that shuts down starts nothing more', async () => {
    store.set([link('l'), codeBlock('script')])
    const sup = makeSupervisor()
    const pass = sup.converge()
    await holding(['l'])
    sup.stop()
    host.finish('l')
    await pass
    expect(host.asked).toEqual(['l'])
    expect(linesOf('core blocks start queue is empty')).toEqual([])
  })
})

describe('the first pass', () => {
  it('waits for the shipped templates to reach their instances, so no link starts twice', async () => {
    store.set([link('l')])
    const sup = makeSupervisor()
    const reads = vi.spyOn(store, 'list')
    let landed = (): void => {}
    const reexpanded = new Promise<void>((resolve) => {
      landed = resolve
    })
    sup.start(60_000, reexpanded)
    const pass = sup.converge()
    // Every microtask has run: a pass that did not wait has read the blocks by now.
    await new Promise((resolve) => setImmediate(resolve))
    expect(reads).not.toHaveBeenCalled()
    store.patch('l', { code: 'export default () => 2', updatedAt: 2 })
    landed()
    await holding(['l'])
    host.finish('l')
    await pass
    sup.stop()
    expect(host.asked).toEqual(['l'])
    expect(compiled).toEqual(['export default () => 2'])
  })

  it('runs also when that work failed', async () => {
    store.set([link('l')])
    const sup = makeSupervisor()
    sup.start(60_000, Promise.reject(new Error('no templates')))
    await letAllGo(sup.converge())
    sup.stop()
    expect(host.asked).toEqual(['l'])
    expect(linesOf(CUT_SHORT)[0]?.extras?.meta).toEqual({ reason: 'no templates' })
  })

  it('runs also when that work never ends, and says so', async () => {
    store.set([link('l')])
    const reads = vi.spyOn(store, 'list')
    const sup = makeSupervisor()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      sup.start(60_000, new Promise<void>(() => {}))
      await vi.advanceTimersByTimeAsync(TEMPLATES_WAIT_MS - 1)
      expect(reads).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
    } finally {
      vi.useRealTimers()
    }
    expect(reads).toHaveBeenCalled()
    await letAllGo(sup.converge())
    sup.stop()
    expect(host.asked).toEqual(['l'])
    expect(linesOf(CUT_SHORT)).toHaveLength(1)
    expect(String(linesOf(CUT_SHORT)[0]?.extras?.meta?.['reason'])).toContain('not finished')
  })
})

describe('the times it logs', () => {
  it('counts only the processes that were started, and keeps the middle one', () => {
    const spawned = (endedMs: number, isLink: boolean) =>
      ({ link: isLink, outcome: 'spawned', endedMs }) as const
    expect(
      summarizeLaunches([
        spawned(30, true),
        spawned(10, true),
        { link: true, outcome: 'failed', endedMs: 5 },
        spawned(90, false),
        { link: false, outcome: 'dropped', endedMs: 95 },
      ]),
    ).toEqual({
      count: 3,
      links: 2,
      others: 1,
      failed: 1,
      dropped: 1,
      firstMs: 10,
      p50Ms: 30,
      lastMs: 90,
    })
    expect(summarizeLaunches([])).toMatchObject({ count: 0, firstMs: null, lastMs: null })
  })

  it('says for each block what it is and how long each part took, never its values', async () => {
    store.set([link('l'), codeBlock('script')])
    await letAllGo(makeSupervisor().converge())
    const metas = linesOf('core block runner spawned').map((l) => l.extras?.meta)
    expect(metas).toHaveLength(2)
    for (const meta of metas) {
      expect(meta).toMatchObject({
        compile: 'compiled',
        compileMs: expect.any(Number),
        writeMs: expect.any(Number),
        spawnMs: expect.any(Number),
        restarted: false,
      })
    }
    expect(metas.map((m) => m?.['link'])).toEqual([true, false])
    expect(JSON.stringify(log.lines)).not.toContain('AUTOMATION_RECIPE')
  })

  it('says once, when the queue of the start is empty, how it went', async () => {
    store.set([link('l1'), link('l2'), codeBlock('script')])
    const sup = makeSupervisor()
    await letAllGo(sup.converge())
    await sup.converge()
    const summary = linesOf('core blocks start queue is empty')
    expect(summary).toHaveLength(1)
    expect(summary[0]?.extras?.meta).toMatchObject({
      count: 3,
      links: 2,
      others: 1,
      failed: 0,
      lanes: LINK_LAUNCH_LANES,
      firstMs: expect.any(Number),
      p50Ms: expect.any(Number),
      lastMs: expect.any(Number),
    })
  })
})
