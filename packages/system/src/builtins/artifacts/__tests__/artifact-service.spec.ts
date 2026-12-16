import { createHash } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { ARTIFACT_MAX_PER_OWNER, ARTIFACT_STAGED_TTL_MS, type ArtifactOwner } from '@dominevo/types'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { normalizeImage } from '../artifact-image.js'
import { SYSTEM_ACTOR } from '../artifact-service.js'
import { imageOf, makeWorld, type World } from './support.js'

const owner: ArtifactOwner = { addonId: 'core-notifier', kind: 'notify-group', recordId: 'g1' }
const other: ArtifactOwner = { addonId: 'core-notifier', kind: 'notify-group', recordId: 'g2' }

async function put(world: World, who: ArtifactOwner, width = 64, height = 64): Promise<string> {
  const decoded = await normalizeImage(await imageOf('png', width, height))
  if (!decoded.ok) throw new Error('fixture image refused')
  const stored = await world.service.store({
    owner: who,
    read: { kind: 'signed-in' },
    actor: { userId: 'u1', isAdmin: false },
    image: decoded.image,
  })
  if (!stored.ok) throw new Error(`fixture not stored: ${stored.reason}`)
  return stored.artifact.id
}

describe('setOwned', () => {
  it('commits the listed ids and deletes every other artifact of that owner record, never another owner’s', async () => {
    const world = await makeWorld()
    const keep = await put(world, owner)
    const drop = await put(world, owner)
    const foreign = await put(world, other)

    const result = await world.service.setOwned(owner, [keep, foreign], SYSTEM_ACTOR)

    expect(result.committed).toEqual([keep])
    // An id of another record is skipped, not adopted and not deleted.
    expect(result.skipped).toEqual([foreign])
    expect(result.deleted).toBe(1)
    expect((await world.service.describe(keep))?.state).toBe('committed')
    expect(await world.service.describe(drop)).toBeNull()
    expect(await world.files.get(drop)).toBeNull()
    expect(await world.service.describe(foreign)).not.toBeNull()
    expect(await world.files.get(foreign)).not.toBeNull()
    expect((await world.service.describe(foreign))?.state).toBe('staged')
  })

  it('with no ids deletes everything the owner holds, and is idempotent', async () => {
    const world = await makeWorld()
    const a = await put(world, owner)
    const keptElsewhere = await put(world, other)
    expect((await world.service.setOwned(owner, [], SYSTEM_ACTOR)).deleted).toBe(1)
    expect((await world.service.setOwned(owner, [], SYSTEM_ACTOR)).deleted).toBe(0)
    expect(await world.service.describe(a)).toBeNull()
    expect(await world.service.describe(keptElsewhere)).not.toBeNull()
  })
})

describe('the staged window', () => {
  it('sweeps a staged artifact after its hour and keeps a committed one', async () => {
    const world = await makeWorld()
    const staged = await put(world, owner)
    const committed = await put(world, other)
    await world.service.setOwned(other, [committed], SYSTEM_ACTOR)

    world.clock += ARTIFACT_STAGED_TTL_MS - 1
    expect(await world.service.sweepStaged()).toBe(0)
    expect(await world.service.describe(staged)).not.toBeNull()

    world.clock += 2
    expect(await world.service.sweepStaged()).toBe(1)
    expect(await world.service.describe(staged)).toBeNull()
    expect(await world.files.get(staged)).toBeNull()
    expect(await world.service.describe(committed)).not.toBeNull()
    expect(await world.files.get(committed)).not.toBeNull()
  })
})

describe('the per-owner bound', () => {
  it('refuses the ninth artifact of one owner record', async () => {
    const world = await makeWorld()
    for (let i = 0; i < ARTIFACT_MAX_PER_OWNER; i += 1) await put(world, owner)
    const decoded = await normalizeImage(await imageOf('png'))
    if (!decoded.ok) throw new Error('fixture')
    const ninth = await world.service.store({
      owner,
      read: { kind: 'signed-in' },
      actor: { userId: 'u1', isAdmin: false },
      image: decoded.image,
    })
    expect(ninth).toEqual({ ok: false, reason: 'too-many-for-owner' })
    // Another record is not affected.
    await put(world, other)
  })
})

describe('derive', () => {
  it('cuts a NEW artifact from a new crop and leaves the source bytes as they were', async () => {
    const world = await makeWorld()
    const sourceId = await put(world, owner, 200, 120)
    const before = await world.files.get(sourceId)

    const derived = await world.service.derive({
      sourceId,
      actor: SYSTEM_ACTOR,
      transform: { kind: 'square-png', x: 0.1, y: 0, size: 0.5 },
    })
    expect(derived.ok).toBe(true)
    if (!derived.ok) return
    expect(derived.artifact.id).not.toBe(sourceId)
    expect(derived.artifact).toMatchObject({
      mime: 'image/png',
      width: 256,
      height: 256,
      state: 'staged',
    })
    expect(derived.artifact.owner).toEqual(owner)
    expect(await world.files.get(sourceId)).toEqual(before)
    expect((await world.service.describe(sourceId))?.sha256).toBe(
      createHash('sha256')
        .update(before ?? Buffer.alloc(0))
        .digest('hex'),
    )
    // A second crop of the same source is a second id.
    const again = await world.service.derive({
      sourceId,
      actor: SYSTEM_ACTOR,
      transform: { kind: 'square-png', x: 0.5, y: 0.2, size: 0.5 },
    })
    expect(again.ok && again.artifact.id).not.toBe(derived.artifact.id)
  })

  it('refuses an unknown source and a result over its byte bound', async () => {
    const world = await makeWorld()
    const sourceId = await put(world, owner, 200, 200)
    expect(
      await world.service.derive({
        sourceId: 'art_AAAAAAAAAAAAAAAAAAAAAA',
        actor: SYSTEM_ACTOR,
        transform: { kind: 'square-png', x: 0, y: 0, size: 1 },
      }),
    ).toEqual({ ok: false, reason: 'unknown-source' })
    const tooBig = await world.service.derive({
      sourceId,
      actor: SYSTEM_ACTOR,
      transform: { kind: 'square-png', x: 0, y: 0, size: 1, maxBytes: 10 },
    })
    expect(tooBig).toMatchObject({ ok: false, reason: 'result-too-large' })
  })
})

describe('the ids that reach the filesystem', () => {
  it('never joins an id with a path separator to a path', async () => {
    const world = await makeWorld()
    await put(world, owner)
    for (const id of [
      '../secret',
      '..%2fsecret',
      'art_/../../etc/passwd',
      'a/b',
      '',
      'art_short',
    ]) {
      expect(await world.files.get(id)).toBeNull()
      expect(await world.service.describe(id)).toBeNull()
      await expect(world.files.put(id, Buffer.from('x'))).rejects.toThrow(/not an artifact id/)
      await world.files.remove(id)
    }
    // Only the one stored body sits under the store's directory, and nothing was written beside it.
    expect(await readdir(join(world.dir, 'bytes'))).toHaveLength(1)
    expect(await readdir(world.dir)).toEqual(['bytes'])
  })
})

describe('what an image is', () => {
  it('keeps PNG, JPEG and WebP, strips metadata and refuses the rest', async () => {
    const withExif = await sharp(await imageOf('jpeg'))
      .withMetadata({ exif: { IFD0: { Copyright: 'someone' } } })
      .jpeg()
      .toBuffer()
    expect((await sharp(withExif).metadata()).exif).toBeDefined()
    const cleaned = await normalizeImage(withExif)
    expect(cleaned.ok).toBe(true)
    if (cleaned.ok) expect((await sharp(cleaned.image.bytes).metadata()).exif).toBeUndefined()

    for (const format of ['png', 'jpeg', 'webp'] as const) {
      expect((await normalizeImage(await imageOf(format))).ok).toBe(true)
    }
    const gif = await sharp(await imageOf('png'))
      .gif()
      .toBuffer()
    expect(await normalizeImage(gif)).toMatchObject({ ok: false, reason: 'unsupported-format' })
    expect(
      await normalizeImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')),
    ).toMatchObject({
      ok: false,
      reason: 'not-an-image',
    })
    expect(await normalizeImage(Buffer.alloc(0))).toEqual({ ok: false, reason: 'empty' })
    expect(await normalizeImage(Buffer.alloc(5 * 1024 * 1024 + 1))).toEqual({
      ok: false,
      reason: 'too-large',
    })
  })
})
