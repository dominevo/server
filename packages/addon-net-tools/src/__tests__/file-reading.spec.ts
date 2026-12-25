import { randomBytes } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { fileStamp } from '../shared/file-stamp.js'
import { BOB } from './hub-fixture.js'
import { type EditWorld, type EditWorldOptions, editWorld } from './edit-world.js'

const LOG = randomBytes(300_000)
const MTIME = 1_700_000_000
const STAMP = fileStamp(LOG.length, MTIME * 1000)

const bodyOf = async (response: Response): Promise<Buffer> =>
  Buffer.from(await response.arrayBuffer())

describe('reading a file, whole or in part', () => {
  let world: EditWorld | null = null
  const start = async (options: EditWorldOptions = {}): Promise<EditWorld> => {
    world = await editWorld({ files: [{ path: '/share/app.log', bytes: LOG }], ...options })
    return world
  }
  afterEach(async () => {
    await world?.close()
    world = null
  })

  describe.each([
    ['the hub reaches', 'hub'],
    ['another node reaches', 'node-02'],
  ] as const)('on a machine %s', (_name, from) => {
    it.each([
      ['the last bytes', 'bytes=-1000', LOG.length - 1000, LOG.length - 1],
      ['the middle', 'bytes=100000-199999', 100_000, 199_999],
      ['from a point to the end', 'bytes=299990-', 299_990, LOG.length - 1],
      ['past the end, cut to it', 'bytes=299990-999999999', 299_990, LOG.length - 1],
    ])('sftp: a range answers exactly %s', async (_what, range, first, last) => {
      const w = await start({ from })
      const response = await w.get('sftp', 'app.log', { range })
      expect(response.status).toBe(206)
      expect(response.headers.get('content-range')).toBe(`bytes ${first}-${last}/${LOG.length}`)
      expect(response.headers.get('content-length')).toBe(String(last - first + 1))
      expect(response.headers.get('accept-ranges')).toBe('bytes')
      expect(response.headers.get('etag')).toBe(`"${STAMP}"`)
      expect(response.headers.get('last-modified')).toBe(new Date(MTIME * 1000).toUTCString())
      expect((await bodyOf(response)).equals(LOG.subarray(first, last + 1))).toBe(true)
    })

    it('smb: a range answers exactly the bytes asked', async () => {
      const w = await start({ from, smbFiles: { '/share/a.txt': '0123456789' } })
      const response = await w.get('smb', 'a.txt', { range: 'bytes=3-6' })
      expect(response.status).toBe(206)
      expect(response.headers.get('content-range')).toBe('bytes 3-6/10')
      expect(await response.text()).toBe('3456')
    })

    it('a range past the end is 416 with the size, and nothing is read', async () => {
      const w = await start({ from })
      const response = await w.get('sftp', 'app.log', { range: `bytes=${LOG.length}-` })
      expect(response.status).toBe(416)
      expect(response.headers.get('content-range')).toBe(`bytes */${LOG.length}`)
      expect(response.headers.get('etag')).toBe(`"${STAMP}"`)
      expect((await bodyOf(response)).length).toBe(0)
    })
  })

  it.each([
    ['none', undefined],
    ['several', 'bytes=0-1,5-6'],
    ['another unit', 'lines=0-1'],
    ['a backwards one', 'bytes=9-3'],
    ['an empty one', 'bytes=-'],
  ])('answers whole for a range that is %s', async (_what, range) => {
    const w = await start()
    const response = await w.get('sftp', 'app.log', range === undefined ? {} : { range })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-range')).toBeNull()
    expect((await bodyOf(response)).equals(LOG)).toBe(true)
  })

  it('If-Range: a part while the stamp still matches, the whole file once it does not', async () => {
    const w = await start()
    const same = await w.get('sftp', 'app.log', { range: 'bytes=0-9', 'if-range': `"${STAMP}"` })
    expect(same.status).toBe(206)
    await same.arrayBuffer()
    w.ssh.put({ path: '/share/app.log', bytes: Buffer.from('a new log'), mtime: MTIME + 60 })
    const other = await w.get('sftp', 'app.log', { range: 'bytes=0-3', 'if-range': `"${STAMP}"` })
    expect(other.status).toBe(200)
    expect(await other.text()).toBe('a new log')
  })

  it('an empty file is an empty answer, and any range of it is 416', async () => {
    const w = await start({ files: [{ path: '/share/empty', bytes: Buffer.alloc(0) }] })
    const whole = await w.get('sftp', 'empty')
    expect([whole.status, (await bodyOf(whole)).length]).toEqual([200, 0])
    const part = await w.get('sftp', 'empty', { range: 'bytes=-5' })
    expect(part.status).toBe(416)
  })

  describe('content types', () => {
    const files = ['a.PNG', 'b.mp4', 'c.mp3', 'd.pdf', 'e.html', 'f.svg', 'g.xml', 'h.ts', 'i'].map(
      (name) => ({ path: `/share/${name}`, bytes: Buffer.from('<script>1</script>') }),
    )
    it.each([
      ['a.PNG', 'image/png'],
      ['b.mp4', 'video/mp4'],
      ['c.mp3', 'audio/mpeg'],
      ['d.pdf', 'application/pdf'],
    ])('view=1 shows %s as %s, inline', async (name, type) => {
      const w = await start({ files })
      const response = await w.get('sftp', name, {}, { view: '1' })
      expect(response.headers.get('content-type')).toBe(type)
      expect(response.headers.get('content-disposition')).toMatch(/^inline;/)
      expect(response.headers.get('x-content-type-options')).toBe('nosniff')
      await response.arrayBuffer()
    })

    it.each([
      'e.html',
      'f.svg',
      'g.xml',
      'h.ts',
      'i',
    ])('never shows %s as anything that could run: bytes to save, whatever is asked', async (name) => {
      const w = await start({ files })
      const response = await w.get('sftp', name, {}, { view: '1' })
      expect(response.headers.get('content-type')).toBe('application/octet-stream')
      expect(response.headers.get('content-disposition')).toMatch(/^attachment;/)
      expect(response.headers.get('x-content-type-options')).toBe('nosniff')
      await response.arrayBuffer()
    })

    it('without view=1 a picture is still a download', async () => {
      const w = await start({ files })
      const response = await w.get('sftp', 'a.PNG')
      expect(response.headers.get('content-type')).toBe('application/octet-stream')
      expect(response.headers.get('content-disposition')).toMatch(/^attachment;/)
      await response.arrayBuffer()
    })
  })

  describe('file info', () => {
    it('gives size, time and the stamp the byte path answers with, following a link', async () => {
      const w = await start({
        files: [
          { path: '/share/app.log', bytes: LOG },
          { path: '/share/current', link: 'app.log' },
        ],
      })
      expect(await w.info('sftp', 'current')).toEqual({
        kind: 'info',
        name: 'current',
        size: LOG.length,
        modifiedAt: MTIME * 1000,
        stamp: STAMP,
        write: 'unknown',
      })
    })

    it.each([
      ['a file the account may write', {}, 'yes'],
      ['one it may not', { denies: ['write'] }, 'denied'],
    ] as const)('says of %s, when asked, whether it can be written', async (_what, extra, write) => {
      const w = await start({ files: [{ path: '/share/a', bytes: Buffer.from('x'), ...extra }] })
      expect(await w.info('sftp', 'a', true)).toMatchObject({ kind: 'info', write })
      expect(w.ssh.bytesAt('/share/a')?.toString()).toBe('x')
    })

    it('a share marked read only says so without opening the file for writing', async () => {
      const w = await start({ smbFiles: { '/share/a': 'x' } })
      expect(await w.info('smbReadOnly', 'a', true)).toMatchObject({ write: 'read-only' })
      expect(await w.info('smb', 'a', true)).toMatchObject({ write: 'yes' })
      expect(w.smb.spawns.map((s) => s.header['checkWrite'])).toEqual([false, true])
    })

    it('a file nobody may see and a missing one are told apart', async () => {
      const w = await start({
        files: [{ path: '/share/a', bytes: Buffer.from('x'), denies: ['read'] }],
      })
      const denied = await w.get('sftp', 'a')
      expect([denied.status, await denied.json()]).toEqual([
        403,
        { reason: 'denied', detail: expect.any(String) },
      ])
      expect((await w.get('sftp', 'gone')).status).toBe(404)
      expect(await w.info('sftp', 'gone')).toMatchObject({ kind: 'refused', reason: 'not-found' })
    })
  })

  it('a path never leaves the start folder, however it is written', async () => {
    const w = await start({
      files: [
        { path: '/secret', bytes: Buffer.from('outside') },
        { path: '/share/secret', bytes: Buffer.from('inside') },
      ],
    })
    for (const path of ['../secret', '/../../secret', 'x/../../secret', './/..//secret']) {
      const response = await w.get('sftp', path)
      expect([path, await response.text()]).toEqual([path, 'inside'])
    }
  })

  it("another person's machine does not exist, and nobody at all is 401", async () => {
    const w = await start()
    w.person.now = BOB
    for (const response of [
      await w.get('sftp', 'app.log'),
      await w.open('sftp', 'app.log'),
      await w.save('sftp', 'app.log', { mode: 'create' }, 'x'),
    ]) {
      expect(response.status).toBe(404)
      expect(await response.json()).toMatchObject({ reason: 'unknown-host' })
    }
    w.person.now = null
    expect((await w.get('sftp', 'app.log')).status).toBe(401)
    expect((await w.open('sftp', 'app.log')).status).toBe(401)
    expect((await w.save('sftp', 'app.log', { mode: 'create' }, 'x')).status).toBe(401)
  })
})
