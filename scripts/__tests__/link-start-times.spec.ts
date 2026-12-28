/** The timing of links after a start, against a hub that keeps blocks and a log (planning#1686). */
import { describe, expect, it } from 'vitest'
import { isUntouchedLink } from '../../packages/system/src/builtins/core-blocks/automation-template-instances.js'
import type { HubCall } from '../hub/hub-call.js'
import {
  ALL_RUNS,
  type Args,
  clean,
  type Ports,
  readArgs,
  run,
  TEST_LINK_PREFIX,
  testLink,
} from '../hub/link-start-times.js'

interface StoredBlock {
  readonly id: string
  readonly name: string
  readonly code: string
  readonly updatedAt: number
}
interface StoredLine {
  readonly timestamp: string
  readonly message: string
  readonly meta: Readonly<Record<string, unknown>>
}

const fieldOf = (value: unknown, key: string): unknown => Reflect.get(Object(value), key)

/** Its clock moves only when the script waits; a link listens 100 ms after it was switched on. */
class FakeHub implements HubCall {
  clock = 1_000
  readonly blocks = new Map<string, StoredBlock>([
    ['own', { id: 'own', name: 'My own automation', code: '', updatedAt: 1 }],
  ])
  readonly calls: string[] = []
  readonly log: StoredLine[] = []
  failOn: string | null = null
  down = false
  /** The one creation, by its number, that fails; the others take a while. */
  failingCreate: number | null = null
  private creates = 0

  line(message: string, meta: Readonly<Record<string, unknown>> = {}, at = this.clock): void {
    this.log.push({ timestamp: new Date(at).toISOString(), message, meta })
  }

  private serve(blockId: string): void {
    this.line('core block runner spawned', { blockId, compileMs: 40, writeMs: 5, spawnMs: 9 })
    this.line('core block started', { blockId, servingMs: 80 }, this.clock + 100)
  }

  restart(): void {
    this.line('core-blocks ready')
    for (const id of this.blocks.keys()) if (id !== 'own') this.serve(id)
    this.line('core blocks start queue is empty', { count: 3 })
  }

  async query(route: string, input: unknown): Promise<unknown> {
    if (this.down) throw new Error('ECONNREFUSED')
    if (route === 'coreBlocks.list') return { blocks: [...this.blocks.values()] }
    if (route !== 'logs.query') throw new Error(`unexpected ${route}`)
    const text = String(fieldOf(input, 'text'))
    return {
      entries: this.log.filter((l) => l.message.includes(text)),
      nextBefore: null,
      done: true,
    }
  }

  async mutate(route: string, input: unknown): Promise<unknown> {
    this.calls.push(route)
    if (route === this.failOn) throw new Error(`${route} failed`)
    const blockId = String(fieldOf(input, 'blockId'))
    if (route === 'coreBlocks.create') {
      const asked = fieldOf(input, 'block')
      expect(fieldOf(asked, 'enabled')).toBe(false)
      this.creates += 1
      if (this.creates === this.failingCreate) throw new Error('one creation failed')
      if (this.failingCreate !== null) await new Promise((resolve) => setImmediate(resolve))
      const id = `b${this.blocks.size}`
      const block = {
        id,
        name: String(fieldOf(asked, 'name')),
        code: String(fieldOf(asked, 'code')),
        updatedAt: this.clock,
      }
      this.blocks.set(id, block)
      return { block }
    }
    if (route === 'coreBlocks.setEnabled') {
      this.serve(blockId)
      return { block: { ...this.blocks.get(blockId), updatedAt: this.clock } }
    }
    if (route === 'coreBlocks.delete') {
      this.blocks.delete(blockId)
      return { success: true }
    }
    throw new Error(`unexpected ${route}`)
  }
}

function portsOver(hub: FakeHub, over: Partial<Ports> = {}): Ports & { readonly said: string[] } {
  const said: string[] = []
  return {
    hub,
    pause: async (ms) => {
      hub.clock += ms
    },
    now: () => hub.clock,
    say: (text) => said.push(text),
    signal: new AbortController().signal,
    runId: 'run1',
    said,
    ...over,
  }
}

function measuring(...more: readonly string[]): Extract<Args, { mode: 'measure' }> {
  const base = ['--server', 'dev-hub', '--source', '1', '--target', '2']
  const links = more.includes('--links') ? [] : ['--links', '3']
  const args = readArgs([...base, ...links, ...more])
  if (args.mode !== 'measure') throw new Error('setup: not a measuring run')
  return args
}

const onlyTheOwn = (hub: FakeHub): void => expect([...hub.blocks.keys()]).toEqual(['own'])

describe('the arguments', () => {
  it('names one hub, or nothing runs', () => {
    expect(() => readArgs(['--source', '1', '--target', '2'])).toThrow('--server is required')
    expect(() => readArgs(['--server', 'a', '--server', 'b', '--clean'])).toThrow('given twice')
    expect(() => readArgs(['--server', '--clean'])).toThrow('needs a value')
    expect(() => readArgs(['--server', 'a', '--clean', '--force'])).toThrow('unknown argument')
    expect(readArgs(['--server', 'a', '--clean'])).toEqual({
      mode: 'clean',
      server: 'a',
      runs: null,
    })
  })

  it('removes only the runs that are named', () => {
    const cleaning = ['--server', 'a', '--clean']
    expect(readArgs([...cleaning, '--run', 'x1'])).toMatchObject({ runs: 'x1' })
    expect(readArgs([...cleaning, '--all-runs'])).toMatchObject({ runs: ALL_RUNS })
    expect(() => readArgs([...cleaning, '--run', 'x1', '--all-runs'])).toThrow('exclude')
    expect(() => readArgs([...cleaning, '--run', '*'])).toThrow('usage')
    expect(() => readArgs(['--server', 'a', '--all-runs'])).toThrow('only --clean')
  })

  it('needs the two devices to measure', () => {
    expect(() => readArgs(['--server', 'a', '--source', '1'])).toThrow('usage')
  })
})

describe('a test link', () => {
  it('is one the hub starts first, and is switched off', () => {
    const block = testLink('t', 1, 2)
    expect(block.enabled).toBe(false)
    expect(isUntouchedLink(block)).toBe(true)
  })
})

describe('a run', () => {
  it('times the links from the switch and removes them, and nothing else', async () => {
    const hub = new FakeHub()
    const report = await run(measuring(), portsOver(hub))
    expect(report).toEqual({
      switchedOn: {
        links: 3,
        firstMs: 100,
        p50Ms: 100,
        lastMs: 100,
        startedTwice: 0,
        compileMs: 40,
        writeMs: 5,
        spawnMs: 9,
        processMs: 80,
      },
      restarted: null,
    })
    onlyTheOwn(hub)
  })

  it('prints the restart, never does it, waits through the time the hub is away', async () => {
    const hub = new FakeHub()
    let waits = 0
    const ports = portsOver(hub, {
      pause: async (ms) => {
        hub.clock += ms
        waits += 1
        hub.down = waits < 5
        if (waits === 5) hub.restart()
      },
    })
    const report = await run(measuring('--restart'), ports)
    expect(ports.said.join('\n')).toContain(
      'hub.mjs --server dev-hub POST serverManagement.restartServer',
    )
    expect(hub.calls.filter((c) => !c.startsWith('coreBlocks.'))).toEqual([])
    expect(report.restarted).toMatchObject({
      links: { links: 3, lastMs: 100 },
      queue: { count: 3 },
    })
    onlyTheOwn(hub)
  })

  it.each([
    'coreBlocks.create',
    'coreBlocks.setEnabled',
  ])('removes what it created when %s fails, and reports that failure', async (route) => {
    const hub = new FakeHub()
    hub.failOn = route
    await expect(run(measuring(), portsOver(hub))).rejects.toThrow(`${route} failed`)
    onlyTheOwn(hub)
  })

  it('removes them when the hub does not come back in time', async () => {
    const hub = new FakeHub()
    await expect(run(measuring('--restart', '--wait', '5'), portsOver(hub))).rejects.toThrow(
      'did not come within 5 s',
    )
    onlyTheOwn(hub)
  })

  it('removes them when it is stopped', async () => {
    const hub = new FakeHub()
    const ending = new AbortController()
    const ports = portsOver(hub, {
      signal: ending.signal,
      pause: async (ms) => {
        hub.clock += ms
        ending.abort(new Error('stopped'))
      },
    })
    await expect(run(measuring('--restart'), ports)).rejects.toThrow('stopped')
    onlyTheOwn(hub)
  })

  it('after one failed creation creates no more, and removes what was under way', async () => {
    const hub = new FakeHub()
    hub.failingCreate = 2
    await expect(run(measuring('--links', '12'), portsOver(hub))).rejects.toThrow('one creation')
    const creates = hub.calls.filter((c) => c === 'coreBlocks.create')
    expect(creates.length).toBeLessThanOrEqual(4)
    expect(hub.calls.lastIndexOf('coreBlocks.create')).toBeLessThan(
      hub.calls.indexOf('coreBlocks.delete'),
    )
    onlyTheOwn(hub)
  })
})

describe('what earlier runs left', () => {
  function hubWithLeftovers(): FakeHub {
    const hub = new FakeHub()
    const add = (id: string, name: string, code: string): void => {
      hub.blocks.set(id, { id, name, code, updatedAt: 1 })
    }
    const { code } = testLink('t', 1, 2)
    add('x', `${TEST_LINK_PREFIX}x 001`, code)
    add('y', `${TEST_LINK_PREFIX}y 001`, code)
    // Somebody's own: one by its content, one by its name.
    add('named', `${TEST_LINK_PREFIX}x 002`, 'export default () => {}')
    add('copied', 'My copy of a test link', code)
    return hub
  }

  it('stops a new run before it creates anything', async () => {
    const hub = hubWithLeftovers()
    await expect(run(measuring(), portsOver(hub))).rejects.toThrow('--clean')
    expect(hub.calls).toEqual([])
  })

  it('is only listed when no run is named', async () => {
    const hub = hubWithLeftovers()
    const ports = portsOver(hub)
    await clean(ports, null)
    expect(hub.calls).toEqual([])
    expect(ports.said).toEqual([
      `x  ${TEST_LINK_PREFIX}x 001`,
      `y  ${TEST_LINK_PREFIX}y 001`,
      expect.stringContaining('nothing removed'),
    ])
  })

  it('goes run by run, or all of it, and never a block this script did not make', async () => {
    const hub = hubWithLeftovers()
    await clean(portsOver(hub), 'x')
    expect([...hub.blocks.keys()]).toEqual(['own', 'y', 'named', 'copied'])
    await clean(portsOver(hub), ALL_RUNS)
    expect([...hub.blocks.keys()]).toEqual(['own', 'named', 'copied'])
  })
})
