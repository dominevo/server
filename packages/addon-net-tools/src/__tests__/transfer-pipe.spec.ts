import { randomBytes } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { pipeFile } from '../transfers/byte-pipe.js'
import { transferWorld, type World } from './transfer-world.js'

const HOSTS = { 'hub-a': 'hub', 'hub-b': 'hub', 'ag-a': 'agent-1', 'ag-b': 'agent-2' }
const PAYLOAD = randomBytes(300_000)

let world: World | null = null
afterEach(async () => {
  await world?.close()
  world = null
})

async function copy(from: string, to: string, mode: 'create' | 'replace' = 'create') {
  const w = world
  if (w === null) throw new Error('no world')
  const seen: number[] = []
  const result = await pipeFile(w.pipeEnv(), {
    source: await w.place(from, '/src.bin'),
    sink: await w.place(to, '/dst.bin'),
    mode,
    signal: new AbortController().signal,
    onBytes: (total) => seen.push(total),
  })
  return { result, seen }
}

describe('byte pipe between two shares', () => {
  it.each([
    ['hub-a', 'hub-b', 'hub to hub'],
    ['hub-a', 'ag-a', 'hub to agent'],
    ['ag-a', 'hub-b', 'agent to hub'],
    ['ag-a', 'ag-b', 'agent to another agent, through the hub'],
  ])('%s -> %s carries identical bytes (%s)', async (from, to) => {
    world = await transferWorld(HOSTS)
    world.host(from).fs.put('/data/src.bin', PAYLOAD)
    const { result, seen } = await copy(from, to)
    expect(result).toEqual({
      kind: 'written',
      bytes: PAYLOAD.length,
      size: PAYLOAD.length,
      lostAccess: null,
    })
    expect(world.host(to).fs.entries.get('/data/dst.bin')?.bytes.equals(PAYLOAD)).toBe(true)
    expect(seen.at(-1)).toBe(PAYLOAD.length)
  })

  it('a stalled sink stops the source: nothing runs far ahead of what the sink took', async () => {
    world = await transferWorld(HOSTS)
    const big = randomBytes(6_000_000)
    world.host('hub-a').fs.put('/data/src.bin', big)
    let release: () => void = () => undefined
    world.sinkStall.hold = new Promise<void>((resolve) => {
      release = resolve
    })
    const pulled = { max: 0 }
    const w = world
    const running = pipeFile(w.pipeEnv(), {
      source: await w.place('hub-a', '/src.bin'),
      sink: await w.place('ag-a', '/dst.bin'),
      mode: 'create',
      signal: new AbortController().signal,
      onBytes: (total) => {
        pulled.max = total
      },
    })
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(pulled.max).toBeLessThan(big.length / 2)
    release()
    const result = await running
    expect(result.kind).toBe('written')
    expect(w.host('ag-a').fs.entries.get('/data/dst.bin')?.bytes.equals(big)).toBe(true)
  })

  it.each([
    ['hub-a', 'ag-a', 'an agent sink'],
    ['ag-a', 'hub-b', 'a hub sink'],
  ])('a source cut halfway sends no EOF and the sink keeps no file (%s -> %s, %s)', async (from, to) => {
    world = await transferWorld(HOSTS)
    world.host(from).fs.put('/data/src.bin', PAYLOAD)
    world.cutAfter.bytes = 64 * 1024
    const { result } = await copy(from, to)
    expect(result).toMatchObject({ kind: 'failed', reason: 'stream-cut' })
    expect(world.host(to).fs.has('/data/dst.bin')).toBe(false)
  })

  it('a source that cannot be opened releases the sink it was already offered', async () => {
    world = await transferWorld(HOSTS)
    world.host('ag-a').fs.put('/data/src.bin', PAYLOAD)
    world.pressure.remaining = 1
    const { result } = await copy('ag-a', 'ag-b')
    expect(result).toMatchObject({ kind: 'failed', reason: 'busy', pressure: true })
    expect(world.host('ag-b').fs.has('/data/dst.bin')).toBe(false)
    expect(world.pairs.get('agent-2')?.pending()).toBe(0)
  })

  it('a destination that refuses costs the source no byte', async () => {
    world = await transferWorld(HOSTS)
    world.host('ag-a').fs.put('/data/src.bin', PAYLOAD)
    const w = world
    const result = await pipeFile(w.pipeEnv(), {
      source: await w.place('ag-a', '/src.bin'),
      sink: await w.place('ag-b', '/missing-folder/dst.bin'),
      mode: 'create',
      signal: new AbortController().signal,
      onBytes: () => undefined,
    })
    expect(result).toMatchObject({ kind: 'failed', reason: 'not-found' })
    expect(w.pairs.get('agent-1')?.opened()).toBe(0)
  })
})
