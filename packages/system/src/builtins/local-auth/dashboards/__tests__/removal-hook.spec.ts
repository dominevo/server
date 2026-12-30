/** A removed device leaves every dashboard, and the documents stay legal (planning#765). */
import {
  type AutomationWhen,
  DashboardContentSchema,
  type GrantItem,
  offeredKey,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { dropDevices } from '../drop-devices.js'
import { peopleGivenDevice } from '../../device-access-use.js'
import { dashboardRemovalHook } from '../removal-hook.js'
import {
  ALICE,
  camera,
  doc,
  make,
  ROOT,
  silentLogger,
  tile,
  type WidgetSpec,
  world,
} from './support.js'

const GONE = 7
const nobody = async () => []
const KEPT = 8
const REMOVED = { deviceId: GONE, deletedAt: 1, providerAddonId: 'any' }

describe('dropDevices', () => {
  const content = doc('Mine', [
    tile('widget01', GONE, KEPT),
    camera('widget02', GONE),
    tile('widget03'),
  ])
  const after = dropDevices(content, new Set([GONE]))

  it('removes a widget left with no device, never one that had none', () => {
    const widgets = after.pages[0]?.sections[0]?.widgets
    expect(widgets?.map((w) => [w.id, w.devices])).toEqual([
      ['widget01', [KEPT]],
      ['widget03', []],
    ])
  })

  it('removes its grid items in every known layout and leaves a legal document', () => {
    const { phone, desktop } = after.pages[0]?.layouts ?? {}
    for (const layout of [phone, desktop]) {
      expect(layout?.sections[0]?.widgets.map((item) => item.id)).toEqual(['widget01', 'widget03'])
    }
    expect(DashboardContentSchema.safeParse(after).success).toBe(true)
  })

  it('leaves an unknown breakpoint and unknown keys as they were', () => {
    const wall = (c: typeof content): unknown => Reflect.get(c.pages[0]?.layouts ?? {}, 'wall')
    expect(wall(after)).toEqual(wall(content))
    expect(wall(after)).toBeDefined()
    expect(Reflect.get(after, 'futureKey')).toEqual({ kept: true })
  })
})

const reading = (name: string, deviceId: number | null) => ({
  name,
  deviceId,
  cap: 'power-meter',
  path: 'power',
})
const sumOf = (devices: readonly number[], ...ids: (number | null)[]): WidgetSpec => ({
  id: 'widgetsumm',
  widgetId: 'computed-value',
  devices,
  config: { op: 'sum', inputs: ids.map((id, i) => reading('abc'.charAt(i), id)) },
})
const locked = (deviceId: number): AutomationWhen => ({
  kind: 'device-is',
  deviceId,
  cap: 'lock-control',
  fieldPath: 'state',
  operator: 'eq',
  value: 'locked',
})
const all = (...children: AutomationWhen[]): AutomationWhen => ({ kind: 'all', children })
const any = (...children: AutomationWhen[]): AutomationWhen => ({ kind: 'any', children })
const not = (child: AutomationWhen): AutomationWhen => ({ kind: 'not', child })

describe('a removed device that is only read', () => {
  const dropped = (spec: WidgetSpec) => {
    const after = dropDevices(doc('Mine', [spec]), new Set([GONE]))
    expect(DashboardContentSchema.safeParse(after).success).toBe(true)
    return after.pages[0]?.sections[0]?.widgets[0]
  }

  it('leaves its place empty in a sum, which is never the smaller sum of the others', () => {
    const left = { config: { op: 'sum', inputs: [reading('a', null), reading('b', KEPT)] } }
    expect(dropped(sumOf([], GONE, KEPT))).toMatchObject(left)
    // The device a tap opens goes, the value stays.
    expect(dropped(sumOf([GONE], GONE, KEPT))).toMatchObject({ ...left, devices: [] })
    expect(dropped(sumOf([GONE], GONE))).toMatchObject({ config: { inputs: [reading('a', null)] } })
  })

  // Nobody can read a removed device, and a condition that cannot be read shows the widget: what is
  // left of it might say no, and hide a widget that showed.
  it.each([
    ['alone', locked(GONE)],
    ['turned', not(locked(GONE))],
    ['and another', all(locked(GONE), locked(KEPT))],
    ['or another', any(locked(GONE), locked(KEPT))],
    ['neither of two', not(any(locked(GONE), locked(KEPT)))],
    ['deep down', all(locked(KEPT), any(locked(KEPT), not(locked(GONE))))],
  ])('takes the whole condition with it, so the widget is shown: %s', (_, when) => {
    const widget = dropped({ ...tile('widget01', KEPT), visible: { when, screens: ['phone'] } })
    expect(widget?.visible).toEqual({ screens: ['phone'] })
    expect(dropped({ ...tile('widget01', KEPT), visible: { when } })).not.toHaveProperty('visible')
  })

  it('leaves a condition on other devices', () => {
    const visible = { when: any(locked(KEPT)) }
    expect(dropped({ ...tile('widget01', KEPT), visible })?.visible).toEqual(visible)
  })
})

describe('dashboardRemovalHook', () => {
  it('never hides a widget that showed', async () => {
    const w = await world({
      rights: { alice: { sees: [GONE, KEPT] } },
      conditionReads: {
        slice: async (deviceId) => (deviceId === KEPT ? { state: 'unlocked' } : null),
        offered: async () => new Map([[offeredKey('lock-control', 'state'), undefined]]),
        site: async () => ({ timeZone: 'UTC', lat: 0, lon: 0 }),
      },
    })
    const spec = {
      ...tile('widget01', KEPT),
      visible: { when: any(locked(GONE), locked(KEPT)) },
    }
    const id = await make(w, ALICE, doc('Mine', [spec]))
    const verdictNow = async () => {
      const now = await w.service.get({ caller: ALICE, id })
      const content = now.status === 'ok' ? now.dashboard.content : null
      const when = content?.pages[0]?.sections[0]?.widgets[0]?.visible?.when
      if (when === undefined) return 'no condition'
      const conditions = [{ widgetId: 'widget01', when }]
      return (await w.service.judgeConditions({ caller: ALICE, conditions }))[0]?.verdict
    }
    expect(await verdictNow()).toBe('unknown')
    await w.service.removeDevice(GONE)
    expect(await verdictNow()).toBe('no condition')
  })

  it('names and rewrites also the dashboards that only read the device, and logs it', async () => {
    const w = await world({ rights: { alice: { sees: [GONE, KEPT] } } })
    const logger = silentLogger()
    const service = w.restart({ logger })
    const hook = dashboardRemovalHook(service, nobody)
    const value = await make(w, ROOT, doc('Value', [sumOf([], GONE, KEPT)]))
    const rule = await make(
      w,
      ALICE,
      doc('Rule', [{ ...tile('widget01', KEPT), visible: { when: locked(GONE) } }]),
    )
    await service.load()

    const use = await hook.describeDeviceUse?.({ deviceId: GONE })
    expect(use?.references.map(({ refId }) => refId).toSorted()).toEqual([value, rule].toSorted())
    expect(await hook.listDeviceData()).toContainEqual({
      store: 'dashboards',
      deviceId: GONE,
      count: 2,
    })
    // It is read, not opened: nobody gets to the device through the dashboard.
    expect(service.index.offersOf('root', GONE)).toEqual([])

    expect(await hook.onDeviceRemoved(REMOVED)).toEqual({ counts: { dashboards: 2 } })
    expect(vi.mocked(logger.info)).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ tags: { deviceId: GONE } }),
    )
    for (const id of [value, rule]) {
      const now = await service.get({ caller: ROOT, id })
      expect(now).toMatchObject({ dashboard: { revision: 2 } })
      expect(JSON.stringify(now)).not.toContain(`"deviceId":${GONE}`)
    }
    expect(await hook.onDeviceRemoved(REMOVED)).toEqual({ counts: { dashboards: 0 } })
  })

  it('rewrites the dashboards that name the device, once', async () => {
    const w = await world({ rights: { alice: { sees: [GONE, KEPT] } } })
    const hook = dashboardRemovalHook(w.service, nobody)
    const id = await make(w, ALICE, doc('Mine', [tile('widget01', GONE), tile('widget02', KEPT)]))
    const other = await make(w, ALICE, doc('Other', [tile('widget01', KEPT)]))

    expect(await hook.listDeviceData()).toEqual([
      { store: 'dashboards', deviceId: GONE, count: 1 },
      { store: 'dashboards', deviceId: KEPT, count: 2 },
    ])
    expect(await hook.describeDeviceUse?.({ deviceId: GONE })).toEqual({
      read: 'ok',
      error: null,
      references: [
        { kind: 'dashboard', owner: 'local-auth', refId: id, label: 'Mine', effect: 'rewritten' },
      ],
    })

    expect(await hook.onDeviceRemoved(REMOVED)).toEqual({ counts: { dashboards: 1 } })
    expect(await w.service.get({ caller: ALICE, id })).toMatchObject({ dashboard: { revision: 2 } })
    expect(await w.service.get({ caller: ALICE, id: other })).toMatchObject({
      dashboard: { revision: 1 },
    })
    expect(w.service.index.offersOf('alice', GONE)).toEqual([])
    expect(await hook.onDeviceRemoved(REMOVED)).toEqual({ counts: { dashboards: 0 } })
  })

  it('a read that fails is "failed", never an empty list', async () => {
    const hook = dashboardRemovalHook(
      {
        removeDevice: async () => 0,
        deviceCounts: async () => new Map(),
        naming: async () => Promise.reject(new Error('store down')),
      },
      nobody,
    )
    expect(await hook.describeDeviceUse?.({ deviceId: GONE })).toEqual({
      read: 'failed',
      error: 'store down',
      references: [],
    })
  })

  it('names the people who were given the device itself, once each', async () => {
    const w = await world({ rights: { alice: { sees: [GONE] } } })
    const one = { kind: 'device' as const, deviceId: GONE }
    const grants = (items: GrantItem[]) => [{ type: 'grants' as const, items }]
    const people = [
      { id: 'u1', username: 'alice', scopes: grants([one, one]) },
      { id: 'u2', username: 'bob', scopes: grants([{ kind: 'device', deviceId: KEPT }]) },
      { id: 'u3', username: 'carol', scopes: grants([]) },
      { id: 'u4', username: 'dave', scopes: grants([{ kind: 'all-devices' }]) },
      { id: 'u5', username: 'root', scopes: [] },
    ]
    const shares = async (deviceId: number) =>
      deviceId === GONE ? [{ userId: 'u1' }, { userId: 'u3' }, { userId: 'left' }] : []
    const hook = dashboardRemovalHook(
      w.service,
      peopleGivenDevice({ people: async () => people, shares }),
    )
    const access = (refId: string, label: string) => ({
      kind: 'access',
      owner: 'local-auth',
      refId,
      label,
      effect: 'kept',
    })
    expect(await hook.describeDeviceUse?.({ deviceId: GONE })).toEqual({
      read: 'ok',
      error: null,
      references: [access('u1', 'alice'), access('u3', 'carol')],
    })
    // Nobody is given another device by this owner.
    expect(hook.repointDeviceReferences).toBeUndefined()
  })
})
