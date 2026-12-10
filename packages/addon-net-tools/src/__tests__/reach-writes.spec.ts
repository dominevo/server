import { randomBytes } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createReachProvider } from '../reach/reach-provider.js'
import { scanSshHostKey } from '../reach/ssh-connect.js'
import { silentLogger } from './hub-fixture.js'
import { type LoopbackPeerBytes, loopbackPeerBytes } from './peer-bytes-fixture.js'
import { type SshFixture, startSshFixture } from './ssh-server-fixture.js'

const UPLOAD = randomBytes(400_000)
const OTHER_KEY = `SHA256:${'A'.repeat(43)}`

describe('net-reach writes over a real SSH server', () => {
  let server: SshFixture
  let bytes: LoopbackPeerBytes
  let pinnedSha256: string

  beforeEach(async () => {
    server = await startSshFixture([
      { path: '/' },
      { path: '/share' },
      { path: '/share/full' },
      { path: '/share/full/keep.txt', bytes: Buffer.from('keep') },
      { path: '/share/empty' },
      { path: '/share/a.txt', bytes: Buffer.from('alpha') },
      { path: '/share/b.txt', bytes: Buffer.from('bravo') },
    ])
    bytes = await loopbackPeerBytes()
    const scan = await scanSshHostKey('127.0.0.1', server.port)
    if (scan.kind !== 'presented') throw new Error(`scan failed: ${scan.detail}`)
    pinnedSha256 = scan.hostKey.sha256
  })
  afterEach(async () => {
    await bytes.close()
    await server.close()
  })

  const provider = () => createReachProvider({ logger: silentLogger(), peerBytes: bytes.peerBytes })
  const at = (sha256 = pinnedSha256) => ({
    target: { address: '127.0.0.1', port: server.port, pinnedSha256: sha256 },
    signIn: { username: server.username, password: server.password },
  })
  /** A ticket whose body is `payload`, minted like the hub's upload handler does. */
  const ticketOf = async (payload: Buffer) => {
    const offer = await bytes.peerBytes.offer({
      label: 'spec upload',
      declaredBytes: payload.length,
      handler: (_req, res) => {
        res.writeHead(200)
        res.write(payload)
        res.end()
      },
    })
    if (offer.kind !== 'ticket') throw new Error('no ticket')
    return offer.ticket
  }

  it('renames and moves an entry', async () => {
    expect(
      await provider().sftpRename({ ...at(), from: '/share/a.txt', to: '/share/empty/a2.txt' }),
    ).toEqual({ kind: 'done' })
    expect(server.paths()).toContain('/share/empty/a2.txt')
    expect(server.paths()).not.toContain('/share/a.txt')
    expect(server.bytesAt('/share/empty/a2.txt')?.toString()).toBe('alpha')
  })

  it('never overwrites: a rename onto an existing entry is refused and both stay as they were', async () => {
    expect(
      await provider().sftpRename({ ...at(), from: '/share/a.txt', to: '/share/b.txt' }),
    ).toMatchObject({ kind: 'refused', reason: 'exists' })
    expect(server.bytesAt('/share/a.txt')?.toString()).toBe('alpha')
    expect(server.bytesAt('/share/b.txt')?.toString()).toBe('bravo')
  })

  it('deletes a file and an empty folder, and refuses a folder with content', async () => {
    expect(await provider().sftpRemove({ ...at(), path: '/share/a.txt' })).toEqual({ kind: 'done' })
    expect(await provider().sftpRemove({ ...at(), path: '/share/empty' })).toEqual({ kind: 'done' })
    expect(await provider().sftpRemove({ ...at(), path: '/share/full' })).toMatchObject({
      kind: 'refused',
    })
    expect(await provider().sftpRemove({ ...at(), path: '/share/nope' })).toMatchObject({
      kind: 'refused',
      reason: 'not-found',
    })
    expect(server.paths()).toEqual([
      '/',
      '/share',
      '/share/b.txt',
      '/share/full',
      '/share/full/keep.txt',
    ])
  })

  it('writes a new file with exactly the bytes behind the ticket', async () => {
    const ticket = await ticketOf(UPLOAD)
    expect(
      await provider().sftpWriteFromTicket({ ...at(), path: '/share/up.bin', ticket }),
    ).toEqual({ kind: 'written', bytes: UPLOAD.length })
    expect(server.bytesAt('/share/up.bin')?.equals(UPLOAD)).toBe(true)
  })

  it('a source that breaks midway leaves no partial file, so the retry is not refused', async () => {
    const half = UPLOAD.subarray(0, UPLOAD.length / 2)
    const broken = await bytes.peerBytes.offer({
      label: 'spec upload that breaks',
      declaredBytes: UPLOAD.length,
      handler: (_req, res) => {
        res.writeHead(200, { 'content-length': String(UPLOAD.length) })
        res.write(half)
        setTimeout(() => res.destroy(), 100)
      },
    })
    if (broken.kind !== 'ticket') throw new Error('no ticket')
    expect(
      await provider().sftpWriteFromTicket({
        ...at(),
        path: '/share/up.bin',
        ticket: broken.ticket,
      }),
    ).toMatchObject({ kind: 'refused', reason: 'failed' })
    expect(server.paths()).not.toContain('/share/up.bin')

    const ticket = await ticketOf(UPLOAD)
    expect(
      await provider().sftpWriteFromTicket({ ...at(), path: '/share/up.bin', ticket }),
    ).toEqual({ kind: 'written', bytes: UPLOAD.length })
    expect(server.bytesAt('/share/up.bin')?.equals(UPLOAD)).toBe(true)
  })

  it('a write that loses the race for its name fails and leaves the winner file untouched', async () => {
    const winner = Buffer.from('written by someone else')
    server.raceNextWriteOpen(winner)
    const ticket = await ticketOf(UPLOAD)
    expect(
      await provider().sftpWriteFromTicket({ ...at(), path: '/share/up.bin', ticket }),
    ).toMatchObject({ kind: 'refused' })
    expect(server.bytesAt('/share/up.bin')?.equals(winner)).toBe(true)
  })

  it('an upload onto an existing file is refused before its source is ever opened', async () => {
    const ticket = await ticketOf(UPLOAD)
    expect(
      await provider().sftpWriteFromTicket({ ...at(), path: '/share/a.txt', ticket }),
    ).toMatchObject({ kind: 'refused', reason: 'exists' })
    expect(bytes.opened()).toBe(0)
    expect(server.bytesAt('/share/a.txt')?.toString()).toBe('alpha')
  })

  it('a changed host key stops every write before any sign-in and before any byte is pulled', async () => {
    const before = server.authAttempts()
    const ticket = await ticketOf(UPLOAD)
    const refusals = [
      await provider().sftpRename({ ...at(OTHER_KEY), from: '/share/a.txt', to: '/share/z.txt' }),
      await provider().sftpRemove({ ...at(OTHER_KEY), path: '/share/a.txt' }),
      await provider().sftpWriteFromTicket({ ...at(OTHER_KEY), path: '/share/z.bin', ticket }),
    ]
    for (const refusal of refusals)
      expect(refusal).toMatchObject({ kind: 'refused', reason: 'host-key-changed' })
    expect(server.authAttempts()).toBe(before)
    expect(bytes.opened()).toBe(0)
    expect(server.paths()).not.toContain('/share/z.txt')
    expect(server.bytesAt('/share/a.txt')?.toString()).toBe('alpha')
  })
})
