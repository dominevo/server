import { afterEach, describe, expect, it } from 'vitest'
import type { NetTransferItem } from '@dominevo/types'
import { ALICE } from './callers.js'
import { transferWorld, type World } from './transfer-world.js'

const HOSTS = { 'nas-a': 'hub', 'nas-b': 'agent-1', 'sftp-a': 'agent-2' }
const PROTOCOLS = { 'nas-a': 'smb', 'nas-b': 'smb' } as const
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

async function run(
  operation: 'copy' | 'move',
  from: { name: string; path: string },
  to: { name: string; path: string },
) {
  const w = need()
  const started = await w.fx.engine.start(OWNER, {
    operation,
    sources: [w.at(from.name, from.path)],
    destination: w.at(to.name, to.path),
    conflictPolicy: 'ask',
  })
  if (started.kind !== 'started') throw new Error(`not started: ${JSON.stringify(started)}`)
  await w.fx.engine.idle()
  const listed = await w.fx.engine.list(OWNER, { jobId: started.jobId, limit: 200 })
  if (listed.kind !== 'listed') throw new Error('list refused')
  const job = listed.jobs.find((j) => j.jobId === started.jobId)
  if (job === undefined) throw new Error('job missing')
  return { job, items: listed.items as readonly NetTransferItem[] }
}

describe('the transfer engine over smb shares, through the same reach port', () => {
  it('copies a tree from an smb share to an smb share on another node and routes by the smb arm', async () => {
    world = await transferWorld(HOSTS, {}, PROTOCOLS)
    const src = need().host('nas-a').fs
    src.put('/data/tree/a.txt', 'alpha')
    src.put('/data/tree/sub/b.txt', 'beta')
    need().host('nas-b').fs.mkdirs('/data/out')

    const { job } = await run(
      'copy',
      { name: 'nas-a', path: '/tree' },
      { name: 'nas-b', path: '/out' },
    )

    expect(job.state).toBe('completed')
    expect(need().host('nas-b').fs.read('/data/out/tree/sub/b.txt')).toBe('beta')
    expect(need().host('nas-a').fs.read('/data/tree/a.txt')).toBe('alpha')
    expect([...need().routed].sort()).toEqual(['smb:nas-a', 'smb:nas-b'])
  })

  it('moves between an sftp share and an smb share: the source goes only after the copy landed', async () => {
    world = await transferWorld(HOSTS, {}, PROTOCOLS)
    need().host('sftp-a').fs.put('/data/f.txt', 'payload')
    need().host('nas-a').fs.mkdirs('/data/in')

    const { job } = await run(
      'move',
      { name: 'sftp-a', path: '/f.txt' },
      { name: 'nas-a', path: '/in' },
    )

    expect(job.state).toBe('completed')
    expect(need().host('nas-a').fs.read('/data/in/f.txt')).toBe('payload')
    expect(need().host('sftp-a').fs.has('/data/f.txt')).toBe(false)
    expect([...need().routed].sort()).toEqual(['sftp:sftp-a', 'smb:nas-a'])
  })

  it('a taken name on an smb destination is a conflict: nothing is written over it', async () => {
    world = await transferWorld(HOSTS, {}, PROTOCOLS)
    need().host('sftp-a').fs.put('/data/one.txt', 'incoming')
    need().host('nas-a').fs.put('/data/in/one.txt', 'original')

    const { items } = await run(
      'copy',
      { name: 'sftp-a', path: '/one.txt' },
      { name: 'nas-a', path: '/in' },
    )

    expect(items.map((item) => item.state)).toEqual(['conflict'])
    expect(need().host('nas-a').fs.read('/data/in/one.txt')).toBe('original')
  })
})
