import { afterEach, describe, expect, it } from 'vitest'
import { HOSTS, begin, settled, snapshot, startedId } from './transfer-driver.js'
import { BOB } from './callers.js'
import { transferWorld, type World } from './transfer-world.js'

let world: World | null = null
afterEach(async () => {
  await world?.close()
  world = null
})
const need = (): World => {
  if (world === null) throw new Error('no world')
  return world
}

const fill = (host: string, folder: string, count: number, size = 20_000): void => {
  for (let n = 0; n < count; n += 1)
    need().host(host).fs.put(`/data/${folder}/f${n}.bin`, Buffer.alloc(size, n))
}

describe('the bounds of a transfer', () => {
  it('never copies more than two files at once, however many jobs run', async () => {
    world = await transferWorld(HOSTS)
    need().host('hub-b').fs.mkdirs('/data/out')
    for (const folder of ['a', 'b', 'c']) fill('hub-a', folder, 3)
    need().chunkDelayMs.value = 2
    const ids = await Promise.all(
      ['a', 'b', 'c'].map((folder) =>
        startedId(need(), 'copy', [{ name: 'hub-a', path: `/${folder}` }], {
          name: 'hub-b',
          path: '/out',
        }),
      ),
    )
    await need().fx.engine.idle()
    expect(need().reads.peak).toBe(2)
    for (const id of ids) expect((await snapshot(need(), id)).job.state).toBe('completed')
    expect(need().landed).toHaveLength(9)
  })

  it('refuses a fourth unfinished transfer of one person, and not of another', async () => {
    world = await transferWorld(HOSTS)
    need().host('hub-b').fs.mkdirs('/data/out')
    fill('hub-a', 'a', 1)
    let release: () => void = () => undefined
    need().gate.hold = new Promise<void>((resolve) => {
      release = resolve
    })
    const from = [{ name: 'hub-a', path: '/a' }]
    const to = { name: 'hub-b', path: '/out' }
    for (let n = 0; n < 3; n += 1) await startedId(need(), 'copy', from, to, 'keep-both')
    const fourth = await begin(need(), 'copy', from, to, 'keep-both')
    expect(fourth).toMatchObject({ kind: 'refused', reason: 'too-many-transfers' })
    const other = await begin(need(), 'copy', from, to, 'keep-both', BOB.userId)
    expect(other).not.toMatchObject({ reason: 'too-many-transfers' })
    release()
    await need().fx.engine.idle()
    const again = await begin(need(), 'copy', from, to, 'keep-both')
    expect(again.kind).toBe('started')
    await need().fx.engine.idle()
  })

  it('refuses a tree of more than 5000 items instead of half-doing it', async () => {
    world = await transferWorld(HOSTS)
    need().host('hub-b').fs.mkdirs('/data/out')
    for (let n = 0; n < 5001; n += 1) need().host('hub-a').fs.put(`/data/big/f${n}.txt`, 'x')
    const id = await startedId(need(), 'copy', [{ name: 'hub-a', path: '/big' }], {
      name: 'hub-b',
      path: '/out',
    })
    const { job } = await settled(need(), id)
    expect(job.state).toBe('failed')
    expect(job.failure?.reason).toBe('too-many-items')
    expect(need().host('hub-b').fs.tree('/data/out')).toEqual([])
  })

  it('asks again when the node pool is full, and says busy after the last wait', async () => {
    world = await transferWorld(HOSTS, { backoffMs: [1, 1, 1, 1, 1] })
    fill('ag-a', 'a', 1)
    need().host('hub-b').fs.mkdirs('/data/out')
    need().pressure.remaining = 1000
    const id = await startedId(need(), 'copy', [{ name: 'ag-a', path: '/a' }], {
      name: 'hub-b',
      path: '/out',
    })
    const { items, job } = await settled(need(), id)
    expect(need().pressure.opened).toBe(6)
    expect(items.find((item) => item.kind === 'file')?.failure?.reason).toBe('busy')
    expect(job.state).toBe('failed')
  })

  it('a pool that frees up after two refusals lets the copy through', async () => {
    world = await transferWorld(HOSTS, { backoffMs: [1, 1, 1, 1, 1] })
    fill('ag-a', 'a', 1)
    need().host('hub-b').fs.mkdirs('/data/out')
    need().pressure.remaining = 2
    const id = await startedId(need(), 'copy', [{ name: 'ag-a', path: '/a' }], {
      name: 'hub-b',
      path: '/out',
    })
    expect((await settled(need(), id)).job.state).toBe('completed')
    expect(need().pressure.opened).toBe(3)
  })

  it('stops asking a node that answered gone three times in a row', async () => {
    world = await transferWorld(HOSTS)
    fill('hub-a', 'a', 6, 10)
    need().host('ag-a').fs.mkdirs('/data/out')
    const files = Array.from({ length: 6 }, (_, n) => ({ name: 'hub-a', path: `/a/f${n}.bin` }))
    const id = await startedId(need(), 'copy', files, { name: 'ag-a', path: '/out' })
    const before = need().asked.length
    need().offline.add('agent-1')
    const { items, job } = await settled(need(), id)
    expect(items.every((item) => item.failure?.reason === 'node-offline')).toBe(true)
    expect(
      need()
        .asked.slice(before)
        .filter((node) => node === 'agent-1'),
    ).toHaveLength(3)
    expect(need().landed).toHaveLength(0)
    expect(job.state).toBe('failed')
  })
})
