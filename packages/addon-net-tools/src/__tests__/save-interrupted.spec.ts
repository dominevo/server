/**
 * A save that does not go well on the way: the text is cut, the machine stops answering, the worker dies. The
 * file is as it was, or the answer says it may not be and where the whole texts are.
 */
import { createServer, type Server } from 'node:http'
import { NetReachSaveResultSchema } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { proxyToUpstream } from '../../../system/src/http/reverse-proxy.js'
import { offerUploadStream } from '../reach/file-stream-offers.js'
import { saveFromTicket } from '../reach/save-offers.js'
import { createSaveProgress } from '../reach/save-progress.js'
import { createTextSaver } from '../reach/save-text.js'
import { createSftpShareBackend, type ShareConnection } from '../reach/share-backend.js'
import { sha256Of } from '../shared/editable-text.js'
import { type EditWorld, type EditWorldOptions, editWorld } from './edit-world.js'
import { silentLogger } from './hub-fixture.js'
import { memoryShare } from './memory-share-backend.js'
import { loopbackPeerBytes } from './peer-bytes-fixture.js'
import { type RealNodeStreams, realNodeStreams } from './real-node-streams.js'
import { offerPosixRename } from './ssh-server-fixture.js'

const OLD = 'port = 80\n'
const NEW = 'port = 8080\n'
/** Four frames of a node stream. */
const LONG = 'line of text\n'.repeat(18_000)
const hash = (text: string): string => sha256Of(Buffer.from(text))
const CONF = '/share/etc/app.conf'
const FILES = [{ path: '/share/etc' }, { path: CONF, bytes: Buffer.from(OLD), mode: 0o640 }]
const REPLACE = { mode: 'replace', expect: hash(OLD) }

const closers: (() => Promise<unknown> | void)[] = []
afterEach(async () => {
  for (const close of closers.splice(0).toReversed()) await close()
})

async function start(options: EditWorldOptions = {}): Promise<EditWorld> {
  const world = await editWorld({ files: FILES, smbFiles: { [CONF]: OLD }, ...options })
  closers.push(() => world.close())
  return world
}
async function overRealStreams(
  options: EditWorldOptions = {},
): Promise<{ w: EditWorld; streams: RealNodeStreams }> {
  const streams = await realNodeStreams()
  closers.push(() => streams.close())
  return { w: await start({ ...options, from: 'node-02', streams }), streams }
}

const answerOf = async (response: Response): Promise<{ status: number; body: unknown }> => ({
  status: response.status,
  body: await response.json(),
})
const extra = (paths: Iterable<string>): string[] =>
  [...paths].filter((path) => /\.(part|bak-)/.test(path))
const partIn = (paths: Iterable<string>): string => {
  const [part] = extra(paths).filter((path) => path.endsWith('.part'))
  if (part === undefined) throw new Error('no temporary copy')
  return part
}
/** The part of a leftover's name that we made up. */
const markOf = (path: string): string =>
  `*${/(\.[0-9a-f]{8}\.part|\.bak-[0-9a-f]{8})$/.exec(path)?.[0]}`
/** The log names our copy, and neither the folder nor the file of the person. */
const expectLoggedWithoutPath = (w: EditWorld, left: string): void => {
  const logged = JSON.stringify(w.lines)
  expect(logged).toContain(markOf(left))
  expect(logged).not.toContain('app.conf')
}
const refusedAs = (reason: string, detail: unknown = expect.any(String)) => ({
  status: 502,
  body: { kind: 'refused', reason, detail },
})

describe('a text cut between the hub and the node', () => {
  it('a whole text goes through a real node stream', async () => {
    const { w } = await overRealStreams()
    expect((await w.save('sftp', 'etc/app.conf', REPLACE, LONG)).status).toBe(200)
    expect(w.ssh.bytesAt(CONF)?.toString()).toBe(LONG)
  })

  it.each([
    ['sftp', 1],
    ['sftp', 0],
    ['smb', 1],
    ['smb', 0],
  ] as const)('%s: cut after %i frames, nothing is written', async (share, frames) => {
    const { w, streams } = await overRealStreams()
    for (const [path, query] of [
      ['etc/app.conf', REPLACE],
      ['etc/new.conf', { mode: 'create' }],
    ] as const) {
      const seen = w.lines.length
      streams.cutNextAfter(frames)
      expect(await answerOf(await w.save(share, path, query, LONG))).toEqual(
        refusedAs('outcome-unknown'),
      )
      // The node has finished with it before the file is looked at.
      await vi.waitFor(() =>
        expect(w.lines.slice(seen).map((line) => line.msg)).toContain(
          'net-reach: text save refused',
        ),
      )
    }
    expect(w.ssh.nodeAt(CONF)).toEqual(FILES[1])
    expect(w.ssh.paths()).toEqual(['/', '/share', '/share/etc', CONF])
    expect([...w.smb.files].map(([path, bytes]) => [path, bytes.toString()])).toEqual([[CONF, OLD]])
  })

  it.each([
    ['short', LONG.slice(0, 1000)],
    ['empty', ''],
    ['of the same length', LONG.replace('line', 'lime')],
  ])('by ticket: a body that is %s is not what was announced, and is refused', async (_n, sent) => {
    const loopback = await loopbackPeerBytes()
    closers.push(() => loopback.close())
    const offer = await loopback.peerBytes.offer({
      label: 'spec',
      handler: (_req, res) => {
        res.writeHead(200)
        res.write(sent)
        res.end()
      },
    })
    if (offer.kind !== 'ticket') throw new Error('no ticket')
    const saveText = vi.fn()
    const conn: ShareConnection = {
      protocol: 'sftp',
      target: { address: 'box', port: 22, pinnedSha256: 'x' },
      signIn: { username: 'u', password: 'p' },
    }
    const result = await saveFromTicket(
      {
        logger: silentLogger(),
        nodeId: 'hub',
        nodeStreams: undefined,
        peerBytes: loopback.peerBytes,
        backend: { ...memoryShare().backend, saveText },
        save: createTextSaver(),
      },
      {
        hostId: 'h',
        conn,
        path: '/f',
        guard: { mode: 'create' },
        content: { bytes: LONG.length, sha256: hash(LONG) },
      },
      offer.ticket,
    )
    expect(result).toMatchObject({ kind: 'refused', reason: 'failed' })
    expect(saveText).not.toHaveBeenCalled()
  })

  it('an upload that is cut leaves the file it was to replace, and no part of its own', async () => {
    const { w, streams } = await overRealStreams()
    const known = await w.fx.hosts.checkHostKey({ hostId: w.host.id })
    if (known.state !== 'pinned') throw new Error(known.state)
    const offer = await offerUploadStream(
      {
        logger: silentLogger(),
        nodeId: 'node-02',
        nodeStreams: streams.node,
        backend: createSftpShareBackend(),
      },
      {
        hostId: 'h',
        connection: {
          protocol: 'sftp',
          target: {
            address: '127.0.0.1',
            port: w.ssh.port,
            pinnedSha256: known.pinned.hostKey.sha256,
          },
          signIn: { username: w.ssh.username, password: w.ssh.password },
        },
        path: CONF,
        mode: 'replace',
      },
    )
    if (offer.kind !== 'offer') throw new Error(offer.reason)
    streams.cutNextAfter(1)
    const opened = await streams.hub.open(offer.offer)
    if (opened.kind !== 'session') throw new Error(opened.code)
    const { stream, ended } = opened.session
    stream.on('error', () => undefined)
    stream.end(Buffer.from(LONG))
    await ended
    await vi.waitFor(() => expect(extra(w.ssh.paths())).toEqual([]))
    expect(w.ssh.nodeAt(CONF)).toEqual(FILES[1])
  })

  it("a download that is cut on the way from the node is a cut one through the hub's proxy too", async () => {
    const { w, streams } = await overRealStreams({
      files: [...FILES, { path: '/share/long.txt', bytes: Buffer.from(LONG) }],
    })
    const front: Server = createServer((clientReq, clientRes) =>
      proxyToUpstream({
        baseUrl: new URL(w.urlOf('', 'sftp', '')).origin,
        secret: 's',
        upstreamPath: clientReq.url ?? '/',
        clientReq,
        clientRes,
        principalHeaders: {},
      }),
    )
    await new Promise<void>((resolve) => front.listen(0, '127.0.0.1', resolve))
    closers.push(() => {
      front.closeAllConnections()
      front.close()
    })
    const address = front.address()
    if (address === null || typeof address === 'string') throw new Error('no port')
    const { pathname, search } = new URL(w.urlOf('download', 'sftp', 'long.txt'))
    const url = `http://127.0.0.1:${address.port}${pathname}${search}`
    expect(await (await fetch(url)).text()).toBe(LONG)
    streams.cutNextAfter(1, 'node')
    await expect(fetch(url).then((response) => response.text())).rejects.toThrow()
  })
})

describe('a machine that stops answering a save over SFTP', () => {
  const sftpDeadlineMs = 300

  it.each([
    ['stall', 'did not answer within'],
    ['cut', 'connection was lost'],
  ] as const)('%s while the temporary copy is written: the file is as it was, and the next save goes through', async (how, why) => {
    const w = await start({ sftpDeadlineMs })
    w.ssh.stopNext({ at: 'WRITE', how })
    const [first, second] = await Promise.all([
      w.save('sftp', 'etc/app.conf', REPLACE, LONG).then(answerOf),
      w.save('sftp', 'etc/app.conf', REPLACE, LONG).then(answerOf),
    ])
    const outcomes = [first, second].toSorted((a, b) => a.status - b.status)
    const part = partIn(w.ssh.paths())
    expect(outcomes).toMatchObject([
      { status: 200, body: { kind: 'saved' } },
      { status: 502, body: { reason: 'unreachable', detail: expect.stringContaining(why) } },
    ])
    expect(JSON.stringify(outcomes)).toContain(part)
    expectLoggedWithoutPath(w, part)
    expect(w.ssh.bytesAt(CONF)?.toString()).toBe(LONG)
  })

  it('stalls while the folder of a copy is listed: it ends', async () => {
    const w = await start({ sftpDeadlineMs })
    w.ssh.stopNext({ at: 'READDIR', how: 'stall' })
    expect(await answerOf(await w.save('sftp', 'etc/app.conf', { mode: 'copy' }, NEW))).toEqual(
      refusedAs('unreachable'),
    )
  })

  it.each([
    'stall',
    'cut',
  ] as const)('%s while the new text takes its place: the outcome is unknown and both texts are named', async (how) => {
    const w = await start({ sftpDeadlineMs })
    w.ssh.stopNext({ at: 'RENAME', how })
    const { status, body } = await answerOf(await w.save('sftp', 'etc/app.conf', REPLACE, NEW))
    const part = partIn(w.ssh.paths())
    expect({ status, body }).toEqual(
      refusedAs('outcome-unknown', expect.stringMatching(/\.bak-.* beside the file/)),
    )
    expect(JSON.stringify(body)).toContain(part)
    expect(w.ssh.bytesAt(part)?.toString()).toBe(NEW)
    // The old text is under its own name, or under the one the answer describes.
    const texts = w.ssh.paths().map((path) => w.ssh.bytesAt(path)?.toString())
    expect(texts).toContain(OLD)
  })

  it.each([
    'create',
    'copy',
  ] as const)('a lost %s names the new text, and no old one: there is none', async (mode) => {
    const w = await start({ sftpDeadlineMs })
    w.ssh.stopNext({ at: 'RENAME', how: 'stall' })
    const path = mode === 'copy' ? 'etc/app.conf' : 'etc/new.conf'
    const { status, body } = await answerOf(await w.save('sftp', path, { mode }, NEW))
    expect({ status, body }).toEqual(
      refusedAs('outcome-unknown', expect.stringContaining(partIn(w.ssh.paths()))),
    )
    expect(JSON.stringify(body)).not.toContain('.bak-')
  })

  it('a file that could be neither replaced nor put back: both texts are named', async () => {
    const w = await start()
    const deny = { at: 'RENAME', how: 'deny' } as const
    w.ssh.stopNext({ at: 'RENAME', how: 'pass' }, deny, deny)
    const { status, body } = await answerOf(await w.save('sftp', 'etc/app.conf', REPLACE, NEW))
    expect({ status, body }).toEqual(refusedAs('outcome-unknown'))
    const left = extra(w.ssh.paths())
    expect(left.map((path) => w.ssh.bytesAt(path)?.toString()).toSorted()).toEqual([OLD, NEW])
    for (const path of left) expect(JSON.stringify(body)).toContain(path)
  })

  it('a save that was already in place stays saved when the rest is lost', () => {
    const progress = createSaveProgress()
    const saved = NetReachSaveResultSchema.parse({
      kind: 'saved',
      name: 'a',
      sha256: hash(NEW),
      size: 1,
      modifiedAt: null,
      ownerKept: true,
      leftover: null,
    })
    progress.staging('/a.part')
    progress.placing('replace')
    progress.placed(saved)
    expect(progress.lost('gone')).toBe(saved)
  })
})

it('a temporary copy that cannot be removed is named in the answer and in the log', async () => {
  const w = await start({ refuseChmod: true })
  w.ssh.stopNext({ at: 'REMOVE', how: 'deny' })
  const refused = await answerOf(await w.save('sftp', 'etc/app.conf', REPLACE, NEW))
  const part = partIn(w.ssh.paths())
  expect(refused).toEqual(refusedAs('failed', expect.stringContaining(part)))
  const lines = w.lines.filter(
    (line) => line.msg === 'net-reach: a save left a temporary copy behind',
  )
  expect(lines).toMatchObject([
    { context: { tags: { hostId: w.host.id }, meta: { leftover: markOf(part) } } },
  ])
  expectLoggedWithoutPath(w, part)
  expect(w.ssh.bytesAt(CONF)?.toString()).toBe(OLD)
})

it('a server with the rename that replaces: one step, the mode kept, nothing moved aside', async () => {
  closers.push(offerPosixRename())
  const w = await start({ posixRename: true })
  // Any plain rename would be the detour through a second name.
  w.ssh.stopNext({ at: 'RENAME', how: 'deny' })
  expect((await w.save('sftp', 'etc/app.conf', REPLACE, NEW)).status).toBe(200)
  expect(w.ssh.replacedInOneStep()).toBe(1)
  expect(w.ssh.nodeAt(CONF)).toMatchObject({ bytes: Buffer.from(NEW), mode: 0o640 })
  expect(extra(w.ssh.paths())).toEqual([])
})

describe('an SMB worker that ends without an answer', () => {
  it.each([
    ['staged', 'hang', 'outcome-unknown', 'may be cut'],
    ['staged', 'exit', 'outcome-unknown', 'may be cut'],
    ['staging', 'hang', 'unreachable', 'a temporary copy is left'],
    ['staging', 'exit', 'failed', 'a temporary copy is left'],
  ] as const)('%s, %s: %s, and the copy is named in the answer and in the log', async (stage, how, reason, says) => {
    const w = await start({ smb: { stopSaveAt: { stage, how } }, smbTimeoutMs: 200 })
    const refused = await answerOf(await w.save('smb', 'etc/app.conf', REPLACE, NEW))
    const part = partIn(w.smb.files.keys())
    expect(refused).toEqual(refusedAs(reason, expect.stringContaining(says)))
    expect(JSON.stringify(refused).split(part)).toHaveLength(2)
    expectLoggedWithoutPath(w, part)
  })

  it.each([
    ['written', 'hang', REPLACE],
    ['written', 'exit', REPLACE],
    ['placed', 'hang', REPLACE],
    ['placed', 'exit', REPLACE],
    ['placed', 'exit', { mode: 'create' }],
  ] as const)('%s, %s: the text was already whole in its place, and the answer says saved', async (stage, how, query) => {
    const w = await start({ smb: { stopSaveAt: { stage, how } }, smbTimeoutMs: 200 })
    const creating = query.mode === 'create'
    const path = creating ? 'etc/new.conf' : 'etc/app.conf'
    const saved = await answerOf(await w.save('smb', path, query, NEW))
    expect(saved).toMatchObject({
      status: 200,
      body: {
        kind: 'saved',
        sha256: hash(NEW),
        size: NEW.length,
        modifiedAt: null,
        ownerKept: creating ? null : true,
        leftover: stage === 'written' ? partIn(w.smb.files.keys()) : null,
      },
    })
    expect(w.smb.files.get(`/share/${path}`)?.toString()).toBe(NEW)
  })
})

describe('a save that went well but could not remove its temporary copy names it', () => {
  it('sftp: the old text moved aside', async () => {
    const w = await start()
    w.ssh.stopNext({ at: 'REMOVE', how: 'deny' })
    const saved = await answerOf(await w.save('sftp', 'etc/app.conf', REPLACE, NEW))
    const [aside = ''] = extra(w.ssh.paths())
    expect(aside).toMatch(/\.bak-[0-9a-f]{8}$/)
    expect(saved).toMatchObject({ status: 200, body: { kind: 'saved', leftover: aside } })
    expectLoggedWithoutPath(w, aside)
  })

  it('smb: the new text', async () => {
    const w = await start({ smb: { keepsCopy: true } })
    const saved = await answerOf(await w.save('smb', 'etc/app.conf', REPLACE, NEW))
    const part = partIn(w.smb.files.keys())
    expect(saved).toMatchObject({ status: 200, body: { kind: 'saved', leftover: part } })
    expectLoggedWithoutPath(w, part)
  })
})
