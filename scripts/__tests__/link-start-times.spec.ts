/** The timing of links after a start, against a hub that keeps blocks and a log (planning#1686). */
import { describe, expect, it } from 'vitest'
import { isUntouchedLink } from '../../packages/system/src/builtins/core-blocks/automation-template-instances.js'
import type { HubCall } from '../hub/hub-call.js'
import {
  type Args,
  type Ports,
  readArgs,
  removeTestLinks,
  run,
  TEST_LINK_PREFIX,
  testLink,
} from '../hub/link-start-times.js'

interface StoredBlock {
  readonly id: string
  readonly name: string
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
    ['own', { id: 'own', name: 'My own automation', updatedAt: 1 }],
  ])
  readonly calls: string[] = []
  readonly log: StoredLine[] = []
  failOn: string | null = null
  down = false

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
      const id = `b${this.blocks.size}`
      const block = { id, name: String(fieldOf(asked, 'name')), updatedAt: this.clock }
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
  const base = ['--server', 'dev-hub', '--source', '1', '--target', '2', '--links', '3']
  const args = readArgs([...base, ...more])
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
    expect(readArgs(['--server', 'a', '--clean'])).toEqual({ mode: 'clean', server: 'a' })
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

  it('starts nothing while links of an earlier run are there; --clean removes them', async () => {
    const hub = new FakeHub()
    hub.blocks.set('old', { id: 'old', name: `${TEST_LINK_PREFIX}x 001`, updatedAt: 1 })
    await expect(run(measuring(), portsOver(hub))).rejects.toThrow('--clean')
    expect(hub.calls).toEqual([])
    await removeTestLinks(portsOver(hub), TEST_LINK_PREFIX)
    onlyTheOwn(hub)
  })
})
