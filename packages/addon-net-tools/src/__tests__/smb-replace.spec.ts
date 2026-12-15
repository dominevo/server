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
    createSmbWorker({
      pythonPath: 'p',
      scriptPath: 's',
      spawnWorker: smb.spawn,
    }),
  )
  return { smb, backend }
}

const put = async (
  backend: ReturnType<typeof rig>['backend'],
  path: string,
  mode: 'create' | 'replace',
  body: string,
  leftovers: string[] = [],
) => {
  const open = await backend.openWrite(conn, path, mode, (p) => leftovers.push(p))
  if (open.kind !== 'stream') return open
  open.stream.end(body)
  return { open, commit: await open.commit() }
}

const names = (smb: ReturnType<typeof rig>['smb']): string[] => [...smb.files.keys()].sort()

describe('smb staged write: create', () => {
  it('fills a .part and commits it by a rename that never replaces', async () => {
    const { backend, smb } = rig({})
    const r = await put(backend, '/new.txt', 'create', 'hello')
    expect('commit' in r && r.commit).toEqual({ kind: 'done' })
    expect(names(smb)).toEqual(['/new.txt'])
    expect(smb.files.get('/new.txt')?.toString()).toBe('hello')
  })

  it('refuses a taken name as exists and leaves the original', async () => {
    const { backend, smb } = rig({ '/a.txt': 'old' })
    const r = await put(backend, '/a.txt', 'create', 'new')
    expect(r).toMatchObject({ kind: 'refused', reason: 'exists' })
    expect(smb.files.get('/a.txt')?.toString()).toBe('old')
    expect(names(smb)).toEqual(['/a.txt'])
  })
})

describe('smb staged write: replace', () => {
  it('replaces in one step when the server allows it', async () => {
    const { backend, smb } = rig({ '/a.txt': 'old' })
    const r = await put(backend, '/a.txt', 'replace', 'new')
    expect('commit' in r && r.commit).toEqual({ kind: 'done' })
    expect(names(smb)).toEqual(['/a.txt'])
    expect(smb.files.get('/a.txt')?.toString()).toBe('new')
    expect(smb.ops).toContain('replace')
  })

  it('falls back to the aside dance when the server refuses the replace (ACCESS_DENIED)', async () => {
    const { backend, smb } = rig(
      { '/a.txt': 'old' },
      {
        refuse: (op) =>
          op === 'replace' ? { reason: 'failed', detail: 'denied', status: 'ACCESS_DENIED' } : null,
      },
    )
    const r = await put(backend, '/a.txt', 'replace', 'new')
    expect('commit' in r && r.commit).toEqual({ kind: 'done' })
    expect(names(smb)).toEqual(['/a.txt'])
    expect(smb.files.get('/a.txt')?.toString()).toBe('new')
  })

  it('does not fall back on another refusal: the original stays, the part is the caller discard', async () => {
    const { backend, smb } = rig(
      { '/a.txt': 'old' },
      {
        refuse: (op) =>
          op === 'replace' ? { reason: 'failed', detail: 'disk full', status: 'DISK_FULL' } : null,
      },
    )
    const r = await put(backend, '/a.txt', 'replace', 'new')
    expect('commit' in r && r.commit).toMatchObject({
      kind: 'refused',
      detail: 'disk full [DISK_FULL]',
    })
    expect(smb.files.get('/a.txt')?.toString()).toBe('old')
    if ('open' in r) expect(await r.open.discard()).toEqual({ kind: 'removed' })
    expect(names(smb)).toEqual(['/a.txt'])
  })

  it('names the leftover aside copy when it cannot be removed after the swap', async () => {
    const leftovers: string[] = []
    const { backend } = rig(
      { '/a.txt': 'old' },
      {
        refuse: (op, req) => {
          if (op === 'replace')
            return {
              reason: 'failed',
              detail: 'denied',
              status: 'SHARING_VIOLATION',
            }
          if (op === 'remove' && String(req['path']).includes('.bak-'))
            return {
              reason: 'failed',
              detail: 'busy',
              status: 'SHARING_VIOLATION',
            }
          return null
        },
      },
    )
    const r = await put(backend, '/a.txt', 'replace', 'new', leftovers)
    expect('commit' in r && r.commit).toEqual({ kind: 'done' })
    expect(leftovers).toHaveLength(1)
    expect(leftovers[0]).toContain('/a.txt.bak-')
  })

  it('a write that dies before commit leaves the original and discard drops the part', async () => {
    const { backend, smb } = rig({ '/a.txt': 'old' })
    const open = await backend.openWrite(conn, '/a.txt', 'replace')
    if (open.kind !== 'stream') throw new Error('not opened')
    open.stream.write('partial')
    expect(await open.discard()).toEqual({ kind: 'removed' })
    expect(smb.files.get('/a.txt')?.toString()).toBe('old')
    expect(names(smb)).toEqual(['/a.txt'])
  })
})
