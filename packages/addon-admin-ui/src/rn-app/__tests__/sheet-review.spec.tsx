// @vitest-environment jsdom
/**
 * What may not stay behind a sheet or be forgotten in it: a question about another device, a level
 * whose command was dropped, a code pad whose permission or panel changed, and a mode only looked at.
 */
import type { DeviceTile } from '@dominevo/types'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ALARM_STATUS, alarmHome } from '../../dashboards/__fixtures__/controls'
import { lampDetail } from '../../dashboards/__fixtures__/details'
import { action, lampOn, lockLocked } from '../../dashboards/__fixtures__/tiles'
import { SheetLevel } from '../sheet/SheetLevel'
import { answers, button, dialog, ok, open, pause, sent, yes, yesNow } from './command-screen'
import { commandError, fireDeviceChange, host, resetHost } from './host-stubs/viewer-kit'
import { type Cells, type PageHub, servePage } from './page-hub'

const sheet = (name: string): Promise<HTMLElement> =>
  screen.findByRole('dialog', { name }, { timeout: 3_000 })
const hold = async (name: string): Promise<void> => {
  fireEvent.contextMenu(await button(name))
}
const dots = (shown: HTMLElement): number => within(shown).queryAllByTestId('code-dot').length
const type = (shown: HTMLElement, code: string): void => {
  for (const digit of code) fireEvent.click(within(shown).getByRole('button', { name: digit }))
}

/** Armed for home, and its panel takes a code. */
const coded = (id: number): DeviceTile => ({
  ...alarmHome(id),
  primary: action('disarm', 'Disarm', { needsInput: true }),
  rowActions: [],
})

function serve(tiles: readonly DeviceTile[], cells?: Cells): PageHub {
  const hub = servePage(tiles, undefined, cells)
  host.answers.set('deviceTiles.getDetail', () => ({
    unchanged: false,
    revision: 'r',
    detail: lampDetail(1),
  }))
  host.answers.set('alarmPanel.getStatus', () => ({ ...ALARM_STATUS, codeRequired: true }))
  host.commands.set('deviceTiles.runControl', () => ok())
  host.commands.set('alarmPanel.disarm', () => undefined)
  return hub
}

/** A lock whose command was refused once, so its line with a retry stays pinned. */
async function failedLock(): Promise<void> {
  answers(() => {
    throw commandError('refused', 'BAD_REQUEST')
  })
  fireEvent.click(await button('Front door'))
  await yes('Unlock')
  await screen.findByTestId('command-note')
  answers(() => ok())
  host.sent.length = 0
}

beforeEach(() => resetHost())
afterEach(() => cleanup())

describe('a question about another device than the sheet is of', () => {
  const retried = async (): Promise<HTMLElement> => {
    serve([lampOn(1), lockLocked(2, 'Front door')])
    open()
    await failedLock()
    await hold('Lamp')
    const shown = await sheet('Lamp')
    await within(shown).findByRole('button', { name: 'Candle' })
    fireEvent.click(within(shown).getByRole('button', { name: 'Retry' }))
    return shown
  }

  it('is drawn in the open sheet under the name of its device, and waits before its yes', async () => {
    await retried()
    const asked = await sheet('Unlock Front door?')
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(within(asked).getAllByRole('heading')[0]?.textContent).toBe('Front door')
    expect(within(asked).queryByRole('button', { name: 'Candle' })).toBeNull()
    yesNow('Unlock')
    await pause()
    expect(host.sent).toHaveLength(0)
    await yes('Unlock')
    await waitFor(() => expect(sent()).toEqual(['unlock']))
    const back = await sheet('Lamp')
    fireEvent.click(await within(back).findByRole('button', { name: 'Candle' }))
    await waitFor(() => expect(host.sent).toHaveLength(2))
  })

  it('leaves the sheet as it was when it is cancelled, and its commands leave', async () => {
    await retried()
    const asked = await sheet('Unlock Front door?')
    fireEvent.click(within(asked).getByRole('button', { name: 'Cancel' }))
    const back = await sheet('Lamp')
    fireEvent.click(await within(back).findByRole('button', { name: 'Candle' }))
    await waitFor(() => expect(host.sent).toHaveLength(1))
  })

  it('takes the digits typed on a code pad with it', async () => {
    serve([coded(1), lockLocked(2, 'Front door')])
    open()
    await failedLock()
    const [alarm] = await screen.findAllByRole('button', { name: /Alarm|Disarm/ })
    if (!alarm) throw new Error('no alarm tile')
    fireEvent.contextMenu(alarm)
    const shown = await sheet('Alarm')
    const off = within(shown).getByRole<HTMLButtonElement>('button', { name: 'Off' })
    await waitFor(() => expect(off.disabled).toBe(false))
    fireEvent.click(off)
    type(shown, '73')
    fireEvent.click(within(shown).getByRole('button', { name: 'Retry' }))
    const asked = await sheet('Unlock Front door?')
    fireEvent.click(within(asked).getByRole('button', { name: 'Cancel' }))
    const back = await sheet('Alarm')
    expect(dots(back)).toBe(0)
    expect(host.sent).toHaveLength(0)
  })
})

describe('a level whose command was dropped', () => {
  it('goes back to what the hub says', async () => {
    const dropped: number[] = []
    render(
      <SheetLevel
        label="Brightness"
        value={50}
        min={0}
        max={100}
        step={1}
        tall={false}
        disabled={false}
        waiting={false}
        words={(value) => `${String(value)}%`}
        onSet={(value) => void dropped.push(value)}
      />,
    )
    const bar = screen.getByTestId('sheet-level')
    fireEvent.pointerDown(bar, { clientX: 0, clientY: 0 })
    fireEvent.pointerMove(bar, { clientX: 30, clientY: 0 })
    fireEvent.pointerUp(bar, { clientX: 30, clientY: 0 })
    await pause()
    expect(dropped).toEqual([80])
    expect(screen.getByText('50%')).toBeTruthy()
  })
})

describe('an open code pad', () => {
  const padOf = async (): Promise<{ hub: PageHub; shown: HTMLElement }> => {
    const hub = serve([coded(1)])
    open()
    const [alarm] = await screen.findAllByRole('button', { name: /Alarm|Disarm/ })
    if (!alarm) throw new Error('no alarm tile')
    fireEvent.contextMenu(alarm)
    const shown = await sheet('Alarm')
    const off = within(shown).getByRole<HTMLButtonElement>('button', { name: 'Off' })
    await waitFor(() => expect(off.disabled).toBe(false))
    fireEvent.click(off)
    type(shown, '73')
    return { hub, shown }
  }
  const changed = async (hub: PageHub, tile: DeviceTile): Promise<void> => {
    hub.tiles.set(1, tile)
    await act(async () => fireDeviceChange(1))
    await pause(100)
  }

  it('closes with its code when the permission is taken away, and does not come back', async () => {
    const { hub, shown } = await padOf()
    await changed(hub, { ...coded(1), primary: null, primaryGated: true })
    await waitFor(() => expect(within(shown).queryByTestId('code-dots')).toBeNull())
    await changed(hub, coded(1))
    const off = within(shown).getByRole<HTMLButtonElement>('button', { name: 'Off' })
    await waitFor(() => expect(off.disabled).toBe(false))
    expect(within(shown).queryByTestId('code-dots')).toBeNull()
  })

  it('sends nothing when the panel is not what it was when the pad opened', async () => {
    const { hub, shown } = await padOf()
    await changed(hub, {
      ...coded(1),
      stateText: { ...coded(1).stateText, text: 'Armed away' },
    })
    await within(shown).findByText(/Armed away/)
    fireEvent.click(within(shown).getByRole('button', { name: 'Disarm' }))
    await within(shown).findByText('The state has changed, try again')
    expect(within(shown).queryByTestId('code-dots')).toBeNull()
    expect(host.attempts).toHaveLength(0)
  })
})

describe('a mode of an alarm that is only looked at', () => {
  it('still opens the sheet when it is held', async () => {
    serve([{ ...coded(1), primary: null, primaryGated: true }], { w: 4, h: 2 })
    open()
    const mode = await screen.findByRole<HTMLButtonElement>('button', { name: /^Disarm/ })
    expect(mode.disabled).toBe(false)
    expect(mode.getAttribute('aria-disabled')).toBe('false')
    fireEvent.contextMenu(mode)
    await sheet('Alarm')
    expect(dialog()).not.toBeNull()
  })
})
