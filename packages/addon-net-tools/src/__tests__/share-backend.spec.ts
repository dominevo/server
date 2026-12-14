import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { scanSshHostKey } from '../reach/ssh-connect.js'
import { type SshFixture, startSshFixture } from './ssh-server-fixture.js'
import {
  UnknownShareProtocolError,
  createShareBackendRegistry,
  shareBackends,
  sftpShareBackend,
} from '../reach/share-backend.js'

describe('share backend registry', () => {
  it('resolves a share by its one protocol field', () => {
    expect(shareBackends.resolveForShare({ protocol: 'sftp' })).toBe(sftpShareBackend)
  })

  it('refuses an unknown protocol by name with a typed error', () => {
    expect(() => shareBackends.resolve('smb')).toThrow(UnknownShareProtocolError)
    expect(() => shareBackends.resolveForShare({ protocol: 'gopher' })).toThrow(/"gopher"/)
  })

  it('refuses a known protocol no backend was registered for', () => {
    expect(() => createShareBackendRegistry([]).resolve('sftp')).toThrow(UnknownShareProtocolError)
  })

  it('lists the protocols a backend serves', () => {
    expect(shareBackends.protocols()).toEqual(['sftp'])
    expect(createShareBackendRegistry([]).protocols()).toEqual([])
  })
})

describe('the sftp share backend: the operations a share protocol must offer', () => {
  let server: SshFixture
  let conn: Parameters<typeof sftpShareBackend.list>[0]
  beforeEach(async () => {
    server = await startSshFixture([
      { path: '/' },
      { path: '/share' },
      { path: '/share/dir' },
      { path: '/share/dir/inner' },
      { path: '/share/dir/inner/x.txt', bytes: Buffer.from('x') },
      { path: '/share/f.txt', bytes: Buffer.from('old') },
    ])
    const scan = await scanSshHostKey('127.0.0.1', server.port)
    if (scan.kind !== 'presented') throw new Error('scan failed')
    conn = {
      protocol: 'sftp',
      target: { address: '127.0.0.1', port: server.port, pinnedSha256: scan.hostKey.sha256 },
      signIn: { username: server.username, password: server.password },
    }
  })
  afterEach(async () => {
    await server.close()
  })

  it('mkdir creates a folder and refuses a taken name', async () => {
    expect(await sftpShareBackend.mkdir(conn, '/share/made')).toEqual({ kind: 'done' })
    expect(server.paths()).toContain('/share/made')
    expect(await sftpShareBackend.mkdir(conn, '/share/made')).toMatchObject({ reason: 'exists' })
  })

  it('remove is recursive only when asked', async () => {
    expect(await sftpShareBackend.remove(conn, '/share/dir', { recursive: false })).toMatchObject({
      kind: 'refused',
    })
    expect(await sftpShareBackend.remove(conn, '/share/dir', { recursive: true })).toEqual({
      kind: 'done',
    })
    expect(server.paths().some((p) => p.startsWith('/share/dir'))).toBe(false)
  })

  it('replace stages a .part and commit swaps it over the target', async () => {
    const open = await sftpShareBackend.openWrite(conn, '/share/f.txt', 'replace')
    if (open.kind !== 'stream') throw new Error('not opened')
    await new Promise<void>((resolve) => open.stream.end(Buffer.from('new'), resolve))
    // Before the commit the target still holds the old bytes.
    expect(server.bytesAt('/share/f.txt')?.toString()).toBe('old')
    expect(await open.commit()).toEqual({ kind: 'done' })
    open.close()
    expect(server.bytesAt('/share/f.txt')?.toString()).toBe('new')
    expect(server.paths()).not.toContain('/share/f.txt.part')
  })

  it('a discarded replace removes the .part and keeps the original', async () => {
    const open = await sftpShareBackend.openWrite(conn, '/share/f.txt', 'replace')
    if (open.kind !== 'stream') throw new Error('not opened')
    open.stream.write(Buffer.from('half'))
    open.stream.destroy()
    expect(await open.discard()).toEqual({ kind: 'removed' })
    open.close()
    expect(server.paths()).not.toContain('/share/f.txt.part')
    expect(server.bytesAt('/share/f.txt')?.toString()).toBe('old')
  })

  it('probe reaches and signs in, and refuses a wrong password by name', async () => {
    expect(await sftpShareBackend.probe(conn)).toEqual({ kind: 'reachable' })
    expect(
      await sftpShareBackend.probe({
        ...conn,
        signIn: { username: server.username, password: 'no' },
      }),
    ).toMatchObject({ kind: 'refused', reason: 'sign-in-failed' })
  })
})
