/**
 * `notification-rules.produceTestMedia`: the media of one camera, taken now, as signed
 * links for a test notification. Every requested kind is answered, with a link or a reason.
 */

import { describe, expect, it, vi } from 'vitest'
import { DeviceType } from '@dominevo/types'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import type { NcDeviceAccess } from '../device-access.js'
import type { NcDeviceIdentity } from '../device-directory.js'
import { type NcTestMediaDeps, produceTestMedia } from '../test-media.js'

const CAMERA = 615
const NOW = 1_800_000_000_000
const JPEG = Buffer.from('jpeg-bytes').toString('base64')

function camera(): NcDeviceIdentity {
  return {
    deviceId: CAMERA,
    type: DeviceType.Camera,
    name: 'Gate',
    isCamera: true,
  }
}

function world(overrides: Partial<NcTestMediaDeps> = {}) {
  const logger = { ...makeSilentLogger(), warn: vi.fn(), info: vi.fn() }
  const published: { mime: string; deviceId: number | null; bytes: number }[] = []
  const getSnapshot = vi.fn(async () => ({
    base64: JPEG,
    contentType: 'image/jpeg',
  }))
  const renderEventMedia = vi.fn(async () => ({
    mp4: new Uint8Array([1, 2, 3]),
    gif: new Uint8Array([4, 5]),
  }))
  const publishArtifact = vi.fn(
    async (bytes: Uint8Array, mime: string, deviceId: number | null) => {
      published.push({ mime, deviceId, bytes: bytes.byteLength })
      return `https://hub.example.com/a/${published.length}`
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

describe('produceTestMedia', () => {
  it('answers a link per kind, from ONE cut of the ring for the gif and the video', async () => {
    const w = world()
    const out = await produceTestMedia(w.deps, {
      cameraDeviceId: CAMERA,
      kinds: ['image', 'gif', 'video'],
    })
    expect(out.media).toEqual([
      { kind: 'image', status: 'produced', url: 'https://hub.example.com/a/1' },
      { kind: 'gif', status: 'produced', url: 'https://hub.example.com/a/2' },
      { kind: 'video', status: 'produced', url: 'https://hub.example.com/a/3' },
    ])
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
      {
        mime: 'image/jpeg',
        deviceId: CAMERA,
        bytes: Buffer.from('jpeg-bytes').byteLength,
      },
      { mime: 'image/gif', deviceId: CAMERA, bytes: 2 },
      { mime: 'video/mp4', deviceId: CAMERA, bytes: 3 },
    ])
  })

  it('asks the ring only for what was requested, and folds a repeated kind', async () => {
    const w = world()
    const out = await produceTestMedia(w.deps, {
      cameraDeviceId: CAMERA,
      kinds: ['gif', 'gif'],
    })
    expect(out.media).toHaveLength(1)
    expect(w.renderEventMedia).toHaveBeenCalledWith(
      expect.objectContaining({ wantGif: true, wantMp4: false }),
    )
    expect(w.getSnapshot).not.toHaveBeenCalled()
  })

  it('mints a live grant for the camera and the user it is for, and still makes the others', async () => {
    const buildLiveGrant = vi.fn(async () => ({
      ok: true as const,
      grantId: 'g1',
      url: 'https://hub.example.com/live#g1',
      expiresAt: NOW + 60_000,
    }))
    const w = world({ buildLiveGrant })
    const out = await produceTestMedia(w.deps, {
      cameraDeviceId: CAMERA,
      kinds: ['live', 'image'],
      audienceUserId: 'u1',
    })
    expect(out.media).toEqual([
      {
        kind: 'live',
        status: 'produced',
        url: 'https://hub.example.com/live#g1',
      },
      { kind: 'image', status: 'produced', url: 'https://hub.example.com/a/1' },
    ])
    expect(buildLiveGrant).toHaveBeenCalledWith(
      expect.objectContaining({ deviceId: CAMERA, userId: 'u1' }),
    )
    expect(w.logger.warn).not.toHaveBeenCalled()
  })

  it('opens the live grant for liveUserId when an admin asks (no audience)', async () => {
    const buildLiveGrant = vi.fn(async () => ({
      ok: true as const,
      grantId: 'g1',
      url: 'https://hub.example.com/live#g1',
      expiresAt: NOW + 60_000,
    }))
    const w = world({ buildLiveGrant })
    await produceTestMedia(w.deps, {
      cameraDeviceId: CAMERA,
      kinds: ['live'],
      liveUserId: 'admin1',
    })
    expect(buildLiveGrant).toHaveBeenCalledWith(expect.objectContaining({ userId: 'admin1' }))
  })

  it.each([
    ['no-public-endpoint', 'no-public-url'],
    ['not-https', 'no-public-url'],
  ] as const)('maps a grant refused %s onto %s', async (miss, reason) => {
    const buildLiveGrant = vi.fn(async () => ({
      ok: false as const,
      reason: miss,
    }))
    const w = world({ buildLiveGrant })
    const out = await produceTestMedia(w.deps, {
      cameraDeviceId: CAMERA,
      kinds: ['live'],
      audienceUserId: 'u1',
    })
    expect(out.media).toEqual([{ kind: 'live', status: 'refused', reason }])
  })

  it('refuses live no-access when nobody is named, and not-supported without a minter', async () => {
    const buildLiveGrant = vi.fn()
    const w = world({ buildLiveGrant })
    expect(
      (
        await produceTestMedia(w.deps, {
          cameraDeviceId: CAMERA,
          kinds: ['live'],
        })
      ).media,
    ).toEqual([{ kind: 'live', status: 'refused', reason: 'no-access' }])
    expect(buildLiveGrant).not.toHaveBeenCalled()
    const bare = world()
    expect(
      (
        await produceTestMedia(bare.deps, {
          cameraDeviceId: CAMERA,
          kinds: ['live'],
          audienceUserId: 'u1',
        })
      ).media,
    ).toEqual([{ kind: 'live', status: 'refused', reason: 'not-supported' }])
  })

  it('answers render-failed, with the camera tag, when the minter throws', async () => {
    const w = world({
      buildLiveGrant: async () => {
        throw new Error('boom')
      },
    })
    const out = await produceTestMedia(w.deps, {
      cameraDeviceId: CAMERA,
      kinds: ['live'],
      audienceUserId: 'u1',
    })
    expect(out.media).toEqual([{ kind: 'live', status: 'refused', reason: 'render-failed' }])
    expect(w.logger.warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ tags: { deviceId: CAMERA } }),
    )
  })

  it('warns, with the camera tag, about a refusal nobody expects', async () => {
    const w = world({ getSnapshot: async () => null })
    await produceTestMedia(w.deps, {
      cameraDeviceId: CAMERA,
      kinds: ['image'],
    })
    expect(w.logger.warn).toHaveBeenCalledWith(expect.stringContaining('test media refused'), {
      tags: { deviceId: CAMERA },
      meta: { kinds: ['image'], reason: 'no-snapshot' },
    })
    expect(w.logger.info).not.toHaveBeenCalled()
  })

  it('refuses every kind as producer-unavailable when the camera cannot be checked', async () => {
    const w = world({ deviceIdentity: undefined })
    const out = await produceTestMedia(w.deps, {
      cameraDeviceId: CAMERA,
      kinds: ['image', 'gif'],
    })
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
        produceTestMedia(w.deps, {
          cameraDeviceId: CAMERA,
          kinds: ['image'],
          audienceUserId,
        })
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
      const ask = (cameraDeviceId: number) =>
        produceTestMedia(w.deps, { cameraDeviceId, kinds: ['image'] })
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
      const ask = () => produceTestMedia(w.deps, { cameraDeviceId: CAMERA, kinds: ['image'] })
      await expect(ask()).rejects.toThrow('directory down')
      await expect(ask()).rejects.toThrow('directory down')
      expect(w.deps.inFlight.size).toBe(0)
    })
  })

  it('names the reason per kind when the camera cannot supply it', async () => {
    const noRing = world({ ringRetentionSec: () => 0 })
    expect(
      (
        await produceTestMedia(noRing.deps, {
          cameraDeviceId: CAMERA,
          kinds: ['gif', 'video'],
        })
      ).media,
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
      (
        await produceTestMedia(half.deps, {
          cameraDeviceId: CAMERA,
          kinds: ['image', 'gif', 'video'],
        })
      ).media,
    ).toEqual([
      { kind: 'image', status: 'refused', reason: 'no-snapshot' },
      { kind: 'gif', status: 'refused', reason: 'clip-empty' },
      { kind: 'video', status: 'produced', url: 'https://hub.example.com/a/1' },
    ])

    const thrown = world({
      getSnapshot: async () => {
        throw new Error('camera offline')
      },
    })
    expect(
      (
        await produceTestMedia(thrown.deps, {
          cameraDeviceId: CAMERA,
          kinds: ['image'],
        })
      ).media,
    ).toEqual([{ kind: 'image', status: 'refused', reason: 'render-failed' }])

    const lanOnly = world({ publishArtifact: async () => null })
    expect(
      (
        await produceTestMedia(lanOnly.deps, {
          cameraDeviceId: CAMERA,
          kinds: ['image'],
        })
      ).media,
    ).toEqual([{ kind: 'image', status: 'refused', reason: 'no-public-url' }])
  })

  it('refuses every kind for an unknown device or one that is not a camera', async () => {
    const w = world({
      deviceIdentity: (id) =>
        id === 7
          ? {
              deviceId: 7,
              type: DeviceType.Switch,
              name: 'Plug',
              isCamera: false,
            }
          : undefined,
    })
    expect(
      (
        await produceTestMedia(w.deps, {
          cameraDeviceId: 999,
          kinds: ['image', 'gif'],
        })
      ).media,
    ).toEqual([
      { kind: 'image', status: 'refused', reason: 'camera-not-found' },
      { kind: 'gif', status: 'refused', reason: 'camera-not-found' },
    ])
    expect((await produceTestMedia(w.deps, { cameraDeviceId: 7, kinds: ['image'] })).media).toEqual(
      [{ kind: 'image', status: 'refused', reason: 'not-a-camera' }],
    )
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
      const out = await produceTestMedia(w.deps, {
        ...ASK,
        kinds: [...ASK.kinds],
        audienceUserId: 'bob',
      })
      expect(out.media).toEqual(refusedAll())
      expect(w.getSnapshot).not.toHaveBeenCalled()
      expect(w.renderEventMedia).not.toHaveBeenCalled()
      expect(w.publishArtifact).not.toHaveBeenCalled()
      // Said once, in the test's words: never the rule fan-out's "user not notified".
      expect(w.logger.info.mock.calls).toEqual([
        [
          expect.stringContaining('test media refused'),
          {
            tags: { deviceId: CAMERA },
            meta: { kinds: ['image', 'video'], reason: 'no-access' },
          },
        ],
      ])
      expect(w.logger.warn).not.toHaveBeenCalled()
    })

    it('produces for a user the hub lets see the camera', async () => {
      const w = world()
      const out = await produceTestMedia(w.deps, {
        ...ASK,
        kinds: [...ASK.kinds],
        audienceUserId: 'bob',
      })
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
        produceTestMedia(w.deps, {
          cameraDeviceId: CAMERA,
          kinds: ['image'],
          audienceUserId,
        })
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
          await produceTestMedia(unreadableOwner.deps, {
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
          await produceTestMedia(unreadableModel.deps, {
            ...ASK,
            kinds: [...ASK.kinds],
            audienceUserId: 'bob',
          })
        ).media,
      ).toEqual(refusedAll())
      const unwired = world({ usersWhoSeeDevice: undefined })
      expect(
        (
          await produceTestMedia(unwired.deps, {
            ...ASK,
            kinds: [...ASK.kinds],
            audienceUserId: 'bob',
          })
        ).media,
      ).toEqual(refusedAll())
      expect(unwired.getSnapshot).not.toHaveBeenCalled()
    })

    it('reads no access at all when no audience is named (the admin test)', async () => {
      const w = world({ usersWhoSeeDevice: async () => [] })
      const out = await produceTestMedia(w.deps, {
        cameraDeviceId: CAMERA,
        kinds: ['image'],
      })
      expect(out.media[0]?.status).toBe('produced')
      expect(w.getDeviceAccess).not.toHaveBeenCalled()
    })
  })
})
