/** What a running download survives, what ends it, and how much one person may hold. */
import { createHash } from 'node:crypto'
import { existsSync, utimesSync, writeFileSync } from 'node:fs'
import { get } from 'node:http'
import { join } from 'node:path'
import { mediaLibraryCapability, type MediaOfflinePackage } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { ANN, BOB, FILM, NOW, type OfflineRig, offlineRig, type RigOptions } from './offline-rig.js'

const DAY = 24 * 60 * 60_000
const GIB = 1024 ** 3
const BIG = Buffer.alloc(32 * 1024 ** 2, 7)

let rig: OfflineRig
const start = async (container: 'mp4' | 'mkv' = 'mp4', options: RigOptions = {}): Promise<void> => {
  rig = await offlineRig(container, options)
}
const provider = () => rig.offline.provider
const ask = (itemId = FILM, clientId = 'phone') =>
  provider().prepareOfflineCopy({
    ...{ itemId, clientId, player: 'ios', choice: 'original' },
    ...{ audioTracks: [], subtitles: [], caller: ANN },
  })
const prepare = async (itemId = FILM, clientId = 'phone'): Promise<string> => {
  const answer = await ask(itemId, clientId)
  if (answer === null || !answer.ok) throw new Error('refused')
  return answer.copyId
}
const open = async (copyId: string, clientId = 'phone'): Promise<MediaOfflinePackage> => {
  const found = await provider().openOfflineCopy({ copyId, clientId, caller: ANN })
  if (found === null) throw new Error('nothing to open')
  return found
}
const videoOf = (pack: MediaOfflinePackage): string => {
  const url = pack.files.find((file) => file.kind === 'video')?.url ?? ''
  return `${rig.base}${url.slice(url.indexOf('/offline/') + '/offline'.length)}`
}
const list = (clientId = 'phone') => provider().listOfflineCopies({ clientId, caller: ANN })
const verdict = async (copyId: string, caller = ANN) =>
  (await provider().checkOfflineCopies({ copyIds: [copyId], caller }))[0]

interface Slow {
  /** Read the rest; the bytes that arrived in all. */
  readonly rest: () => Promise<number>
}

/** A download whose reader takes nothing until told to. */
const slowly = (url: string): Promise<Slow> =>
  new Promise((resolve) => {
    get(url, { agent: false }, (res) => {
      res.pause()
      let received = 0
      res.on('data', (chunk: Buffer) => {
        received += chunk.length
      })
      res.on('error', () => {})
      const closed = new Promise<number>((done) => res.on('close', () => done(received)))
      resolve({
        rest: () => {
          res.resume()
          return closed
        },
      })
    })
  })
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 150))

afterEach(async () => {
  await rig.close()
})

describe('a download under way', () => {
  it('is not cut by further opens of the same copy', async () => {
    await start('mp4', { body: BIG })
    const copyId = await prepare()
    const running = await slowly(videoOf(await open(copyId)))
    for (let n = 0; n < 5; n += 1) {
      rig.clock.now += 1
      await open(copyId)
    }
    await aWhile()
    expect(await running.rest()).toBe(BIG.length)
    // The idle addresses stay three a file, plus the one in use until its end.
    rig.clock.now += 1
    await open(copyId)
    const rows = await rig.db.query('media-library:offline-tickets', {
      where: { fileId: 'video' },
    })
    expect(rows).toHaveLength(3)
  })

  it('keeps a bounded number of addresses even when all are in use', async () => {
    await start('mp4', { body: BIG })
    const copyId = await prepare()
    const running: Slow[] = []
    for (let n = 0; n < 9; n += 1) {
      rig.clock.now += 1
      running.push(await slowly(videoOf(await open(copyId))))
    }
    await aWhile()
    const rows = await rig.db.query('media-library:offline-tickets', {
      where: { fileId: 'video' },
    })
    expect(rows).toHaveLength(8)
    const received = await Promise.all(running.map((download) => download.rest()))
    expect(received[0]).toBeLessThan(BIG.length)
    expect(received.slice(1)).toEqual(Array.from({ length: 8 }, () => BIG.length))
  })

  it.each([
    ['its address expires', () => void (rig.clock.now = NOW + DAY)],
    ['the person loses the right to Media', () => void rig.without.add('ann')],
    ['the title is hidden from them', () => rig.store.setItemBlocks(FILM, ['ann'])],
    ['an age limit is set', () => rig.store.ageLimits.set('ann', { maxAge: 6 })],
  ])('is cut when %s', async (_when, change) => {
    await start('mp4', { body: BIG })
    const running = await slowly(videoOf(await open(await prepare())))
    await change()
    await aWhile()
    expect(await running.rest()).toBeLessThan(BIG.length)
  })
})

describe('access', () => {
  it('lets nobody under an age limit prepare, open or fetch a title above it', async () => {
    await start()
    const copyId = await prepare()
    const url = videoOf(await open(copyId))
    await rig.store.ageLimits.set('ann', { maxAge: 6 })
    expect(await ask()).toBeNull()
    expect(await provider().openOfflineCopy({ copyId, clientId: 'phone', caller: ANN })).toBeNull()
    expect((await fetch(url)).status).toBe(404)
  })

  it('stores the hash of a ticket and never the ticket', async () => {
    await start()
    const url = videoOf(await open(await prepare()))
    const ticket = url.split('/').at(-2) ?? ''
    const rows = await rig.db.query('media-library:offline-tickets', {})
    expect(JSON.stringify(rows)).toContain(createHash('sha256').update(ticket).digest('hex'))
    expect(JSON.stringify(rows)).not.toContain(ticket)
  })

  it('answers a person who lost the Media right: remove their copies, and nothing of others', async () => {
    await start()
    const copyId = await prepare()
    rig.without.add('ann')
    rig.without.add('bob')
    expect(await verdict(copyId)).toEqual({
      copyId,
      verdict: 'remove',
      reason: 'no-longer-allowed',
    })
    expect(await verdict(copyId, BOB)).toEqual({ copyId, verdict: 'keep' })
    const unknown = '0'.repeat(32)
    expect(await verdict(unknown)).toEqual({ copyId: unknown, verdict: 'keep' })
  })

  it('takes only the check out of the Media feature', () => {
    const { checkOfflineCopies, listOfflineCopies } = mediaLibraryCapability.methods
    expect(checkOfflineCopies).toMatchObject({ role: 'baseline', caller: 'required' })
    expect(listOfflineCopies).not.toHaveProperty('role', 'baseline')
  })

  it('says nothing but that something changed in the event', async () => {
    await start()
    await prepare()
    expect(rig.announced.length).toBeGreaterThan(0)
    for (const said of rig.announced) expect(said).toEqual([])
  })

  it('answers a file system failure with its code, never its path', async () => {
    await start()
    const copyId = await prepare()
    writeFileSync(join(rig.dir, 'packages'), 'not a folder')
    const failure = await provider()
      .openOfflineCopy({ copyId, clientId: 'phone', caller: ANN })
      .then(
        () => null,
        (error: unknown) => error,
      )
    expect(failure).toBeInstanceOf(Error)
    expect(String(failure)).toContain('ENOTDIR')
    expect(String(failure)).not.toContain(rig.dir)
    expect(JSON.stringify(rig.logger.lines)).not.toContain(rig.dir)
  })
})

describe('what is made', () => {
  it('goes at once when the source changed', async () => {
    await start('mkv')
    const copyId = await prepare()
    rig.converter.finish(copyId)
    await open(copyId)
    utimesSync(rig.film, new Date(1_000), new Date(1_000))
    expect(await provider().openOfflineCopy({ copyId, clientId: 'phone', caller: ANN })).toBeNull()
    expect(rig.converter.removed).toEqual([copyId])
    expect(existsSync(join(rig.dir, 'packages', copyId))).toBe(false)
  })

  it('says which subtitles need the copy to be prepared', async () => {
    await start('mp4', { embedded: true })
    const options = await provider().offlineOptions({ itemId: FILM, player: 'ios', caller: ANN })
    expect(options?.choices[0]?.mustPrepare).toBe(false)
    expect(options?.subtitles.map(({ id, mustPrepare }) => ({ id, mustPrepare }))).toEqual(
      expect.arrayContaining([
        { id: 'track-3', mustPrepare: true },
        { id: expect.stringMatching(/^file-/), mustPrepare: false },
      ]),
    )
    await provider().prepareOfflineCopy({
      ...{ itemId: FILM, clientId: 'phone', player: 'ios', choice: 'original' },
      ...{ audioTracks: [], subtitles: ['track-3'], caller: ANN },
    })
    expect(rig.converter.asked).toHaveLength(1)
    expect(await list()).toMatchObject([{ state: 'waiting' }])
  })
})

describe('how much one person may hold', () => {
  const films = async (count: number, sizeBytes: number): Promise<string[]> => {
    const ids = Array.from({ length: count }, (_, n) => `f${String(n)}`)
    for (const id of ids) await rig.addFilm(id, sizeBytes)
    return ids
  }

  it('is 25 copies across all their devices, asked one by one or at once', async () => {
    await start()
    const ids = await films(31, 10)
    for (const [n, id] of ids.slice(0, 24).entries()) await prepare(id, `c${String(n % 3)}`)
    // Several at once: each alone would take the last place. They are made to meet before it.
    let met = 0
    let release = (): void => {}
    const all = new Promise<void>((resolve) => {
      release = resolve
    })
    rig.hold = async () => {
      met += 1
      if (met === 6) release()
      await Promise.race([all, new Promise((resolve) => setTimeout(resolve, 100))])
    }
    const answers = await Promise.all(ids.slice(24, 30).map((id) => ask(id, 'c1')))
    expect(answers.filter((answer) => answer?.ok === true)).toHaveLength(1)
    expect(answers).toContainEqual({ ok: false, reason: 'person-limit' })
    // A copy already held is the same ask.
    expect((await ask(ids[0], 'c2'))?.ok).toBe(true)
    const [first] = await list('c0')
    await provider().dropOfflineCopy({ copyId: first?.copyId ?? '', clientId: 'c0', caller: ANN })
    await provider().dropOfflineCopy({ copyId: first?.copyId ?? '', clientId: 'c2', caller: ANN })
    expect((await ask(ids[30], 'c0'))?.ok).toBe(true)
  })

  it('is 25 GiB of made files, and one copy is always allowed', async () => {
    await start('mkv')
    const [big, other] = await films(2, 30 * GIB)
    expect((await ask(big))?.ok).toBe(true)
    expect(await ask(other)).toEqual({ ok: false, reason: 'person-limit' })
  })

  it('is 10 devices, and the one unused longest gives way', async () => {
    await start()
    const ids: string[] = []
    for (let n = 0; n < 10; n += 1) {
      rig.clock.now += 1
      ids.push(await prepare(FILM, `c${String(n)}`))
    }
    rig.clock.now += 1
    await open(ids[0] ?? '', 'c0')
    rig.clock.now += 1
    await prepare(FILM, 'c10')
    expect(await list('c0')).toHaveLength(1)
    expect(await list('c1')).toEqual([])
    expect(await list('c2')).toHaveLength(1)
    expect(await list('c10')).toHaveLength(1)
  })
})
