/**
 * A group's look image on the artifact store (planning#1259 S2.3c): the gate, the order of a write
 * (commit, config, then delete the replaced), re-crop from the kept original, a refused URL import,
 * group delete, and the boot reconcile that never destroys on one read (D49).
 *
 * Disarm: drop the `isAdmin` gate -> the non-admin case fails; derive from the derived copy instead
 * of the original -> the re-crop case fails; reconcile on the FIRST read only -> the glitch case
 * fails; skip `release` on delete -> the delete case fails.
 */
import type { ArtifactRow, CapCaller, IScopedLogger, Target } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import {
  type GroupImageArtifactPorts,
  createGroupImageService,
  groupImageOwner,
} from '../group-image.js'
import { createGroupQueue } from '../group-queue.js'
import { GroupSendLimiter } from '../group-send-limiter.js'
import { releaseImageOnDelete } from '../group-instances.js'

const logger: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => logger,
  withTags: () => logger,
}
const ADMIN: CapCaller = { userId: 'root', isAdmin: true }
const PERSON: CapCaller = { userId: 'ann', isAdmin: false }
const OWNER = groupImageOwner('grp-1')

function row(id: string, state: ArtifactRow['state'] = 'staged'): ArtifactRow {
  return {
    id,
    owner: OWNER,
    mime: 'image/png',
    sizeBytes: 10,
    sha256: 'a'.repeat(64),
    read: { kind: 'signed-in' },
    state,
    createdBy: 'root',
    createdAt: 1,
  }
}
const id = (n: string): string => `art_${n.padEnd(22, 'A')}`

function world(
  initial: Record<string, unknown> = {},
  firstReadConfig?: Record<string, unknown>,
  onRead?: (n: number, store: Map<string, ArtifactRow>) => void,
) {
  const group: { current: Target } = {
    current: {
      id: 'grp-1',
      name: 'Ops',
      kind: 'group',
      addonId: 'core-notifier',
      enabled: true,
      config: initial,
    },
  }
  let reads = 0
  let gone = false
  const writes = createGroupQueue()
  const store = new Map<string, ArtifactRow>()
  let n = 0
  const calls: string[] = []
  const importUrl = vi.fn<GroupImageArtifactPorts['importUrl']>(async () => ({
    ok: true as const,
    artifact: row(id('imp')),
  }))
  const artifacts: { -readonly [K in keyof GroupImageArtifactPorts]: GroupImageArtifactPorts[K] } =
    {
      openUpload: vi.fn(async () => ({
        ok: true as const,
        ticket: 'tk',
        path: 'upload/tk',
        expiresAt: 9,
      })),
      importUrl,
      describe: async ({ id: key }) => store.get(key) ?? null,
      derive: vi.fn(async ({ sourceId }) => {
        calls.push(`derive:${sourceId}`)
        const r = row(id(`d${++n}`))
        store.set(r.id, r)
        return { ok: true as const, artifact: r }
      }),
      setOwned: vi.fn(async ({ ids }) => {
        calls.push(`owned:${ids.length}`)
        let deleted = 0
        for (const [key, value] of store) {
          if (ids.includes(key)) store.set(key, { ...value, state: 'committed' })
          else {
            store.delete(key)
            deleted += 1
          }
        }
        return { committed: [...ids], deleted, skipped: [] }
      }),
      listOwned: async () => [...store.values()],
    }
  const upsert = vi.fn(async (target: Target) => {
    calls.push('config')
    group.current = target
  })
  const service = createGroupImageService({
    groups: {
      getById: async (key) => {
        if (key !== 'grp-1' || gone) return null
        reads += 1
        onRead?.(reads, store)
        return reads === 1 && firstReadConfig !== undefined
          ? { ...group.current, config: firstReadConfig }
          : group.current
      },
      upsert,
    },
    artifacts,
    writes,
    logger,
  })
  return {
    service,
    group,
    store,
    artifacts,
    importUrl,
    calls,
    upsert,
    writes,
    gone: () => {
      gone = true
    },
  }
}

const CROP = { x: 0.1, y: 0.1, size: 0.5 }

describe('a person importing image URLs', () => {
  it('is throttled per person, typed rate-limited, and the fetch is not made past the burst', async () => {
    const group: Target = {
      id: 'grp-1',
      name: 'Ops',
      kind: 'group',
      addonId: 'core-notifier',
      enabled: true,
      config: { ownerUserId: 'ann', personal: true },
    }
    const importUrl = vi.fn(async () => ({
      ok: false as const,
      reason: 'url-unreachable' as const,
    }))
    const service = createGroupImageService({
      groups: { getById: async () => group, upsert: async () => undefined },
      artifacts: {
        openUpload: async () => ({ ok: false as const, reason: 'user-required' as const }),
        importUrl,
        describe: async () => null,
        derive: async () => ({ ok: false as const, reason: 'not-an-image' as const }),
        setOwned: async () => ({ committed: [], deleted: 0, skipped: [] }),
        listOwned: async () => [],
      },
      writes: createGroupQueue(),
      importLimiter: new GroupSendLimiter({ burst: 2, refillMs: 60_000 }),
      now: () => 0,
      logger,
    })
    await service.importUrl('grp-1', 'https://example.com/a.png', PERSON)
    await service.importUrl('grp-1', 'https://example.com/a.png', PERSON)
    await expect(
      service.importUrl('grp-1', 'https://example.com/a.png', PERSON),
    ).rejects.toMatchObject({
      message: expect.stringContaining('Too many'),
    })
    expect(importUrl).toHaveBeenCalledTimes(2)
  })
})

describe('group image service', () => {
  it('refuses a non-administrator on every method, touching nothing', async () => {
    const w = world()
    await expect(w.service.requestUpload('grp-1', PERSON)).rejects.toMatchObject({
      i18nCode: 'notification-group.not-allowed',
    })
    await expect(w.service.setImage('grp-1', id('o'), CROP, PERSON)).rejects.toMatchObject({
      i18nCode: 'notification-group.not-allowed',
    })
    await expect(w.service.clear('grp-1', PERSON)).rejects.toMatchObject({
      i18nCode: 'notification-group.not-allowed',
    })
    expect(w.artifacts.openUpload).not.toHaveBeenCalled()
    expect(w.upsert).not.toHaveBeenCalled()
  })

  it('refuses an unknown group by name', async () => {
    await expect(world().service.requestUpload('nope', ADMIN)).rejects.toMatchObject({
      i18nCode: 'notification-group.not-found',
    })
  })

  it('opens the upload for the caller under the group owner record, readable signed-in', async () => {
    const w = world()
    const out = await w.service.requestUpload('grp-1', ADMIN)
    expect(out).toMatchObject({ ok: true, ticket: 'tk' })
    expect(w.artifacts.openUpload).toHaveBeenCalledWith({
      owner: OWNER,
      read: { kind: 'signed-in' },
      userId: 'root',
    })
  })

  it('setImage derives, commits beside the old, writes the config, then deletes the replaced', async () => {
    const w = world()
    const original = row(id('orig'))
    w.store.set(original.id, original)
    const out = await w.service.setImage('grp-1', original.id, CROP, ADMIN)
    expect(out.ok).toBe(true)
    expect(w.calls).toEqual([`derive:${original.id}`, 'owned:2', 'config', 'owned:2'])
    expect(w.group.current.config['image']).toMatchObject({
      original: { artifactId: original.id, crop: CROP },
    })
    expect(JSON.stringify(w.group.current.config)).not.toContain('http')
  })

  it('a re-crop cuts from the kept ORIGINAL, keeps it, and drops the old square', async () => {
    const w = world()
    const original = row(id('orig'))
    w.store.set(original.id, original)
    await w.service.setImage('grp-1', original.id, CROP, ADMIN)
    const first = w.group.current.config['image'] as { artifactId: string }
    const out = await w.service.setCrop('grp-1', { x: 0, y: 0, size: 1 }, ADMIN)
    expect(out.ok).toBe(true)
    expect(w.calls.filter((c) => c.startsWith('derive'))).toEqual([
      `derive:${original.id}`,
      `derive:${original.id}`,
    ])
    expect(w.store.has(original.id)).toBe(true)
    expect(w.store.has(first.artifactId)).toBe(false)
    expect(w.store.size).toBe(2)
  })

  it('refuses a re-crop with no image, and an original of another group', async () => {
    const w = world()
    expect(await w.service.setCrop('grp-1', CROP, ADMIN)).toEqual({ ok: false, reason: 'no-image' })
    w.store.set(id('x'), { ...row(id('x')), owner: groupImageOwner('other') })
    expect(await w.service.setImage('grp-1', id('x'), CROP, ADMIN)).toEqual({
      ok: false,
      reason: 'not-this-groups',
    })
  })

  it('a URL import that fails is a typed refusal, and writes nothing to the config', async () => {
    const w = world()
    w.importUrl.mockResolvedValueOnce({ ok: false, reason: 'url-unreachable' })
    expect(await w.service.importUrl('grp-1', 'https://example.com/logo.png', ADMIN)).toEqual({
      ok: false,
      reason: 'url-unreachable',
    })
    expect(w.upsert).not.toHaveBeenCalled()
  })

  it('a group whose stored image is the legacy {hash,mime} shape: setImage replaces it, clear drops it', async () => {
    const legacy = { hash: '0123456789ab', mime: 'image/png' }
    const w = world({ image: legacy, glyph: 'camera' })
    const original = row(id('orig'))
    w.store.set(original.id, original)
    const set = await w.service.setImage('grp-1', original.id, CROP, ADMIN)
    expect(set.ok).toBe(true)
    expect(w.group.current.config['image']).toMatchObject({
      original: { artifactId: original.id },
    })
    expect(w.group.current.config['glyph']).toBe('camera')

    const legacyOnly = world({ image: legacy })
    const cleared = await legacyOnly.service.clear('grp-1', ADMIN)
    expect(cleared.ok).toBe(true)
    expect(legacyOnly.group.current.config['image']).toBeUndefined()
  })

  it('clear removes the config image and empties the owner record', async () => {
    const w = world()
    const original = row(id('orig'))
    w.store.set(original.id, original)
    await w.service.setImage('grp-1', original.id, CROP, ADMIN)
    await w.service.clear('grp-1', ADMIN)
    expect(w.group.current.config['image']).toBeUndefined()
    expect(w.store.size).toBe(0)
  })

  it('deleting the group empties listOwned', async () => {
    const w = world()
    w.store.set(id('a'), row(id('a'), 'committed'))
    const provider = releaseImageOnDelete(
      { deleteInstance: async () => ({ ok: true as const }) } as never,
      (groupId) => w.service.release(groupId),
    )
    await provider.deleteInstance({ id: 'grp-1' } as never)
    expect(w.store.size).toBe(0)
  })
})

describe('one group, one mutation at a time', () => {
  it('a second crop starts only after the first finished, so setOwned never interleaves', async () => {
    const w = world()
    const original = row(id('orig'))
    w.store.set(original.id, original)
    const first = w.service.setImage('grp-1', original.id, CROP, ADMIN)
    const second = w.service.setImage('grp-1', original.id, { x: 0, y: 0, size: 1 }, ADMIN)
    await Promise.all([first, second])
    // derive, commit, config, delete for the first, then the same four for the second
    expect(w.calls.filter((c) => c === 'config')).toHaveLength(2)
    expect(w.calls.slice(0, 4).map((c) => c.split(':')[0])).toEqual([
      'derive',
      'owned',
      'config',
      'owned',
    ])
  })
})

describe('boot reconcile', () => {
  const image = (d: string, o: string) => ({
    artifactId: d,
    original: { artifactId: o, crop: CROP },
  })

  it('removes a committed artifact the config does not reference, keeping the referenced ones', async () => {
    const d = id('d'),
      o = id('o'),
      stray = id('s')
    const w = world({ image: image(d, o) })
    for (const key of [d, o, stray]) w.store.set(key, row(key, 'committed'))
    await w.service.reconcile(['grp-1'])
    expect([...w.store.keys()].sort()).toEqual([d, o].sort())
  })

  it('a first read that shows no image deletes nothing when the second shows it', async () => {
    const d = id('d'),
      o = id('o')
    const w = world({ image: image(d, o) }, {})
    for (const key of [d, o]) w.store.set(key, row(key, 'committed'))
    await w.service.reconcile(['grp-1'])
    expect(w.store.size).toBe(2)
    expect(w.artifacts.setOwned).not.toHaveBeenCalled()
  })

  it('keeps a staged upload when a stray committed row is removed', async () => {
    const d = id('d'),
      o = id('o'),
      stray = id('s'),
      upload = id('u')
    const w = world({ image: image(d, o) })
    for (const key of [d, o, stray]) w.store.set(key, row(key, 'committed'))
    w.store.set(upload, row(upload, 'staged'))
    await w.service.reconcile(['grp-1'])
    expect([...w.store.keys()].sort()).toEqual([d, o, upload].sort())
  })

  it('keeps a row committed between the first look and the delete', async () => {
    const d = id('d'),
      o = id('o'),
      stray = id('s'),
      late = id('l')
    // The second read of the group is the last step before the delete: a crop lands right there.
    const w = world({ image: image(d, o) }, undefined, (n, store) => {
      if (n === 2) store.set(late, row(late, 'committed'))
    })
    for (const key of [d, o, stray]) w.store.set(key, row(key, 'committed'))
    await w.service.reconcile(['grp-1'])
    expect(w.store.has(late)).toBe(true)
    expect(w.store.has(stray)).toBe(false)
  })

  it('refuses the current derived square as the original to cut from', async () => {
    const w = world()
    const original = row(id('orig'))
    w.store.set(original.id, original)
    await w.service.setImage('grp-1', original.id, CROP, ADMIN)
    const current = w.group.current.config['image'] as { artifactId: string }
    expect(await w.service.setImage('grp-1', current.artifactId, CROP, ADMIN)).toEqual({
      ok: false,
      reason: 'derived-not-original',
    })
  })

  it('leaves a staged upload alone', async () => {
    const w = world({})
    w.store.set(id('u'), row(id('u'), 'staged'))
    await w.service.reconcile(['grp-1'])
    expect(w.artifacts.setOwned).not.toHaveBeenCalled()
  })
})

describe('a write of the group while its picture is being cut', () => {
  const ANNS = { ownerUserId: 'ann', personal: true, members: [{ targetId: 'a' }] }
  const IMAGE = {
    artifactId: id('sq'),
    original: { artifactId: id('o'), crop: { x: 0, y: 0, size: 1 } },
  }

  /** `during` runs while the square is cut: after the group was read, before it is written. */
  async function crossing(
    during: (w: ReturnType<typeof world>) => void,
    caller: CapCaller = PERSON,
  ) {
    const w = world({ ...ANNS, image: IMAGE })
    w.store.set(id('o'), row(id('o'), 'committed'))
    w.store.set(id('sq'), row(id('sq'), 'committed'))
    const cut = w.artifacts.derive
    w.artifacts.derive = async (input) => {
      const out = await cut(input)
      during(w)
      return out
    }
    const answer = await w.service.setCrop('grp-1', CROP, caller).then(
      (value) => value,
      (err: unknown) => err,
    )
    return { w, answer }
  }
  const patch =
    (over: Partial<Target>) =>
    (w: ReturnType<typeof world>): void => {
      w.group.current = { ...w.group.current, ...over }
    }

  it('keeps the change: only the picture is written', async () => {
    const config = { ...ANNS, glyph: 'car', members: [{ targetId: 'b' }], image: IMAGE }
    const { w, answer } = await crossing(patch({ name: 'Renamed', enabled: false, config }))
    expect(answer).toMatchObject({ ok: true })
    expect(w.group.current).toMatchObject({
      name: 'Renamed',
      enabled: false,
      config: { glyph: 'car', members: [{ targetId: 'b' }], image: { original: { crop: CROP } } },
    })
  })

  it('does not take back a hand-over, and leaves the new owner the picture as it was', async () => {
    const config = { ...ANNS, ownerUserId: 'bob', image: IMAGE }
    const { w, answer } = await crossing(patch({ config }))
    expect(answer).toMatchObject({ i18nCode: 'notification-group.not-allowed' })
    expect(w.group.current.config).toEqual(config)
    expect([...w.store.keys()].sort()).toEqual([id('o'), id('sq')].sort())
  })

  it('does not bring a deleted group back, nor leave its pictures', async () => {
    const { w, answer } = await crossing((now) => now.gone())
    expect(answer).toMatchObject({ i18nCode: 'notification-group.not-allowed' })
    expect(w.upsert).not.toHaveBeenCalled()
    expect(w.store.size).toBe(0)
  })

  it('waits for the write under way before it reads the group again', async () => {
    const w = world({ ...ANNS, image: IMAGE })
    w.store.set(id('o'), row(id('o'), 'committed'))
    let finish: () => void = () => undefined
    const writing = w.writes('grp-1', async () => {
      await new Promise<void>((resolve) => {
        finish = resolve
      })
      w.group.current = { ...w.group.current, name: 'Renamed' }
    })
    const cut = w.service.setCrop('grp-1', CROP, PERSON)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(w.upsert).not.toHaveBeenCalled()
    finish()
    await Promise.all([writing, cut])
    expect(w.group.current.name).toBe('Renamed')
  })
})
