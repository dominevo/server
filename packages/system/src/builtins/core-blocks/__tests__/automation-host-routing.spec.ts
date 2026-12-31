/**
 * Where each block runs, and what happens while it moves (D1339): the shared automation host or a
 * process of its own, never both at the same moment and never neither for good.
 */
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { codeFingerprint, generateAutomationBlock } from '@dominevo/types'
import { beforeEach, describe, expect, it } from 'vitest'
import { HOST_FAILED_NOTE } from '../automation-placement.js'
import { BlockSupervisor } from '../block-supervisor.js'
import { automation, link, MemoryStore, recipe, script, World } from './automation-host-world.js'
import { type RecordingLogger, recordingLogger } from './fixtures.js'

let root: string
let store: MemoryStore
let world: World
let log: RecordingLogger
let shared: boolean | 'unreadable'

function makeSupervisor(): BlockSupervisor {
  return new BlockSupervisor({
    nodeId: 'hub',
    root,
    store,
    host: world,
    composer: null,
    automationHost: world,
    alerts: world,
    sharedHostEnabled: async () => {
      if (shared === 'unreadable') throw new Error('SQLITE_BUSY')
      return shared
    },
    integrationId: () => null,
    storeLoaded: () => true,
    loadStore: async () => {},
    compile: async (source) => ({ ok: true, js: source.code }),
    logger: log.logger,
  })
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'core-blocks-hosted-'))
  store = new MemoryStore()
  world = new World()
  log = recordingLogger()
  shared = true
})

const status = (id: string) => store.get(id)?.status
const places = (...ids: string[]) => ids.map((id) => world.where(id))

describe('which plane a block runs on', () => {
  it('an app-made automation goes to the host, a script and a "Run code" step to a process', async () => {
    store.set([
      automation('a'),
      script('s'),
      automation('c', {}, { actions: [{ kind: 'code', code: 'vars.a = 1' }] }),
    ])
    await makeSupervisor().converge()
    expect(places('a', 's', 'c')).toEqual(['host', 'process', 'process'])
    expect(status('a')).toBe('running')
  })

  it('a generated block edited by hand moves to a process, never both at once', async () => {
    store.set([automation('a')])
    const supervisor = makeSupervisor()
    await supervisor.converge()
    store.save('a', { code: `${store.get('a')?.code}\n// by hand` })
    await supervisor.converge()
    expect(places('a')).toEqual(['process'])
    expect(world.events).toEqual(['host-up a', 'host-down a', 'process-up a'])
    expect(world.doubled).toEqual([])
  })

  it('and back: its process is stopped before the host starts it', async () => {
    store.set([automation('a', {}, { actions: [{ kind: 'code', code: 'vars.a = 1' }] })])
    const supervisor = makeSupervisor()
    await supervisor.converge()
    const code = generateAutomationBlock({ name: 'a', recipe: recipe() })
    store.save('a', { code, generatedHash: codeFingerprint(code) })
    await supervisor.converge()
    expect(places('a')).toEqual(['host'])
    expect(world.events).toEqual(['process-up a', 'process-down a', 'host-up a'])
    expect(world.doubled).toEqual([])
    expect(status('a')).toBe('running')
  })

  it('the setting flipped moves every automation, one runtime at a time', async () => {
    store.set([automation('a'), automation('b')])
    const supervisor = makeSupervisor()
    await supervisor.converge()
    shared = false
    await supervisor.converge()
    expect(places('a', 'b')).toEqual(['process', 'process'])
    shared = true
    await supervisor.converge()
    expect(places('a', 'b')).toEqual(['host', 'host'])
    expect(world.doubled).toEqual([])
  })

  it('a setting that cannot be read changes nothing', async () => {
    shared = false
    store.set([automation('a')])
    const supervisor = makeSupervisor()
    await supervisor.converge()
    shared = 'unreadable'
    await supervisor.converge()
    expect(places('a')).toEqual(['process'])
  })

  it('switching a hosted block off stops it alone and says so', async () => {
    store.set([automation('a'), automation('b')])
    const supervisor = makeSupervisor()
    await supervisor.converge()
    store.save('a', { enabled: false })
    await supervisor.converge()
    expect(places('a', 'b')).toEqual(['nowhere', 'host'])
    expect([status('a'), status('b')]).toEqual(['stopped', 'running'])
  })

  it('"restart" rebuilds the runtime of a hosted block', async () => {
    store.set([automation('a')])
    const supervisor = makeSupervisor()
    await supervisor.converge()
    await supervisor.restart('a')
    expect(world.events).toEqual(['host-up a', 'host-down a', 'host-up a'])
  })
})

describe('the package of a block the host runs', () => {
  const dirs = async (): Promise<string[]> => (await fs.readdir(root)).toSorted()

  it('is removed when it moves there, and left nothing to delete later', async () => {
    shared = false
    store.set([automation('a'), automation('b', { enabled: false })])
    const supervisor = makeSupervisor()
    await supervisor.converge()
    // b was switched off before the move: its package is from an earlier run.
    await fs.mkdir(path.join(root, 'b'))
    expect(await dirs()).toEqual(['a', 'b'])
    shared = true
    await supervisor.converge()
    await supervisor.converge()
    expect(await dirs()).toEqual([])
    store.set([])
    await supervisor.converge()
    expect(await dirs()).toEqual([])
  })

  it('is removed when it was already there before this hub started', async () => {
    await fs.mkdir(path.join(root, 'a'), { recursive: true })
    store.set([automation('a')])
    await makeSupervisor().converge()
    expect(await dirs()).toEqual([])
  })
})

describe('while a launch pass is under way', () => {
  it('a block whose own process is still up is not given to the host', async () => {
    store.set([automation('a', {}, { actions: [{ kind: 'code', code: 'vars.a = 1' }] })])
    const supervisor = makeSupervisor()
    await supervisor.converge()
    world.spawnHangs = true
    store.set([...store.list(), script('s')])
    void supervisor.converge()
    await expect.poll(() => status('a')).toBe('running')
    const code = generateAutomationBlock({ name: 'a', recipe: recipe() })
    store.save('a', { code, generatedHash: codeFingerprint(code) })
    void supervisor.converge()
    await expect.poll(() => status('a')).toBe('starting')
    expect(places('a')).toEqual(['process'])
    expect(world.doubled).toEqual([])
    supervisor.stop()
  })
})

describe('links', () => {
  it('reach the host while the scripts are still being launched, links first', async () => {
    world.spawnHangs = true
    store.set([automation('a'), link('z'), script('s')])
    const supervisor = makeSupervisor()
    void supervisor.converge()
    await expect.poll(() => places('a', 'z')).toEqual(['host', 'host'])
    expect(world.applied[0]?.blocks.map((b) => b.id)).toEqual(['z', 'a'])
    expect(places('s')).toEqual(['nowhere'])
    supervisor.stop()
  })
})

describe('the host is not there', () => {
  it('restarting: the whole set is sent again', async () => {
    store.set([automation('a'), automation('b')])
    const supervisor = makeSupervisor()
    await supervisor.converge()
    world.restartHost()
    await supervisor.converge()
    expect(places('a', 'b')).toEqual(['host', 'host'])
  })

  it('unreachable: no block reads running, and nothing is called failed', async () => {
    store.set([automation('a')])
    const supervisor = makeSupervisor()
    await supervisor.converge()
    world.answers = 'no'
    store.set([...store.list(), automation('b')])
    await supervisor.converge()
    expect([status('a'), status('b')]).toEqual(['starting', 'starting'])
    expect(store.get('a')?.lastError).toContain('does not answer')
    expect(places('b')).toEqual(['nowhere'])
  })

  it('still starting: no process is started in its place', async () => {
    world.hostState = 'starting'
    store.set([automation('a')])
    await makeSupervisor().converge()
    expect(places('a')).toEqual(['nowhere'])
    expect(status('a')).toBe('starting')
  })

  it('an answer that was lost: the block is not started elsewhere until the host lets it go', async () => {
    store.set([automation('b')])
    const supervisor = makeSupervisor()
    await supervisor.converge()
    store.set([...store.list(), automation('a')])
    world.answers = 'lost'
    await supervisor.converge()
    expect(places('a')).toEqual(['host'])
    world.answers = 'no'
    shared = false
    await supervisor.converge()
    expect(places('a')).toEqual(['host'])
    expect(status('a')).toBe('starting')
    world.answers = 'yes'
    await supervisor.converge()
    await supervisor.converge()
    expect(places('a')).toEqual(['process'])
    expect(world.doubled).toEqual([])
  })

  it('a supervisor that just started asks the host before it starts a moved block', async () => {
    store.set([automation('a')])
    await makeSupervisor().converge()
    shared = false
    await makeSupervisor().converge()
    expect(places('a')).toEqual(['process'])
    expect(world.events).toEqual(['host-up a', 'host-down a', 'process-up a'])
  })
})

describe('the host is marked failed for good', () => {
  const failHost = (): void => {
    world.hostState = 'failed'
    world.restartHost()
  }

  it('each automation gets a process of its own, and says why', async () => {
    store.set([automation('a'), automation('b')])
    const supervisor = makeSupervisor()
    await supervisor.converge()
    failHost()
    await supervisor.converge()
    await supervisor.converge()
    expect(places('a', 'b')).toEqual(['process', 'process'])
    expect(store.get('a')?.lastError).toBe(HOST_FAILED_NOTE)
  })

  it('when it is back the processes are stopped before the host runs the blocks', async () => {
    store.set([automation('a')])
    const supervisor = makeSupervisor()
    failHost()
    await supervisor.converge()
    world.hostState = 'starting'
    await supervisor.converge()
    expect(places('a')).toEqual(['process'])
    world.hostState = 'running'
    await supervisor.converge()
    expect(places('a')).toEqual(['host'])
    expect(world.doubled).toEqual([])
    expect(store.get('a')?.lastError).toBeUndefined()
  })
})
