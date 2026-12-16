import { Readable } from 'node:stream'
import type { ArtifactOwner, CapCaller } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { createArtifactsProvider } from '../artifact-provider.js'
import { actorOf } from '../artifact-service.js'
import { ArtifactUploadTickets } from '../artifact-tickets.js'
import type { OpenUrl } from '../artifact-url-import.js'
import { imageOf, makeWorld, recordingLogger } from './support.js'

const owner: ArtifactOwner = { addonId: 'core-notifier', kind: 'notify-group', recordId: 'g1' }
const ann: CapCaller = { userId: 'ann', isAdmin: false }
const bob: CapCaller = { userId: 'bob', isAdmin: false }
const admin: CapCaller = { userId: 'root', isAdmin: true }

async function setup() {
  const world = await makeWorld()
  const png = await imageOf('png')
  const open: OpenUrl = async () => ({
    status: 200,
    location: null,
    contentType: 'image/png',
    body: Readable.from([png]),
  })
  const provider = createArtifactsProvider({
    service: world.service,
    tickets: new ArtifactUploadTickets(() => world.clock),
    logger: recordingLogger([]),
    peerBytes: undefined,
    url: { open, resolve: async () => ['93.184.216.34'] },
  })
  const imported = await provider.importUrl({
    owner,
    read: { kind: 'signed-in' },
    url: 'https://images.example.com/a.png',
    caller: ann,
  })
  if (!imported.ok) throw new Error(`fixture not stored: ${imported.reason}`)
  return { world, provider, id: imported.artifact.id, row: imported.artifact }
}

describe('who may change an artifact: its creator or an administrator', () => {
  it('records the creator from the caller, never from a field the caller supplies', async () => {
    const { row } = await setup()
    expect(row.createdBy).toBe('ann')
  })

  it('does not let another non-admin delete it through setOwned, and lets its creator and an admin', async () => {
    const { world, provider, id } = await setup()
    const byBob = await provider.setOwned({ owner, ids: [], caller: bob })
    expect(byBob.deleted).toBe(0)
    expect(await world.service.describe(id)).not.toBeNull()
    expect((await provider.setOwned({ owner, ids: [id], caller: bob })).skipped).toEqual([id])
    expect((await world.service.describe(id))?.state).toBe('staged')

    const byAnn = await provider.setOwned({ owner, ids: [id], caller: ann })
    expect(byAnn.committed).toEqual([id])
    const byAdmin = await provider.setOwned({ owner, ids: [], caller: admin })
    expect(byAdmin.deleted).toBe(1)
    expect(await world.service.describe(id)).toBeNull()
  })

  it('serves an addon call that carries no caller as the system administrator', async () => {
    const { world, id } = await setup()
    // An addon's own call holds no session: the router leaves the caller off at runtime.
    expect(actorOf(undefined)).toEqual({ userId: 'system', isAdmin: true })
    const result = await world.service.setOwned(owner, [], actorOf(undefined))
    expect(result.deleted).toBe(1)
    expect(await world.service.describe(id)).toBeNull()
  })

  it('refuses a device credential, which only reads', () => {
    expect(() => actorOf({ ...ann, deviceBinding: 3 })).toThrow(/reads artifacts/)
  })

  it('does not let another non-admin derive from it', async () => {
    const { provider, id } = await setup()
    const transform = { kind: 'square-png' as const, x: 0, y: 0, size: 0.5 }
    const refused = await provider.derive({ sourceId: id, transform, caller: bob })
    expect(refused).toEqual({ ok: false, reason: 'not-yours' })
    const own = await provider.derive({ sourceId: id, transform, caller: ann })
    expect(own.ok).toBe(true)
    if (own.ok) expect(own.artifact.createdBy).toBe('ann')
  })

  it('binds an upload ticket to the caller, ignoring a user id a non-admin supplies', async () => {
    const world = await makeWorld()
    const tickets = new ArtifactUploadTickets(() => world.clock)
    const provider = createArtifactsProvider({
      service: world.service,
      tickets,
      logger: recordingLogger([]),
      peerBytes: undefined,
    })
    const opened = await provider.openUpload({
      owner,
      read: { kind: 'signed-in' },
      userId: 'ann',
      caller: bob,
    })
    if (!opened.ok) throw new Error('ticket refused')
    expect(tickets.take(opened.ticket)?.userId).toBe('bob')
  })

  it('lets a non-admin attach only to a record that holds nothing of anyone else', async () => {
    const { world, provider, id } = await setup()
    const url = 'https://images.example.com/b.png'
    const read = { kind: 'signed-in' as const }
    // Ann's record holds Ann's artifact: Bob is refused by every way in.
    expect(await provider.importUrl({ owner, read, url, caller: bob })).toEqual({
      ok: false,
      reason: 'not-yours',
    })
    expect(await provider.openUpload({ owner, read, caller: bob })).toEqual({
      ok: false,
      reason: 'not-yours',
    })
    expect((await world.service.listOwned(owner)).map((row) => row.id)).toEqual([id])
    // Ann may add to her own record, Bob to an empty one, an administrator anywhere.
    expect((await provider.importUrl({ owner, read, url, caller: ann })).ok).toBe(true)
    const empty: ArtifactOwner = { ...owner, recordId: 'g2' }
    expect((await provider.importUrl({ owner: empty, read, url, caller: bob })).ok).toBe(true)
    expect((await provider.importUrl({ owner, read, url, caller: admin })).ok).toBe(true)
    expect((await provider.openUpload({ owner, read, caller: admin, userId: 'ann' })).ok).toBe(true)
  })

  it('ignores a createdBy the caller forges in the input', async () => {
    const { provider } = await setup()
    const empty: ArtifactOwner = { ...owner, recordId: 'g3' }
    const forged = {
      owner: empty,
      read: { kind: 'signed-in' as const },
      url: 'https://images.example.com/c.png',
      caller: bob,
      createdBy: 'ann',
    }
    const stored = await provider.importUrl(forged)
    expect(stored.ok && stored.artifact.createdBy).toBe('bob')
  })
})
