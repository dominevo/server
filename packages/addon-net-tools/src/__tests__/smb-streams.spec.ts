import { describe, expect, it } from 'vitest'
import { createSmbShareBackend } from '../reach/smb.js'
import type { SmbConnection } from '../reach/share-backend.js'
import { createSmbWorker } from '../reach/smb-worker.js'
import { fakeSmb, type FakeSmbOptions } from './fake-smb-worker.js'

const conn: SmbConnection = {
  protocol: 'smb',
  target: { address: '192.0.2.10', port: 445, share: 'media' },
  signIn: { username: 'alice', password: 'pw-1' },
  signing: 'required',
  encryption: 'if-offered',
  minDialect: 'SMB2',
}

function rig(initial: Record<string, string>, options: FakeSmbOptions = {}) {
  const smb = fakeSmb(initial, options)
  const backend = createSmbShareBackend(
    createSmbWorker({ pythonPath: 'p', scriptPath: 's', spawnWorker: smb.spawn }),
  )
  return { smb, backend }
}

const tick = (ms = 20): Promise<void> => new Promise((r) => setTimeout(r, ms))

describe('smb read stream', () => {
  it('backpressure: a consumer that does not read keeps the child from producing the whole file', async () => {
    const big = 'x'.repeat(4 * 1024 * 1024)
    const { backend, smb } = rig({ '/big': big }, { chunk: 16 * 1024 })
    const open = await backend.openRead(conn, '/big')
    if (open.kind !== 'stream') throw new Error('not opened')
    await tick(100)
    expect(smb.produced.total).toBeLessThan(big.length)
    open.close()
  })

  it('closing the stream kills the child', async () => {
    const { backend, smb } = rig({ '/big': 'x'.repeat(2 * 1024 * 1024) }, { chunk: 16 * 1024 })
    const open = await backend.openRead(conn, '/big')
    if (open.kind !== 'stream') throw new Error('not opened')
    await tick(50)
    open.close()
    await tick(50)
    expect(smb.alive()).toBe(0)
    expect(smb.spawns[0]?.killed).toBe(true)
  })

  it('a child that dies mid-read ends the stream with an error, never a clean end', async () => {
    const { backend, smb } = rig(
      { '/f': 'x'.repeat(200 * 1024) },
      { chunk: 16 * 1024, crashReadAfter: 32 * 1024 },
    )
    const open = await backend.openRead(conn, '/f')
    if (open.kind !== 'stream') throw new Error('not opened')
    const outcome = await new Promise<string>((resolve) => {
      open.stream.on('error', (e) => resolve(`error:${e.message}`))
      open.stream.on('end', () => resolve('end'))
      open.stream.resume()
    })
    expect(outcome.startsWith('error:')).toBe(true)
    expect(smb.alive()).toBe(0)
  })

  it('a missing file is refused not-found before any bytes', async () => {
    const { backend } = rig({})
    expect(await backend.openRead(conn, '/none')).toMatchObject({
      kind: 'refused',
      reason: 'not-found',
    })
  })
})

describe('smb write stream', () => {
  it('a child that dies mid-write makes the commit refuse and keeps the original', async () => {
    const { backend, smb } = rig({ '/a': 'old' }, { crashWriteAfter: 4 })
    const open = await backend.openWrite(conn, '/a', 'replace')
    if (open.kind !== 'stream') throw new Error('not opened')
    open.stream.on('error', () => undefined)
    open.stream.write('12345678')
    open.stream.end()
    expect(await open.commit()).toMatchObject({ kind: 'refused' })
    expect(smb.files.get('/a')?.toString()).toBe('old')
  })

  it('closing a write before the end stops the child', async () => {
    const { backend, smb } = rig({})
    const open = await backend.openWrite(conn, '/n', 'create')
    if (open.kind !== 'stream') throw new Error('not opened')
    open.close()
    await tick(50)
    expect(smb.alive()).toBe(0)
  })
})
