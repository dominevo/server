/**
 * An export belongs to the person who asked for it (planning#1644): administrators reach every
 * export, anybody else their own and only while they may view its camera, and what is out of reach
 * is answered as an export that does not exist.
 *
 * Disarm: `mayReach` answering true -> every "somebody else" row fails; the camera check dropped from
 * it -> the token and withdrawn-camera rows; `readExportBytes` on `requireRecord` -> its row;
 * dropping `mayDownload` from the handler -> the download rows fail.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  CALLER_IS_ADMIN_HEADER,
  CALLER_USER_ID_HEADER,
  type CapCaller,
  type ExportRecord,
  MEDIA_DEVICE_HEADER,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createExportDownloadHandler } from '../export-download-handler.js'
import { getExportRecord, patchExport, type RecordingExportsState } from '../export-store.js'
import {
  buildRecordingExportProvider,
  type RecordingExportProviderDeps,
} from '../recording-export-provider.js'
import { makeExportsState } from './exports-state-fixture.js'

const A = 31
const B = 32
const ANN: CapCaller = { userId: 'ann', isAdmin: false, viewableDevices: [A, B] }
const BOB: CapCaller = { userId: 'bob', isAdmin: false, viewableDevices: [A] }
const ROOT: CapCaller = { userId: 'root', isAdmin: true }

const logger = { info: vi.fn(), warn: vi.fn(), debug: vi.fn() }

async function world() {
  const state = await makeExportsState()
  const removed: string[] = []
  const cancelled: string[] = []
  let seq = 0
  const deps: RecordingExportProviderDeps = {
    state,
    engine: { enqueue: () => {}, cancel: (id) => void cancelled.push(id) },
    index: { segmentsInWindow: async () => [{ startMs: 0, durMs: 10_000 }] },
    clipCatalog: { listClips: async () => [] },
    now: () => 5_000,
    newId: () => `exp-${++seq}`,
    createdBy: () => 'operator',
    outPath: (rec) => `/exports/${rec.id}.mp4`,
    removeFile: async (p) => void removed.push(p),
    downloadUrlFor: (id) => `/dl/${id}.mp4`,
    statBytes: async () => 4,
    readFile: async () => Buffer.from('mp4!'),
    logger,
  }
  const provider = buildRecordingExportProvider(deps)
  const make = (deviceId: number, caller?: CapCaller) =>
    provider.createExport({
      deviceId,
      profile: 'main',
      fromMs: 1_000,
      toMs: 6_000,
      options: {
        includeAudio: true,
        maxLifeMs: 604_800_000,
        deleteAfterDownload: false,
      },
      ...(caller !== undefined ? { caller } : {}),
    })
  return { state, provider, make, removed, cancelled }
}

const idsOf = (rows: readonly ExportRecord[]) => rows.map((r) => r.id).sort()

describe('the exports a caller reaches', () => {
  it('records who asked, and nobody for an export the system made', async () => {
    const w = await world()
    expect((await w.make(A, ANN)).requestedBy).toBe('ann')
    expect((await w.make(A)).requestedBy).toBeUndefined()
  })

  it('lists a person their own, an administrator and the system every one', async () => {
    const w = await world()
    const ann = await w.make(A, ANN)
    const bob = await w.make(A, BOB)
    const system = await w.make(A)
    expect(idsOf(await w.provider.listExports({ caller: ANN }))).toEqual([ann.id])
    expect(idsOf(await w.provider.listExports({ caller: BOB }))).toEqual([bob.id])
    const all = idsOf([ann, bob, system])
    expect(idsOf(await w.provider.listExports({ caller: ROOT }))).toEqual(all)
    expect(idsOf(await w.provider.listExports({}))).toEqual(all)
  })

  it('answers somebody else’s export as one that does not exist, and touches nothing', async () => {
    const w = await world()
    const mine = await w.make(A, ANN)
    const system = await w.make(A)
    for (const { id } of [mine, system]) {
      for (const call of [
        w.provider.getExport,
        w.provider.cancelExport,
        w.provider.deleteExport,
        w.provider.getDownloadUrl,
        w.provider.readExportBytes,
      ]) {
        await expect(call({ exportId: id, caller: BOB })).rejects.toThrow(
          `recording-export: unknown export "${id}"`,
        )
      }
    }
    await expect(w.provider.getExport({ exportId: 'nope', caller: BOB })).rejects.toThrow(
      'recording-export: unknown export "nope"',
    )
    expect(w.removed).toEqual([])
    expect(w.cancelled).toEqual([])
    expect((await getExportRecord(w.state, mine.id))?.state).toBe('queued')
  })

  it('serves the person who asked, an administrator and the system', async () => {
    const w = await world()
    const { id } = await w.make(A, ANN)
    for (const caller of [ANN, ROOT, undefined]) {
      const input = { exportId: id, ...(caller !== undefined ? { caller } : {}) }
      expect((await w.provider.getExport(input)).id).toBe(id)
      expect((await w.provider.getDownloadUrl(input)).url).toBe(`/dl/${id}.mp4`)
      expect((await w.provider.cancelExport(input)).id).toBe(id)
      expect((await w.provider.deleteExport(input)).state).toBe('deleted')
    }
  })

  it('reads the bytes for the person who asked, an administrator and the system', async () => {
    const w = await world()
    const { id } = await w.make(A, ANN)
    await patchExport(w.state, id, { state: 'ready' })
    for (const caller of [ANN, ROOT, undefined]) {
      expect((await w.provider.readExportBytes({ exportId: id, caller })).bytes).toBe(4)
    }
  })

  it('follows the camera: what the credential may no longer view is out of its reach', async () => {
    const w = await world()
    const a = await w.make(A, ANN)
    const b = await w.make(B, ANN)
    // The same person with fewer cameras: a grant withdrawn, or a token narrower than its owner.
    const narrower: CapCaller = { userId: 'ann', isAdmin: false, viewableDevices: [A] }
    expect(idsOf(await w.provider.listExports({ caller: narrower }))).toEqual([a.id])
    for (const call of [w.provider.getExport, w.provider.readExportBytes]) {
      await expect(call({ exportId: b.id, caller: narrower })).rejects.toThrow('unknown')
    }
    const unstamped: CapCaller = { userId: 'ann', isAdmin: false }
    expect(await w.provider.listExports({ caller: unstamped })).toEqual([])
  })

  it('makes an export only of a camera the caller views', async () => {
    const w = await world()
    await expect(w.make(B, BOB)).rejects.toMatchObject({
      i18nCode: 'recording.export-camera-not-allowed',
    })
    expect(await w.provider.listExports({})).toEqual([])
  })
})

describe('the download plane', () => {
  let dir = ''
  let server: Server
  let base = ''
  let state: RecordingExportsState
  let ann = ''
  let system = ''
  const downloaded: string[] = []

  beforeEach(async () => {
    downloaded.length = 0
    dir = await mkdtemp(join(tmpdir(), 'export-dl-'))
    const w = await world()
    state = w.state
    ann = (await w.make(A, ANN)).id
    system = (await w.make(A)).id
    for (const id of [ann, system]) {
      await patchExport(state, id, { state: 'ready' })
      await writeFile(join(dir, `${id}.mp4`), 'mp4!')
    }
    const handler = createExportDownloadHandler({
      record: (id) => getExportRecord(state, id),
      outPath: (rec) => join(dir, `${rec.id}.mp4`),
      onDownloaded: (id) => void downloaded.push(id),
      logger,
    })
    server = createServer((req, res) => void handler(req, res))
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('no port')
    base = `http://127.0.0.1:${String(address.port)}`
  })
  afterEach(async () => {
    await new Promise((done) => server.close(done))
    await rm(dir, { recursive: true, force: true })
  })

  const get = (id: string, who: CapCaller | null, headers: Record<string, string> = {}) =>
    fetch(`${base}/${id}.mp4`, {
      headers: {
        ...headers,
        ...(who !== null
          ? {
              [CALLER_USER_ID_HEADER]: who.userId,
              [CALLER_IS_ADMIN_HEADER]: who.isAdmin ? '1' : '0',
            }
          : {}),
      },
    })

  it('serves the person who asked and an administrator, and names the camera to the hub', async () => {
    for (const who of [ANN, ROOT]) {
      const res = await get(ann, who)
      expect([res.status, await res.text()]).toEqual([200, 'mp4!'])
      expect(res.headers.get(MEDIA_DEVICE_HEADER)).toBe(String(A))
    }
    // Counted when the socket is done, which the client does not wait for.
    await vi.waitFor(() => expect(downloaded).toEqual([ann, ann]))
  })

  it('serves a range, with the camera named on it too', async () => {
    const res = await get(ann, ANN, { range: 'bytes=0-1' })
    expect([res.status, await res.text()]).toEqual([206, 'mp'])
    expect(res.headers.get(MEDIA_DEVICE_HEADER)).toBe(String(A))
  })

  it('answers anybody else as an export that does not exist', async () => {
    const unknown = await get('nope', BOB)
    for (const [id, who] of [
      [ann, BOB],
      [system, BOB],
      [ann, null],
    ] as const) {
      const res = await get(id, who)
      expect([res.status, await res.text()]).toEqual([unknown.status, await unknown.clone().text()])
    }
    expect(unknown.status).toBe(404)
    expect((await get(system, ROOT)).status).toBe(200)
    await vi.waitFor(() => expect(downloaded).toEqual([system]))
  })
})
