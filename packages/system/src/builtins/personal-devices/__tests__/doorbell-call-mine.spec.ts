import {
  type CapCaller,
  DOORBELL_CALL_MAX_ENTRIES,
  type DoorbellCallEntry,
  type DoorbellCallMineMode,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { buildDoorbellCallProvider } from '../call/doorbell-call-provider.js'
import { DOORBELL_CALL_KEY, DoorbellCallSettingsStore } from '../call/doorbell-call-settings.js'
import { spyLogger } from './push-test-support.js'

const DOORBELL = 700
const CAMERA = 615
const ALICE: CapCaller = { userId: 'u-alice', isAdmin: false, features: [] }

/** Phones 31 and 32 are Alice's, 51 is Carol's, 61 was registered by Carol and is Alice's now. */
const PHONES = [
  { deviceId: 31, userId: 'u-alice', name: 'First' },
  { deviceId: 32, userId: 'u-alice', name: 'Second' },
  { deviceId: 51, userId: 'u-carol', name: 'Third' },
  { deviceId: 61, userId: 'u-carol', name: 'Fourth' },
]
const OWNERS = new Map<number, string>([
  [31, 'u-alice'],
  [32, 'u-alice'],
  [51, 'u-carol'],
  [61, 'u-alice'],
])

interface WorldOptions {
  readonly entries?: readonly DoorbellCallEntry[]
  readonly sees?: boolean
  readonly caps?: readonly string[]
  readonly cameraId?: number | null
  readonly canRing?: (id: number) => Promise<boolean>
  readonly callsOnly?: (id: number) => Promise<boolean>
  readonly phones?: typeof PHONES
  readonly owners?: ReadonlyMap<number, string>
  readonly writeDelay?: boolean
  /** The person's phones that are persisted and not live; 'unread' = the rows cannot be read. */
  readonly phonesNotBack?: readonly number[] | 'unread'
}

async function world(options: WorldOptions = {}) {
  const blobs = new Map<number, Record<string, unknown>>()
  if (options.entries !== undefined) {
    blobs.set(DOORBELL, {
      [DOORBELL_CALL_KEY]: { cameraId: CAMERA, entries: [...options.entries] },
    })
  }
  const writes = vi.fn(async (deviceId: number, patch: Record<string, unknown>) => {
    if (options.writeDelay === true) await new Promise((r) => setTimeout(r, 5))
    const next = { ...blobs.get(deviceId), ...patch }
    for (const [k, v] of Object.entries(next)) if (v === undefined) delete next[k]
    blobs.set(deviceId, next)
  })
  const backend = {
    failRead: false,
    async listDeviceStoreIds() {
      if (this.failRead) throw new Error('store down')
      return [...blobs.keys()]
    },
    async readDeviceStoreBatch(ids: readonly number[]) {
      return new Map(ids.map((id) => [id, blobs.get(id) ?? {}]))
    },
    writeDeviceStore: writes,
  }
  const logger = spyLogger()
  const store = new DoorbellCallSettingsStore({ settings: backend, logger })
  const owners = options.owners ?? OWNERS
  const provider = buildDoorbellCallProvider({
    logger,
    store,
    cameraOf: async () => (options.cameraId === undefined ? CAMERA : options.cameraId),
    phones: () => options.phones ?? PHONES,
    canRing: options.canRing ?? (async () => true),
    callsOnly: options.callsOnly ?? (async () => false),
    users: async () => [],
    phonesNotBack: async () => {
      if (options.phonesNotBack === 'unread') throw new Error('the rows were not read')
      return options.phonesNotBack ?? []
    },
    ownerOf: async (id) => owners.get(id) ?? null,
    boundCaps: async () => options.caps ?? ['doorbell'],
    usersWhoSeeDevice: async (_id, userIds) => (options.sees === false ? [] : [...userIds]),
  })
  const stored = (): DoorbellCallEntry[] => {
    const read = store.read(DOORBELL)
    return read.kind === 'set' ? [...read.setting.entries] : []
  }
  const set = (phoneId: number, mode: DoorbellCallMineMode, caller: CapCaller = ALICE) =>
    provider.setMine({ deviceId: DOORBELL, phoneId, mode, caller })
  const get = (caller: CapCaller = ALICE) => provider.getMine({ deviceId: DOORBELL, caller })
  return { provider, store, backend, writes, stored, set, get }
}

describe('doorbell-call: my own phones', () => {
  it('lists only the caller phones, off when nothing names them', async () => {
    const w = await world({ entries: [{ recipient: 'device:51', mode: 'both' }] })
    expect(await w.get()).toEqual({
      supported: true,
      phones: [
        { deviceId: 31, label: 'First', canBeCalled: true, mode: 'off', setByUser: 'own' },
        { deviceId: 32, label: 'Second', canBeCalled: true, mode: 'off', setByUser: 'own' },
      ],
    })
  })

  it('says which mode comes from the person entry, and merges it with a phone entry', async () => {
    const w = await world({
      entries: [
        { recipient: 'user:u-alice', mode: 'call' },
        { recipient: 'device:32', mode: 'notification' },
      ],
    })
    const answer = await w.get()
    expect(answer.phones.map((p) => [p.deviceId, p.mode, p.setByUser])).toEqual([
      [31, 'call', 'person'],
      [32, 'both', 'own'],
    ])
  })

  it('leaves out what is not known and says calls only', async () => {
    const w = await world({
      canRing: async () => {
        throw new Error('down')
      },
      callsOnly: async (id) => id === 32,
    })
    const [first, second] = (await w.get()).phones
    expect(first).not.toHaveProperty('canBeCalled')
    expect(first).not.toHaveProperty('callsOnly')
    expect(second).toMatchObject({ callsOnly: true })
  })

  it('leaves out a phone now owned by someone else', async () => {
    const w = await world({ owners: new Map([...OWNERS, [32, 'u-carol']]) })
    expect((await w.get()).phones.map((p) => p.deviceId)).toEqual([31])
    expect(await w.set(32, 'call')).toEqual({ status: 'refused', reason: 'not-yours' })
  })

  it('does not list a phone somebody else registered, though the caller owns it now', async () => {
    const w = await world()
    expect((await w.get()).phones.map((p) => p.deviceId)).toEqual([31, 32])
    expect(await w.set(61, 'call')).toEqual({ status: 'refused', reason: 'not-yours' })
  })

  it('refuses another person phone as it refuses one that does not exist, writing nothing', async () => {
    const w = await world({ entries: [{ recipient: 'device:51', mode: 'call' }] })
    const theirs = await w.set(51, 'off')
    expect(theirs).toEqual({ status: 'refused', reason: 'not-yours' })
    expect(await w.set(999, 'off')).toEqual(theirs)
    expect(w.writes).not.toHaveBeenCalled()
  })

  it.each<[string, WorldOptions]>([
    ['the caller cannot see', { sees: false }],
    ['with no camera', { cameraId: null }],
    ['that is not a doorbell', { caps: ['camera-streams'] }],
  ])('answers a doorbell %s as one that does not exist', async (_name, options) => {
    const w = await world({ ...options, entries: [{ recipient: 'device:31', mode: 'call' }] })
    expect(await w.get()).toEqual({ supported: false, phones: [] })
    expect(await w.set(31, 'call')).toEqual({ status: 'refused', reason: 'no-doorbell' })
    expect(w.writes).not.toHaveBeenCalled()
  })

  it('lets a person turn their own phone off on a doorbell they cannot see', async () => {
    const w = await world({
      sees: false,
      entries: [
        { recipient: 'device:31', mode: 'call' },
        { recipient: 'device:51', mode: 'both' },
      ],
    })
    expect(await w.set(31, 'off')).toEqual({ supported: false, phones: [] })
    expect(w.stored()).toEqual([{ recipient: 'device:51', mode: 'both' }])
  })

  it('splits the person entry when turning a phone off on a doorbell they cannot see', async () => {
    const w = await world({ sees: false, entries: [{ recipient: 'user:u-alice', mode: 'call' }] })
    expect(await w.set(31, 'off')).toEqual({ supported: false, phones: [] })
    expect(w.stored()).toEqual([{ recipient: 'device:32', mode: 'call' }])
  })

  it('answers no-doorbell on an unseen doorbell for every other mode and for no entry', async () => {
    const w = await world({
      sees: false,
      entries: [
        { recipient: 'device:31', mode: 'call' },
        { recipient: 'device:51', mode: 'both' },
      ],
    })
    const none = { status: 'refused', reason: 'no-doorbell' }
    expect(await w.set(31, 'call')).toEqual(none)
    expect(await w.set(31, 'notification')).toEqual(none)
    expect(await w.set(31, 'both')).toEqual(none)
    expect(await w.set(32, 'off')).toEqual(none)
    expect(await w.set(51, 'off')).toEqual(none)
    expect(await w.set(999, 'off')).toEqual(none)
    expect(w.writes).not.toHaveBeenCalled()
  })

  it('keeps a phone of theirs that is not back yet in the split, with the mode it had', async () => {
    const w = await world({
      phonesNotBack: [33],
      entries: [{ recipient: 'user:u-alice', mode: 'call' }],
    })
    await w.set(31, 'off')
    expect(w.stored()).toEqual([
      { recipient: 'device:32', mode: 'call' },
      { recipient: 'device:33', mode: 'call' },
    ])
  })

  it('does not split a person entry while the persisted phones were never read', async () => {
    const w = await world({
      phonesNotBack: 'unread',
      entries: [{ recipient: 'user:u-alice', mode: 'call' }],
    })
    await expect(w.set(31, 'off')).rejects.toThrow('not read')
    expect(w.writes).not.toHaveBeenCalled()
  })

  it('changes a phone own entry without reading the persisted phones', async () => {
    const w = await world({
      phonesNotBack: 'unread',
      entries: [{ recipient: 'device:31', mode: 'call' }],
    })
    await w.set(31, 'off')
    expect(w.stored()).toEqual([])
  })

  it('lets an administrator who signed in choose for their own phones only', async () => {
    const w = await world({ sees: false })
    const admin: CapCaller = { userId: 'u-alice', isAdmin: true, interactive: true }
    expect((await w.get(admin)).phones.map((p) => p.deviceId)).toEqual([31, 32])
    expect(await w.set(51, 'call', admin)).toEqual({ status: 'refused', reason: 'not-yours' })
  })

  it('splits the person entry: the others keep their mode, others entries stay in order', async () => {
    const before: DoorbellCallEntry[] = [
      { recipient: 'device:51', mode: 'both' },
      { recipient: 'user:u-alice', mode: 'call' },
      { recipient: 'user:u-carol', mode: 'notification' },
    ]
    const w = await world({ entries: before })
    const answer = await w.set(32, 'notification')
    expect(JSON.stringify(w.stored())).toBe(
      JSON.stringify([
        before[0],
        { recipient: 'device:31', mode: 'call' },
        { recipient: 'device:32', mode: 'notification' },
        before[2],
      ]),
    )
    expect(answer).toMatchObject({
      supported: true,
      phones: [
        { deviceId: 31, mode: 'call', setByUser: 'own' },
        { deviceId: 32, mode: 'notification', setByUser: 'own' },
      ],
    })
  })

  it('splits when the changed phone also has its own entry, without doubling it', async () => {
    const w = await world({
      entries: [
        { recipient: 'device:32', mode: 'notification' },
        { recipient: 'user:u-alice', mode: 'call' },
      ],
    })
    await w.set(32, 'call')
    expect(w.stored()).toEqual([
      { recipient: 'device:32', mode: 'call' },
      { recipient: 'device:31', mode: 'call' },
    ])
  })

  it('splits to nothing for the phone turned off', async () => {
    const w = await world({ entries: [{ recipient: 'user:u-alice', mode: 'both' }] })
    await w.set(31, 'off')
    expect(w.stored()).toEqual([{ recipient: 'device:32', mode: 'both' }])
  })

  it('keeps a phone the person entry reaches but that changed owner as it was', async () => {
    const w = await world({
      entries: [{ recipient: 'user:u-alice', mode: 'call' }],
      owners: new Map([...OWNERS, [32, 'u-carol']]),
    })
    await w.set(31, 'off')
    expect(w.stored()).toEqual([{ recipient: 'device:32', mode: 'call' }])
  })

  it('does not split when the mode asked is the mode the phone has', async () => {
    const w = await world({ entries: [{ recipient: 'user:u-alice', mode: 'call' }] })
    await w.set(31, 'call')
    expect(w.writes).not.toHaveBeenCalled()
  })

  it('turns a phone off by removing only its entry', async () => {
    const before: DoorbellCallEntry[] = [
      { recipient: 'user:u-carol', mode: 'call' },
      { recipient: 'device:31', mode: 'call' },
      { recipient: 'device:51', mode: 'both' },
    ]
    const w = await world({ entries: before })
    await w.set(31, 'off')
    expect(w.stored()).toEqual([before[0], before[2]])
  })

  it('refuses a call to a phone known not to be callable, but not to an unknown one', async () => {
    const no = await world({ canRing: async () => false })
    expect(await no.set(31, 'call')).toEqual({ status: 'refused', reason: 'cannot-be-called' })
    expect(await no.set(31, 'both')).toEqual({ status: 'refused', reason: 'cannot-be-called' })
    expect(no.writes).not.toHaveBeenCalled()
    await no.set(31, 'notification')
    expect(no.stored()).toEqual([{ recipient: 'device:31', mode: 'notification' }])
    const unknown = await world({
      canRing: async () => {
        throw new Error('down')
      },
    })
    await unknown.set(31, 'call')
    expect(unknown.stored()).toEqual([{ recipient: 'device:31', mode: 'call' }])
  })

  it('refuses notification on a phone that gets calls only', async () => {
    const w = await world({ callsOnly: async () => true })
    expect(await w.set(31, 'notification')).toEqual({
      status: 'refused',
      reason: 'cannot-be-called',
    })
    await w.set(31, 'call')
    expect(w.stored()).toEqual([{ recipient: 'device:31', mode: 'call' }])
  })

  it('refuses, saving nothing, when the list would pass its maximum', async () => {
    const full: DoorbellCallEntry[] = Array.from({ length: DOORBELL_CALL_MAX_ENTRIES }, (_, i) => ({
      recipient: `user:u-${i}`,
      mode: 'call',
    }))
    const w = await world({ entries: full })
    expect(await w.set(31, 'call')).toEqual({ status: 'refused', reason: 'list-full' })
    expect(w.writes).not.toHaveBeenCalled()
  })

  it('writes one after the other, two phones and the administrator save', async () => {
    const w = await world({ writeDelay: true })
    await Promise.all([w.set(31, 'call'), w.set(32, 'notification')])
    expect(w.stored()).toEqual([
      { recipient: 'device:31', mode: 'call' },
      { recipient: 'device:32', mode: 'notification' },
    ])
    await Promise.all([
      w.provider.setSettings({
        deviceId: DOORBELL,
        settings: { entries: [{ recipient: 'device:51', mode: 'call' }] },
      }),
      w.set(31, 'call'),
    ])
    expect(w.stored()).toEqual([
      { recipient: 'device:51', mode: 'call' },
      { recipient: 'device:31', mode: 'call' },
    ])
  })

  it('never writes over a list it could not read', async () => {
    const w = await world({ entries: [{ recipient: 'device:51', mode: 'call' }] })
    w.backend.failRead = true
    await expect(w.set(31, 'call')).rejects.toThrow()
    await expect(w.get()).rejects.toThrow()
    expect(w.writes).not.toHaveBeenCalled()
  })

  it.each<[string, CapCaller | undefined]>([
    ['no caller', undefined],
    ['a token', { userId: 'u-alice', isAdmin: false }],
    ['a phone credential', { userId: 'u-alice', isAdmin: false, deviceBinding: 31 }],
    ['a share link', { userId: 'u-alice', isAdmin: false, features: [], shareView: true }],
    ['a token with administrator rights', { userId: 'u-alice', isAdmin: true }],
  ])('refuses %s', async (_name, caller) => {
    const w = await world()
    const input = { deviceId: DOORBELL, ...(caller === undefined ? {} : { caller }) }
    await expect(Reflect.apply(w.provider.getMine, w.provider, [input])).rejects.toThrow()
    await expect(
      Reflect.apply(w.provider.setMine, w.provider, [{ ...input, phoneId: 31, mode: 'call' }]),
    ).rejects.toThrow()
    expect(w.writes).not.toHaveBeenCalled()
  })
})
