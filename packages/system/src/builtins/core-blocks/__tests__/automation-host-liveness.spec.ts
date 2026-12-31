/**
 * The shared host when it does not behave (D1339): deaf, slow, dead in the middle of a move, or
 * gone at the start of the hub. What runs where, what each block may be said to be doing, and how
 * long a block is without a runtime while it changes plane.
 */
import { AUTOMATION_HOST_ALERT_ID, type CoreBlock } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FIRST_APPLY_RETRY_MS } from '../automation-host-converger.js'
import {
  HOST_FALLBACK_MS,
  HOST_PING_INTERVAL_MS,
  HOST_STEADY_MS,
} from '../automation-host-watch.js'
import { MOVE_BATCH_SIZE } from '../automation-moves.js'
import { HOST_FAILED_NOTE } from '../automation-placement.js'
import { BlockSupervisor } from '../block-supervisor.js'
import { automation, MemoryStore, script, World } from './automation-host-world.js'
import { recordingLogger } from './fixtures.js'

// No disk: every wait is then the fake clock's, and the measured times are exact.
vi.mock('../block-build-stamp.js', async (original) => ({
  ...(await original<typeof import('../block-build-stamp.js')>()),
  readBuildStamp: async () => null,
}))
vi.mock('../block-package.js', async (original) => ({
  ...(await original<typeof import('../block-package.js')>()),
  materializeBlock: async (input: { blockId: string }) => ({
    addonId: `core-block-${input.blockId}`,
    addonDir: `/blocks/${input.blockId}`,
  }),
  removeBlockPackage: async () => {},
}))

/** A launch on a hub that is starting: about 2.2 s, eight at a time. */
const LAUNCH_MS = 2_200
const EVERY_MS = 15_000

let store: MemoryStore
let world: World
let shared: boolean
let supervisors: BlockSupervisor[]

function make(extra: { openAlerts?: () => Promise<readonly string[]> } = {}): BlockSupervisor {
  const supervisor = new BlockSupervisor({
    ...extra,
    nodeId: 'hub',
    root: '/blocks',
    store,
    host: world,
    composer: null,
    automationHost: world,
    alerts: world,
    sharedHostEnabled: async () => shared,
    integrationId: () => null,
    storeLoaded: () => true,
    loadStore: async () => {},
    compile: async (source) => ({ ok: true, js: source.code }),
    logger: recordingLogger().logger,
  })
  supervisors.push(supervisor)
  return supervisor
}

const run = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)

/** A started supervisor, its first converge and first question answered. */
async function started(): Promise<BlockSupervisor> {
  const supervisor = make()
  supervisor.start(EVERY_MS)
  await run(HOST_PING_INTERVAL_MS)
  return supervisor
}

const status = (id: string) => store.get(id)?.status
const places = (...ids: string[]) => ids.map((id) => world.where(id))
const many = (count: number, over: (i: number) => CoreBlock | null = () => null): CoreBlock[] =>
  Array.from({ length: count }, (_, i) => over(i) ?? automation(`a${String(i).padStart(3, '0')}`))
const coded = (id: string): CoreBlock =>
  automation(id, {}, { actions: [{ kind: 'code', code: 'vars.a = 1' }] })
const locking = (id: string): CoreBlock =>
  automation(
    id,
    {},
    {
      actions: [{ kind: 'command', actionId: 'lock.lock', target: { kind: 'devices', ids: [4] } }],
    },
  )

beforeEach(() => {
  vi.useFakeTimers({
    now: 0,
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'],
  })
  store = new MemoryStore()
  world = new World()
  shared = true
  supervisors = []
})

afterEach(() => {
  for (const supervisor of supervisors) supervisor.stop()
  vi.useRealTimers()
})

describe('a host that does not answer', () => {
  it('is left alone while it is only slow: a 20 s stall costs no restart', async () => {
    store.set([automation('a')])
    await started()
    world.frozen = true
    await run(20_000)
    expect(status('a')).toBe('starting')
    world.frozen = false
    await run(60_000)
    expect([world.restarts, status('a')]).toEqual([0, 'running'])
    expect(world.raised).toEqual([])
  })

  it('is left alone when it is slow for 20 s at the start of the hub', async () => {
    store.set([automation('a')])
    world.frozen = true
    make().start(EVERY_MS)
    await run(20_000)
    world.frozen = false
    await run(60_000)
    expect([world.restarts, status('a'), places('a')[0]]).toEqual([0, 'running', 'host'])
  })

  it('is given a minute to answer for the first time, for a hub that is starting', async () => {
    store.set([automation('a')])
    world.frozen = true
    make().start(EVERY_MS)
    await run(80_000)
    expect(world.restarts).toBe(0)
    await run(30_000)
    expect(world.restarts).toBe(1)
  })

  it('is restarted after four misses, the operator told, and cleared when it answers', async () => {
    store.set([automation('a')])
    const supervisor = await started()
    world.frozen = true
    await run(34_000)
    expect(world.restarts).toBe(0)
    expect(status('a')).toBe('starting')
    expect(store.get('a')?.lastError).toContain('does not answer')
    expect(supervisor.notRunningReason('a')).toContain('does not answer')
    world.cleared.length = 0
    await run(16_000)
    expect(world.restarts).toBe(1)
    expect(world.raised.map((a) => a.runnerId)).toEqual([AUTOMATION_HOST_ALERT_ID])
    await run(20_000)
    expect([status('a'), places('a')[0]]).toEqual(['running', 'host'])
    expect(supervisor.notRunningReason('a')).toBeNull()
    // Not at the first answer: once it has been steady.
    expect(world.cleared).not.toContain(AUTOMATION_HOST_ALERT_ID)
    await run(HOST_STEADY_MS)
    expect(world.cleared).toContain(AUTOMATION_HOST_ALERT_ID)
  })

  it('a miss starts the steady time over', async () => {
    store.set([automation('a')])
    await started()
    world.frozen = true
    await run(50_000)
    expect(world.restarts).toBe(1)
    world.cleared.length = 0
    await run(8 * 60_000)
    world.frozen = true
    await run(20_000)
    world.frozen = false
    await run(5 * 60_000)
    expect(world.cleared).not.toContain(AUTOMATION_HOST_ALERT_ID)
    await run(6 * 60_000)
    expect(world.cleared).toContain(AUTOMATION_HOST_ALERT_ID)
  })

  it('that stops answering every few minutes is left out, under one alert', async () => {
    store.set([automation('a')])
    await started()
    world.cleared.length = 0
    for (let time = 0; time < 3; time += 1) {
      world.frozen = true
      await run(60_000)
      await run(4 * 60_000)
    }
    expect(world.restarts).toBe(3)
    expect(places('a')).toEqual(['process'])
    expect(world.raised.map((a) => [a.runnerId, a.notice])).toEqual([
      [AUTOMATION_HOST_ALERT_ID, 'host-restarted'],
      [AUTOMATION_HOST_ALERT_ID, 'host-left-out'],
    ])
    expect(world.cleared).not.toContain(AUTOMATION_HOST_ALERT_ID)
  })

  it('that leaves no process when its restart fails: its automations run on their own', async () => {
    store.set([automation('a')])
    await started()
    const restart = world.restart.bind(world)
    world.restart = async () => {
      world.hostMissing = true
      world.restartHost()
      throw new Error('not spawned')
    }
    world.frozen = true
    await run(60_000)
    expect(places('a')).toEqual(['process'])
    expect(world.raised.map((a) => a.notice)).toEqual(['host-left-out'])
    await run(HOST_FALLBACK_MS)
    expect(places('a')).toEqual(['process'])
    world.restart = restart
    world.frozen = false
    await run(HOST_FALLBACK_MS)
    expect(places('a')).toEqual(['host'])
    expect(world.doubled).toEqual([])
  })

  it('keeps failing: every automation gets its own process, then the host is tried again', async () => {
    store.set([automation('a')])
    await started()
    world.frozen = true
    world.staysFrozen = true
    world.cleared.length = 0
    await run(6 * 60_000)
    expect(places('a')).toEqual(['process'])
    expect(store.get('a')?.lastError).toBe(HOST_FAILED_NOTE)
    expect(world.restarts).toBe(3)
    expect(world.cleared).not.toContain(AUTOMATION_HOST_ALERT_ID)
    world.frozen = false
    world.staysFrozen = false
    await run(HOST_FALLBACK_MS + HOST_STEADY_MS)
    expect(places('a')).toEqual(['host'])
    expect(world.cleared).toContain(AUTOMATION_HOST_ALERT_ID)
    expect(world.doubled).toEqual([])
  })

  it('with the setting turned off: its process is ended first, then each block gets its own', async () => {
    store.set([automation('a'), automation('b')])
    await started()
    world.frozen = true
    shared = false
    await run(60_000)
    expect(places('a', 'b')).toEqual(['process', 'process'])
    expect(world.events.indexOf('host-restarted')).toBeLessThan(
      world.events.indexOf('process-up a'),
    )
    expect(world.doubled).toEqual([])
  })

  it('that cannot be restarted keeps its blocks: none is started twice', async () => {
    store.set([automation('a')])
    await started()
    world.frozen = true
    world.restart = async () => {
      throw new Error('not restarted')
    }
    shared = false
    await run(120_000)
    expect(places('a')).toEqual(['host'])
    expect(status('a')).toBe('starting')
  })

  // Before: the click restarted the whole host, so every other automation with it.
  it('"restart" of one automation then answers busy and restarts nothing else', async () => {
    store.set([automation('a'), automation('b')])
    const supervisor = await started()
    world.frozen = true
    const answer = expect(supervisor.restart('a')).rejects.toThrow('busy')
    await run(20_000)
    await answer
    expect(world.restarts).toBe(0)
    world.frozen = false
    world.applied.length = 0
    await run(60_000)
    expect(world.applied.flatMap((input) => input.restartBlockIds)).toEqual(['a'])
    expect([world.restarts, places('b')[0]]).toEqual([0, 'host'])
    expect(world.raised).toEqual([])
  })

  it('"restart" pressed again and again on a host that refuses does not restart it', async () => {
    store.set([automation('a'), automation('b')])
    const supervisor = await started()
    world.applyFails = true
    for (let time = 0; time < 6; time += 1) {
      await expect(supervisor.restart('a')).rejects.toThrow('busy')
    }
    await run(HOST_PING_INTERVAL_MS)
    expect(world.restarts).toBe(0)
  })

  it('that answers but refuses the automations is restarted, and the operator told', async () => {
    store.set([automation('a')])
    await started()
    world.applyFails = true
    await run(2 * 60_000)
    expect(world.restarts).toBe(1)
    expect(world.raised.map((a) => a.notice)).toEqual(['host-restarted'])
    expect([status('a'), places('a')[0]]).toEqual(['running', 'host'])
  })

  it('that answers but never takes them within 15 s is restarted', async () => {
    store.set([automation('a')])
    await started()
    world.applyDelays = Array.from({ length: 20 }, () => 20_000)
    await run(3 * 60_000)
    expect(world.restarts).toBe(1)
    expect([status('a'), places('a')[0]]).toEqual(['running', 'host'])
  })

  it('that keeps refusing them is left out: every automation gets a process', async () => {
    store.set([automation('a')])
    await started()
    world.cleared.length = 0
    world.applyFails = true
    world.applyStaysBroken = true
    await run(8 * 60_000)
    expect(world.restarts).toBe(3)
    expect(places('a')).toEqual(['process'])
    expect(world.raised.map((a) => a.notice)).toEqual(['host-restarted', 'host-left-out'])
    expect(world.cleared).not.toContain(AUTOMATION_HOST_ALERT_ID)
  })

  it('that is slow to take them once, then does, is left alone', async () => {
    store.set([automation('a')])
    await started()
    world.applyDelays = [20_000]
    await run(3 * 60_000)
    expect([world.restarts, status('a'), places('a')[0]]).toEqual([0, 'running', 'host'])
    expect(world.raised).toEqual([])
  })

  it('that refuses the quick first tries of a hub start is not restarted for those', async () => {
    store.set([automation('a')])
    world.applyFails = true
    make().start(EVERY_MS)
    await run(30_000)
    expect(world.restarts).toBe(0)
  })

  it('counts as steady only from when it has its automations again', async () => {
    store.set([automation('a')])
    await started()
    world.frozen = true
    world.staysFrozen = true
    await run(6 * 60_000)
    expect(places('a')).toEqual(['process'])
    // It answers again, with nothing to run, for the rest of the time it is left out.
    world.frozen = false
    world.staysFrozen = false
    world.restartHost()
    world.cleared.length = 0
    for (let time = 0; time < 400 && places('a')[0] !== 'host'; time += 1) {
      await run(HOST_PING_INTERVAL_MS)
    }
    expect(places('a')).toEqual(['host'])
    await run(HOST_STEADY_MS - 60_000)
    expect(world.cleared).not.toContain(AUTOMATION_HOST_ALERT_ID)
    await run(2 * 60_000)
    expect(world.cleared).toContain(AUTOMATION_HOST_ALERT_ID)
  })

  it('a block deleted meanwhile is gone with it, and runs nowhere', async () => {
    store.set([automation('a'), automation('b')])
    await started()
    world.frozen = true
    await run(10_000)
    store.set([automation('b')])
    await run(80_000)
    expect(places('a', 'b')).toEqual(['nowhere', 'host'])
    expect(world.raised.map((a) => a.runnerId)).toEqual([AUTOMATION_HOST_ALERT_ID])
  })

  it('never holds back a "Run code" automation', async () => {
    store.set([automation('a'), coded('c')])
    world.frozen = true
    make().start(EVERY_MS)
    await run(100)
    expect(places('a', 'c')).toEqual(['nowhere', 'process'])
  })
})

describe('what a hosted block may be said to be doing', () => {
  it('after a hub start a persisted "running" reads starting until the host answered', async () => {
    store.set([automation('a', { status: 'running' })])
    const supervisor = make()
    supervisor.start(EVERY_MS, new Promise<void>(() => {}))
    await run(1)
    expect(status('a')).toBe('starting')
    expect(supervisor.notRunningReason('a')).toContain('waiting for the shared automation host')
    await run(EVERY_MS * 2)
    expect([status('a'), supervisor.notRunningReason('a')]).toEqual(['running', null])
  })

  it('a host process that is down reads starting, not running', async () => {
    store.set([automation('a')])
    await started()
    world.hostState = 'crashed'
    world.restartHost()
    await run(HOST_PING_INTERVAL_MS)
    expect(status('a')).toBe('starting')
    expect(store.get('a')?.lastError).toContain('not running')
  })

  it('a first apply that fails is tried again within seconds', async () => {
    store.set([automation('a')])
    world.answers = 'no'
    await make().converge()
    world.answers = 'yes'
    await run(FIRST_APPLY_RETRY_MS[0] ?? 0)
    expect([status('a'), places('a')[0]]).toEqual(['running', 'host'])
  })

  it('a host the supervisor refused counts as failed', async () => {
    store.set([automation('a')])
    await started()
    world.hostState = 'refused'
    world.restartHost()
    await run(EVERY_MS * 2)
    expect(places('a')).toEqual(['process'])
    expect(store.get('a')?.lastError).toBe(HOST_FAILED_NOTE)
  })

  it('a block that stops for good raises an alert, cleared when it runs again', async () => {
    store.set([automation('a'), automation('b')])
    world.broken.add('a')
    await started()
    await run(EVERY_MS * 10)
    expect(status('a')).toBe('failed')
    expect(world.raised.map((a) => [a.runnerId, a.name])).toEqual([['core-block-a', 'a']])
    world.broken.delete('a')
    world.cleared.length = 0
    store.save('a', {})
    await run(EVERY_MS)
    expect([status('a'), world.cleared]).toEqual(['running', ['core-block-a']])
  })

  it('the alert of a block that stopped for good ends when it is deleted', async () => {
    store.set([automation('a'), automation('b')])
    world.broken.add('a')
    await started()
    await run(EVERY_MS * 10)
    world.cleared.length = 0
    store.set([automation('b')])
    await run(EVERY_MS)
    expect(world.cleared).toEqual(['core-block-a'])
  })
})

describe('moving many automations', () => {
  const COUNT = 90

  it('to processes and back, a batch at a time, guards first', async () => {
    store.set([...many(COUNT - 1), locking('zz-lock')])
    await started()
    world.spawnMs = LAUNCH_MS
    world.timeline.length = 0
    world.events.length = 0
    shared = false
    await run(EVERY_MS * 4)
    expect(store.list().filter((b) => world.where(b.id) !== 'process')).toEqual([])
    expect(world.events.indexOf('process-up zz-lock')).toBeLessThan(MOVE_BATCH_SIZE * 2)
    expect(world.mostDownAtOnce()).toBeLessThanOrEqual(MOVE_BATCH_SIZE)
    expect(world.longestOutageMs()).toBe(LAUNCH_MS)
    world.timeline.length = 0
    shared = true
    await run(EVERY_MS)
    expect(store.list().filter((b) => world.where(b.id) !== 'host')).toEqual([])
    expect(world.mostDownAtOnce()).toBeLessThanOrEqual(MOVE_BATCH_SIZE)
    expect(world.longestOutageMs()).toBe(0)
    expect(world.doubled).toEqual([])
  })

  it('off a deaf host: everything is down, locks are started first', async () => {
    store.set([...many(COUNT - 1), locking('zz-lock')])
    await started()
    world.spawnMs = LAUNCH_MS
    world.frozen = true
    shared = false
    world.events.length = 0
    await run(EVERY_MS * 8)
    expect(store.list().filter((b) => world.where(b.id) !== 'process')).toEqual([])
    expect(world.events.indexOf('process-up zz-lock')).toBeLessThan(MOVE_BATCH_SIZE + 1)
    // Eight at a time: the last of the 90 is up twelve launches after the restart.
    const at = (event: string): number => world.timeline.findLast((t) => t.event === event)?.at ?? 0
    const last = Math.max(...world.timeline.map((t) => t.at))
    expect(last - at('host-restarted')).toBe(Math.ceil(COUNT / MOVE_BATCH_SIZE) * LAUNCH_MS)
  })

  it('a host that refuses the batch in hand stops the move: it is not asked again and again', async () => {
    store.set(many(30))
    const supervisor = await started()
    const apply = world.apply.bind(world)
    let refused = 0
    world.apply = async (input) => {
      // A move that did not stop would ask without end: give it an answer after a few.
      if (refused >= 20) return apply(input)
      refused += 1
      throw new Error('not now')
    }
    shared = false
    await supervisor.converge()
    expect(refused).toBe(1)
    expect(world.processes.size).toBe(0)
  })

  it('the host dies in the middle of a batch: the rest is started at once, none twice', async () => {
    store.set(many(30))
    await started()
    world.spawnMs = LAUNCH_MS
    shared = false
    await run(EVERY_MS)
    world.hostState = 'crashed'
    world.restartHost()
    await run(EVERY_MS * 3)
    expect(store.list().filter((b) => world.where(b.id) !== 'process')).toEqual([])
    expect(world.doubled).toEqual([])
  })

  it('the hub restarts in the middle of a move: the next one finishes it', async () => {
    store.set([...many(30), script('s')])
    const first = await started()
    world.spawnMs = LAUNCH_MS
    shared = false
    await run(EVERY_MS)
    first.stop()
    world.processes.clear()
    world.restartHost()
    make().start(EVERY_MS)
    await run(EVERY_MS * 30)
    expect(store.list().filter((b) => world.where(b.id) !== 'process')).toEqual([])
    expect(world.doubled).toEqual([])
  })
})

describe('the setting turned off while a launch pass is under way', () => {
  const HOSTED = 41

  /** The hub starting: a long queue of scripts behind automations the host already runs. */
  async function starting(): Promise<BlockSupervisor> {
    store.set([...many(HOSTED), ...many(80, (i) => script(`s${String(i).padStart(2, '0')}`))])
    world.spawnMs = LAUNCH_MS
    const supervisor = make()
    supervisor.start(EVERY_MS)
    await run(5_000)
    expect(world.inHost.size).toBe(HOSTED)
    world.timeline.length = 0
    shared = false
    return supervisor
  }

  async function movedInBatches(): Promise<void> {
    await run(EVERY_MS * 30)
    expect(store.list().filter((b) => world.where(b.id) !== 'process')).toEqual([])
    const hostedDown = world.timeline.filter((t) => t.event.startsWith('host-down'))
    expect(hostedDown).toHaveLength(HOSTED)
    expect(new Set(hostedDown.map((t) => t.at)).size).toBeGreaterThanOrEqual(
      Math.ceil(HOSTED / MOVE_BATCH_SIZE),
    )
    expect(world.doubled).toEqual([])
  }

  it('is not acted on before the next plan: asked for in the middle of the queue', async () => {
    const supervisor = await starting()
    void supervisor.converge()
    await run(1_000)
    expect(world.inHost.size).toBe(HOSTED)
    await movedInBatches()
  })

  it('is not acted on before the next plan: an overlapping tick of the timer', async () => {
    await starting()
    await run(EVERY_MS)
    expect(world.inHost.size).toBe(HOSTED)
    await movedInBatches()
  })

  it('is not acted on by a host pass that runs while the plan is still being made', async () => {
    store.set(many(HOSTED))
    const supervisor = await started()
    const list = world.list.bind(world)
    let release = (): void => {}
    let parked = false
    // The launch pass has read the setting and waits for the runners; a host pass overtakes it.
    world.list = async () => {
      if (parked) return list()
      parked = true
      await new Promise<void>((resolve) => {
        release = resolve
      })
      return list()
    }
    shared = false
    const first = supervisor.converge()
    await run(10)
    const second = supervisor.converge()
    await run(1_000)
    expect(world.inHost.size).toBe(HOSTED)
    release()
    await run(EVERY_MS * 2)
    await Promise.all([first, second])
    expect(world.doubled).toEqual([])
  })

  it('sends nothing to the host before the first plan has read it', async () => {
    store.set(many(3))
    shared = false
    const supervisor = make()
    const first = supervisor.converge()
    const second = supervisor.converge()
    await run(1_000)
    await Promise.all([first, second])
    expect(world.applied.flatMap((input) => input.blocks)).toEqual([])
    expect(world.doubled).toEqual([])
  })
})

describe('the alerts of blocks deleted while the hub was down', () => {
  it('end at the start, once the alert centre answers', async () => {
    store.set([automation('off', { enabled: false })])
    let asked = 0
    const supervisor = make({
      openAlerts: async () => {
        asked += 1
        return asked === 1 ? [] : ['core-block-gone', 'core-block-off', 'automation-host-answering']
      },
    })
    supervisor.start(EVERY_MS)
    await run(EVERY_MS * 5)
    // A switched-off block is not failing either: its alert ends with the deleted one's.
    expect(world.cleared.filter((id) => id !== AUTOMATION_HOST_ALERT_ID)).toEqual([
      'core-block-gone',
      'core-block-off',
    ])
    expect(asked).toBe(2)
  })

  // The alert was raised before the hub restarted: nothing in memory says so.
  it.each([
    ['switched off', (): void => store.save('a', { enabled: false })],
    ['deleted', (): void => store.set([automation('b')])],
  ])('end when the block is %s after the start', async (_how, change) => {
    store.set([automation('a'), automation('b')])
    world.broken.add('a')
    const supervisor = make({ openAlerts: async () => ['core-block-a'] })
    supervisor.start(EVERY_MS)
    await run(EVERY_MS)
    expect([world.raised, world.cleared.includes('core-block-a')]).toEqual([[], false])
    change()
    await run(EVERY_MS * 3)
    expect(world.cleared.filter((id) => id === 'core-block-a')).toEqual(['core-block-a'])
  })
})
