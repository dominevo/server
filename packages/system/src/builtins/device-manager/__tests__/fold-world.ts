/**
 * A hub with one container device and its integration, for the way back of a fold (planning#1462).
 *
 * The device-manager is the real addon over the real row store. Around it stand what a fold needs to
 * be judged honestly: an integration that builds the device from its STORED meta (folded or not) and
 * creates every child that no fold hides, and an owner that really holds references and moves the
 * ones it is asked to.
 *
 * `killAfter(n)` stops the hub at its n-th effect (a row write, a reference move, a reload, a child
 * created): that effect and everything after it never happens, as when the process dies. `restart()`
 * boots a new hub on what is on disk.
 */
import {
  type ContainerFoldDeclaration,
  type DeviceFormsDeclaration,
  type DeviceRepointedReference,
  type DeviceRepointInput,
  type DeviceRepointResult,
  DeviceType,
  repointSelector,
  selectionEcho,
  type SettingsStoreClient,
} from '@dominevo/types'
import { vi } from 'vitest'
import {
  type FakeHook,
  fakeHook,
  type Harness,
  makeSettings,
  type Unreadable,
  setup,
} from './device-manager-harness.js'
import { type FakeSettingsStore, makeSettingsStoreApi } from './settings-store-api.js'

export const ADDON = 'provider-matter'
export const NODE = 'node-1'
const OWNER = 'core-blocks'

export const FORMS: DeviceFormsDeclaration = {
  forms: [
    { key: 'ep1', type: DeviceType.Lock, label: 'Lock' },
    { key: 'ep2', type: DeviceType.Switch, label: 'Relay' },
  ],
  automatic: 'container',
}

const CHILDREN: Readonly<Record<string, DeviceType>> = {
  ep1: DeviceType.Lock,
  ep2: DeviceType.Switch,
}

/** One automation and the devices it names. */
export interface Automation {
  readonly id: string
  devices: number[]
  /** The owner refuses to move it. */
  stuck?: boolean
}

type Gate = () => Promise<void>

/** The settings store with every write behind the gate. */
function gated(store: FakeSettingsStore, gate: Gate): FakeSettingsStore {
  const api = store.api
  const behind =
    <I, O>(call: (input: I) => Promise<O>) =>
    async (input: I): Promise<O> => {
      await gate()
      return await call(input)
    }
  const gatedApi: SettingsStoreClient = {
    ...api,
    set: { ...api.set, mutate: behind(api.set.mutate) },
    updateWhere: { ...api.updateWhere, mutate: behind(api.updateWhere.mutate) },
    delete: { ...api.delete, mutate: behind(api.delete.mutate) },
    deleteWhere: { ...api.deleteWhere, mutate: behind(api.deleteWhere.mutate) },
  }
  return { ...store, api: gatedApi }
}

export interface FoldWorld {
  h: Harness
  readonly parent: number
  readonly automations: Automation[]
  readonly hook: FakeHook
  /** `false`: the integration does not create children (it cannot reach the device). */
  readonly integration: {
    createsChildren: boolean
    /** `false`: a restarted hub finds the integration up already, so nothing registers by itself. */
    restores: boolean
    forms: DeviceFormsDeclaration | undefined
    fold: ContainerFoldDeclaration | undefined
  }
  /** Count the effects from here; the n-th one and all that follow never happen. */
  killAfter(n: number): void
  killed(): boolean
  /** Resolves when nothing has happened for a while: the hub finished, or died. */
  settled(): Promise<void>
  restart(): Promise<void>
  childId(key: string): Promise<number | null>
  childCount(): Promise<number>
  holdersOf(automationId: string): readonly number[]
}

export async function foldWorld(
  options: { readonly forms?: DeviceFormsDeclaration; readonly fold?: ContainerFoldDeclaration } = {
    forms: FORMS,
  },
): Promise<FoldWorld> {
  const store = await makeSettingsStoreApi()
  const addonStoreUnreadable: Unreadable = { current: false }
  const settings = makeSettings(addonStoreUnreadable, {})
  const automations: Automation[] = []
  const integration: FoldWorld['integration'] = {
    createsChildren: true,
    restores: true,
    forms: options.forms,
    fold: options.fold,
  }
  /** One life of the hub: after its death nothing it still has in flight does anything. */
  let life = { effects: 0, limit: Number.POSITIVE_INFINITY, dead: false, last: Date.now() }

  const gateOf = (mine: typeof life): Gate => {
    return async () => {
      mine.last = Date.now()
      if (mine.dead || mine.effects >= mine.limit) {
        mine.dead = true
        await new Promise<never>(() => {})
      }
      mine.effects += 1
    }
  }

  const move = (input: DeviceRepointInput): DeviceRepointResult => {
    const selects = repointSelector(input)
    const references: DeviceRepointedReference[] = []
    for (const automation of automations) {
      const ref = { owner: OWNER, kind: 'automation' as const, refId: automation.id }
      if (!automation.devices.includes(input.fromDeviceId) || !selects(ref)) continue
      const base = { ...ref, label: `Automation ${automation.id}`, detail: '' }
      if (automation.stuck === true) {
        references.push({ ...base, outcome: 'cannot-repoint', detail: 'edited by hand' })
        continue
      }
      const merged = automation.devices.includes(input.toDeviceId)
      references.push({
        ...base,
        outcome: input.dryRun ? 'would-repoint' : merged ? 'merged' : 'repointed',
      })
      if (input.dryRun) continue
      const others = automation.devices.filter((id) => id !== input.fromDeviceId)
      automation.devices = merged ? others : [...others, input.toDeviceId]
    }
    return { read: 'ok', error: null, references, ...selectionEcho(input) }
  }
  const hook = fakeHook(OWNER)
  hook.answerRepoint = move
  hook.answerUse = (deviceId) => ({
    read: 'ok',
    error: null,
    references: automations
      .filter((a) => a.devices.includes(deviceId))
      .map((a) => ({
        owner: OWNER,
        kind: 'automation',
        refId: a.id,
        label: `Automation ${a.id}`,
        effect: 'kept',
      })),
  })

  /** The integration's restore: build the device as its stored meta says, and the children nothing hides. */
  const build = async (h: Harness, gate: Gate, own: (id: number) => void): Promise<void> => {
    await gate()
    const { id } = await h.provider.allocateDeviceId({ addonId: ADDON, stableId: NODE })
    own(id)
    const meta = await h.provider.loadMeta({ deviceId: id })
    const folded = meta?.fold?.appliedAt === undefined ? undefined : meta.fold
    await h.provider.registerDevice({
      addonId: ADDON,
      stableId: NODE,
      id,
      type: folded?.type ?? DeviceType.Container,
      name: 'Door node',
      parentDeviceId: null,
      config: {},
      ...(integration.forms === undefined ? {} : { forms: integration.forms }),
      ...(integration.fold === undefined ? {} : { fold: integration.fold }),
    })
    if (!integration.createsChildren) return
    const hidden = (await h.provider.loadMeta({ deviceId: id }))?.foldedChildKeys ?? []
    for (const [key, type] of Object.entries(CHILDREN)) {
      if (hidden.includes(key)) continue
      const stableId = `${NODE}-${key}`
      const child = await h.provider.allocateDeviceId({ addonId: ADDON, stableId })
      await h.provider.registerDevice({
        addonId: ADDON,
        stableId,
        id: child.id,
        type,
        name: key,
        parentDeviceId: id,
        config: {},
      })
      await h.provider.setLinkDeviceId({ deviceId: child.id, linkDeviceId: id })
    }
  }

  let parent = 0
  const boot = async (): Promise<Harness> => {
    const gate = gateOf(life)
    hook.onRepoint = async (call) => {
      if (!call.dryRun) await gate()
    }
    // The boot pass may ask for a reload before `setup` has answered: the integration waits for its hub.
    let ready: (h: Harness) => void = () => {}
    const hub = new Promise<Harness>((resolve) => {
      ready = resolve
    })
    const h: Harness = await setup({
      hooks: [hook],
      reloadableProviders: [ADDON],
      onReload: async () => await build(await hub, gate, () => {}),
      persisted: { settings, settingsStore: gated(store, gate), addonStoreUnreadable },
    })
    ready(h)
    if (integration.restores) {
      await build(h, gate, (id) => {
        parent = id
      })
    }
    return h
  }

  const settled = async (): Promise<void> => {
    const mine = life
    await vi.waitFor(
      () => {
        if (Date.now() - mine.last < 40) throw new Error('still working')
      },
      { timeout: 5_000, interval: 10 },
    )
  }

  const h = await boot()
  await settled()
  const rowsOf = async () => await store.backend.query({ collection: 'device-manager:devices' })
  const world: FoldWorld = {
    h,
    parent,
    automations,
    hook,
    integration,
    killAfter(n) {
      life.effects = 0
      life.limit = n
      life.last = Date.now()
    },
    killed: () => life.dead,
    settled,
    async restart() {
      life.dead = true
      life = { effects: 0, limit: Number.POSITIVE_INFINITY, dead: false, last: Date.now() }
      world.h = await boot()
      await settled()
    },
    childId: async (key) => {
      const row = (await rowsOf()).find((r) => r.data['stableId'] === `${NODE}-${key}`)
      return row === undefined ? null : Number(row.id)
    },
    childCount: async () => (await rowsOf()).length - 1,
    holdersOf: (id) => automations.find((a) => a.id === id)?.devices ?? [],
  }
  return world
}
