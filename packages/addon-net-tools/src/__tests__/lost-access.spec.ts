/** A write that leaves the old owner or the old group without the file is accepted, and told: on every path. */
import { afterEach, describe, expect, it } from 'vitest'
import { sha256Of } from '../shared/editable-text.js'
import { parseUploadAnswer } from '../shared/upload-answer.js'
import { type EditWorld, type EditWorldOptions, editWorld } from './edit-world.js'
import { silentLogger } from './hub-fixture.js'
import { HOSTS, settled, startedId } from './transfer-driver.js'
import { transferWorld, type World } from './transfer-world.js'

const SITE = '/share/site.conf'
const OLD = 'port = 80\n'
const NEW = 'port = 8080\n'
const PERSON = { uid: 1000, gid: 1000 }
const GROUPS_FILE = { mode: 0o640, uid: 1000, gid: 44 }
const OWNERS_FILE = { mode: 0o660, uid: 33, gid: 1000 }
const STRANGERS_FILE = { mode: 0o640, uid: 33, gid: 44 }

type Owned = { readonly mode: number; readonly uid: number; readonly gid: number }

describe.each(['hub', 'node-02'] as const)('a machine reached from %s', (from) => {
  let world: EditWorld | null = null
  afterEach(async () => {
    await world?.close()
    world = null
  })
  const start = async (old: Owned, options: EditWorldOptions = {}): Promise<EditWorld> => {
    world = await editWorld({
      from,
      account: PERSON,
      files: [{ path: SITE, bytes: Buffer.from(OLD), ...old }],
      ...options,
    })
    return world
  }
  const upload = async (w: EditWorld, path = 'site.conf') => {
    const response = await fetch(w.urlOf('upload', 'sftp', path, { replace: '1' }), {
      method: 'PUT',
      body: NEW,
    })
    return { status: response.status, body: await response.json() }
  }
  const save = async (w: EditWorld) => {
    const query = { mode: 'replace', expect: sha256Of(Buffer.from(OLD)) }
    const response = await w.save('sftp', 'site.conf', query, NEW)
    return { status: response.status, body: await response.json() }
  }
  const warnings = (w: EditWorld) =>
    w.lines.filter(({ msg }) => msg.includes('away from someone who could read it'))

  it.each([
    ['group', GROUPS_FILE],
    ['owner', OWNERS_FILE],
  ])('an upload that takes the file from the old %s says so and warns', async (who, old) => {
    const w = await start(old)
    expect(await upload(w)).toEqual({
      status: 201,
      body: { kind: 'written', bytes: NEW.length, lostAccess: who },
    })
    expect(warnings(w)).toEqual([
      {
        msg: expect.any(String),
        context: {
          tags: expect.objectContaining({ hostId: w.host.id }),
          meta: { lostAccess: who },
        },
      },
    ])
  })

  it('an upload nobody loses by says nothing', async () => {
    const w = await start({ ...GROUPS_FILE, mode: 0o644 })
    const written = { status: 201, body: { kind: 'written', bytes: NEW.length } }
    expect(await upload(w)).toEqual(written)
    expect(await upload(w, 'fresh.conf')).toEqual(written)
    expect(warnings(w)).toEqual([])
  })

  it.each([
    ['group', GROUPS_FILE],
    ['owner', OWNERS_FILE],
    ['owner-and-group', STRANGERS_FILE],
  ])('a save that takes the file from the old %s says so and warns', async (who, old) => {
    const w = await start(old)
    expect(await save(w)).toMatchObject({ status: 200, body: { kind: 'saved', lostAccess: who } })
    expect(warnings(w)).toHaveLength(1)
    expect(warnings(w)[0]?.context).toEqual({
      tags: expect.objectContaining({ hostId: w.host.id }),
      meta: { lostAccess: who },
    })
  })

  it('a save nobody loses by says nothing', async () => {
    const w = await start({ ...PERSON, mode: 0o640 })
    const { body } = await save(w)
    expect(body).toMatchObject({ kind: 'saved', ownerKept: true })
    expect(body).not.toHaveProperty('lostAccess')
    expect(warnings(w)).toEqual([])
  })

  it('a refused upload names its cause by a code, and no place on the machine', async () => {
    const strange = await start(STRANGERS_FILE)
    expect(await upload(strange)).toEqual({
      status: 403,
      body: { reason: 'denied', cause: 'owner-not-kept' },
    })
    await strange.close()
    const fixed = await start({ ...PERSON, mode: 0o644 }, { refuseChmod: true })
    expect(await upload(fixed)).toEqual({
      status: 502,
      body: { reason: 'failed', cause: 'mode-not-kept' },
    })
    expect(fixed.ssh.bytesAt(SITE)?.toString()).toBe(OLD)
  })
})

describe('a copy between machines', () => {
  let world: World | null = null
  afterEach(async () => {
    await world?.close()
    world = null
  })

  it.each([
    'hub-b',
    'ag-a',
  ])('that takes the file from its old group says so on the item and warns: to %s', async (to) => {
    const warned: { message: string; context: unknown }[] = []
    world = await transferWorld(HOSTS, {
      logger: {
        ...silentLogger(),
        warn: (message, context) => void warned.push({ message, context }),
      },
    })
    world.lostAccess.value = 'group'
    world.host('hub-a').fs.put('/data/site.conf', NEW)
    world.host(to).fs.put('/data/out/site.conf', OLD)
    const id = await startedId(
      world,
      'copy',
      [{ name: 'hub-a', path: '/site.conf' }],
      { name: to, path: '/out' },
      'replace',
    )
    const { items } = await settled(world, id)
    expect(items).toMatchObject([{ state: 'done', lostAccess: 'group' }])
    expect(warned).toEqual([
      {
        message: expect.stringContaining('away from someone who could read it'),
        context: {
          tags: { hostId: world.host(to).hostId, nodeId: world.host(to).node },
          meta: { jobId: id, itemId: expect.any(String), lostAccess: 'group' },
        },
      },
    ])
  })
})

describe("the node's line after an upload", () => {
  it('a value this hub does not know is dropped: the file is written all the same', () => {
    expect(parseUploadAnswer('{"kind":"written","bytes":3,"lostAccess":"everyone"}\n')).toEqual({
      kind: 'written',
      bytes: 3,
    })
  })
  it.each(['', 'nonsense', '{"kind":"written"}'])('%j is a failure', (line) => {
    expect(parseUploadAnswer(line)).toEqual({ kind: 'refused', reason: 'failed' })
  })
})
