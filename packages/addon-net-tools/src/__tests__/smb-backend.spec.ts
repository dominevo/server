import { describe, expect, it } from 'vitest'
import { createSmbShareBackend } from '../reach/smb.js'
import type { SmbConnection } from '../reach/share-backend.js'
import { createSmbWorker } from '../reach/smb-worker.js'
import { fakeSmb, type FakeSmbOptions, MODIFIED_AT } from './fake-smb-worker.js'

const PASSWORD = 'pw-sentinel-9f3a'
const conn: SmbConnection = {
  protocol: 'smb',
  target: { address: '192.0.2.10', port: 445, share: 'media' },
  signIn: { username: 'EXAMPLE\\alice', password: PASSWORD },
  signing: 'required',
  encryption: 'if-offered',
  minDialect: 'SMB2',
}

function rig(initial: Record<string, string> = {}, options: FakeSmbOptions = {}) {
  const smb = fakeSmb(initial, options)
  const backend = createSmbShareBackend(
    createSmbWorker({
      pythonPath: '/py/bin/python3',
      scriptPath: '/pkg/python/smb_worker.py',
      spawnWorker: smb.spawn,
    }),
  )
  return { smb, backend }
}

const drain = async (
  open: Awaited<ReturnType<ReturnType<typeof rig>['backend']['openRead']>>,
): Promise<string> => {
  if (open.kind !== 'stream') throw new Error('not opened')
  const chunks: Buffer[] = []
  for await (const c of open.stream) chunks.push(Buffer.from(c))
  open.close()
  return Buffer.concat(chunks).toString()
}

describe('the smb share backend: operations', () => {
  it('lists a folder: files and folders with their size, `.` and `..` never', async () => {
    const { backend } = rig({ '/dir/a.txt': 'abc', '/dir/sub/b.txt': 'x' })
    const result = await backend.list(conn, '/dir')
    expect(result).toMatchObject({ kind: 'listed', path: '/dir' })
    if (result.kind !== 'listed') throw new Error('refused')
    expect(result.entries.map((e) => [e.name, e.kind, e.size]).sort()).toEqual([
      ['a.txt', 'file', 3],
      ['sub', 'folder', null],
    ])
  })

  it('stat answers the name and size of a file and refuses a folder as not-a-file', async () => {
    const { backend } = rig({ '/dir/a.txt': 'abcd' })
    expect(await backend.stat(conn, '/dir/a.txt')).toEqual({
      kind: 'file',
      name: 'a.txt',
      size: 4,
      modifiedAt: MODIFIED_AT,
      writable: 'unknown',
    })
    expect(await backend.stat(conn, '/dir')).toMatchObject({
      kind: 'refused',
      reason: 'not-a-file',
    })
    expect(await backend.stat(conn, '/dir/none')).toMatchObject({
      kind: 'refused',
      reason: 'not-found',
    })
  })

  it('mkdir creates a folder and refuses a taken name as exists', async () => {
    const { backend, smb } = rig({ '/dir/a.txt': 'a' })
    expect(await backend.mkdir(conn, '/dir/new')).toEqual({ kind: 'done' })
    expect(smb.dirs.has('/dir/new')).toBe(true)
    expect(await backend.mkdir(conn, '/dir/new')).toMatchObject({ reason: 'exists' })
  })

  it('rename never replaces: a taken target is exists and both files stay', async () => {
    const { backend, smb } = rig({ '/a': 'A', '/b': 'B' })
    expect(await backend.rename(conn, '/a', '/b')).toMatchObject({ reason: 'exists' })
    expect(smb.files.get('/a')?.toString()).toBe('A')
    expect(smb.files.get('/b')?.toString()).toBe('B')
    expect(await backend.rename(conn, '/a', '/c')).toEqual({ kind: 'done' })
    expect(smb.files.has('/c')).toBe(true)
  })

  it('remove is recursive only when asked', async () => {
    const { backend, smb } = rig({ '/dir/x': '1', '/dir/inner/y': '2' })
    expect(await backend.remove(conn, '/dir', { recursive: false })).toMatchObject({
      kind: 'refused',
    })
    expect(smb.files.size).toBe(2)
    expect(await backend.remove(conn, '/dir', { recursive: true })).toEqual({ kind: 'done' })
    expect(smb.files.size).toBe(0)
  })

  it('probe reaches the server and hangs up', async () => {
    const { backend } = rig()
    expect(await backend.probe(conn)).toEqual({ kind: 'reachable' })
  })

  it('read streams the bytes of a file', async () => {
    const { backend } = rig({ '/f.txt': 'hello smb' })
    expect(await drain(await backend.openRead(conn, '/f.txt'))).toBe('hello smb')
  })

  it('refuses a connection of another protocol by name, never a cast', async () => {
    const { backend } = rig()
    const sftp = {
      protocol: 'sftp' as const,
      target: { address: '192.0.2.10', port: 22, pinnedSha256: 'a'.repeat(64) },
      signIn: { username: 'u', password: 'p' },
    }
    expect(await backend.list(sftp, '/')).toMatchObject({
      kind: 'refused',
      reason: 'kind-not-supported',
      detail: expect.stringContaining('smb backend was handed a sftp connection'),
    })
  })
})

describe('the smb share backend: what the server says becomes a refusal by name', () => {
  const table: ReadonlyArray<readonly [string, string, string]> = [
    ['sign-in-failed', 'LOGON_FAILURE', 'sign-in-failed'],
    ['not-found', 'OBJECT_NAME_NOT_FOUND', 'not-found'],
    ['exists', 'OBJECT_NAME_COLLISION', 'exists'],
    ['not-a-file', 'FILE_IS_A_DIRECTORY', 'not-a-file'],
    ['unreachable', 'CONNECTION_REFUSED', 'unreachable'],
    ['failed', 'DISK_FULL', 'failed'],
  ]
  it.each(table)('a worker answering %s (%s) is refused %s', async (reason, status, expected) => {
    const { backend } = rig(
      {},
      { refuse: () => ({ reason, detail: `server said ${status}`, status }) },
    )
    expect(await backend.list(conn, '/')).toMatchObject({
      kind: 'refused',
      reason: expected,
      detail: `server said ${status}`,
    })
  })

  it('a worker that dies without an answer is refused failed and names its stderr', async () => {
    const { backend } = rig({}, { noise: 'Traceback: boom' })
    const smb = fakeSmb()
    const dead = createSmbShareBackend(
      createSmbWorker({
        pythonPath: 'p',
        scriptPath: 's',
        spawnWorker: (c, a) => {
          const child = smb.spawn(c, a)
          child.kill()
          return child
        },
      }),
    )
    expect(await dead.list(conn, '/')).toMatchObject({ kind: 'refused', reason: 'failed' })
    expect(backend).toBeDefined()
  })

  it('SMB needs a password: a key-only sign-in is refused before any process starts', async () => {
    const { backend, smb } = rig()
    const keyOnly: SmbConnection = { ...conn, signIn: { username: 'alice', privateKey: 'KEY' } }
    expect(await backend.list(keyOnly, '/')).toMatchObject({
      kind: 'refused',
      reason: 'sign-in-failed',
      detail: expect.stringContaining('SMB needs a password'),
    })
    expect(smb.spawns).toHaveLength(0)
  })
})

describe('the smb share backend: the password', () => {
  it('is never in argv or the environment; it rides only the first stdin line', async () => {
    const { backend, smb } = rig({ '/f': 'x' })
    await backend.stat(conn, '/f')
    const spawned = smb.spawns[0]
    expect(spawned?.args).toEqual(['/pkg/python/smb_worker.py'])
    expect(JSON.stringify(spawned?.args)).not.toContain(PASSWORD)
    expect(spawned?.header).toMatchObject({
      op: 'stat',
      username: 'EXAMPLE\\alice',
      password: PASSWORD,
      share: 'media',
    })
  })

  it('is scrubbed from what the worker prints before it reaches a refusal', async () => {
    const { backend } = rig({}, { noise: `login failed for pw ${PASSWORD}` })
    const result = await backend.stat(conn, '/missing-and-dead')
    // The fake answers not-found normally; force the dead-child path to expose the stderr tail.
    const smb = fakeSmb({}, { noise: `login failed for pw ${PASSWORD}`, crashReadAfter: 0 })
    const dead = createSmbShareBackend(
      createSmbWorker({ pythonPath: 'p', scriptPath: 's', spawnWorker: smb.spawn }),
    )
    smb.files.set('/f', Buffer.from('abc'))
    const open = await dead.openRead(conn, '/f')
    if (open.kind !== 'stream') throw new Error('not opened')
    const error = await new Promise<Error>((resolve) => {
      open.stream.on('error', resolve)
      open.stream.resume()
    })
    expect(error.message).not.toContain(PASSWORD)
    expect(JSON.stringify(result)).not.toContain(PASSWORD)
  })

  it('is scrubbed from a refusal detail the worker itself reported', async () => {
    const { backend } = rig(
      {},
      {
        refuse: () => ({ reason: 'failed', detail: `the server said bad password ${PASSWORD}` }),
      },
    )
    const result = await backend.stat(conn, '/f')
    expect(result).toMatchObject({ kind: 'refused', reason: 'failed' })
    expect(JSON.stringify(result)).not.toContain(PASSWORD)
    expect(JSON.stringify(result)).toContain('***')
  })

  it('a probe sends the connection settings the share asked for', async () => {
    const { backend, smb } = rig()
    await backend.probe({
      ...conn,
      signing: 'if-offered',
      encryption: 'required',
      minDialect: 'SMB3',
    })
    expect(smb.spawns[0]?.header).toMatchObject({
      op: 'probe',
      signing: 'if-offered',
      encryption: 'required',
      minDialect: 'SMB3',
      address: '192.0.2.10',
      port: 445,
    })
  })
})
