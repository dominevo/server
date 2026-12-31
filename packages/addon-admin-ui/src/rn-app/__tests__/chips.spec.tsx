/** The quick chips of a page (planning#1697): what they show, and what a press of one may do. */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardChip } from '@dominevo/types/client'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { alarmWithCode, garage } from '../../dashboards/__fixtures__/controls'
import {
  lampOff,
  lockLocked,
  offline,
  scene,
  text,
  tile,
} from '../../dashboards/__fixtures__/tiles'
import { deviceChip } from '../map/chips'
import { answers, button, dialog, ok, open, pause, sent } from './command-screen'
import { host, resetHost } from './host-stubs/viewer-kit'
import { servePage } from './page-hub'

beforeEach(() => resetHost())
afterEach(cleanup)

const chip = (deviceId: number, over: Partial<DashboardChip> = {}): DashboardChip => ({
  id: `chipchip${String(deviceId).padStart(3, '0')}`,
  source: 'device',
  devices: [deviceId],
  ...over,
})

const runs = (deviceId: number, over: Partial<DashboardChip> = {}): DashboardChip =>
  chip(deviceId, { tap: 'action', ...over })

function show(
  tiles: readonly DeviceTile[],
  chips: readonly DashboardChip[],
): ReturnType<typeof servePage> {
  const hub = servePage(tiles, [])
  hub.chips = chips
  open()
  return hub
}

const chipOf = (deviceId: number): Promise<HTMLElement> =>
  screen.findByTestId(`chip-chipchip${String(deviceId).padStart(3, '0')}`, {}, { timeout: 3_000 })
const inside = (one: HTMLElement, testId: string): Element | null =>
  one.querySelector(`[data-testid="${testId}"]`)
const nameIn = (one: HTMLElement): string | undefined =>
  inside(one, 'chip-name')?.textContent ?? undefined
const valueIn = (one: HTMLElement): string | undefined =>
  inside(one, 'chip-value')?.textContent ?? undefined

const openWindow = (name = 'Window'): DeviceTile =>
  tile(3, {
    name,
    kind: 'sensor-binary',
    role: 'contact',
    state: 'open',
    stateText: text('Open'),
  })

describe('the line of chips', () => {
  it('takes no room on a page without chips', async () => {
    const hub = servePage([lampOff(1, 'Sofa')])
    open()
    await button('Sofa')
    expect(hub.chips).toEqual([])
    expect(screen.queryByTestId('chip-strip')).toBeNull()
  })

  it('keeps the order stored, with the value or else the state, and a name only where shown', async () => {
    show(
      [
        tile(1, { name: 'Plug', state: 'on', stateText: text('On'), value: text('84 W') }),
        lampOff(2, 'Sofa'),
        openWindow(),
      ],
      [chip(2), chip(1, { name: 'hidden' }), chip(3)],
    )
    const open3 = await chipOf(3)
    const all = [...screen.getByTestId('chip-strip').querySelectorAll('button')]
    expect(all.map(valueIn)).toEqual(['Off', '84 W', 'Open'])
    expect(all.map(nameIn)).toEqual(['Sofa', undefined, 'Window'])
    expect((await chipOf(1)).getAttribute('aria-label')).toBe('Plug, 84 W, opens the details')
    expect(inside(open3, 'chip-solid-warning')).not.toBeNull()
  })

  it('does not draw a chip whose device is gone or not the person’s', async () => {
    show([lampOff(1, 'Sofa')], [chip(9), chip(1), chip(8, { source: 'forecast' })])
    await chipOf(1)
    expect(screen.getByTestId('chip-strip').querySelectorAll('button')).toHaveLength(1)
  })
})

/** The colours named as their tokens, so that a spec reads which one was asked for. */
const TOKENS = Object.fromEntries(
  [
    'backgroundElevated',
    'border',
    'foreground',
    'foregroundMuted',
    'primary',
    'success',
    'warning',
    'warningFill',
    'warningOn',
    'danger',
    'dangerFill',
    'dangerOn',
  ].map((token) => [token, token]),
)

const styleOf = (one: Element | null): Readonly<Record<string, unknown>> =>
  Object(JSON.parse(one?.getAttribute('data-style') ?? '{}'))
const pillIn = (one: HTMLElement): Readonly<Record<string, unknown>> =>
  styleOf(inside(one, 'chip-pill'))
const glyphColor = (one: HTMLElement): string | null | undefined =>
  one.querySelector('i')?.getAttribute('data-color')

const smoke = (deviceId: number): DeviceTile =>
  tile(deviceId, {
    name: 'Smoke',
    kind: 'sensor-binary',
    role: 'smoke',
    state: 'on',
    stateText: text('Smoke'),
    tone: 'danger',
  })

describe('how a chip is drawn', () => {
  it('is a pill lower than the place a finger has, with a bare glyph in its tone', async () => {
    host.colors = TOKENS
    show([lampOff(1, 'Sofa')], [chip(1)])

    const one = await chipOf(1)
    expect(styleOf(one)).toMatchObject({ height: 44 })
    expect(pillIn(one)).toMatchObject({
      height: 38,
      borderRadius: 19,
      backgroundColor: 'backgroundElevated',
    })
    expect(glyphColor(one)).toBe('foregroundMuted')
    // No tile behind the glyph: the pill is the only filled thing.
    expect(one.innerHTML).not.toContain('position&quot;:&quot;absolute')
  })

  it.each([
    ['dark', 'warningFill', 'warningOn'],
    ['light', 'warning', 'foreground'],
  ] as const)('is solid for a warning, dark words on it, in %s', async (mode, fill, ink) => {
    host.mode = mode
    host.colors = TOKENS
    show([openWindow()], [chip(3)])

    const one = await chipOf(3)
    expect(pillIn(one)).toMatchObject({ backgroundColor: fill })
    expect(styleOf(inside(one, 'chip-value'))).toMatchObject({ color: ink })
    expect(styleOf(inside(one, 'chip-name'))).toMatchObject({ color: ink })
    expect(glyphColor(one)).toBe(ink)
  })

  // The page's top padding and the names' own left a hole the drawing does not have.
  it('stands close under the page names', async () => {
    show([lampOff(1, 'Sofa')], [chip(1)])

    await chipOf(1)
    expect(styleOf(screen.getByTestId('chip-line'))).toMatchObject({ marginTop: -12 })
  })

  it('is solid for a danger', async () => {
    host.colors = TOKENS
    show([smoke(2)], [chip(2)])

    const one = await chipOf(2)
    expect(pillIn(one)).toMatchObject({ backgroundColor: 'dangerFill' })
    expect(styleOf(inside(one, 'chip-value'))).toMatchObject({ color: 'dangerOn' })
    expect(glyphColor(one)).toBe('dangerOn')
  })
})

describe('a press of a chip', () => {
  it('runs the main command through the commander, and says so', async () => {
    answers(() => ok())
    show([scene(1, 'Good night')], [runs(1)])
    const one = await chipOf(1)
    expect(inside(one, 'chip-mark')).not.toBeNull()

    fireEvent.click(one)

    await waitFor(() => expect(sent()).toEqual(['run']))
  })

  it.each<[string, DeviceTile]>([
    ['a lock', lockLocked(1, 'Door')],
    ['a garage', garage(1, 'Garage')],
  ])('asks first for %s', async (_what, device) => {
    show([device], [runs(1)])

    fireEvent.click(await chipOf(1))

    expect(dialog()).not.toBeNull()
    await pause()
    expect(sent()).toEqual([])
  })

  it('asks before arming an alarm', async () => {
    const { primary, ...rest } = alarmWithCode(1)
    const armable: DeviceTile = {
      ...rest,
      primary: primary && { ...primary, needsInput: false, confirm: null },
    }
    show([armable], [runs(1)])

    fireEvent.click(await chipOf(1))

    expect(dialog()).not.toBeNull()
    expect(sent()).toEqual([])
  })

  it('opens the details for a code, and draws no mark', async () => {
    show([alarmWithCode(1)], [runs(1)])
    const one = await chipOf(1)
    expect(inside(one, 'chip-mark')).toBeNull()

    fireEvent.click(one)

    expect(dialog()).not.toBeNull()
    expect(sent()).toEqual([])
  })

  it.each<[string, DeviceTile, Partial<DashboardChip>]>([
    ['set to the details', lampOff(1, 'Sofa'), { tap: 'details' }],
    ['with no tap set', lampOff(1, 'Sofa'), { tap: undefined }],
    ['of an unknown tap', lampOff(1, 'Sofa'), { tap: 'explode' }],
    ['of a device with no main command', openWindow(), {}],
    ['of a device offline', offline(1, 'Fan'), {}],
    ['of a device unknown', { ...lampOff(1, 'Sofa'), state: 'unknown' }, {}],
    [
      'of a device only looked at',
      { ...lampOff(1, 'Sofa'), primary: null, primaryGated: true, rowActions: [] },
      {},
    ],
  ])('opens the details of a chip %s, and draws no mark', async (_what, device, over) => {
    const deviceId = device.authority
    show([device], [runs(deviceId, over)])
    const one = await chipOf(deviceId)
    expect(inside(one, 'chip-mark')).toBeNull()

    fireEvent.click(one)

    expect(dialog()).not.toBeNull()
    expect(sent()).toEqual([])
  })

  it('held always opens the details', async () => {
    show([scene(1, 'Good night')], [runs(1)])

    fireEvent.contextMenu(await chipOf(1))

    expect(dialog()).not.toBeNull()
    expect(sent()).toEqual([])
  })
})

describe('the battery of a chip', () => {
  const battery = { show: 'battery' }
  const levels = (values: readonly (number | null)[]) => (input: unknown) => {
    const items: readonly unknown[] = Reflect.get(Object(input), 'items')
    return {
      items: items.map((_one, i) => ({
        value: values[i] ?? null,
        quantity: null,
        display: null,
      })),
    }
  }

  it('is read for every such chip in one call', async () => {
    host.answers.set('deviceTiles.readValues', levels([12, 80]))
    show([openWindow(), lampOff(4, 'Sofa')], [chip(3, battery), chip(4, battery)])

    const low = await chipOf(3)
    expect(valueIn(low)).toBe('12%')
    expect(inside(low, 'chip-solid-warning')).not.toBeNull()
    expect(valueIn(await chipOf(4))).toBe('80%')
    expect(host.calls.filter((one) => one === 'deviceTiles.readValues')).toHaveLength(1)
  })

  it('draws no chip where the hub cannot answer', async () => {
    show([openWindow(), lampOff(4, 'Sofa')], [chip(3, battery), chip(4)])

    await chipOf(4)
    await waitFor(() =>
      expect(screen.getByTestId('chip-strip').querySelectorAll('button')).toHaveLength(1),
    )
  })
})

describe('the people chip', () => {
  const HOME = 'vocab:hero.sensors.presence.title.home'
  const AWAY = 'vocab:hero.sensors.presence.title.away'
  const somebody = (id: number, key: string): DeviceTile =>
    tile(id, {
      name: `Person ${id}`,
      kind: 'sensor-binary',
      role: 'presence',
      state: 'on',
      stateText: { key, params: {}, text: key === HOME ? 'Home' : 'Away' },
    })

  it('says how many are at home, and lists them at a press', async () => {
    host.answers.set('deviceManager.listAll', () =>
      [1, 2, 3].map((id) => ({
        id,
        stableId: `p${id}`,
        name: `Person ${id}`,
        type: 'presence',
        role: null,
        disabled: false,
        addonId: 'x',
        online: true,
        location: null,
        parentDeviceId: null,
        features: [],
        isCamera: false,
        config: {},
      })),
    )
    host.answers.set('places.list', () => [])
    show(
      [somebody(1, HOME), somebody(2, HOME), somebody(3, AWAY)],
      [{ id: 'chipchip001', source: 'people', devices: [1, 2, 3] }],
    )
    const one = await chipOf(1)
    expect(valueIn(one)).toBe('2 home')
    expect(inside(one, 'chip-mark')).toBeNull()

    fireEvent.click(one)

    expect(dialog()?.textContent).toContain('Person 3')
  })
})

describe('a chip read a while ago', () => {
  it('runs nothing and says it is old', () => {
    const read = deviceChip(
      {
        id: 'chipchip001',
        source: 'device',
        devices: [1],
        show: 'state',
        nameHidden: false,
        tap: 'action',
      },
      { text: (key) => key, language: 'en', stale: true },
      {
        tile: { status: 'ok', tile: scene(1, 'Good night') },
        battery: { status: 'pending' },
        command: undefined,
      },
    )
    if (read === null || read === 'wait') throw new Error('not drawn')
    expect(read.press).toEqual({ kind: 'open', deviceId: 1 })
    expect(read.data.mark).toBeUndefined()
    expect(read.data.spoken).toContain('dashboardsApp.tile.old')
  })
})
