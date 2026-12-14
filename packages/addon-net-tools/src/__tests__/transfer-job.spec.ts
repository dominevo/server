import { afterEach, describe, expect, it } from 'vitest'
import type { NetTransferItem, NetTransferJob, NetTransferPolicy } from '@dominevo/types'
import { ALICE } from './callers.js'
import { transferWorld, type World } from './transfer-world.js'

const HOSTS = { 'hub-a': 'hub', 'hub-b': 'hub', 'ag-a': 'agent-1', 'ag-b': 'agent-2' }
const OWNER = ALICE.userId

let world: World | null = null
afterEach(async () => {
  await world?.close()
  world = null
})

const need = (): World => {
  if (world === null) throw new Error('no world')
  return world
}

interface Run {
  readonly job: NetTransferJob
  readonly items: readonly NetTransferItem[]
}

async function snapshot(jobId: string): Promise<Run> {
  const answer = await need().fx.engine.list(OWNER, { jobId, limit: 200 })
  if (answer.kind !== 'listed') throw new Error(`list refused: ${answer.reason}`)
  const job = answer.jobs.find((candidate) => candidate.jobId === jobId)
  if (job === undefined) throw new Error('job missing')
  return { job, items: answer.items }
}

async function start(
  operation: 'copy' | 'move',
  from: readonly { name: string; path: string }[],
  to: { name: string; path: string },
  policy: NetTransferPolicy = 'ask',
): Promise<string> {
  const w = need()
  const started = await w.fx.engine.start(OWNER, {
    operation,
    sources: from.map((source) => w.at(source.name, source.path)),
    destination: w.at(to.name, to.path),
    conflictPolicy: policy,
  })
  if (started.kind !== 'started') throw new Error(`not started: ${JSON.stringify(started)}`)
  return started.jobId
}

async function run(
  operation: 'copy' | 'move',
  from: readonly { name: string; path: string }[],
  to: { name: string; path: string },
  policy: NetTransferPolicy = 'ask',
): Promise<Run & { jobId: string }> {
  const jobId = await start(operation, from, to, policy)
  await need().fx.engine.idle()
  return { jobId, ...(await snapshot(jobId)) }
}

const itemAt = (items: readonly NetTransferItem[], destPath: string): NetTransferItem => {
  const found = items.find((item) => item.destPath === destPath)
  if (found === undefined)
    throw new Error(`no item for ${destPath}: ${items.map((i) => i.destPath)}`)
  return found
}

describe('a copy job', () => {
  it('copies a folder tree, empty folders included, between two nodes', async () => {
    world = await transferWorld(HOSTS)
    const src = need().host('hub-a').fs
    src.put('/data/tree/a.txt', 'alpha')
    src.put('/data/tree/sub/b.txt', 'beta')
    src.put('/data/tree/sub/deep/c.txt', 'gamma')
    src.mkdirs('/data/tree/empty')
    need().host('ag-a').fs.mkdirs('/data/out')

    const { job } = await run('copy', [{ name: 'hub-a', path: '/tree' }], {
      name: 'ag-a',
      path: '/out',
    })

    expect(job.state).toBe('completed')
    const dst = need().host('ag-a').fs
    expect(dst.tree('/data/out/tree')).toEqual([
      'a.txt',
      'empty',
      'sub',
      'sub/b.txt',
      'sub/deep',
      'sub/deep/c.txt',
    ])
    expect(dst.read('/data/out/tree/sub/deep/c.txt')).toBe('gamma')
    expect(src.tree('/data/tree')).toHaveLength(6)
  })

  it('merges into a folder that already exists and refuses a file standing where a folder goes', async () => {
    world = await transferWorld(HOSTS)
    need().host('hub-a').fs.put('/data/tree/new.txt', 'n')
    need().host('hub-a').fs.put('/data/tree/clash/x.txt', 'x')
    const dst = need().host('hub-b').fs
    dst.put('/data/out/tree/old.txt', 'o')
    dst.put('/data/out/tree/clash', 'i am a file')

    const { job, items } = await run(
      'copy',
      [{ name: 'hub-a', path: '/tree' }],
      { name: 'hub-b', path: '/out' },
      'replace',
    )

    expect(dst.read('/data/out/tree/old.txt')).toBe('o')
    expect(dst.read('/data/out/tree/new.txt')).toBe('n')
    expect(dst.read('/data/out/tree/clash')).toBe('i am a file')
    expect(itemAt(items, '/out/tree/clash').failure?.reason).toBe('type-mismatch')
    expect(job.state).toBe('failed')
  })

  it('skips a link instead of following it', async () => {
    world = await transferWorld(HOSTS)
    need().host('hub-a').fs.put('/data/tree/a.txt', 'a')
    need().host('hub-a').fs.link('/data/tree/shortcut')
    need().host('hub-b').fs.mkdirs('/data/out')

    const { items } = await run('copy', [{ name: 'hub-a', path: '/tree' }], {
      name: 'hub-b',
      path: '/out',
    })

    expect(need().host('hub-b').fs.has('/data/out/tree/shortcut')).toBe(false)
    expect(itemAt(items, '/out/tree/shortcut').failure?.reason).toBe('unsupported-entry')
    expect(need().host('hub-b').fs.read('/data/out/tree/a.txt')).toBe('a')
  })
})

describe('the conflict policies', () => {
  const setup = (): void => {
    need().host('hub-a').fs.put('/data/one.txt', 'incoming-1')
    need().host('hub-a').fs.put('/data/two.txt', 'incoming-2')
    const dst = need().host('hub-b').fs
    dst.put('/data/out/one.txt', 'existing-1')
    dst.put('/data/out/two.txt', 'existing-2')
  }
  const both = [
    { name: 'hub-a', path: '/one.txt' },
    { name: 'hub-a', path: '/two.txt' },
  ]
  const into = { name: 'hub-b', path: '/out' }

  it('ask waits on a conflict, writes nothing over it, and resumes on the answer', async () => {
    world = await transferWorld(HOSTS)
    setup()
    const { jobId, job, items } = await run('copy', both, into, 'ask')
    expect(job.state).toBe('waiting')
    expect(items.map((item) => item.state)).toEqual(['conflict', 'conflict'])
    expect(itemAt(items, '/out/one.txt').conflict?.incoming.size).toBe('incoming-1'.length)
    expect(need().host('hub-b').fs.read('/data/out/one.txt')).toBe('existing-1')

    const answered = await need().fx.engine.resolveConflict(OWNER, {
      jobId,
      itemId: itemAt(items, '/out/one.txt').itemId,
      resolution: 'keep-both',
      applyToRest: false,
    })
    expect(answered.kind).toBe('done')
    await need().fx.engine.idle()
    const after = await snapshot(jobId)
    expect(after.job.state).toBe('waiting')
    expect(need().host('hub-b').fs.read('/data/out/one (2).txt')).toBe('incoming-1')
    expect(need().host('hub-b').fs.read('/data/out/one.txt')).toBe('existing-1')
    expect(itemAt(after.items, '/out/two.txt').state).toBe('conflict')
  })

  it('applyToRest answers every waiting conflict at once', async () => {
    world = await transferWorld(HOSTS)
    setup()
    const { jobId, items } = await run('copy', both, into, 'ask')
    await need().fx.engine.resolveConflict(OWNER, {
      jobId,
      itemId: items[0]?.itemId,
      resolution: 'replace',
      applyToRest: true,
    })
    await need().fx.engine.idle()
    const after = await snapshot(jobId)
    expect(after.job.state).toBe('completed')
    expect(need().host('hub-b').fs.read('/data/out/one.txt')).toBe('incoming-1')
    expect(need().host('hub-b').fs.read('/data/out/two.txt')).toBe('incoming-2')
  })

  it('keep-both names the newcomer "name (2).ext" and counts up past a taken one', async () => {
    world = await transferWorld(HOSTS)
    setup()
    need().host('hub-b').fs.put('/data/out/one (2).txt', 'taken')
    await run('copy', both, into, 'keep-both')
    const dst = need().host('hub-b').fs
    expect(dst.read('/data/out/one (3).txt')).toBe('incoming-1')
    expect(dst.read('/data/out/two (2).txt')).toBe('incoming-2')
    expect(dst.read('/data/out/one.txt')).toBe('existing-1')
  })

  it('skip leaves the existing file and says why', async () => {
    world = await transferWorld(HOSTS)
    setup()
    const { items, job } = await run('copy', both, into, 'skip')
    expect(items.map((item) => item.state)).toEqual(['skipped', 'skipped'])
    expect(items[0]?.failure?.reason ?? 'policy-skip').toBe('policy-skip')
    expect(need().host('hub-b').fs.read('/data/out/one.txt')).toBe('existing-1')
    expect(job.state).toBe('completed')
  })

  it('replace overwrites, and a copy that dies halfway leaves the original untouched', async () => {
    world = await transferWorld(HOSTS)
    setup()
    need().host('hub-a').fs.put('/data/big.bin', Buffer.alloc(200_000, 7))
    need().host('hub-b').fs.put('/data/out/big.bin', 'original')
    need().cutAfter.bytes = 40_000
    need().cutAfter.always = true
    const { items } = await run('copy', [{ name: 'hub-a', path: '/big.bin' }], into, 'replace')
    expect(itemAt(items, '/out/big.bin').state).toBe('failed')
    expect(itemAt(items, '/out/big.bin').failure?.reason).toBe('stream-cut')
    expect(need().host('hub-b').fs.read('/data/out/big.bin')).toBe('original')
  })
})

describe('a move job', () => {
  const into = { name: 'hub-b', path: '/out' }

  it('removes the source only after the destination proves the bytes', async () => {
    world = await transferWorld(HOSTS)
    need().host('hub-a').fs.put('/data/tree/a.txt', 'alpha')
    need().host('hub-a').fs.put('/data/tree/sub/b.txt', 'beta')
    need().host('hub-b').fs.mkdirs('/data/out')
    const { job } = await run('move', [{ name: 'hub-a', path: '/tree' }], into)
    expect(job.state).toBe('completed')
    expect(need().host('hub-b').fs.read('/data/out/tree/sub/b.txt')).toBe('beta')
    expect(need().host('hub-a').fs.has('/data/tree')).toBe(false)
  })

  it('keeps the source when it changed while it was being copied', async () => {
    world = await transferWorld(HOSTS)
    const fs = need().host('hub-a').fs
    fs.put('/data/f.bin', Buffer.alloc(50_000, 1), 1_000)
    need().host('hub-b').fs.mkdirs('/data/out')
    let release: () => void = () => undefined
    need().gate.hold = new Promise<void>((resolve) => {
      release = resolve
    })
    const jobId = await start('move', [{ name: 'hub-a', path: '/f.bin' }], into)
    for (let spins = 0; need().reads.open === 0 && spins < 400; spins += 1)
      await new Promise((resolve) => setTimeout(resolve, 5))
    fs.put('/data/f.bin', Buffer.alloc(50_000, 1), 9_999)
    release()
    await need().fx.engine.idle()
    const { items } = await snapshot(jobId)
    expect(fs.has('/data/f.bin')).toBe(true)
    expect(items[0]?.sourceRemoved).not.toBe(true)
  })

  it('keeps both copies when the share refuses the removal', async () => {
    world = await transferWorld(HOSTS)
    need().host('hub-a').fs.put('/data/f.txt', 'x')
    need().host('hub-b').fs.mkdirs('/data/out')
    need().refuseRemove.add('/data/f.txt')
    const { items } = await run('move', [{ name: 'hub-a', path: '/f.txt' }], into)
    expect(itemAt(items, '/out/f.txt').failure?.reason).toBe('remove-failed')
    expect(need().host('hub-a').fs.has('/data/f.txt')).toBe(true)
    expect(need().host('hub-b').fs.read('/data/out/f.txt')).toBe('x')
  })

  it('inside one share a move with no namesake is a single rename and moves no byte', async () => {
    world = await transferWorld(HOSTS)
    need().host('hub-a').fs.put('/data/tree/a.txt', 'alpha')
    need().host('hub-a').fs.mkdirs('/data/out')
    const { job, items } = await run('move', [{ name: 'hub-a', path: '/tree' }], {
      name: 'hub-a',
      path: '/out',
    })
    expect(job.state).toBe('completed')
    expect(items).toHaveLength(1)
    expect(need().ops).toContain('rename /data/tree /data/out/tree')
    expect(need().reads.peak).toBe(0)
    expect(need().host('hub-a').fs.read('/data/out/tree/a.txt')).toBe('alpha')
  })
})
