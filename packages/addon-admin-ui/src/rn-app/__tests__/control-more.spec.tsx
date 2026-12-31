/** A thermostat, a lock, buttons, a player and an alarm in the control style (planning#1696). */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  alarmOff,
  alarmWithCode,
  garage,
  thermostat,
  vacuum,
} from '../../dashboards/__fixtures__/controls'
import { lockLocked, playerPlaying } from '../../dashboards/__fixtures__/tiles'
import { commandIcons } from '../../dashboards/widgets/large/command-icons'
import { ALARM_ICONS, CLIMATE_ICONS } from '../map/mode-icons'
import { answers, button, dialog, ok, open, press, sent } from './command-screen'
import { host, resetHost } from './host-stubs/viewer-kit'
import { type Cells, deviceWidget, servePage } from './page-hub'

beforeEach(() => resetHost())
afterEach(() => cleanup())

const styled = (id: number): DashboardWidget => ({
  ...deviceWidget(id),
  look: { style: 'control' },
})

function show(tile: DeviceTile, cells: Cells): void {
  servePage([tile], [styled(tile.authority)], cells)
  answers(() => ok())
  open()
}

const none = (name: string): void => {
  expect(screen.queryByRole('button', { name: new RegExp(`^${name}($|, )`) })).toBeNull()
}

const asks = async (name: string): Promise<void> => {
  await press(name)
  await waitFor(() => expect(dialog()).not.toBeNull())
  expect(host.sent).toEqual([])
}

const onlyLooking = (tile: DeviceTile): DeviceTile => ({
  ...tile,
  primary: null,
  primaryGated: true,
  rowActions: [],
})

/** A guarded cover whose commands name no question of their own: being guarded is what asks. */
const gate = (role: string): DeviceTile => ({
  ...garage(1, 'Way in'),
  role,
  primary: { ...garage(1).primary!, confirm: null },
  rowActions: garage(1).rowActions!.map((unit) => ({
    ...unit,
    parts: unit.parts.map((part) => (part.type === 'action' ? { ...part, confirm: null } : part)),
  })),
})

describe('a lock in the control style', () => {
  it.each([
    [{ w: 1, h: 1 }, 'Front door: Unlock'],
    [{ w: 2, h: 1 }, 'Unlock'],
    [{ w: 2, h: 2 }, 'Unlock'],
  ])('asks before it unlocks, at %o', async (cells, name) => {
    show(lockLocked(1), cells)

    await asks(name)
  })

  it('has its word on its button', async () => {
    show(lockLocked(1), { w: 2, h: 2 })

    expect((await button('Unlock')).textContent).toBe('Unlock')
  })

  it('has no button for who may only look', async () => {
    show(onlyLooking(lockLocked(1)), { w: 2, h: 2 })

    await screen.findByText('Front door')
    none('Unlock')
  })

  it.each(['offline', 'unknown'] as const)('has no button while it is %s', async (state) => {
    show({ ...lockLocked(1), state }, { w: 2, h: 2 })

    await screen.findByText('Front door')
    none('Unlock')
  })
})

describe('a gate and a motorised door in the control style', () => {
  it.each(['gate', 'door'])('ask before a %s moves', async (role) => {
    show(gate(role), { w: 2, h: 1 })

    await asks('Open')
  })
})

describe('a thermostat in the control style', () => {
  it('steps its target from two cells, and sends the last number only', async () => {
    show(thermostat(1, 'heating'), { w: 2, h: 1 })

    await press('Raise')
    await press('Raise')

    expect(screen.getByText('22°')).toBeTruthy()
    await waitFor(() => expect(sent()).toEqual(['setSetpoint']), { timeout: 3_000 })
  })

  it('has a button for each mode where there is room, and sends the one pressed', async () => {
    show(thermostat(1, 'heating'), { w: 4, h: 2 })

    await press('Cool')

    await waitFor(() => expect(sent()).toEqual(['setMode']))
  })

  it('does not send the mode it is already in', async () => {
    show(thermostat(1, 'heating'), { w: 4, h: 3 })

    fireEvent.click(await button('Heat'))

    expect(host.sent).toEqual([])
  })

  it('opens the device at the mode button of one row, and commands nothing', async () => {
    show(thermostat(1, 'heating'), { w: 4, h: 1 })

    await press('Heat')

    await waitFor(() => expect(dialog()).not.toBeNull())
    expect(host.sent).toEqual([])
  })

  it('has no button to press for who may only look: it is drawn as before', async () => {
    show(onlyLooking(thermostat(1, 'heating')), { w: 2, h: 3 })

    await screen.findByText('Climate')
    none('Cool')
    expect((await button('Raise')).getAttribute('aria-disabled')).toBe('true')
  })
})

describe('a device with buttons in the control style', () => {
  it('has each button the hub offers, with its word four cells wide', async () => {
    show(vacuum(1), { w: 4, h: 1 })

    expect((await button('Dock')).textContent).toBe('Dock')
    await press('Pause')

    await waitFor(() => expect(sent()).toEqual(['pause']))
  })

  it('has them without words in two cells', async () => {
    show(vacuum(1), { w: 2, h: 2 })

    expect((await button('Dock')).textContent).toBe('')
  })
})

describe('a player in the control style', () => {
  it('has its transport, and its volume where it is four cells wide', async () => {
    show(playerPlaying(1), { w: 4, h: 1 })

    await button('Previous')
    await button('Next')
    expect(document.querySelector('[data-drag="true"]')).not.toBeNull()
    await press('Pause')

    await waitFor(() => expect(sent()).toEqual(['pause']))
  })

  it('keeps the three buttons in two cells, without the volume', async () => {
    show(playerPlaying(1), { w: 2, h: 1 })

    await button('Previous')
    await button('Pause')
    await button('Next')
    expect(document.querySelector('[data-drag="true"]')).toBeNull()
  })
})

describe('an alarm in the control style', () => {
  it.each([
    { w: 4, h: 1 },
    { w: 2, h: 2 },
    { w: 4, h: 2 },
  ])('asks before it arms, at %o', async (cells) => {
    show(alarmOff(1), cells)

    await asks('Arm home')
  })

  it('opens the pad of its code, and sends nothing from the tile', async () => {
    servePage(
      [
        {
          ...alarmOff(1),
          primary: alarmWithCode(1).primary,
        },
      ],
      [styled(1)],
      { w: 4, h: 2 },
    )
    open()

    await press('Arm home')

    await waitFor(() => expect(dialog()).not.toBeNull())
    expect(host.sent).toEqual([])
  })

  it('has no mode to press for who may only look', async () => {
    show(onlyLooking(alarmOff(1)), { w: 4, h: 2 })

    await screen.findByText('Alarm')
    const mode = screen.queryByRole('button', { name: /^Arm home/ })
    if (mode) fireEvent.click(mode)
    expect(dialog()).toBeNull()
    expect(host.sent).toEqual([])
  })
})

describe('the pictures of the modes', () => {
  it('are those the web page draws', () => {
    const climate = commandIcons('mode')
    for (const [mode, icon] of Object.entries(CLIMATE_ICONS)) {
      expect(climate.get(mode) ?? icon, mode).toBe(icon)
    }
    const panel = commandIcons('state', ['alarm-panel'])
    for (const [mode, { state, icon }] of Object.entries(ALARM_ICONS)) {
      expect(panel.get(state) ?? icon, mode).toBe(icon)
    }
  })
})
