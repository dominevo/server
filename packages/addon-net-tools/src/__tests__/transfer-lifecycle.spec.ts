import { afterEach, describe, expect, it } from 'vitest'
import { BOB } from './callers.js'
import { HOSTS, OWNER, itemAt, settled, snapshot, startedId, until } from './transfer-driver.js'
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
const OUT = { name: 'hub-b', path: '/out' }

describe('cancel', () => {
  it('stops the file in flight without leaving it, keeps what finished, cancels the rest', async () => {
    world = await transferWorld(HOSTS)
    need().host('hub-b').fs.mkdirs('/data/out')
    const src = need().host('hub-a').fs
    src.put('/data/t/a.txt', 'small')
    src.put('/data/t/b.bin', Buffer.alloc(400_000, 1))
    src.put('/data/t/c.txt', 'never')
    need().chunkDelayMs.value = 20
    const id = await startedId(need(), 'copy', [{ name: 'hub-a', path: '/t' }], OUT, 'keep-both')
    await until(
      () => need().landed.includes('/data/out/t/a.txt') && need().reads.open === 1,
      'b in flight',
    )
    const answered = await need().fx.engine.cancel(OWNER, id)
    expect(answered.kind).toBe('done')
    const { job, items } = await settled(need(), id)
    const dst = need().host('hub-b').fs
    expect(job.state).toBe('cancelled')
    expect(dst.read('/data/out/t/a.txt')).toBe('small')
    expect(dst.has('/data/out/t/b.bin')).toBe(false)
    expect(dst.has('/data/out/t/c.txt')).toBe(false)
    expect(itemAt(items, '/out/t/a.txt').state).toBe('done')
    expect(itemAt(items, '/out/t/b.bin').state).toBe('cancelled')
    expect(itemAt(items, '/out/t/c.txt').state).toBe('cancelled')
  })
})

describe('a hub restart', () => {
  it('marks what was copying interrupted, dispatches nothing, and retryFailed finishes the job', async () => {
    world = await transferWorld(HOSTS)
    need().host('hub-b').fs.mkdirs('/data/out')
    const src = need().host('hub-a').fs
    src.put('/data/t/a.bin', Buffer.alloc(100_000, 1))
    src.put('/data/t/b.bin', Buffer.alloc(100_000, 2))
    let release: () => void = () => undefined
    need().gate.hold = new Promise<void>((resolve) => {
      release = resolve
    })
    const id = await startedId(need(), 'copy', [{ name: 'hub-a', path: '/t' }], OUT, 'keep-both')
    await until(() => need().reads.open === 1, 'first file reading')
    need().fx.engine.dispose()

    const reborn = need().fx.newEngine()
    await reborn.reconcile()
    release()
    await reborn.idle()
    const listed = await reborn.list(OWNER, { jobId: id, limit: 200 })
    if (listed.kind !== 'listed') throw new Error('refused')
    expect(listed.jobs[0]?.state).toBe('interrupted')
    const states = listed.items.filter((item) => item.kind === 'file').map((item) => item.state)
    expect(states.sort()).toEqual(['failed', 'pending'])
    const failed = listed.items.find((item) => item.state === 'failed')
    expect(failed?.failure?.reason).toBe('interrupted')
    const reads = need().ops.filter((op) => op.startsWith('offer ')).length

    await reborn.idle()
    expect(need().ops.filter((op) => op.startsWith('offer ')).length).toBe(reads)

    const retried = await reborn.retryFailed(OWNER, { jobId: id })
    expect(retried).toMatchObject({ kind: 'retrying' })
    await reborn.idle()
    const dst = need().host('hub-b').fs
    expect(dst.size('/data/out/t/a.bin')).toBe(100_000)
    expect(dst.size('/data/out/t/b.bin')).toBe(100_000)
    reborn.dispose()
  })
})

describe('retry, dismiss and ownership', () => {
  it('retryFailed retries only the failed items and refuses a job with nothing failed', async () => {
    world = await transferWorld(HOSTS)
    need().host('hub-b').fs.mkdirs('/data/out')
    need().host('hub-a').fs.put('/data/ok.txt', 'ok')
    need().host('hub-a').fs.put('/data/bad.bin', Buffer.alloc(100_000, 3))
    need().cutAfter.bytes = 20_000
    need().cutAfter.always = true
    const id = await startedId(
      need(),
      'copy',
      [
        { name: 'hub-a', path: '/ok.txt' },
        { name: 'hub-a', path: '/bad.bin' },
      ],
      OUT,
      'keep-both',
    )
    const first = await settled(need(), id)
    expect(first.job.state).toBe('failed')
    need().cutAfter.always = false
    need().cutAfter.bytes = null
    const landedBefore = need().landed.length
    const retried = await need().fx.engine.retryFailed(OWNER, { jobId: id })
    expect(retried).toMatchObject({ kind: 'retrying', count: 1 })
    const after = await settled(need(), id)
    expect(after.job.state).toBe('completed')
    expect(need().landed.length).toBe(landedBefore + 1)
    expect(await need().fx.engine.retryFailed(OWNER, { jobId: id })).toMatchObject({
      kind: 'refused',
      reason: 'nothing-to-retry',
    })
  })

  it('dismiss refuses an unfinished job and removes a finished one with its items', async () => {
    world = await transferWorld(HOSTS)
    need().host('hub-b').fs.mkdirs('/data/out')
    need().host('hub-a').fs.put('/data/a.bin', Buffer.alloc(50_000, 1))
    let release: () => void = () => undefined
    need().gate.hold = new Promise<void>((resolve) => {
      release = resolve
    })
    const id = await startedId(need(), 'copy', [{ name: 'hub-a', path: '/a.bin' }], OUT)
    await until(() => need().reads.open === 1, 'reading')
    expect(await need().fx.engine.dismiss(OWNER, id)).toMatchObject({
      kind: 'refused',
      reason: 'not-finished',
    })
    release()
    await settled(need(), id)
    expect((await need().fx.engine.dismiss(OWNER, id)).kind).toBe('done')
    const gone = await need().fx.engine.list(OWNER, { limit: 100 })
    expect(gone).toMatchObject({ kind: 'listed', jobs: [] })
  })

  it("another person's job does not exist", async () => {
    world = await transferWorld(HOSTS)
    need().host('hub-b').fs.mkdirs('/data/out')
    need().host('hub-a').fs.put('/data/a.txt', 'a')
    const id = await startedId(need(), 'copy', [{ name: 'hub-a', path: '/a.txt' }], OUT)
    await settled(need(), id)
    const engine = need().fx.engine
    expect(await engine.cancel(BOB.userId, id)).toMatchObject({
      kind: 'refused',
      reason: 'unknown-job',
    })
    expect(await engine.dismiss(BOB.userId, id)).toMatchObject({
      kind: 'refused',
      reason: 'unknown-job',
    })
    expect(await engine.retryFailed(BOB.userId, { jobId: id })).toMatchObject({
      reason: 'unknown-job',
    })
    expect(await engine.list(BOB.userId, { jobId: id, limit: 10 })).toMatchObject({
      reason: 'unknown-job',
    })
    expect(await engine.list(BOB.userId, { limit: 10 })).toMatchObject({ kind: 'listed', jobs: [] })
    expect((await snapshot(need(), id)).job.jobId).toBe(id)
  })
})
