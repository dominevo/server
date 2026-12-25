/**
 * planning#1607: a push another part of the hub makes (a post into a notifier group) has its blocks
 * drawn, frozen and served like a raise's, under the references that push was already given.
 *
 * Disarm, one per gate:
 *  - register the delivery without its given `ref` -> "is served to each owner" fails (404);
 *  - drop the stamp check -> "only from the core notifier" fails;
 *  - take a reference the index holds -> "never takes over" fails.
 */
import { mintDeliveryRef, NOTIFIER_GROUP_ADDON_ID } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { createContentHandler } from '../content-plane.js'
import {
  type AskWorld,
  callPlane,
  closeAskServers,
  makeAskWorld,
  stamped,
} from './support/ask-world.js'

afterEach(closeAskServers)

const BLOCKS = [
  { kind: 'list', sections: [{ title: 'Jobs', rows: [{ title: 'Nightly copy', value: 'done' }] }] },
]

function open(world: AskWorld, ref: string, userId: string) {
  const handler = createContentHandler({
    index: world.index,
    content: () => ({
      get: (id) => world.store.getContent(id),
      read: (row) => world.store.readContent(row),
    }),
    mayAccess: async () => true,
    logger: makeSilentLogger(),
  })
  return callPlane(handler, `/${ref}`, userId)
}

function keep(world: AskWorld, input: Record<string, unknown>, addon = NOTIFIER_GROUP_ADDON_ID) {
  return world.provider.keepContent(stamped(Object(input), addon))
}

describe('the content of a push made elsewhere on the hub (planning#1607)', () => {
  it('is served to each owner under the reference that owner was given, and to no one else', async () => {
    const world = makeAskWorld()
    const ann = mintDeliveryRef()
    const bob = mintDeliveryRef()
    const kept = await keep(world, {
      deliveryId: 'post-1',
      blocks: BLOCKS,
      refs: [
        { ref: ann, ownerUserId: 'ann' },
        { ref: bob, ownerUserId: 'bob' },
      ],
    })
    expect(kept).toEqual({ ok: true })
    const mine = await open(world, ann, 'ann')
    expect(mine.status).toBe(200)
    expect(mine.text).toContain('Nightly copy')
    expect((await open(world, bob, 'bob')).text).toBe(mine.text)
    expect((await open(world, ann, 'bob')).status).toBe(404)
  })

  it('is refused by name when the blocks do not hold, and no reference opens', async () => {
    const world = makeAskWorld()
    const ref = mintDeliveryRef()
    const kept = await keep(world, {
      deliveryId: 'post-1',
      blocks: [{ kind: 'hologram' }],
      refs: [{ ref, ownerUserId: 'ann' }],
    })
    expect(kept).toMatchObject({ ok: false, reason: 'unknown-block' })
    expect((await open(world, ref, 'ann')).status).toBe(404)
  })

  it('is taken only from the core notifier', async () => {
    const world = makeAskWorld()
    const ref = mintDeliveryRef()
    const input = { deliveryId: 'post-1', blocks: BLOCKS, refs: [{ ref, ownerUserId: 'ann' }] }
    expect(await keep(world, input, 'another-addon')).toMatchObject({
      ok: false,
      reason: 'not-allowed',
    })
    expect((await open(world, ref, 'ann')).status).toBe(404)
  })

  it('never takes over a reference that already names another delivery', async () => {
    const world = makeAskWorld()
    const ref = mintDeliveryRef()
    await keep(world, {
      deliveryId: 'post-1',
      blocks: BLOCKS,
      refs: [{ ref, ownerUserId: 'ann' }],
    })
    const second = await keep(world, {
      deliveryId: 'post-2',
      blocks: BLOCKS,
      refs: [{ ref, ownerUserId: 'bob' }],
    })
    expect(second).toMatchObject({ ok: false, reason: 'not-kept' })
    expect((await open(world, ref, 'bob')).status).toBe(404)
    expect((await open(world, ref, 'ann')).status).toBe(200)
  })
})
