/**
 * The supervisor is the piece that makes a stored block a running process, so
 * the tests below are mostly about the ways a block can fail to run. The one
 * thing this feature must never do is be quiet about that: an operator who
 * enables a block and sees nothing has no way to tell "it runs and does
 * nothing" from "nothing ever started it".
 *
 * `CrashSupervisor` itself is NOT faked here — it is not in this layer at all.
 * The supervisor asks the real process host for runner states and translates
 * them; the bounding of a runaway block is `process-service`'s, and is covered
 * where it lives (`crash-supervisor.spec.ts`, `block-runner-e2e.spec.ts`).
 */

import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  COMPOSER_RUNNER_ID,
  type ComposerApplyInput,
  type ComposerApplyResult,
  type ComposerUnreadableBlock,
  type CoreBlock,
  ROOM_EXAMPLE_MOTION_SOURCES,
  ROOM_EXAMPLE_TEMPERATURE_SOURCES,
  ROOM_OCCUPANCY_WINDOW_MS,
  roomCompositionExample,
} from '@dominevo/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { blockAddonId } from '../block-package.js'
import {
  type BlockProcessHost,
  type BlockRunnerSnapshot,
  BlockSupervisor,
  type ComposerPort,
} from '../block-supervisor.js'
import { blockCompilerStamp } from '../compile-block.js'
import { CoreBlockStore } from '../core-block-store.js'
import { coreBlocksRecordKinds } from '../record-kinds.js'
import { coreBlockRecordsHarness, recordingLogger } from './fixtures.js'

const { logger, lines: logLines } = recordingLogger()

function makeBlock(over: Partial<CoreBlock> = {}): CoreBlock {
  return {
    id: 'b1',
    name: 'Block One',
    code: 'export default () => {}',
    enabled: true,
    createdAt: 1,
    updatedAt: 1,
    createdBy: 'u1',
    status: 'stopped',
    lastChangedAt: 1,
    ...over,
  }
}

/** A store stub with the two methods the supervisor uses, plus a record of
 *  every status write so a test can assert what the operator would see. */
class FakeStore {
  private blocks: CoreBlock[] = []
  readonly statusWrites: Array<{ blockId: string; status: string; error?: string }> = []

  setBlocks(blocks: readonly CoreBlock[]): void {
    this.blocks = [...blocks]
  }
  /** Edit a stored block the way `CoreBlockStore.update` does — the patch is
   *  author-authored fields only, so `status` survives. Tests that re-`setBlocks`
   *  a whole block would silently reset the status and stop testing anything. */
  patch(blockId: string, patch: Partial<CoreBlock>): void {
    this.blocks = this.blocks.map((b) => (b.id === blockId ? { ...b, ...patch } : b))
  }
  unreadable: ComposerUnreadableBlock[] = []
  unreadableCompositions(): readonly ComposerUnreadableBlock[] {
    return this.unreadable
  }
  list(): readonly CoreBlock[] {
    return this.blocks
  }
  get(blockId: string): CoreBlock | null {
    return this.blocks.find((b) => b.id === blockId) ?? null
  }
  async setStatus(blockId: string, status: CoreBlock['status'], error?: string): Promise<void> {
    this.statusWrites.push({ blockId, status, ...(error !== undefined ? { error } : {}) })
    this.blocks = this.blocks.map((b) =>
      b.id === blockId
        ? {
            ...b,
            status,
            ...(error !== undefined ? { lastError: error } : { lastError: undefined }),
          }
        : b,
    )
  }
}

class FakeHost implements BlockProcessHost {
  runners: BlockRunnerSnapshot[] = []
  readonly spawned: Array<{ runnerId: string; addonId: string; addonDir: string }> = []
  readonly stopped: string[] = []
  spawnError: string | null = null

  async list(): Promise<readonly BlockRunnerSnapshot[]> {
    return this.runners
  }
  async spawn(input: { runnerId: string; addonId: string; addonDir: string }): Promise<void> {
    if (this.spawnError !== null) throw new Error(this.spawnError)
    this.spawned.push(input)
    this.runners = [...this.runners, { name: input.runnerId, state: 'starting' }]
  }
  async stop(runnerId: string): Promise<void> {
    this.stopped.push(runnerId)
    this.runners = this.runners.filter((r) => r.name !== runnerId)
  }
}

let root: string
let store: FakeStore
let host: FakeHost
let compiles: string[]

interface SupervisorOverrides {
  readonly nodeId?: string
  readonly compileFails?: string
  /** What `compilerStamp` answers; `'throws'` makes it throw. Absent: the dep is not given. */
  readonly compilerStamp?: string
  readonly composer?: ComposerPort | null
  readonly integrationId?: string | null
  readonly storeLoaded?: boolean
  readonly afterPass?: () => void
}

function makeSupervisor(overrides: SupervisorOverrides = {}): BlockSupervisor {
  const named = overrides.compilerStamp
  const stamp =
    named === undefined
      ? undefined
      : async (): Promise<string> => {
          if (named === 'throws') throw new Error('types package not found')
          return named
        }
  return new BlockSupervisor({
    nodeId: overrides.nodeId ?? 'hub',
    root,
    store,
    host,
    composer: overrides.composer ?? null,
    integrationId: () =>
      overrides.integrationId === undefined ? 'int_blocks' : overrides.integrationId,
    storeLoaded: () => overrides.storeLoaded ?? true,
    loadStore: async () => {},
    ...(overrides.afterPass === undefined ? {} : { afterPass: overrides.afterPass }),
    ...(stamp !== undefined ? { compilerStamp: stamp } : {}),
    compile: async (source) => {
      compiles.push(source.code)
      return overrides.compileFails !== undefined
        ? { ok: false, error: overrides.compileFails }
        : { ok: true, js: `/* compiled */ ${source.code}` }
    },
    logger,
  })
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'core-blocks-'))
  store = new FakeStore()
  host = new FakeHost()
  compiles = []
})

describe('converge — bringing enabled blocks up', () => {
  it('materialises and spawns an enabled block placed here', async () => {
    store.setBlocks([makeBlock()])
    await makeSupervisor().converge()

    expect(host.spawned).toHaveLength(1)
    expect(host.spawned[0]!.runnerId).toBe(blockAddonId('b1'))
    // The package the runner will read must actually be on disk — a spawn
    // against a directory that does not exist fails inside the child, far
    // from here.
    const manifest = JSON.parse(
      await fs.readFile(path.join(host.spawned[0]!.addonDir, 'package.json'), 'utf-8'),
    ) as { dominevo: { addons: Array<{ entry: string }> } }
    const entry = manifest.dominevo.addons[0]!.entry
    await expect(fs.access(path.resolve(host.spawned[0]!.addonDir, entry))).resolves.toBeUndefined()
    expect(store.statusWrites).toContainEqual({ blockId: 'b1', status: 'starting' })
  })

  it('materialises the block settings form into the wrapper, so its password is keychain-backed at runtime (D880)', async () => {
    store.setBlocks([
      makeBlock({
        settingsSchema: {
          sections: [
            { id: 's', title: 'S', fields: [{ type: 'password', key: 'pw', label: 'Password' }] },
          ],
        },
      }),
    ])
    await makeSupervisor().converge()
    const wrapper = await fs.readFile(path.join(root, 'b1', 'dist', 'index.js'), 'utf-8')
    expect(wrapper).toContain('"type":"password"')
  })

  it('does not respawn a block that is already running', async () => {
    store.setBlocks([makeBlock()])
    const sup = makeSupervisor()
    await sup.converge()
    host.runners = [{ name: blockAddonId('b1'), state: 'running' }]
    await sup.converge()

    expect(host.spawned).toHaveLength(1)
    expect(host.stopped).toHaveLength(0)
  })

  it('restarts a block whose code changed', async () => {
    store.setBlocks([makeBlock()])
    const sup = makeSupervisor()
    await sup.converge()
    host.runners = [{ name: blockAddonId('b1'), state: 'running' }]

    store.patch('b1', { code: 'export default () => 1', updatedAt: 2 })
    await sup.converge()

    expect(host.stopped).toEqual([blockAddonId('b1')])
    expect(host.spawned).toHaveLength(2)
    const js = await fs.readFile(path.join(root, 'b1', 'dist', 'block.js'), 'utf-8')
    expect(js).toContain('export default () => 1')
  })
})

describe('converge — taking blocks down', () => {
  it('stops the runner of a disabled block and reports it stopped', async () => {
    store.setBlocks([makeBlock()])
    const sup = makeSupervisor()
    await sup.converge()
    host.runners = [{ name: blockAddonId('b1'), state: 'running' }]

    store.patch('b1', { enabled: false })
    await sup.converge()

    expect(host.stopped).toEqual([blockAddonId('b1')])
    expect(store.statusWrites.at(-1)).toEqual({ blockId: 'b1', status: 'stopped' })
  })

  it('stops a runner whose block no longer exists', async () => {
    // A block deleted while its runner was up: nothing in the store points at
    // it, so only the runner name can identify it.
    host.runners = [{ name: blockAddonId('ghost'), state: 'running' }]
    store.setBlocks([])
    await makeSupervisor().converge()

    expect(host.stopped).toEqual([blockAddonId('ghost')])
  })

  it('leaves runners that are not blocks alone', async () => {
    host.runners = [{ name: 'pipeline-orchestrator', state: 'running' }]
    store.setBlocks([])
    await makeSupervisor().converge()

    expect(host.stopped).toEqual([])
  })
})

describe('converge — the ways a block does not run', () => {
  it('marks a block that does not compile failed, and never spawns it', async () => {
    store.setBlocks([makeBlock()])
    await makeSupervisor({ compileFails: 'Unexpected token }' }).converge()

    expect(host.spawned).toEqual([])
    expect(store.statusWrites).toEqual([
      { blockId: 'b1', status: 'failed', error: 'the block does not compile: Unexpected token }' },
    ])
  })

  it('reports a spawn that threw, instead of leaving the block "starting" forever', async () => {
    store.setBlocks([makeBlock()])
    host.spawnError = 'ENOSPC: no space left on device'
    await makeSupervisor().converge()

    const write = store.statusWrites.at(-1)
    expect(write?.status).toBe('failed')
    expect(write?.error).toContain('ENOSPC')
  })

  it('treats "already running" as the outcome it wanted, not a failure', async () => {
    // A converge that raced a write finds the runner already up. Reporting
    // `failed` there would tell the operator a running block is broken.
    store.setBlocks([makeBlock()])
    host.spawnError = 'Runner "core-block-b1" already running'
    await makeSupervisor().converge()

    expect(store.statusWrites.at(-1)?.status).toBe('starting')
  })
})

describe('converge — reading the runner state back', () => {
  const cases: ReadonlyArray<readonly [BlockRunnerSnapshot['state'], CoreBlock['status']]> = [
    ['starting', 'starting'],
    ['running', 'running'],
    ['crashed', 'starting'],
    ['failed', 'failed'],
  ]

  for (const [runnerState, blockStatus] of cases) {
    it(`maps runner "${runnerState}" to block "${blockStatus}"`, async () => {
      store.setBlocks([makeBlock()])
      const sup = makeSupervisor()
      await sup.converge()
      host.runners = [{ name: blockAddonId('b1'), state: runnerState }]
      await sup.converge()

      expect(store.statusWrites.at(-1)?.status).toBe(blockStatus)
    })
  }

  it('explains a failed runner rather than just flagging it', async () => {
    store.setBlocks([makeBlock()])
    const sup = makeSupervisor()
    await sup.converge()
    host.runners = [{ name: blockAddonId('b1'), state: 'failed' }]
    await sup.converge()

    expect(store.statusWrites.at(-1)?.error).toMatch(/crash/i)
  })

  it('writes a status only when it changed', async () => {
    // Every write is a row rewrite AND moves `lastChangedAt`; a converge loop
    // that wrote every tick would make "last changed" meaningless.
    store.setBlocks([makeBlock()])
    const sup = makeSupervisor()
    await sup.converge()
    host.runners = [{ name: blockAddonId('b1'), state: 'running' }]
    await sup.converge()
    const afterFirstRunning = store.statusWrites.length
    await sup.converge()
    await sup.converge()

    expect(store.statusWrites.length).toBe(afterFirstRunning)
  })
})

describe('restart — the one nudge the operator gets', () => {
  it('stops the runner and brings it straight back', async () => {
    store.setBlocks([makeBlock()])
    const sup = makeSupervisor()
    await sup.converge()
    host.runners = [{ name: blockAddonId('b1'), state: 'running' }]

    await sup.restart('b1')

    expect(host.stopped).toEqual([blockAddonId('b1')])
    // Two spawns: the initial converge, and the one the restart forced. A
    // restart that only stopped would leave the block dead until the next
    // 15s tick — which reads as "the button killed my script".
    expect(host.spawned).toHaveLength(2)
    expect(host.runners.some((r) => r.name === blockAddonId('b1'))).toBe(true)
  })

  it('re-materialises the package rather than reusing the last spawn', async () => {
    // The whole point of forgetting `materialized` is that the code on disk is
    // written again. A restart that reused a stale package would run the source
    // the operator just replaced, and report `running` while doing it.
    store.setBlocks([makeBlock()])
    const sup = makeSupervisor()
    await sup.converge()
    host.runners = [{ name: blockAddonId('b1'), state: 'running' }]
    store.patch('b1', { code: 'export default () => () => {}', updatedAt: 2 })

    await sup.restart('b1')

    const dir = host.spawned.at(-1)?.addonDir
    expect(dir).toBeDefined()
    const js = await fs.readFile(path.join(dir ?? '', 'dist', 'block.js'), 'utf-8')
    expect(js).toContain('export default () => () => {}')
  })

  it('starts a block whose runner was already gone', async () => {
    // A stop that throws (or a runner that had already died) must not abort the
    // pass — the operator pressed restart to end up running, not to be told the
    // stop failed.
    store.setBlocks([makeBlock()])
    const sup = makeSupervisor()
    await sup.converge()
    host.runners = []

    await sup.restart('b1')

    expect(host.spawned).toHaveLength(2)
  })

  it('does NOT resurrect a disabled block', async () => {
    // Restart stores nothing and overrides nothing: `enabled` is the authority
    // and the reconcile pass is still what decides (D62).
    store.setBlocks([makeBlock({ enabled: false })])
    const sup = makeSupervisor()
    await sup.converge()

    await sup.restart('b1')

    expect(host.spawned).toHaveLength(0)
  })
})

class FakeComposer implements ComposerPort {
  readonly applied: ComposerApplyInput[] = []
  answer: (input: ComposerApplyInput) => ComposerApplyResult = (input) => ({
    blocks: input.blocks.map((b) => ({ blockId: b.id, status: b.enabled ? 'running' : 'stopped' })),
    acted: input.storeLoaded && input.integrationId !== null,
  })
  fail: string | null = null
  async apply(input: ComposerApplyInput): Promise<ComposerApplyResult> {
    this.applied.push(input)
    if (this.fail !== null) throw new Error(this.fail)
    return this.answer(input)
  }
}

const ROOM = roomCompositionExample({
  temperatureSources: ROOM_EXAMPLE_TEMPERATURE_SOURCES,
  motionSources: ROOM_EXAMPLE_MOTION_SOURCES,
  occupancyWindowMs: ROOM_OCCUPANCY_WINDOW_MS,
})
const composition = (over: Partial<CoreBlock> = {}): CoreBlock =>
  makeBlock({ id: 'c1', code: '', source: { kind: 'composition', composition: ROOM }, ...over })

describe('composition blocks', () => {
  it('are NEVER compiled or spawned — they go to the composer', async () => {
    const composer = new FakeComposer()
    store.setBlocks([composition()])
    await makeSupervisor({ composer }).converge()
    expect(host.spawned).toEqual([])
    expect(composer.applied[0]?.blocks.map((b) => b.id)).toEqual(['c1'])
    expect(store.get('c1')?.status).toBe('running')
  })

  it('mirror the composer verdict, reason included', async () => {
    const composer = new FakeComposer()
    composer.answer = () => ({
      blocks: [{ blockId: 'c1', status: 'failed', reason: 'source missing — x' }],
      acted: true,
    })
    store.setBlocks([composition()])
    await makeSupervisor({ composer }).converge()
    expect(store.get('c1')).toMatchObject({ status: 'failed', lastError: 'source missing — x' })
  })

  it('mirror a composer that is still STARTING as starting — not a failure, and no extra apply', async () => {
    const composer = new FakeComposer()
    composer.answer = (input) => ({
      blocks: input.blocks.map((b) => ({
        blockId: b.id,
        status: 'starting',
        reason: 'the block store has not loaded',
      })),
      acted: false,
    })
    store.setBlocks([composition()])
    await makeSupervisor({ composer }).converge()
    expect(store.get('c1')).toMatchObject({
      status: 'starting',
      lastError: 'the block store has not loaded',
    })
    expect(composer.applied).toHaveLength(1)
  })

  it('an unreachable composer does NOT overwrite a failure it cannot see (D49)', async () => {
    const composer = new FakeComposer()
    store.setBlocks([composition({ status: 'failed', lastError: 'source missing — x' })])
    composer.fail = 'ECONNREFUSED'
    await makeSupervisor({ composer }).converge()
    expect(store.get('c1')).toMatchObject({ status: 'failed', lastError: 'source missing — x' })
  })

  it('a composer runner whose breaker tripped fails every composition, by name', async () => {
    const composer = new FakeComposer()
    host.runners = [{ name: COMPOSER_RUNNER_ID, state: 'failed' }]
    store.setBlocks([composition()])
    await makeSupervisor({ composer }).converge()
    expect(store.get('c1')?.lastError).toContain('composer runner')
    expect(composer.applied).toEqual([])
  })

  it('no composer on this node fails every composition, by name', async () => {
    store.setBlocks([composition()])
    await makeSupervisor({ composer: null }).converge()
    expect(store.get('c1')).toMatchObject({ status: 'failed' })
    expect(store.get('c1')?.lastError).toContain('no composer')
  })

  it('keeps applying an EMPTY set twice after the last composition is deleted', async () => {
    const composer = new FakeComposer()
    store.setBlocks([composition()])
    const supervisor = makeSupervisor({ composer })
    await supervisor.converge()
    store.setBlocks([])
    await supervisor.converge()
    await supervisor.converge()
    await supervisor.converge()
    expect(composer.applied.map((a) => a.blocks.length)).toEqual([1, 0, 0])
  })

  it('an empty apply the composer could not act on is still owed', async () => {
    const composer = new FakeComposer()
    store.setBlocks([])
    const supervisor = makeSupervisor({ composer, storeLoaded: false })
    await supervisor.converge()
    await supervisor.converge()
    await supervisor.converge()
    expect(composer.applied.map((a) => a.storeLoaded)).toEqual([false, false, false])
  })

  it('an empty apply the composer REFUSED (its own rows unread) is still owed, even with the store loaded', async () => {
    const composer = new FakeComposer()
    const refusals = [true, true]
    composer.answer = () => ({ blocks: [], acted: refusals.shift() === undefined })
    store.setBlocks([])
    const supervisor = makeSupervisor({ composer })
    for (let i = 0; i < 6; i += 1) await supervisor.converge()
    // Two refused, then the two owed ones the composer acted on — then silence.
    expect(composer.applied).toHaveLength(4)
  })

  it('restart of a composition stops no runner and asks the composer to rebuild it', async () => {
    const composer = new FakeComposer()
    store.setBlocks([composition()])
    const supervisor = makeSupervisor({ composer })
    await supervisor.restart('c1')
    expect(host.stopped).toEqual([])
    expect(composer.applied.at(-1)?.restartBlockIds).toEqual(['c1'])
    await supervisor.converge()
    expect(composer.applied.at(-1)?.restartBlockIds).toEqual([])
  })

  it('sends storeLoaded and the integration id', async () => {
    const composer = new FakeComposer()
    store.setBlocks([composition()])
    await makeSupervisor({ composer, integrationId: 'int_9', storeLoaded: false }).converge()
    expect(composer.applied[0]).toMatchObject({ integrationId: 'int_9', storeLoaded: false })
  })

  it('a FAILED core_blocks read reaches the composer as storeLoaded=false, and the next converge RETRIES it (D49, D3)', async () => {
    const stored = composition()
    const { records } = await coreBlockRecordsHarness(logger)
    const inner = records.kind(coreBlocksRecordKinds.blocks)
    await inner.put({
      id: stored.id,
      data: { name: stored.name, enabled: true, updatedAt: 1, block: stored },
    })
    let left = 2
    const kind = {
      ...inner,
      query: async (q: Parameters<typeof inner.query>[0]): ReturnType<typeof inner.query> => {
        if (left > 0) {
          left -= 1
          throw new Error('SQLITE_BUSY')
        }
        return inner.query(q)
      },
    }
    const blocks = new CoreBlockStore({ blocks: kind, logger })
    await blocks.load() // boot: fails
    const composer = new FakeComposer()
    const supervisor = new BlockSupervisor({
      nodeId: 'hub',
      root,
      store: blocks,
      host,
      composer,
      integrationId: () => 'int_blocks',
      storeLoaded: () => blocks.isLoaded(),
      loadStore: () => blocks.load(),
      compile: async () => ({ ok: true, js: '' }),
      logger,
    })
    await supervisor.converge() // retry fails too
    expect(composer.applied).toEqual([
      {
        integrationId: 'int_blocks',
        storeLoaded: false,
        blocks: [],
        restartBlockIds: [],
        unreadableBlocks: [],
        retiredBlockIds: [],
      },
    ])
    await supervisor.converge() // retry succeeds
    expect(composer.applied[1]).toMatchObject({ storeLoaded: true, blocks: [{ id: 'c1' }] })
    await supervisor.converge()
    expect(blocks.isLoaded()).toBe(true)
  })

  it('an UNREADABLE stored composition reaches the composer by id — never simply absent (D49)', async () => {
    const stored = composition()
    const { store: blocks, records } = await coreBlockRecordsHarness(logger)
    const kind = records.kind(coreBlocksRecordKinds.blocks)
    await kind.put({
      id: stored.id,
      data: { name: stored.name, enabled: true, updatedAt: 1, block: stored },
    })
    await kind.put({
      id: 'c2',
      data: {
        name: 'Broken',
        enabled: true,
        updatedAt: 1,
        block: { ...stored, id: 'c2', source: { kind: 'composition', composition: { bogus: 1 } } },
      },
    })
    await blocks.load()
    const composer = new FakeComposer()
    await new BlockSupervisor({
      nodeId: 'hub',
      root,
      store: blocks,
      host,
      composer,
      integrationId: () => 'int_blocks',
      storeLoaded: () => blocks.isLoaded(),
      loadStore: () => blocks.load(),
      compile: async () => ({ ok: true, js: '' }),
      logger,
    }).converge()
    expect(composer.applied[0]).toMatchObject({
      storeLoaded: true,
      blocks: [{ id: 'c1' }],
      unreadableBlocks: [{ id: 'c2', name: 'Broken', error: expect.any(String) }],
    })
  })

  it('an unreadable composition alone is applied on EVERY converge — it is never an owed-empty set', async () => {
    const composer = new FakeComposer()
    store.setBlocks([])
    store.unreadable = [{ id: 'c2', name: 'Broken', error: 'bad' }]
    const supervisor = makeSupervisor({ composer })
    for (let i = 0; i < 4; i += 1) await supervisor.converge()
    expect(composer.applied.map((a) => a.unreadableBlocks.map((u) => u.id))).toEqual([
      ['c2'],
      ['c2'],
      ['c2'],
      ['c2'],
    ])
  })

  it('an unreachable composer is warned ONCE per run, and its return is logged once', async () => {
    const log = recordingLogger()
    const composer = new FakeComposer()
    composer.fail = 'ECONNREFUSED'
    store.setBlocks([composition()])
    const supervisor = new BlockSupervisor({
      nodeId: 'hub',
      root,
      store,
      host,
      composer,
      integrationId: () => 'int_blocks',
      storeLoaded: () => true,
      loadStore: async () => {},
      compile: async () => ({ ok: true, js: '' }),
      logger: log.logger,
    })
    await supervisor.converge()
    await supervisor.converge()
    await supervisor.converge()
    const warns = () =>
      log.lines.filter(
        (l) => l.level === 'warn' && l.message.includes('composer could not be reached'),
      )
    expect(warns()).toHaveLength(1)
    composer.fail = null
    await supervisor.converge()
    const back = log.lines.filter(
      (l) => l.level === 'info' && l.message.includes('composer answered'),
    )
    expect(back).toHaveLength(1)
    expect(back[0]?.extras?.meta).toMatchObject({ failedApplies: 3 })
  })

  it('retireComposition names the deleted block and returns a release the composer could not land', async () => {
    const composer = new FakeComposer()
    composer.answer = (input) => ({
      blocks: input.blocks.map((b) => ({ blockId: b.id, status: 'running' })),
      acted: true,
      unreleasedClaims:
        input.retiredBlockIds?.includes('c1') === true
          ? [{ deviceId: 101, capName: 'doorbell', owner: 'c1', error: 'row-unreadable' }]
          : [],
    })
    store.setBlocks([composition()])
    const supervisor = makeSupervisor({ composer })
    await supervisor.converge()

    store.setBlocks([])
    const unreleased = await supervisor.retireComposition('c1')

    expect(unreleased).toEqual([
      { deviceId: 101, capName: 'doorbell', owner: 'c1', error: 'row-unreadable' },
    ])
    const retired = composer.applied.filter((input) => input.retiredBlockIds?.includes('c1'))
    expect(retired.length).toBeGreaterThan(0)
    await supervisor.converge()
    expect(composer.applied.at(-1)?.retiredBlockIds).toContain('c1')
  })

  it('retireComposition releases the claims without joining the converge chain', async () => {
    const composer = new FakeComposer()
    store.setBlocks([composition(), composition({ id: 'c2' })])
    const supervisor = makeSupervisor({ composer })
    await supervisor.converge()

    // A pass is in flight and stays there: it is parked on the process host.
    let openGate: (runners: readonly BlockRunnerSnapshot[]) => void = () => {}
    const gate = new Promise<readonly BlockRunnerSnapshot[]>((resolve) => {
      openGate = resolve
    })
    const hostList = vi.spyOn(host, 'list').mockImplementation(() => gate)
    const parked = supervisor.converge()
    await Promise.resolve()
    expect(hostList).toHaveBeenCalledTimes(1)

    store.setBlocks([composition({ id: 'c2' })])
    let released: unknown = 'pending'
    void supervisor.retireComposition('c1').then((claims) => {
      released = claims
    })
    for (let i = 0; i < 20; i++) await Promise.resolve()

    // It answered while the pass was still parked, and asked the composer about
    // the retired block alone (with the compositions that remain), not the host.
    expect(released).toEqual([])
    expect(hostList).toHaveBeenCalledTimes(1)
    const last = composer.applied.at(-1)
    expect(last?.retiredBlockIds).toEqual(['c1'])
    expect(last?.blocks.map((b) => b.id)).toEqual(['c2'])

    openGate([])
    await parked

    // The parked pass started before the delete; what it sends must not bring c1 back.
    const afterPark = composer.applied.at(-1)
    expect(afterPark?.blocks.map((b) => b.id)).toEqual(['c2'])
  })

  it('a retired block whose claim did not land is retried by the next pass, and a landed one is not', async () => {
    const composer = new FakeComposer()
    let failing = true
    composer.answer = (input) => ({
      blocks: input.blocks.map((b) => ({ blockId: b.id, status: 'running' })),
      acted: true,
      unreleasedClaims:
        failing && input.retiredBlockIds?.includes('c1') === true
          ? [{ deviceId: 101, capName: 'doorbell', owner: 'c1', error: 'row-unreadable' }]
          : [],
    })
    store.setBlocks([composition()])
    const supervisor = makeSupervisor({ composer })
    await supervisor.converge()
    store.setBlocks([])
    expect(await supervisor.retireComposition('c1')).toHaveLength(1)

    failing = false
    await supervisor.converge()
    expect(composer.applied.at(-1)?.retiredBlockIds).toEqual(['c1'])
    const landed = composer.applied.length
    await supervisor.converge()
    await supervisor.converge()
    expect(composer.applied.slice(landed).flatMap((a) => a.retiredBlockIds ?? [])).toEqual([])
  })

  it('retireComposition refuses loudly when the composer did not apply', async () => {
    const composer = new FakeComposer()
    composer.answer = (input) => ({
      blocks: input.blocks.map((b) => ({ blockId: b.id, status: 'running' })),
      acted: false,
    })
    store.setBlocks([composition()])
    const supervisor = makeSupervisor({ composer })
    store.setBlocks([])
    await expect(supervisor.retireComposition('c1')).rejects.toThrow(/did not apply/)
  })
})

describe('recipe blocks', () => {
  it('are refused by name and never compiled or spawned', async () => {
    store.setBlocks([
      makeBlock({
        id: 'r1',
        code: '',
        source: {
          kind: 'recipe',
          recipe: { when: { kind: 'manual' }, actions: [{ kind: 'wait', seconds: 1 }] },
        },
      }),
    ])
    await makeSupervisor().converge()
    expect(host.spawned).toEqual([])
    expect(store.get('r1')).toMatchObject({ status: 'failed' })
    expect(store.get('r1')?.lastError).toContain('recipe block cannot run')
  })
})

describe('launch — a build on disk that is still good', () => {
  const builtJs = () => fs.readFile(path.join(root, 'b1', 'dist', 'block.js'), 'utf-8')

  async function launchOnce(overrides: SupervisorOverrides = {}): Promise<void> {
    await makeSupervisor(overrides).converge()
    host.runners = []
    host.spawned.length = 0
    store.statusWrites.length = 0
  }

  it('skips the compile when the build came from this source and this compiler', async () => {
    store.setBlocks([makeBlock()])
    await launchOnce({ compilerStamp: 'bundle-1|types@1.0.0' })
    expect(compiles).toHaveLength(1)

    await makeSupervisor({ compilerStamp: 'bundle-1|types@1.0.0' }).converge()
    expect(compiles).toHaveLength(1)
    expect(host.spawned).toHaveLength(1)
    expect(await builtJs()).toContain('/* compiled */')
  })

  it('recompiles when the compiler revision or the types version moved', async () => {
    store.setBlocks([makeBlock()])
    await launchOnce({ compilerStamp: 'bundle-1|types@1.0.0' })
    await launchOnce({ compilerStamp: 'bundle-2|types@1.0.0' })
    await launchOnce({ compilerStamp: 'bundle-2|types@1.0.1' })
    expect(compiles).toHaveLength(3)
  })

  it('a build made before conditions could be "not known" is recompiled, whatever the types version (D1287)', async () => {
    const now = await blockCompilerStamp()
    const typesPart = now.slice(now.indexOf('|'))
    store.setBlocks([makeBlock()])
    await launchOnce({ compilerStamp: `bundle-1${typesPart}` })
    await launchOnce({ compilerStamp: now })
    expect(compiles).toHaveLength(2)
  })

  it('recompiles when the source changed', async () => {
    store.setBlocks([makeBlock()])
    await launchOnce({ compilerStamp: 'bundle-1|types@1.0.0' })
    store.setBlocks([makeBlock({ code: 'export default () => 2', updatedAt: 2 })])
    await makeSupervisor({ compilerStamp: 'bundle-1|types@1.0.0' }).converge()
    expect(compiles).toHaveLength(2)
  })

  it('always recompiles a build that carries no stamp (written by an older release)', async () => {
    store.setBlocks([makeBlock()])
    await launchOnce({ compilerStamp: 'bundle-1|types@1.0.0' })
    await fs.rm(path.join(root, 'b1', 'dist', 'block.stamp.json'))
    await makeSupervisor({ compilerStamp: 'bundle-1|types@1.0.0' }).converge()
    expect(compiles).toHaveLength(2)
  })

  it('never skips when the compiler cannot be named', async () => {
    store.setBlocks([makeBlock()])
    await launchOnce({ compilerStamp: 'bundle-1|types@1.0.0' })
    await makeSupervisor({ compilerStamp: 'throws' }).converge()
    expect(compiles).toHaveLength(2)
  })

  it('runs the last good build of the same source when the compile fails, and says so on the block', async () => {
    store.setBlocks([makeBlock()])
    await launchOnce({ compilerStamp: 'bundle-1|types@1.0.0' })
    const good = await builtJs()

    await makeSupervisor({
      compilerStamp: 'bundle-2|types@1.0.0',
      compileFails: 'cannot locate the types package',
    }).converge()

    expect(host.spawned).toHaveLength(1)
    expect(await builtJs()).toBe(good)
    const write = store.statusWrites.at(-1)
    expect(write?.status).toBe('starting')
    expect(write?.error).toContain('cannot locate the types package')
    expect(write?.error).toContain('last good build')
    const warned = logLines.find((l) => l.level === 'warn' && l.message.includes('last good build'))
    expect(warned?.extras).toMatchObject({ meta: { blockId: 'b1', name: 'Block One' } })
  })

  it('keeps that note through the runner-state reports that follow', async () => {
    store.setBlocks([makeBlock()])
    await launchOnce({ compilerStamp: 'bundle-1|types@1.0.0' })
    const sup = makeSupervisor({ compilerStamp: 'bundle-2|types@1.0.0', compileFails: 'boom' })
    await sup.converge()
    host.runners = [{ name: blockAddonId('b1'), state: 'running' }]
    await sup.converge()
    expect(store.get('b1')?.status).toBe('running')
    expect(store.get('b1')?.lastError).toContain('boom')
  })

  it('does NOT run older logic: a changed source whose compile fails stays failed and unspawned', async () => {
    store.setBlocks([makeBlock()])
    await launchOnce({ compilerStamp: 'bundle-1|types@1.0.0' })
    store.setBlocks([makeBlock({ code: 'export default () => 2', updatedAt: 2 })])
    await makeSupervisor({ compilerStamp: 'bundle-1|types@1.0.0', compileFails: 'bad' }).converge()
    expect(host.spawned).toEqual([])
    expect(store.statusWrites.at(-1)?.status).toBe('failed')
  })

  it('a build with no stamp is no fallback either: a failing compile stays failed', async () => {
    store.setBlocks([makeBlock()])
    await launchOnce({ compilerStamp: 'bundle-1|types@1.0.0' })
    await fs.rm(path.join(root, 'b1', 'dist', 'block.stamp.json'))
    await makeSupervisor({ compileFails: 'bad' }).converge()
    expect(host.spawned).toEqual([])
    expect(store.statusWrites.at(-1)?.status).toBe('failed')
  })
})

describe('planning#1763: compositions do not wait for the launch queue', () => {
  const code = () => makeBlock({ id: 'b1' })

  it('the composer receives its apply while a launch never ends', async () => {
    const composer = new FakeComposer()
    host.spawn = () => new Promise<void>(() => undefined)
    store.setBlocks([code(), composition()])
    void makeSupervisor({ composer }).converge()

    await vi.waitFor(() => expect(composer.applied).toHaveLength(1))
  })

  it('the code blocks start while an apply never ends', async () => {
    const composer = new FakeComposer()
    composer.apply = () => new Promise<ComposerApplyResult>(() => undefined)
    store.setBlocks([code(), composition()])
    void makeSupervisor({ composer }).converge()

    await vi.waitFor(() => expect(host.spawned).toHaveLength(1))
  })

  it('a block turned into a composition has its runner stopped before it is applied', async () => {
    const composer = new FakeComposer()
    host.runners = [{ name: blockAddonId('c1'), state: 'running' }]
    let stoppedAtApply: readonly string[] = []
    composer.answer = () => {
      stoppedAtApply = [...host.stopped]
      return { blocks: [], acted: true }
    }
    store.setBlocks([composition()])
    await makeSupervisor({ composer }).converge()

    expect(stoppedAtApply).toEqual([blockAddonId('c1')])
  })

  it('a failing composition half is logged and stops no launch', async () => {
    const setStatus = store.setStatus.bind(store)
    store.setStatus = async (blockId, status, error) => {
      if (blockId === 'c1') throw new Error('status write refused')
      await setStatus(blockId, status, error)
    }
    store.setBlocks([code(), composition()])
    logLines.length = 0
    await makeSupervisor({ composer: null }).converge()

    expect(host.spawned).toHaveLength(1)
    expect(logLines).toContainEqual(
      expect.objectContaining({ message: 'core-blocks converge failed' }),
    )
  })
})

describe('planning#1763: compositions have their own chain', () => {
  const HANG = new Promise<never>(() => undefined)
  const hangSpawn = (): void => {
    host.spawn = () => HANG
  }
  const tick = async (): Promise<void> => {
    await new Promise<void>((resolve) => setTimeout(resolve, 30))
  }
  /** A spawn that waits for `release`. */
  const heldSpawn = (): { release: () => void } => {
    const gate = { release: (): void => undefined }
    const spawn = host.spawn.bind(host)
    host.spawn = async (input) => {
      await new Promise<void>((resolve) => {
        gate.release = resolve
      })
      await spawn(input)
    }
    return gate
  }

  it('the boot: interval ticks alone bring the compositions up while the queue still runs', async () => {
    const composer = new FakeComposer()
    let applies = 0
    composer.apply = async (input) => {
      composer.applied.push(input)
      applies += 1
      if (applies === 1) throw new Error('not reachable yet')
      const status = applies === 2 ? 'starting' : 'running'
      return {
        blocks: input.blocks.map((b) => ({ blockId: b.id, status })),
        acted: applies > 2,
      }
    }
    hangSpawn()
    store.setBlocks([makeBlock(), composition()])
    const supervisor = makeSupervisor({ composer })
    supervisor.start(10)
    try {
      await vi.waitFor(() => expect(store.get('c1')?.status).toBe('running'))
    } finally {
      supervisor.stop()
    }
  })

  it('a composition save and a composition restart do not wait for the launch queue', async () => {
    const composer = new FakeComposer()
    hangSpawn()
    store.setBlocks([makeBlock(), composition()])
    const supervisor = makeSupervisor({ composer })
    void supervisor.converge()
    await vi.waitFor(() => expect(composer.applied).toHaveLength(1))

    await expect(supervisor.convergeForClaims()).resolves.toEqual([])
    await supervisor.restart('c1')
    expect(composer.applied.at(-1)?.restartBlockIds).toEqual(['c1'])
  })

  it('a converge still waits for the launch it asked for', async () => {
    const composer = new FakeComposer()
    const gate = heldSpawn()
    store.setBlocks([makeBlock(), composition()])
    let done = false
    const pass = makeSupervisor({ composer })
      .converge()
      .then(() => {
        done = true
      })
    await tick()
    expect(done).toBe(false)
    gate.release()
    await pass
    expect(host.spawned).toHaveLength(1)
  })

  it('requests made during an apply leave exactly one more', async () => {
    const composer = new FakeComposer()
    const releases: Array<() => void> = []
    let open = 0
    let most = 0
    composer.apply = async (input) => {
      composer.applied.push(input)
      open += 1
      most = Math.max(most, open)
      await new Promise<void>((resolve) => releases.push(resolve))
      open -= 1
      return { blocks: [], acted: true }
    }
    hangSpawn()
    store.setBlocks([makeBlock(), composition()])
    const supervisor = makeSupervisor({ composer })
    void supervisor.converge()
    await vi.waitFor(() => expect(composer.applied).toHaveLength(1))
    for (let i = 0; i < 4; i += 1) void supervisor.converge()
    await tick()
    expect(composer.applied).toHaveLength(1)
    releases[0]?.()
    await vi.waitFor(() => expect(composer.applied).toHaveLength(2))
    releases[1]?.()
    await tick()
    expect(composer.applied).toHaveLength(2)
    expect(most).toBe(1)
  })

  it('an apply that never ends does not delay the next launch pass', async () => {
    const composer = new FakeComposer()
    composer.apply = () => HANG
    store.setBlocks([composition()])
    const supervisor = makeSupervisor({ composer })
    void supervisor.converge()
    await tick()
    store.setBlocks([composition(), makeBlock()])
    void supervisor.converge()

    await vi.waitFor(() => expect(host.spawned).toHaveLength(1))
  })

  it('a block still launching is held, never absent, and sent once its runner is gone', async () => {
    const composer = new FakeComposer()
    const gate = heldSpawn()
    store.setBlocks([makeBlock({ id: 'c1' })])
    const supervisor = makeSupervisor({ composer })
    const first = supervisor.converge()
    await tick()
    store.setBlocks([composition()])
    await supervisor.convergeForClaims()

    expect(composer.applied.at(-1)?.blocks).toEqual([])
    expect(composer.applied.at(-1)?.unreadableBlocks.map((b) => b.id)).toEqual(['c1'])
    expect(store.get('c1')?.status).toBe('starting')

    gate.release()
    await first
    await supervisor.converge()
    expect(composer.applied.at(-1)?.blocks.map((b) => b.id)).toEqual(['c1'])
    expect(composer.applied.at(-1)?.unreadableBlocks).toEqual([])
  })

  it('a runner still up holds its composition during a queue', async () => {
    const composer = new FakeComposer()
    hangSpawn()
    store.setBlocks([makeBlock()])
    const supervisor = makeSupervisor({ composer })
    void supervisor.converge()
    await tick()
    host.runners = [{ name: blockAddonId('c1'), state: 'running' }]
    store.setBlocks([makeBlock(), composition()])
    await supervisor.convergeForClaims()

    expect(composer.applied.at(-1)?.unreadableBlocks.map((b) => b.id)).toEqual(['c1'])
  })

  it('the retry of waiting links runs after a composition pass, queue or no queue', async () => {
    const composer = new FakeComposer()
    const afterPass = vi.fn()
    hangSpawn()
    store.setBlocks([makeBlock(), composition()])
    void makeSupervisor({ composer, afterPass }).converge()

    await vi.waitFor(() => expect(afterPass).toHaveBeenCalledTimes(1))
  })

  it('after stop neither chain applies, launches or writes', async () => {
    const composer = new FakeComposer()
    let answer = (): void => undefined
    composer.apply = async (input) => {
      composer.applied.push(input)
      await new Promise<void>((resolve) => {
        answer = resolve
      })
      return { blocks: [{ blockId: 'c1', status: 'running' }], acted: true }
    }
    store.setBlocks([composition()])
    const supervisor = makeSupervisor({ composer })
    const first = supervisor.converge()
    await vi.waitFor(() => expect(composer.applied).toHaveLength(1))
    supervisor.stop()
    answer()
    await first
    store.setBlocks([composition(), makeBlock()])
    await supervisor.converge()

    expect(composer.applied).toHaveLength(1)
    expect(host.spawned).toEqual([])
    expect(store.statusWrites).toEqual([])
  })
})
