import { existsSync, utimesSync } from 'node:fs'
import type { MediaOfflineChoice, MediaOfflinePackage } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { ANN, BOB, BODY, FILM, NOW, type OfflineRig, offlineRig } from './offline-rig.js'

const ASK = {
  itemId: FILM,
  clientId: 'phone',
  player: 'ios' as const,
  choice: 'original' as MediaOfflineChoice,
  audioTracks: Array<number>(),
  subtitles: Array<string>(),
}
const DAY = 24 * 60 * 60_000

let rig: OfflineRig
const provider = () => rig.offline.provider

const prepare = async (more: Partial<typeof ASK> & { caller?: typeof ANN } = {}) => {
  const answer = await provider().prepareOfflineCopy({ ...ASK, caller: ANN, ...more })
  if (answer === null || !answer.ok) throw new Error('refused')
  return answer.copyId
}
const open = async (copyId: string): Promise<MediaOfflinePackage> => {
  const found = await provider().openOfflineCopy({ copyId, clientId: 'phone', caller: ANN })
  if (found === null) throw new Error('nothing to open')
  return found
}
const list = (caller = ANN) => provider().listOfflineCopies({ clientId: 'phone', caller })
const urlOf = (pack: MediaOfflinePackage, kind: string): string => {
  const file = pack.files.find((found) => found.kind === kind)
  if (file === undefined) throw new Error(`no ${kind}`)
  return `${rig.base}${file.url.slice(file.url.indexOf('/offline/') + '/offline'.length)}`
}
const verdict = async (copyId: string, caller = ANN) =>
  (await provider().checkOfflineCopies({ copyIds: [copyId], caller }))[0]

describe('offline copies of a film the phone plays as it is', () => {
  beforeEach(async () => {
    rig = await offlineRig('mp4')
  })
  afterEach(async () => {
    await rig.close()
  })

  it('offers the file with its exact size and asks the converter for nothing', async () => {
    const options = await provider().offlineOptions({ itemId: FILM, player: 'ios', caller: ANN })
    expect(options?.choices).toEqual([
      { choice: 'original', sizeBytes: 1000, sizeEstimated: false, mustPrepare: false },
      // A minute of film at the most its rendition takes: 4 and 2 megabits a second.
      { choice: 'good', sizeBytes: 30_000_000, sizeEstimated: true, mustPrepare: true },
      { choice: 'light', sizeBytes: 15_000_000, sizeEstimated: true, mustPrepare: true },
    ])
    const copyId = await prepare()
    expect(await prepare()).toBe(copyId)
    expect(rig.converter.asked).toEqual([])
    expect(await list()).toEqual([
      { copyId, itemId: FILM, choice: 'original', state: 'ready', percent: null, reason: null },
    ])
    expect(await list(BOB)).toEqual([])
    expect(await provider().openOfflineCopy({ copyId, clientId: 'phone', caller: BOB })).toBeNull()
  })

  it('gives every file with its length, ranges and a strong tag, and keeps no ticket', async () => {
    const copyId = await prepare({ subtitles: await subtitleIds() })
    const pack = await open(copyId)
    expect(pack.files.map((file) => file.kind)).toEqual(['video', 'subtitle', 'cover', 'details'])
    expect(pack.expiresAt).toBe(NOW + DAY)
    for (const file of pack.files) {
      const response = await fetch(urlOf(pack, file.kind))
      expect(response.status).toBe(200)
      expect(response.headers.get('content-length')).toBe(String(file.sizeBytes))
      expect(response.headers.get('accept-ranges')).toBe('bytes')
      expect(response.headers.get('etag')).toBe(file.etag)
      expect(file.etag).toMatch(/^"[a-f0-9]{32}"$/)
      expect((await response.arrayBuffer()).byteLength).toBe(file.sizeBytes)
    }
    const details = await (await fetch(urlOf(pack, 'details'))).json()
    expect(details).toMatchObject({ title: 'Lantern', durationMs: 60_000 })
    expect(await (await fetch(urlOf(pack, 'subtitle'))).text()).toContain('WEBVTT')

    const tickets = pack.files.map((file) => file.url.split('/offline/')[1]?.split('/')[0] ?? '')
    const lines = JSON.stringify(rig.logger.lines)
    for (const ticket of tickets) {
      expect(ticket).toHaveLength(43)
      expect(lines).not.toContain(ticket)
    }
    expect(lines).not.toContain(rig.dir)
  })

  const subtitleIds = async (): Promise<string[]> =>
    (await provider().offlineOptions({ itemId: FILM, player: 'ios', caller: ANN }))?.subtitles.map(
      (subtitle) => subtitle.id,
    ) ?? []

  it('answers ranges, and the whole file when If-Range names other bytes', async () => {
    const pack = await open(await prepare())
    const url = urlOf(pack, 'video')
    const etag = pack.files[0]?.etag ?? ''
    const part = await fetch(url, { headers: { Range: 'bytes=100-199', 'If-Range': etag } })
    expect(part.status).toBe(206)
    expect(part.headers.get('content-range')).toBe('bytes 100-199/1000')
    expect(Buffer.from(await part.arrayBuffer()).equals(BODY.subarray(100, 200))).toBe(true)
    const other = await fetch(url, { headers: { Range: 'bytes=100-199', 'If-Range': '"no"' } })
    expect(other.status).toBe(200)
    expect((await other.arrayBuffer()).byteLength).toBe(1000)
    const past = await fetch(url, { headers: { Range: 'bytes=1000-' } })
    expect(past.status).toBe(416)
    expect(past.headers.get('content-range')).toBe('bytes */1000')
    expect((await fetch(url, { method: 'POST' })).status).toBe(405)
  })

  it('keeps the tag across fresh addresses, so a download resumes', async () => {
    const copyId = await prepare()
    const first = await open(copyId)
    const second = await open(copyId)
    expect(second.files[0]?.url).not.toBe(first.files[0]?.url)
    expect(second.files[0]?.etag).toBe(first.files[0]?.etag)
    // The download under way keeps its address.
    expect((await fetch(urlOf(first, 'video'))).status).toBe(200)
  })

  it('stops an address the moment the title is hidden, and after its day', async () => {
    const pack = await open(await prepare())
    const url = urlOf(pack, 'video')
    await rig.store.setItemBlocks(FILM, ['ann'])
    expect((await fetch(url)).status).toBe(404)
    await rig.store.setItemBlocks(FILM, [])
    rig.without.add('ann')
    expect((await fetch(url)).status).toBe(404)
    rig.without.clear()
    expect((await fetch(url)).status).toBe(200)
    rig.clock.now = NOW + DAY
    expect((await fetch(url)).status).toBe(403)
    expect((await fetch(`${rig.base}/${'a'.repeat(43)}/video`)).status).toBe(403)
  })

  it('answers 412 and fails the copy when the source changed', async () => {
    const copyId = await prepare()
    const pack = await open(copyId)
    utimesSync(rig.film, new Date(1_000), new Date(1_000))
    expect((await fetch(urlOf(pack, 'video'))).status).toBe(412)
    expect(await list()).toMatchObject([{ state: 'failed', reason: 'source-changed' }])
    expect(await provider().openOfflineCopy({ copyId, clientId: 'phone', caller: ANN })).toBeNull()
  })

  it('tells a phone what to keep and what to remove, and why', async () => {
    const copyId = await prepare()
    expect(await verdict(copyId)).toEqual({ copyId, verdict: 'keep' })
    expect(await verdict(copyId, BOB)).toMatchObject({ reason: 'signed-out-elsewhere' })
    await rig.store.setItemBlocks(FILM, ['ann'])
    expect(await verdict(copyId)).toMatchObject({ reason: 'no-longer-allowed' })
    expect(await list()).toEqual([])
    await rig.store.setItemBlocks(FILM, [])
    await rig.store.ageLimits.set('ann', { maxAge: 6 })
    expect(await verdict(copyId)).toMatchObject({ reason: 'age-limit' })
    await rig.store.ageLimits.set('ann', { maxAge: null })
    await rig.forget(FILM)
    expect(await verdict(copyId)).toEqual({ copyId, verdict: 'keep' })
    const unknown = '0'.repeat(32)
    expect(await verdict(unknown)).toEqual({ copyId: unknown, verdict: 'keep' })
  })

  it('goes when every phone dropped it, and its addresses with it', async () => {
    const copyId = await prepare()
    await prepare({ clientId: 'tablet' })
    const pack = await open(copyId)
    const drop = (clientId: string) => provider().dropOfflineCopy({ copyId, clientId, caller: ANN })
    expect(await drop('phone')).toEqual({ dropped: true })
    expect((await fetch(urlOf(pack, 'video'))).status).toBe(403)
    expect(existsSync(join(rig.dir, 'packages', copyId))).toBe(true)
    expect(await drop('tablet')).toEqual({ dropped: true })
    expect(existsSync(join(rig.dir, 'packages', copyId))).toBe(false)
    expect(await drop('tablet')).toEqual({ dropped: false })
    // Taken before the title was hidden or not, the hub still judges it.
    expect(await verdict(copyId)).toEqual({ copyId, verdict: 'keep' })
    expect(await prepare()).toBe(copyId)
  })

  it('goes after three days', async () => {
    await prepare()
    rig.clock.now = NOW + 3 * DAY - 1
    await rig.offline.sweep()
    expect(await list()).toHaveLength(1)
    rig.clock.now = NOW + 3 * DAY
    await rig.offline.sweep()
    expect(await list()).toEqual([])
    expect(rig.announced.length).toBeGreaterThan(0)
  })
})

describe('offline copies of a film that has to be made', () => {
  beforeEach(async () => {
    rig = await offlineRig('mkv')
  })
  afterEach(async () => {
    await rig.close()
  })

  it('is ready only when the converter says so, and then serves what was made', async () => {
    const options = await provider().offlineOptions({ itemId: FILM, player: 'ios', caller: ANN })
    expect(options?.choices).toEqual([
      { choice: 'original', sizeBytes: 1000, sizeEstimated: true, mustPrepare: true },
      { choice: 'good', sizeBytes: 30_000_000, sizeEstimated: true, mustPrepare: true },
      { choice: 'light', sizeBytes: 15_000_000, sizeEstimated: true, mustPrepare: true },
    ])
    const copyId = await prepare()
    expect(rig.converter.asked[0]?.plan.video).toMatchObject({
      audio: [{ stream: 1, convert: false }],
    })
    expect(await list()).toMatchObject([{ state: 'waiting', percent: null }])
    expect(await provider().openOfflineCopy({ copyId, clientId: 'phone', caller: ANN })).toBeNull()
    const body = rig.converter.finish(copyId)
    expect(await list()).toMatchObject([{ state: 'ready' }])
    const pack = await open(copyId)
    const response = await fetch(urlOf(pack, 'video'))
    expect(Buffer.from(await response.arrayBuffer()).equals(body)).toBe(true)
  })

  it('asks the converter again for a job it lost, and removes a dropped one', async () => {
    const copyId = await prepare()
    rig.converter.jobs.clear()
    expect(await list()).toMatchObject([{ state: 'waiting' }])
    expect(rig.converter.asked).toHaveLength(2)
    await provider().dropOfflineCopy({ copyId, clientId: 'phone', caller: ANN })
    expect(rig.converter.removed).toEqual([copyId])
  })

  it('a smaller copy is asked of the converter as a rendition, and is a copy of its own', async () => {
    const original = await prepare()
    const good = await prepare({ choice: 'good' })
    const light = await prepare({ choice: 'light' })
    expect(new Set([original, good, light]).size).toBe(3)
    expect(rig.converter.asked.map((ask) => ask.plan.video?.rendition)).toEqual([
      undefined,
      '720p',
      '480p',
    ])
    expect(rig.converter.asked[2]?.plan.video).toMatchObject({
      ...{ stream: 0, tonemap: false },
      audio: [{ stream: 1, convert: true }],
    })
    const waiting = (await list()).map((copy) => `${copy.choice} ${copy.state}`)
    expect(waiting.toSorted()).toEqual(['good waiting', 'light waiting', 'original waiting'])
    rig.converter.finish(light)
    expect((await list()).find((copy) => copy.copyId === light)).toMatchObject({ state: 'ready' })
  })

  it('a hub that makes no smaller picture offers no smaller copy, and refuses one asked for anyway', async () => {
    rig.converter.maxEncodes = 0
    const options = await provider().offlineOptions({ itemId: FILM, player: 'ios', caller: ANN })
    expect(options?.choices.map((option) => option.choice)).toEqual(['original'])
    for (const choice of ['good', 'light'] as const)
      expect(await provider().prepareOfflineCopy({ ...ASK, choice, caller: ANN })).toEqual({
        ok: false,
        reason: 'not-offered',
      })
    expect(rig.converter.asked).toEqual([])
    expect(await list()).toEqual([])
  })

  it('a limit the converter does not say is not "none": the smaller copies stay offered', async () => {
    rig.converter.maxEncodes = 'unreadable'
    const options = await provider().offlineOptions({ itemId: FILM, player: 'ios', caller: ANN })
    expect(options?.choices.map((option) => option.choice)).toEqual(['original', 'good', 'light'])
    expect(
      await provider().prepareOfflineCopy({ ...ASK, choice: 'light', caller: ANN }),
    ).toMatchObject({ ok: true })
  })

  it('a smaller copy of a film the phone plays as it is has to be made too', async () => {
    await rig.close()
    rig = await offlineRig('mp4')
    await prepare({ choice: 'light' })
    expect(rig.converter.asked.map((ask) => ask.plan.video?.rendition)).toEqual(['480p'])
  })
})
