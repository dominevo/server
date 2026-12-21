/**
 * `notification-rules.produceTestMedia`: the media of one camera, taken now, as signed
 * links for a test notification. Every requested kind is answered, with a link or a reason.
 */

import { describe, expect, it, vi } from 'vitest'
import { DeviceType } from '@dominevo/types'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NcDeliveryIndex } from '../delivery-index.js'
import type { NcDeviceAccess } from '../device-access.js'
import type { NcDeviceIdentity } from '../device-directory.js'
import type { NcProduceTestMediaInput } from '@dominevo/types'
import { type NcTestMediaDeps, produceTestMedia } from '../test-media.js'

const CAMERA = 615
const NOW = 1_800_000_000_000
const JPEG = Buffer.from('jpeg-bytes').toString('base64')

function camera(): NcDeviceIdentity {
  return { deviceId: CAMERA, type: DeviceType.Camera, name: 'Gate', isCamera: true }
}

/** The id the hub store would answer for the n-th body. */
const storedId = (n: number): string => `art_${String(n).repeat(22)}`

function world(overrides: Partial<NcTestMediaDeps> = {}) {
  const logger = { ...makeSilentLogger(), warn: vi.fn(), info: vi.fn() }
  const published: { mime: string; deviceId: number | null; bytes: number }[] = []
  const getSnapshot = vi.fn(async () => ({ base64: JPEG, contentType: 'image/jpeg' }))
  const renderEventMedia = vi.fn(async () => ({
    mp4: new Uint8Array([1, 2, 3]),
    gif: new Uint8Array([4, 5]),
  }))
  const publishArtifact = vi.fn(
    async (bytes: Uint8Array, mime: string, deviceId: number | null) => {
      published.push({ mime, deviceId, bytes: bytes.byteLength })
      return storedId(published.length)
    },
  )
  const getDeviceAccess = vi.fn(async (): Promise<NcDeviceAccess | null> => null)
  const usersWhoSeeDevice = vi.fn(async (_id: number, users: readonly string[]) => [...users])
  const deps: NcTestMediaDeps = {
    logger,
    now: () => NOW,
    deviceIdentity: (id) => (id === CAMERA ? camera() : undefined),
    getSnapshot,
    renderEventMedia,
    publishArtifact,
    getDeviceAccess,
    usersWhoSeeDevice,
    ringRetentionSec: () => 30,
    inFlight: new Set<string>(),
    deliveryIndex: new NcDeliveryIndex(() => NOW),
    ...overrides,
  }
  return {
    deps,
    logger,
    published,
    getSnapshot,
    renderEventMedia,
    publishArtifact,
    getDeviceAccess,
    usersWhoSeeDevice,
  }
}

/** The asking user owns what the call makes, as the phone test push has it. */
const OWNER = 'u-owner'
const produce = (deps: NcTestMediaDeps, input: NcProduceTestMediaInput) =>
  produceTestMedia(deps, { liveUserId: OWNER, ...input })

describe('produceTestMedia', () => {
  it('answers a link per kind, from ONE cut of the ring for the gif and the video', async () => {
    const w = world()
    const out = await produce(w.deps, { cameraDeviceId: CAMERA, kinds: ['image', 'gif', 'video'] })
    expect(out.media).toEqual([
      { kind: 'image', status: 'produced', url: `artifact:${storedId(1)}` },
      { kind: 'gif', status: 'produced', url: `artifact:${storedId(2)}` },
      { kind: 'video', status: 'produced', url: `artifact:${storedId(3)}` },
    ])
    expect(JSON.stringify(out)).not.toContain('https://')
    // The bytes are the shelf's artifacts, opened only by the user the call is for.
    const index = w.deps.deliveryIndex
    const ref = index?.refOf(`test-${NOW}`) ?? ''
    expect(ref).toMatch(/^dlv_/)
    const mine = index?.lookup(ref, OWNER)
    expect(mine).toMatchObject({ ok: true, record: { cameraDeviceId: CAMERA } })
    expect(mine?.ok === true ? mine.record.media : []).toEqual([
      { kind: 'still', artifactId: storedId(1) },
      { kind: 'gif', artifactId: storedId(2) },
      { kind: 'clip', artifactId: storedId(3) },
    ])
    expect(index?.lookup(ref, 'u-other')).toMatchObject({
      ok: false,
      reason: 'not-owner',
    })
    expect(w.getSnapshot).toHaveBeenCalledWith(CAMERA, { force: true })
    expect(w.renderEventMedia).toHaveBeenCalledTimes(1)
    expect(w.renderEventMedia).toHaveBeenCalledWith({
      deviceId: CAMERA,
      aroundMs: NOW,
      wantGif: true,
      wantMp4: true,
      preRollSec: 4,
      postRollSec: 2,
    })
    expect(w.published).toEqual([
      { mime: 'image/jpeg', deviceId: CAMERA, bytes: Buffer.from('jpeg-bytes').byteLength },
      { mime: 'image/gif', deviceId: CAMERA, bytes: 2 },
      { mime: 'video/mp4', deviceId: CAMERA, bytes: 3 },
    ])
  })

  it('asks the ring only for what was requested, and folds a repeated kind', async () => {
    const w = world()
    const out = await produce(w.deps, { cameraDeviceId: CAMERA, kinds: ['gif', 'gif'] })
    expect(out.media).toHaveLength(1)
    expect(w.renderEventMedia).toHaveBeenCalledWith(
      expect.objectContaining({ wantGif: true, wantMp4: false }),
    )
    expect(w.getSnapshot).not.toHaveBeenCalled()
  })

  it('registers a live reference for the camera and the user it is for, and still makes the others', async () => {
    const deliveryIndex = new NcDeliveryIndex(() => NOW)
    const w = world({ deliveryIndex })
    const out = await produceTestMedia(w.deps, {
      cameraDeviceId: CAMERA,
      kinds: ['live', 'image'],
      audienceUserId: 'u1',
    })
    const live = out.media[0]
    expect(live).toMatchObject({ kind: 'live', status: 'produced' })
    const url = live?.status === 'produced' ? live.url : ''
    const ref = deliveryIndex.refOf(`test-${NOW}`) ?? ''
    expect(url).toBe(`live/${ref}`)
    expect(url).not.toContain(`test-${NOW}`)
    expect(url).not.toContain(String(CAMERA))
    expect(deliveryIndex.lookup(ref, 'u1')).toMatchObject({
      ok: true,
      record: { cameraDeviceId: CAMERA },
    })
    expect(deliveryIndex.lookup(ref, 'u2').ok).toBe(false)
    expect(out.media[1]).toEqual({
      kind: 'image',
      status: 'produced',
      url: `artifact:${storedId(1)}`,
    })
    expect(w.logger.warn).not.toHaveBeenCalled()
  })

  it('opens the live reference for liveUserId when an admin asks (no audience)', async () => {
    const deliveryIndex = new NcDeliveryIndex(() => NOW)
    const w = world({ deliveryIndex })
    await produce(w.deps, { cameraDeviceId: CAMERA, kinds: ['live'], liveUserId: 'admin1' })
    expect(deliveryIndex.lookup(deliveryIndex.refOf(`test-${NOW}`) ?? '', 'admin1').ok).toBe(true)
  })

  it('refuses live no-access when nobody is named, and not-supported without an index', async () => {
    const deliveryIndex = new NcDeliveryIndex(() => NOW)
    const w = world({ deliveryIndex })
    expect(
      (await produceTestMedia(w.deps, { cameraDeviceId: CAMERA, kinds: ['live'] })).media,
    ).toEqual([{ kind: 'live', status: 'refused', reason: 'no-access' }])
    expect(deliveryIndex.size()).toBe(0)
    const bare = world({ deliveryIndex: undefined })
    expect(
      (await produce(bare.deps, { cameraDeviceId: CAMERA, kinds: ['live'], audienceUserId: 'u1' }))
        .media,
    ).toEqual([{ kind: 'live', status: 'refused', reason: 'not-supported' }])
  })

  it('refuses the media kinds the same way when nobody owns them or no index is wired', async () => {
    const w = world()
    expect(
      (await produceTestMedia(w.deps, { cameraDeviceId: CAMERA, kinds: ['image', 'video'] })).media,
    ).toEqual([
      { kind: 'image', status: 'refused', reason: 'no-access' },
      { kind: 'video', status: 'refused', reason: 'no-access' },
    ])
    expect(w.deps.deliveryIndex?.size()).toBe(0)
    const bare = world({ deliveryIndex: undefined })
    expect((await produce(bare.deps, { cameraDeviceId: CAMERA, kinds: ['image'] })).media).toEqual([
      { kind: 'image', status: 'refused', reason: 'not-supported' },
    ])
    expect(bare.logger.warn).not.toHaveBeenCalled()
  })

  it('warns, with the camera tag, about a refusal nobody expects', async () => {
    const w = world({ getSnapshot: async () => null })
    await produce(w.deps, { cameraDeviceId: CAMERA, kinds: ['image'] })
    expect(w.logger.warn).toHaveBeenCalledWith(expect.stringContaining('test media refused'), {
      tags: { deviceId: CAMERA },
      meta: { kinds: ['image'], reason: 'no-snapshot' },
    })
    expect(w.logger.info).not.toHaveBeenCalled()
  })

  it('refuses every kind as producer-unavailable when the camera cannot be checked', async () => {
    const w = world({ deviceIdentity: undefined })
    const out = await produce(w.deps, { cameraDeviceId: CAMERA, kinds: ['image', 'gif'] })
    expect(out.media).toEqual([
      { kind: 'image', status: 'refused', reason: 'producer-unavailable' },
      { kind: 'gif', status: 'refused', reason: 'producer-unavailable' },
    ])
    expect(w.getSnapshot).not.toHaveBeenCalled()
    expect(w.renderEventMedia).not.toHaveBeenCalled()
  })

  describe('one media test at a time', () => {
    /** A snapshot that stays in flight until released. */
    function held() {
      let release: () => void = () => {}
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      const getSnapshot = vi.fn(async () => {
        await gate
        return { base64: JPEG, contentType: 'image/jpeg' }
      })
      return { getSnapshot, release }
    }
    const BUSY = [{ kind: 'image', status: 'refused', reason: 'busy' }]

    it('refuses a second concurrent ask for the same user as busy, then serves the next', async () => {
      const h = held()
      const w = world({ getSnapshot: h.getSnapshot })
      const ask = (audienceUserId: string) =>
        produce(w.deps, { cameraDeviceId: CAMERA, kinds: ['image'], audienceUserId })
      const first = ask('bob')
      expect((await ask('bob')).media).toEqual(BUSY)
      expect(w.logger.info).toHaveBeenCalledWith(expect.stringContaining('test media refused'), {
        tags: { deviceId: CAMERA },
        meta: { kinds: ['image'], reason: 'busy' },
      })
      // Another user is not held up by bob's.
      const other = ask('carol')
      h.release()
      expect((await first).media[0]?.status).toBe('produced')
      expect((await other).media[0]?.status).toBe('produced')
      expect((await ask('bob')).media[0]?.status).toBe('produced')
      expect(h.getSnapshot).toHaveBeenCalledTimes(3)
    })

    it('holds an admin ask (no audience) per camera', async () => {
      const h = held()
      const other: NcDeviceIdentity = { ...camera(), deviceId: 616 }
      const w = world({
        getSnapshot: h.getSnapshot,
        deviceIdentity: (id) => (id === CAMERA ? camera() : id === 616 ? other : undefined),
      })
      const ask = (cameraDeviceId: number) => produce(w.deps, { cameraDeviceId, kinds: ['image'] })
      const first = ask(CAMERA)
      expect((await ask(CAMERA)).media).toEqual(BUSY)
      const second = ask(616)
      h.release()
      expect((await first).media[0]?.status).toBe('produced')
      expect((await second).media[0]?.status).toBe('produced')
    })

    it('frees the slot when the producer throws', async () => {
      const w = world({
        ensureDeviceNames: async () => {
          throw new Error('directory down')
        },
      })
      const ask = () => produce(w.deps, { cameraDeviceId: CAMERA, kinds: ['image'] })
      await expect(ask()).rejects.toThrow('directory down')
      await expect(ask()).rejects.toThrow('directory down')
      expect(w.deps.inFlight.size).toBe(0)
    })
  })

  it('names the reason per kind when the camera cannot supply it', async () => {
    const noRing = world({ ringRetentionSec: () => 0 })
    expect(
      (await produce(noRing.deps, { cameraDeviceId: CAMERA, kinds: ['gif', 'video'] })).media,
    ).toEqual([
      { kind: 'gif', status: 'refused', reason: 'no-clip-ring' },
      { kind: 'video', status: 'refused', reason: 'no-clip-ring' },
    ])
    expect(noRing.renderEventMedia).not.toHaveBeenCalled()

    const half = world({
      renderEventMedia: async () => ({ mp4: new Uint8Array([1]), gif: null }),
      getSnapshot: async () => null,
    })
    expect(
      (await produce(half.deps, { cameraDeviceId: CAMERA, kinds: ['image', 'gif', 'video'] }))
        .media,
    ).toEqual([
      { kind: 'image', status: 'refused', reason: 'no-snapshot' },
      { kind: 'gif', status: 'refused', reason: 'clip-empty' },
      { kind: 'video', status: 'produced', url: `artifact:${storedId(1)}` },
    ])

    const thrown = world({
      getSnapshot: async () => {
        throw new Error('camera offline')
      },
    })
    expect(
      (await produce(thrown.deps, { cameraDeviceId: CAMERA, kinds: ['image'] })).media,
    ).toEqual([{ kind: 'image', status: 'refused', reason: 'render-failed' }])

    const lanOnly = world({ publishArtifact: async () => null })
    expect(
      (await produce(lanOnly.deps, { cameraDeviceId: CAMERA, kinds: ['image'] })).media,
    ).toEqual([{ kind: 'image', status: 'refused', reason: 'store-refused' }])
  })

  it('refuses every kind for an unknown device or one that is not a camera', async () => {
    const w = world({
      deviceIdentity: (id) =>
        id === 7
          ? { deviceId: 7, type: DeviceType.Switch, name: 'Plug', isCamera: false }
          : undefined,
    })
    expect((await produce(w.deps, { cameraDeviceId: 999, kinds: ['image', 'gif'] })).media).toEqual(
      [
        { kind: 'image', status: 'refused', reason: 'camera-not-found' },
        { kind: 'gif', status: 'refused', reason: 'camera-not-found' },
      ],
    )
    expect((await produce(w.deps, { cameraDeviceId: 7, kinds: ['image'] })).media).toEqual([
      { kind: 'image', status: 'refused', reason: 'not-a-camera' },
    ])
    expect(w.getSnapshot).not.toHaveBeenCalled()
  })

  describe('the audience (a non-admin user the media is for)', () => {
    const ASK = { cameraDeviceId: CAMERA, kinds: ['image', 'video'] as const }

    function refusedAll() {
      return [
        { kind: 'image', status: 'refused', reason: 'no-access' },
        { kind: 'video', status: 'refused', reason: 'no-access' },
      ]
    }

    it('produces nothing for a user outside the camera access, and says no-access per kind', async () => {
      const w = world({ usersWhoSeeDevice: async () => [] })
      const out = await produce(w.deps, { ...ASK, kinds: [...ASK.kinds], audienceUserId: 'bob' })
      expect(out.media).toEqual(refusedAll())
      expect(w.getSnapshot).not.toHaveBeenCalled()
      expect(w.renderEventMedia).not.toHaveBeenCalled()
      expect(w.publishArtifact).not.toHaveBeenCalled()
      // Said once, in the test's words: never the rule fan-out's "user not notified".
      expect(w.logger.info.mock.calls).toEqual([
        [
          expect.stringContaining('test media refused'),
          { tags: { deviceId: CAMERA }, meta: { kinds: ['image', 'video'], reason: 'no-access' } },
        ],
      ])
      expect(w.logger.warn).not.toHaveBeenCalled()
    })

    it('produces for a user the hub lets see the camera', async () => {
      const w = world()
      const out = await produce(w.deps, { ...ASK, kinds: [...ASK.kinds], audienceUserId: 'bob' })
      expect(out.media.map((m) => m.status)).toEqual(['produced', 'produced'])
      expect(w.usersWhoSeeDevice).toHaveBeenCalledWith(CAMERA, ['bob'])
    })

    it('decides an OWNED camera by ownership alone: the owner and a grantee, nobody else', async () => {
      const owned: NcDeviceAccess = {
        ownedDeviceId: CAMERA,
        ownerUserId: 'alice',
        grantees: ['carol'],
      }
      const w = world({ getDeviceAccess: async () => owned })
      const ask = (audienceUserId: string) =>
        produce(w.deps, { cameraDeviceId: CAMERA, kinds: ['image'], audienceUserId })
      expect((await ask('alice')).media[0]?.status).toBe('produced')
      expect((await ask('carol')).media[0]?.status).toBe('produced')
      // The access model would let bob in; the ownership does not.
      expect((await ask('bob')).media).toEqual([
        { kind: 'image', status: 'refused', reason: 'no-access' },
      ])
    })

    it('fails closed when the access cannot be read', async () => {
      const unreadableOwner = world({
        getDeviceAccess: async () => {
          throw new Error('boom')
        },
      })
      expect(
        (
          await produce(unreadableOwner.deps, {
            ...ASK,
            kinds: [...ASK.kinds],
            audienceUserId: 'bob',
          })
        ).media,
      ).toEqual(refusedAll())
      const unreadableModel = world({
        usersWhoSeeDevice: async () => {
          throw new Error('boom')
        },
      })
      expect(
        (
          await produce(unreadableModel.deps, {
            ...ASK,
            kinds: [...ASK.kinds],
            audienceUserId: 'bob',
          })
        ).media,
      ).toEqual(refusedAll())
      const unwired = world({ usersWhoSeeDevice: undefined })
      expect(
        (await produce(unwired.deps, { ...ASK, kinds: [...ASK.kinds], audienceUserId: 'bob' }))
          .media,
      ).toEqual(refusedAll())
      expect(unwired.getSnapshot).not.toHaveBeenCalled()
    })

    it('reads no access at all when no audience is named (the admin test)', async () => {
      const w = world({ usersWhoSeeDevice: async () => [] })
      const out = await produce(w.deps, { cameraDeviceId: CAMERA, kinds: ['image'] })
      expect(out.media[0]?.status).toBe('produced')
      expect(w.getDeviceAccess).not.toHaveBeenCalled()
    })
  })
})
