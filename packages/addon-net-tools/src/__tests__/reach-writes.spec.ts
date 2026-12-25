import { randomBytes } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createReachProvider } from '../reach/reach-provider.js'
import { REMOVE_TREE_MAX_DEPTH } from '../reach/sftp.js'
import { scanSshHostKey } from '../reach/ssh-connect.js'
import { silentLogger } from './hub-fixture.js'
import { type LoopbackPeerBytes, loopbackPeerBytes } from './peer-bytes-fixture.js'
import { type SshFixture, type SshFixtureOptions, startSshFixture } from './ssh-server-fixture.js'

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
      { path: '/share/tree' },
      { path: '/share/tree/sub' },
      { path: '/share/tree/sub/deep.txt', bytes: Buffer.from('deep') },
      { path: '/share/tree/top.txt', bytes: Buffer.from('top') },
      { path: '/share/empty' },
      { path: '/share/a.txt', bytes: Buffer.from('alpha') },
      { path: '/share/b.txt', bytes: Buffer.from('bravo') },
      { path: '/share/report.pdf.part', bytes: Buffer.from('a real user file') },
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
      await provider().sftpRename({
        ...at(),
        from: '/share/a.txt',
        to: '/share/empty/a2.txt',
      }),
    ).toEqual({ kind: 'done' })
    expect(server.paths()).toContain('/share/empty/a2.txt')
    expect(server.paths()).not.toContain('/share/a.txt')
    expect(server.bytesAt('/share/empty/a2.txt')?.toString()).toBe('alpha')
  })

  it('never overwrites: a rename onto an existing entry is refused and both stay as they were', async () => {
    expect(
      await provider().sftpRename({
        ...at(),
        from: '/share/a.txt',
        to: '/share/b.txt',
      }),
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
      '/share/report.pdf.part',
      '/share/tree',
      '/share/tree/sub',
      '/share/tree/sub/deep.txt',
      '/share/tree/top.txt',
    ])
  })

  it('writes a new file with exactly the bytes behind the ticket', async () => {
    const ticket = await ticketOf(UPLOAD)
    expect(
      await provider().sftpWriteFromTicket({
        ...at(),
        path: '/share/up.bin',
        ticket,
      }),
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
      await provider().sftpWriteFromTicket({
        ...at(),
        path: '/share/up.bin',
        ticket,
      }),
    ).toEqual({ kind: 'written', bytes: UPLOAD.length })
    expect(server.bytesAt('/share/up.bin')?.equals(UPLOAD)).toBe(true)
  })

  it('a write that loses the race for its staged name fails and leaves the winner untouched', async () => {
    const winner = Buffer.from('written by someone else')
    server.raceNextWriteOpen(winner)
    const ticket = await ticketOf(UPLOAD)
    expect(
      await provider().sftpWriteFromTicket({
        ...at(),
        path: '/share/up.bin',
        ticket,
      }),
    ).toMatchObject({ kind: 'refused' })
    expect(server.bytesAt('/share/up.bin.part')?.equals(winner)).toBe(true)
    expect(server.paths()).not.toContain('/share/up.bin')
  })

  it('a create fills the .part and the final name appears only when the write is complete', async () => {
    const half = UPLOAD.subarray(0, UPLOAD.length / 2)
    const seen: string[][] = []
    const watching = await bytes.peerBytes.offer({
      label: 'spec upload watched',
      declaredBytes: UPLOAD.length,
      handler: (_req, res) => {
        res.writeHead(200, { 'content-length': String(UPLOAD.length) })
        res.write(half)
        setTimeout(() => {
          seen.push([...server.paths()])
          res.write(UPLOAD.subarray(half.length))
          res.end()
        }, 150)
      },
    })
    if (watching.kind !== 'ticket') throw new Error('no ticket')
    expect(
      await provider().sftpWriteFromTicket({
        ...at(),
        path: '/share/up.bin',
        ticket: watching.ticket,
      }),
    ).toEqual({ kind: 'written', bytes: UPLOAD.length })
    expect(seen[0]).toContain('/share/up.bin.part')
    expect(seen[0]).not.toContain('/share/up.bin')
    expect(server.paths()).not.toContain('/share/up.bin.part')
    expect(server.bytesAt('/share/up.bin')?.equals(UPLOAD)).toBe(true)
  })

  it('a create whose name is taken while it was writing is refused at the commit and overwrites nothing', async () => {
    const winner = Buffer.from('written by someone else')
    server.raceNextRename(winner)
    const ticket = await ticketOf(UPLOAD)
    expect(
      await provider().sftpWriteFromTicket({
        ...at(),
        path: '/share/up.bin',
        ticket,
      }),
    ).toMatchObject({ kind: 'refused', reason: 'exists' })
    expect(server.bytesAt('/share/up.bin')?.equals(winner)).toBe(true)
    expect(server.paths()).not.toContain('/share/up.bin.part')
  })

  it('an upload onto an existing file is refused before its source is ever opened', async () => {
    const ticket = await ticketOf(UPLOAD)
    expect(
      await provider().sftpWriteFromTicket({
        ...at(),
        path: '/share/a.txt',
        ticket,
      }),
    ).toMatchObject({ kind: 'refused', reason: 'exists' })
    expect(bytes.opened()).toBe(0)
    expect(server.bytesAt('/share/a.txt')?.toString()).toBe('alpha')
  })

  const sftp = (sha256 = pinnedSha256) => ({
    protocol: 'sftp' as const,
    connection: at(sha256),
  })

  it('creates a folder, and refuses a name that is taken', async () => {
    expect(await provider().shareMkdir({ route: sftp(), path: '/share/new' })).toEqual({
      kind: 'done',
    })
    expect(server.paths()).toContain('/share/new')
    expect(await provider().shareMkdir({ route: sftp(), path: '/share/new' })).toMatchObject({
      kind: 'refused',
      reason: 'exists',
    })
    expect(await provider().shareMkdir({ route: sftp(), path: '/share/a.txt' })).toMatchObject({
      kind: 'refused',
      reason: 'exists',
    })
  })

  it('removes a folder with content only when asked to recurse, and then all of it', async () => {
    expect(
      await provider().shareRemove({
        route: sftp(),
        path: '/share/tree',
        recursive: false,
      }),
    ).toMatchObject({ kind: 'refused' })
    expect(server.paths()).toContain('/share/tree/sub/deep.txt')
    expect(
      await provider().shareRemove({
        route: sftp(),
        path: '/share/tree',
        recursive: true,
      }),
    ).toEqual({ kind: 'done' })
    expect(server.paths().filter((p) => p.startsWith('/share/tree'))).toEqual([])
    expect(server.paths()).toContain('/share/a.txt')
  })

  it('refuses a recursive remove of a tree nested past the depth cap before deleting anything', async () => {
    const mk = (path: string) => provider().shareMkdir({ route: sftp(), path })
    await mk('/share/deep')
    await mk('/share/deep/small')
    await mk('/share/deep/long')
    let dir = '/share/deep/long'
    for (let i = 0; i < REMOVE_TREE_MAX_DEPTH + 2; i += 1) {
      dir = `${dir}/d`
      await mk(dir)
    }
    // Siblings that the walk would reach (and delete) before the over-deep branch.
    const ticket = await ticketOf(Buffer.from('x'))
    await provider().shareWriteFromTicket({
      route: sftp(),
      path: '/share/deep/a.txt',
      ticket,
      mode: 'create',
    })
    const before = server.paths()
    expect(
      await provider().shareRemove({ route: sftp(), path: '/share/deep', recursive: true }),
    ).toMatchObject({ kind: 'refused', reason: 'failed' })
    expect(server.paths()).toEqual(before)
    expect(server.paths()).toContain('/share/deep/a.txt')
    expect(server.paths()).toContain('/share/deep/small')
  })

  it('the legacy sftpRemove still refuses a folder with content', async () => {
    expect(await provider().sftpRemove({ ...at(), path: '/share/tree' })).toMatchObject({
      kind: 'refused',
    })
    expect(server.paths()).toContain('/share/tree/top.txt')
  })

  it.each([
    'create',
    'replace',
  ] as const)('a %s never deletes a .part this run did not create: it refuses as exists', async (mode) => {
    const ticket = await ticketOf(UPLOAD)
    expect(
      await provider().shareWriteFromTicket({
        route: sftp(),
        path: '/share/report.pdf',
        ticket,
        mode,
      }),
    ).toMatchObject({ kind: 'refused', reason: 'exists' })
    expect(server.bytesAt('/share/report.pdf.part')?.toString()).toBe('a real user file')
    expect(server.paths()).not.toContain('/share/report.pdf')
  })

  it('replace overwrites an existing file with exactly the new bytes and leaves no .part', async () => {
    const ticket = await ticketOf(UPLOAD)
    expect(
      await provider().shareWriteFromTicket({
        route: sftp(),
        path: '/share/a.txt',
        ticket,
        mode: 'replace',
      }),
    ).toEqual({ kind: 'written', bytes: UPLOAD.length })
    expect(server.bytesAt('/share/a.txt')?.equals(UPLOAD)).toBe(true)
    expect(server.paths()).not.toContain('/share/a.txt.part')
  })

  it('a replaced file keeps its mode', async () => {
    server.put({ path: '/share/run.sh', bytes: Buffer.from('old'), mode: 0o750 })
    const write = async (path: string) =>
      provider().shareWriteFromTicket({
        route: { protocol: 'sftp', connection: at() },
        path,
        ticket: await ticketOf(Buffer.from('new')),
        mode: 'replace',
      })
    expect(await write('/share/run.sh')).toEqual({ kind: 'written', bytes: 3 })
    expect(server.nodeAt('/share/run.sh')).toMatchObject({ bytes: Buffer.from('new'), mode: 0o750 })
  })

  describe('a replaced file and its owner', () => {
    const PROGRAM = '/share/program'
    const upload = async (
      account: { readonly uid: number; readonly gid: number },
      old: { readonly mode: number; readonly uid: number; readonly gid: number },
      refuseChmod: SshFixtureOptions['refuseChmod'] = false,
    ) => {
      await server.close()
      server = await startSshFixture([{ path: '/' }, { path: '/share' }], { account, refuseChmod })
      server.put({ path: PROGRAM, bytes: Buffer.from('old'), ...old })
      const result = await provider().shareWriteFromTicket({
        route: { protocol: 'sftp', connection: at() },
        path: PROGRAM,
        ticket: await ticketOf(Buffer.from('new')),
        mode: 'replace',
      })
      expect(server.paths()).toEqual(['/', '/share', PROGRAM])
      return result
    }
    const ROOT = { uid: 0, gid: 0 }
    const PERSON = { uid: 1000, gid: 1000 }

    it.each([
      { mode: 0o640, uid: 33, gid: 44 },
      { mode: 0o4755, uid: 1001, gid: 1001 },
    ])('an administrator account gives it back to its owner, with its mode: %o', async (old) => {
      expect(await upload(ROOT, old)).toEqual({ kind: 'written', bytes: 3 })
      expect(server.nodeAt(PROGRAM)).toMatchObject({ bytes: Buffer.from('new'), ...old })
    })

    it.each([
      ['4755 of another', { mode: 0o4755, uid: 0, gid: 0 }, 0o755, {}],
      ['2755 of another', { mode: 0o2755, uid: 0, gid: 0 }, 0o755, {}],
      ['0644 of another', { mode: 0o644, uid: 33, gid: 44 }, 0o644, {}],
      ['0600 of its own in a foreign group', { mode: 0o600, uid: 1000, gid: 44 }, 0o600, {}],
      [
        '0640 of its own in a foreign group',
        { mode: 0o640, uid: 1000, gid: 44 },
        0o640,
        { lostAccess: 'group' },
      ],
      [
        '0660 of another in its own group',
        { mode: 0o660, uid: 33, gid: 1000 },
        0o660,
        { lostAccess: 'owner' },
      ],
      [
        '0060 of another who could not read it, in its own group',
        { mode: 0o060, uid: 33, gid: 1000 },
        0o060,
        {},
      ],
      [
        '0640 of the administrator, who reads everything',
        { mode: 0o640, uid: 0, gid: 1000 },
        0o640,
        {},
      ],
      [
        '6770 of another in its own group',
        { mode: 0o6770, uid: 33, gid: 1000 },
        0o770,
        { lostAccess: 'owner' },
      ],
    ])('an account that cannot keep the owner: %s becomes its own, without set-id bits, and who lost it is told', async (_n, old, mode, told) => {
      expect(await upload(PERSON, old)).toEqual({ kind: 'written', bytes: 3, ...told })
      expect(server.nodeAt(PROGRAM)).toMatchObject({ bytes: Buffer.from('new'), mode, ...PERSON })
    })

    it.each([
      ['0640 of another, in a group it is not in', { mode: 0o640, uid: 33, gid: 44 }],
      ['0600 of another, in its own group', { mode: 0o600, uid: 33, gid: 1000 }],
    ])('is refused, with the reason, where neither owner, group nor everybody could read it: %s', async (_n, old) => {
      expect(await upload(PERSON, old)).toEqual({
        kind: 'refused',
        reason: 'denied',
        cause: 'owner-not-kept',
        detail: expect.stringMatching(
          /belongs to another account.*neither its owner nor its group/,
        ),
      })
      expect(server.nodeAt(PROGRAM)).toMatchObject({ bytes: Buffer.from('old'), ...old })
    })

    const PLAIN = { mode: 0o644, uid: 1000, gid: 1000 }
    it('a server that changes a mode only by path keeps it too', async () => {
      expect(await upload(PERSON, PLAIN, 'by-handle')).toEqual({ kind: 'written', bytes: 3 })
      expect(server.nodeAt(PROGRAM)).toMatchObject({ bytes: Buffer.from('new'), ...PLAIN })
    })

    it('a server that changes no mode at all: refused unless the new file already has it', async () => {
      expect(await upload(PERSON, PLAIN, true)).toEqual({
        kind: 'refused',
        reason: 'failed',
        cause: 'mode-not-kept',
        detail: expect.stringContaining('the file mode could not be kept'),
      })
      expect(server.nodeAt(PROGRAM)).toMatchObject({ bytes: Buffer.from('old'), ...PLAIN })
      expect(await upload(PERSON, { ...PLAIN, mode: 0o600 }, true)).toMatchObject({
        kind: 'written',
      })
    })
  })

  it('replace onto a name that does not exist yet just creates it', async () => {
    const ticket = await ticketOf(UPLOAD)
    expect(
      await provider().shareWriteFromTicket({
        route: sftp(),
        path: '/share/fresh.bin',
        ticket,
        mode: 'replace',
      }),
    ).toEqual({ kind: 'written', bytes: UPLOAD.length })
    expect(server.bytesAt('/share/fresh.bin')?.equals(UPLOAD)).toBe(true)
    expect(server.paths()).not.toContain('/share/fresh.bin.part')
  })

  it('a replace whose source breaks midway leaves the original intact and no .part', async () => {
    const half = UPLOAD.subarray(0, UPLOAD.length / 2)
    const broken = await bytes.peerBytes.offer({
      label: 'spec replace that breaks',
      declaredBytes: UPLOAD.length,
      handler: (_req, res) => {
        res.writeHead(200, { 'content-length': String(UPLOAD.length) })
        res.write(half)
        setTimeout(() => res.destroy(), 100)
      },
    })
    if (broken.kind !== 'ticket') throw new Error('no ticket')
    expect(
      await provider().shareWriteFromTicket({
        route: sftp(),
        path: '/share/a.txt',
        ticket: broken.ticket,
        mode: 'replace',
      }),
    ).toMatchObject({ kind: 'refused', reason: 'failed' })
    expect(server.bytesAt('/share/a.txt')?.toString()).toBe('alpha')
    expect(server.paths()).not.toContain('/share/a.txt.part')
  })

  it('create mode still refuses an existing file; replace does not touch a folder', async () => {
    const ticket = await ticketOf(UPLOAD)
    expect(
      await provider().shareWriteFromTicket({
        route: sftp(),
        path: '/share/a.txt',
        ticket,
        mode: 'create',
      }),
    ).toMatchObject({ kind: 'refused', reason: 'exists' })
    expect(
      await provider().shareWriteFromTicket({
        route: sftp(),
        path: '/share/full',
        ticket,
        mode: 'replace',
      }),
    ).toMatchObject({ kind: 'refused' })
    expect(server.paths()).toContain('/share/full/keep.txt')
  })

  it('probe answers reachable with the right key and a refusal by name with another', async () => {
    expect(await provider().shareProbe({ route: sftp() })).toEqual({
      kind: 'reachable',
    })
    expect(await provider().shareProbe({ route: sftp(OTHER_KEY) })).toMatchObject({
      kind: 'refused',
      reason: 'host-key-changed',
    })
  })

  it('a changed host key stops every write before any sign-in and before any byte is pulled', async () => {
    const before = server.authAttempts()
    const ticket = await ticketOf(UPLOAD)
    const refusals = [
      await provider().sftpRename({
        ...at(OTHER_KEY),
        from: '/share/a.txt',
        to: '/share/z.txt',
      }),
      await provider().sftpRemove({ ...at(OTHER_KEY), path: '/share/a.txt' }),
      await provider().sftpWriteFromTicket({
        ...at(OTHER_KEY),
        path: '/share/z.bin',
        ticket,
      }),
    ]
    for (const refusal of refusals)
      expect(refusal).toMatchObject({
        kind: 'refused',
        reason: 'host-key-changed',
      })
    expect(server.authAttempts()).toBe(before)
    expect(bytes.opened()).toBe(0)
    expect(server.paths()).not.toContain('/share/z.txt')
    expect(server.bytesAt('/share/a.txt')?.toString()).toBe('alpha')
  })
})
