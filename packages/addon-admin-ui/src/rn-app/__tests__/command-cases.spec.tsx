/** Commands that must not leave, and the bound of one nobody answers for. */
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { alarmOff, dimmerOn, thermostat } from '../../dashboards/__fixtures__/controls'
import { lampOff } from '../../dashboards/__fixtures__/tiles'
import { STEP_WAIT_MS } from '../../dashboards/model/tile-command'
import { RUNNING_BOUND_MS } from '../commands/use-commander'
import { answers, button, dialog, ok, open, pause, press, reads, sent } from './command-screen'
import { change, host, resetHost } from './host-stubs/viewer-kit'
import { servePage } from './page-hub'

beforeEach(() => resetHost())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

/** A finger along the bar, not lifted yet. */
async function dragged(): Promise<Element> {
  await button('Lamp')
  const bar = document.querySelector('[data-drag="true"]')
  if (!bar) throw new Error('nothing to drag')
  fireEvent.pointerDown(bar, { clientX: 10, clientY: 10 })
  fireEvent.pointerMove(bar, { clientX: 40, clientY: 10 })
  return bar
}

it('sends the level a finger left a slider at', async () => {
  servePage([dimmerOn(1)])
  answers(() => ok())
  open()

  fireEvent.pointerUp(await dragged())

  await waitFor(() => expect(host.sent).toHaveLength(1))
})

it('sends nothing for a slider released while the hub is away', async () => {
  servePage([dimmerOn(1)])
  answers(() => ok())
  open()
  const bar = await dragged()

  act(() => change({ status: 'offline' }))
  fireEvent.pointerUp(bar)
  await pause()

  expect(host.attempts).toEqual([])
})

describe('a thermostat', () => {
  async function stepped(): Promise<void> {
    servePage([thermostat(1, 'heating')], undefined, { w: 2, h: 2 })
    answers(() => ok())
    open()
    fireEvent.click(await screen.findByRole('button', { name: 'Raise' }))
  }

  it('sends one temperature after the last press', async () => {
    await stepped()

    await pause(STEP_WAIT_MS + 100)

    expect(host.sent).toHaveLength(1)
  })

  it('sends nothing when the app is left before that', async () => {
    await stepped()

    act(() => change({ frameActive: false }))
    await pause(STEP_WAIT_MS + 100)

    expect(host.attempts).toEqual([])
  })
})

it('stops saying running at its bound, and reads', async () => {
  servePage([lampOff(1, 'Sofa')])
  answers(() => ok({ pending: true }))
  open()
  await button('Sofa')
  vi.useFakeTimers({ shouldAdvanceTime: true })
  await press('Sofa')
  await act(async () => vi.advanceTimersByTimeAsync(RUNNING_BOUND_MS - 500))
  expect((await button('Sofa')).getAttribute('aria-label')).toContain('Running')
  const before = reads()

  await act(async () => vi.advanceTimersByTimeAsync(1_000))

  await waitFor(async () =>
    expect((await button('Sofa')).getAttribute('aria-label')).not.toContain('Running'),
  )
  await waitFor(() => expect(reads()).toBeGreaterThan(before))
})

it('asks before arming, in the words of the command', async () => {
  servePage([alarmOff(1)])
  open()

  await press('Alarm')

  expect(dialog()?.textContent).toContain('Alarm: Arm away?')
  expect(sent()).toEqual([])
})

it.each([
  ['lamp', lampOff(1, 'Sofa'), 'Sofa'],
  ['thermostat', thermostat(1, 'heating', 'Heating'), 'Heating'],
])('offers nothing on a %s the person may only look at', async (_, given, name) => {
  servePage(
    [{ ...given, primary: null, rowActions: [], secondary: [], primaryGated: true }],
    undefined,
    { w: 2, h: 2 },
  )
  open()

  await press(name)
  const raise = screen.queryByRole('button', { name: 'Raise' })
  if (raise) fireEvent.click(raise)
  await pause(STEP_WAIT_MS + 100)

  expect(host.attempts).toEqual([])
  // The sheet may open, to be read: no question is asked.
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
})
