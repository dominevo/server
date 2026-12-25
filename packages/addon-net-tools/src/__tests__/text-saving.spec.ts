import { request } from 'node:http'
import { NET_EDIT_MAX_BYTES } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { saveFromTicket } from '../reach/save-offers.js'
import { createTextSaver } from '../reach/save-text.js'
import type { ShareConnection } from '../reach/share-backend.js'
import { sha256Of } from '../shared/editable-text.js'
import { type EditWorld, type EditWorldOptions, editWorld } from './edit-world.js'
import { silentLogger } from './hub-fixture.js'
import { memoryShare } from './memory-share-backend.js'
import { loopbackPeerBytes } from './peer-bytes-fixture.js'

const OLD = 'port = 80\n'
const NEW = 'port = 8080\n'
const OTHER = 'port = 443\n'
const hash = (text: string): string => sha256Of(Buffer.from(text))
const CONF = '/share/etc/app.conf'
const FILES = [{ path: '/share/etc' }, { path: CONF, bytes: Buffer.from(OLD), mode: 0o640 }]

const CONN: ShareConnection = {
  protocol: 'sftp',
  target: { address: 'box', port: 22, pinnedSha256: 'x' },
  signIn: { username: 'u', password: 'p' },
}

/** A ticket whose body is `content`. */
async function bytesOf(content: Buffer) {
  const loopback = await loopbackPeerBytes()
  const offer = await loopback.peerBytes.offer({
    label: 'spec',
    handler: (_req, res) => {
      res.writeHead(200)
      res.write(content)
      res.end()
    },
  })
  if (offer.kind !== 'ticket') throw new Error('no ticket')
  return { peerBytes: loopback.peerBytes, ticket: offer.ticket, close: loopback.close }
}

const answerOf = async (response: Response): Promise<{ status: number; body: unknown }> => ({
  status: response.status,
  body: await response.json(),
})

describe('a text opened and saved', () => {
  let world: EditWorld | null = null
  const start = async (options: EditWorldOptions = {}): Promise<EditWorld> => {
    world = await editWorld({ files: FILES, ...options })
    return world
  }
  afterEach(async () => {
    await world?.close()
    world = null
  })
  const parts = (w: EditWorld): readonly string[] =>
    w.ssh.paths().filter((path) => path.endsWith('.part'))

  describe.each([
    ['the hub reaches', 'hub'],
    ['another node reaches', 'node-02'],
  ] as const)('on a machine %s', (_name, from) => {
    it('sftp: opens with the hash, saves over that content, and keeps the mode', async () => {
      const w = await start({ from })
      expect(await answerOf(await w.open('sftp', 'etc/app.conf'))).toEqual({
        status: 200,
        body: {
          kind: 'text',
          name: 'app.conf',
          text: OLD,
          sha256: hash(OLD),
          size: OLD.length,
          modifiedAt: 1_700_000_000_000,
          write: 'yes',
        },
      })
      const saved = await w.save(
        'sftp',
        'etc/app.conf',
        { mode: 'replace', expect: hash(OLD) },
        NEW,
      )
      expect(await answerOf(saved)).toEqual({
        status: 200,
        body: {
          kind: 'saved',
          path: 'etc/app.conf',
          name: 'app.conf',
          sha256: hash(NEW),
          size: NEW.length,
          modifiedAt: 1_700_000_000_000,
          ownerKept: true,
          leftover: null,
        },
      })
      expect(w.ssh.bytesAt(CONF)?.toString()).toBe(NEW)
      expect(w.ssh.nodeAt(CONF)?.mode).toBe(0o640)
      expect(parts(w)).toEqual([])
    })

    it.each([
      'sftp',
      'smb',
    ] as const)('%s: a file changed since it was opened is not overwritten; the answer names what is there', async (share) => {
      const w = await start({ from, smbFiles: { [CONF]: OTHER } })
      w.ssh.put({ path: CONF, bytes: Buffer.from(OTHER) })
      let staged = false
      w.ssh.afterNextWrite(() => {
        staged = true
      })
      const query = { mode: 'replace', expect: hash(OLD) }
      expect(await answerOf(await w.save(share, 'etc/app.conf', query, NEW))).toEqual({
        status: 409,
        body: {
          kind: 'changed',
          current: { sha256: hash(OTHER), size: OTHER.length, modifiedAt: 1_700_000_000_000 },
        },
      })
      expect(w.ssh.bytesAt(CONF)?.toString()).toBe(OTHER)
      expect(w.smb.files.get(CONF)?.toString()).toBe(OTHER)
      expect(parts(w)).toEqual([])
      // Not even a temporary copy was written.
      expect(staged).toBe(false)
      // The second confirmation names the content the person was just told about.
      const again = { mode: 'replace', expect: hash(OTHER) }
      expect((await w.save(share, 'etc/app.conf', again, NEW)).status).toBe(200)
    })

    it('a machine that does not answer is unreachable, and says so in both directions', async () => {
      const w = await start({ from })
      await w.ssh.close()
      const query = { mode: 'replace', expect: hash(OLD) }
      for (const response of [
        await w.get('sftp', 'etc/app.conf'),
        await w.open('sftp', 'etc/app.conf'),
        await w.save('sftp', 'etc/app.conf', query, NEW),
      ])
        expect(await answerOf(response)).toMatchObject({
          status: 502,
          body: { reason: 'unreachable' },
        })
    })
  })

  it('a change made while the new text is being written is not lost', async () => {
    const w = await start()
    w.ssh.afterNextWrite(() => w.ssh.put({ path: CONF, bytes: Buffer.from(OTHER) }))
    const query = { mode: 'replace', expect: hash(OLD) }
    const { status, body } = await answerOf(await w.save('sftp', 'etc/app.conf', query, NEW))
    expect([status, body]).toMatchObject([
      409,
      { kind: 'changed', current: { sha256: hash(OTHER) } },
    ])
    expect(w.ssh.bytesAt(CONF)?.toString()).toBe(OTHER)
    expect(parts(w)).toEqual([])
  })

  it('a server that is slow to close what was read cannot bring the node down', async () => {
    // The connection ends with the close still open: the read stream fails then, with nobody reading.
    const w = await start({ slowCloseMs: 40 })
    const query = { mode: 'replace', expect: hash(OTHER) }
    expect((await w.save('sftp', 'etc/app.conf', query, NEW)).status).toBe(409)
    expect((await w.open('sftp', 'etc/app.conf')).status).toBe(200)
    await new Promise((resolve) => setTimeout(resolve, 100))
  })

  it('two saves that expect the same content: one is written, the other is told', async () => {
    const w = await start()
    const query = { mode: 'replace', expect: hash(OLD) }
    const statuses = await Promise.all(
      [NEW, OTHER].map(async (text) => (await w.save('sftp', 'etc/app.conf', query, text)).status),
    )
    expect(statuses.toSorted()).toEqual([200, 409])
  })

  it('the same save sent again after a lost answer is saved, not changed', async () => {
    const w = await start({ smbFiles: { [CONF]: OLD } })
    const query = { mode: 'replace', expect: hash(OLD) }
    await w.save('sftp', 'etc/app.conf', query, NEW)
    const again = await answerOf(await w.save('sftp', 'etc/app.conf', query, NEW))
    expect(again).toMatchObject({ status: 200, body: { kind: 'saved', sha256: hash(NEW) } })
  })

  it("a link's target is written, with the target's mode, and the link stays a link", async () => {
    const w = await start({
      files: [...FILES, { path: '/share/current.conf', link: 'etc/app.conf' }],
    })
    const query = { mode: 'replace', expect: hash(OLD) }
    const saved = await answerOf(await w.save('sftp', 'current.conf', query, NEW))
    expect(saved).toMatchObject({ status: 200, body: { path: 'current.conf' } })
    expect(w.ssh.nodeAt('/share/current.conf')?.link).toBe('etc/app.conf')
    expect(w.ssh.nodeAt(CONF)).toMatchObject({ bytes: Buffer.from(NEW), mode: 0o640 })
  })

  it('a file of another owner is saved with its mode, and the answer says the owner was not kept', async () => {
    const w = await start({ account: { uid: 1000, gid: 1000 } })
    const query = { mode: 'replace', expect: hash(OLD) }
    const saved = await answerOf(await w.save('sftp', 'etc/app.conf', query, NEW))
    expect(saved).toMatchObject({ status: 200, body: { kind: 'saved', ownerKept: false } })
    expect(w.ssh.nodeAt(CONF)?.mode).toBe(0o640)
  })

  it('an administrator account gives the new copy back to its owner', async () => {
    const owned = { path: CONF, bytes: Buffer.from(OLD), mode: 0o600, uid: 33, gid: 44 }
    const w = await start({ files: [{ path: '/share/etc' }, owned] })
    const query = { mode: 'replace', expect: hash(OLD) }
    const saved = await answerOf(await w.save('sftp', 'etc/app.conf', query, NEW))
    expect(saved).toMatchObject({ body: { ownerKept: true } })
    expect(w.ssh.nodeAt(CONF)).toMatchObject({ uid: 33, gid: 44, mode: 0o600 })
  })

  it('a machine that refuses to keep the mode: nothing is written', async () => {
    const w = await start({ refuseChmod: true })
    const query = { mode: 'replace', expect: hash(OLD) }
    const refused = await answerOf(await w.save('sftp', 'etc/app.conf', query, NEW))
    expect(refused).toMatchObject({ status: 502, body: { kind: 'refused', reason: 'failed' } })
    expect(w.ssh.bytesAt(CONF)?.toString()).toBe(OLD)
    expect(parts(w)).toEqual([])
  })

  it('a temporary copy left by a cut save or an upload does not block the next one, and is not touched', async () => {
    const left = { path: `${CONF}.part`, bytes: Buffer.from('left behind') }
    const w = await start({ files: [...FILES, left] })
    const query = { mode: 'replace', expect: hash(OLD) }
    expect((await w.save('sftp', 'etc/app.conf', query, NEW)).status).toBe(200)
    expect(w.ssh.bytesAt(CONF)?.toString()).toBe(NEW)
    expect(w.ssh.bytesAt(`${CONF}.part`)?.toString()).toBe('left behind')
  })

  it.each([
    ['the file', [{ path: '/share/etc' }, { ...FILES[1], path: CONF, denies: ['read'] }]],
    // The folder would let a new file take its place, under this account's name.
    [
      'the file for writing',
      [{ path: '/share/etc' }, { ...FILES[1], path: CONF, uid: 33, denies: ['write'] }],
    ],
    [
      'its folder',
      [
        { path: '/share/etc', denies: ['write'] },
        { ...FILES[1], path: CONF },
      ],
    ],
  ] as const)('an account that may not use %s is denied, and nothing changes', async (_n, files) => {
    const w = await start({ files })
    const query = { mode: 'replace', expect: hash(OLD) }
    const refused = await answerOf(await w.save('sftp', 'etc/app.conf', query, NEW))
    expect(refused).toMatchObject({ status: 403, body: { kind: 'refused', reason: 'denied' } })
    expect(w.ssh.nodeAt(CONF)).toEqual(files[1])
    expect(parts(w)).toEqual([])
  })

  describe('a file that was deleted', () => {
    it.each([
      'sftp',
      'smb',
    ] as const)('%s: a save says so, and create writes it again', async (share) => {
      const w = await start({ files: [{ path: '/share/etc' }], smbFiles: { '/share/etc/b': '' } })
      const query = { mode: 'replace', expect: hash(OLD) }
      expect(await answerOf(await w.save(share, 'etc/app.conf', query, NEW))).toEqual({
        status: 409,
        body: { kind: 'changed', current: null },
      })
      const made = await answerOf(await w.save(share, 'etc/app.conf', { mode: 'create' }, NEW))
      expect(made).toMatchObject({ status: 200, body: { kind: 'saved', ownerKept: null } })
      const taken = await answerOf(await w.save(share, 'etc/app.conf', { mode: 'create' }, OTHER))
      expect(taken).toMatchObject({ status: 409, body: { kind: 'refused', reason: 'exists' } })
      const written = share === 'sftp' ? w.ssh.bytesAt(CONF) : w.smb.files.get(CONF)
      expect(written?.toString()).toBe(NEW)
    })
  })

  it.each([
    'sftp',
    'smb',
  ] as const)('%s: a copy takes the first free name and leaves the file alone', async (share) => {
    const taken = '/share/etc/app (COPY).conf'
    const w = await start({
      files: [...FILES, { path: taken, bytes: Buffer.from('x') }],
      smbFiles: { [CONF]: OLD, [taken]: 'x' },
    })
    const saved = await answerOf(await w.save(share, 'etc/app.conf', { mode: 'copy' }, NEW))
    expect(saved).toMatchObject({
      status: 200,
      body: { name: 'app (copy 2).conf', path: 'etc/app (copy 2).conf', ownerKept: null },
    })
    const at = (path: string): string | undefined =>
      (share === 'sftp' ? w.ssh.bytesAt(path) : w.smb.files.get(path))?.toString()
    expect([at(CONF), at('/share/etc/app (copy 2).conf')]).toEqual([OLD, NEW])
    // A copy is no more readable than what it copies.
    if (share === 'sftp') expect(w.ssh.nodeAt('/share/etc/app (copy 2).conf')?.mode).toBe(0o640)
  })

  describe('what can be edited', () => {
    it('opens and saves a text of exactly the limit, and refuses one byte more both ways', async () => {
      const limit = 'x'.repeat(NET_EDIT_MAX_BYTES)
      const w = await start({
        files: [
          { path: '/share/full', bytes: Buffer.from(limit) },
          { path: '/share/over', bytes: Buffer.from(`${limit}x`) },
        ],
      })
      expect((await w.open('sftp', 'full')).status).toBe(200)
      expect(await answerOf(await w.open('sftp', 'over'))).toMatchObject({
        status: 413,
        body: { reason: 'too-large' },
      })
      expect((await w.save('sftp', 'new', { mode: 'create' }, limit)).status).toBe(200)
      const before = w.ssh.authAttempts()
      expect(await answerOf(await w.save('sftp', 'new2', { mode: 'create' }, `${limit}x`))).toEqual(
        {
          status: 413,
          body: { kind: 'refused', reason: 'too-large', detail: expect.any(String) },
        },
      )
      // The hub refuses by itself: the machine is not even reached.
      expect(w.ssh.authAttempts()).toBe(before)
      // Overwriting is no answer to a file that grew past the limit: its content was not read.
      const query = { mode: 'replace', expect: hash(OLD) }
      expect(await answerOf(await w.save('sftp', 'over', query, NEW))).toMatchObject({
        status: 409,
        body: { kind: 'changed', current: { sha256: null, size: NET_EDIT_MAX_BYTES + 1 } },
      })
    })

    it.each([
      ['over the limit', Buffer.alloc(NET_EDIT_MAX_BYTES + 1, 'x'), 'too-large'],
      ['not text', Buffer.from([0xff, 0xfe]), 'not-text'],
    ])('the node refuses a body %s by itself, whoever sends it', async (_what, body, reason) => {
      const backend = memoryShare().backend
      const offer = await bytesOf(body)
      const result = await saveFromTicket(
        {
          logger: silentLogger(),
          nodeId: 'hub',
          nodeStreams: undefined,
          peerBytes: offer.peerBytes,
          backend: { ...backend, saveText: async () => ({ kind: 'changed', current: null }) },
          save: createTextSaver(),
        },
        {
          hostId: 'h',
          conn: CONN,
          path: '/f',
          guard: { mode: 'create' },
          content: { bytes: body.length, sha256: sha256Of(body) },
        },
        offer.ticket,
      )
      await offer.close()
      expect(result).toMatchObject({ kind: 'refused', reason })
    })

    it('a text that hides its length is counted as it arrives', async () => {
      const w = await start()
      const status = await new Promise<number | undefined>((resolve, reject) => {
        // No content-length: chunked.
        const put = request(w.urlOf('edit', 'sftp', 'streamed', { mode: 'create' }), {
          method: 'PUT',
        })
        put.once('response', (response) => resolve(response.resume().statusCode))
        put.once('error', reject)
        for (let n = 0; n < 5; n += 1) put.write(Buffer.alloc(64 * 1024, 'x'))
        put.end()
      })
      expect(status).toBe(413)
      expect(w.ssh.bytesAt('/share/streamed')).toBeUndefined()
    })

    it('bytes that are not text are not opened as text, and not written as text', async () => {
      const latin = Uint8Array.from([0x63, 0x61, 0x66, 0xe9])
      const w = await start({
        files: [
          { path: '/share/latin', bytes: Buffer.from(latin) },
          { path: '/share/zero', bytes: Buffer.from('a\0b') },
        ],
      })
      expect((await w.open('sftp', 'latin')).status).toBe(415)
      expect((await w.open('sftp', 'zero')).status).toBe(415)
      expect((await w.save('sftp', 'new', { mode: 'create' }, latin)).status).toBe(415)
      expect(w.ssh.bytesAt('/share/new')).toBeUndefined()
    })

    it('a byte-order mark and the line endings come back as they were', async () => {
      const text = '\uFEFFa\r\nb\n'
      const w = await start({ files: [{ path: '/share/win.txt', bytes: Buffer.from(text) }] })
      expect(await answerOf(await w.open('sftp', 'win.txt'))).toMatchObject({ body: { text } })
      const query = { mode: 'replace', expect: hash(text) }
      await w.save('sftp', 'win.txt', query, `${text}c\r\n`)
      expect(w.ssh.bytesAt('/share/win.txt')?.toString()).toBe(`${text}c\r\n`)
    })

    it('a file can be saved empty', async () => {
      const w = await start()
      const query = { mode: 'replace', expect: hash(OLD) }
      expect((await w.save('sftp', 'etc/app.conf', query, '')).status).toBe(200)
      expect(w.ssh.bytesAt(CONF)?.length).toBe(0)
    })
  })

  it('a share marked read only is opened and never written', async () => {
    const w = await start()
    const opened = await answerOf(await w.open('sftpReadOnly', 'etc/app.conf'))
    expect(opened).toMatchObject({ status: 200, body: { write: 'read-only' } })
    const queries: Record<string, string>[] = [
      { mode: 'replace', expect: hash(OLD) },
      { mode: 'copy' },
      { mode: 'create' },
    ]
    for (const query of queries)
      expect(
        await answerOf(await w.save('sftpReadOnly', 'etc/app.conf', query, NEW)),
      ).toMatchObject({ status: 400, body: { reason: 'read-only' } })
    expect(w.ssh.paths()).toEqual(['/', '/share', '/share/etc', CONF])
  })

  it('a protocol with no client yet says so, to a range and to a save', async () => {
    const w = await start()
    for (const response of [
      await w.get('webdav', 'a', { range: 'bytes=0-1' }),
      await w.open('webdav', 'a'),
      await w.save('webdav', 'a', { mode: 'create' }, NEW),
    ])
      expect(await answerOf(response)).toMatchObject({
        status: 400,
        body: { reason: 'kind-not-supported', detail: expect.stringContaining('webdav') },
      })
  })

  it.each([
    ['no mode', {}],
    ['a replace that expects nothing', { mode: 'replace' }],
    ['a hash that is not one', { mode: 'replace', expect: 'abc' }],
    ['a mode that does not exist', { mode: 'force' }],
  ])('%s is a bad request and never a write', async (_what, query: Record<string, string>) => {
    const w = await start()
    const { status, body } = await answerOf(await w.save('sftp', 'etc/app.conf', query, NEW))
    expect([status, body]).toMatchObject([400, { kind: 'refused', reason: 'bad-request' }])
    expect(w.ssh.bytesAt(CONF)?.toString()).toBe(OLD)
  })

  it('a save never writes outside the start folder, and never to the folder itself', async () => {
    const w = await start()
    const saved = await answerOf(await w.save('sftp', '../../evil', { mode: 'create' }, NEW))
    expect(saved).toMatchObject({ status: 200, body: { path: 'evil' } })
    expect(w.ssh.paths()).toContain('/share/evil')
    expect(w.ssh.paths()).not.toContain('/evil')
    expect((await w.save('sftp', '..', { mode: 'create' }, NEW)).status).toBe(502)
  })

  it('a node that is away is asked nothing', async () => {
    const w = await start({ from: 'node-02' })
    w.offline.add('node-02')
    const before = w.ssh.authAttempts()
    const query = { mode: 'replace', expect: hash(OLD) }
    for (const response of [
      await w.get('sftp', 'etc/app.conf'),
      await w.open('sftp', 'etc/app.conf'),
      await w.save('sftp', 'etc/app.conf', query, NEW),
    ])
      expect(await answerOf(response)).toMatchObject({
        status: 503,
        body: { reason: 'node-offline' },
      })
    expect(w.ssh.authAttempts()).toBe(before)
  })

  it('no log line carries a word of the text or the password', async () => {
    const w = await start({ from: 'node-02' })
    const query = { mode: 'replace', expect: hash(OLD) }
    await (await w.open('sftp', 'etc/app.conf')).json()
    await w.save('sftp', 'etc/app.conf', query, NEW)
    await w.save('sftp', 'etc/app.conf', query, OTHER)
    const log = JSON.stringify(w.lines)
    expect(log).toContain('text save')
    for (const secret of ['port =', w.ssh.password]) expect(log).not.toContain(secret)
  })
})
