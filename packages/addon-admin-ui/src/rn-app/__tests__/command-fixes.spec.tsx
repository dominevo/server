/**
 * The question, the commands that outlive their page, what is said and pinned, and the values from
 * before: each case sends nothing it should not, and says why.
 */
import type { DeviceTile } from '@dominevo/types'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { blind, garage } from '../../dashboards/__fixtures__/controls'
import { lampOff, lockLocked, text } from '../../dashboards/__fixtures__/tiles'
import {
  answers,
  button,
  dialog,
  ok,
  open,
  pause,
  press,
  reads,
  said,
  sent,
  yes,
  yesNow,
} from './command-screen'
import { change, commandError, fireDeviceChange, host, resetHost } from './host-stubs/viewer-kit'
import { againWidget, servePage } from './page-hub'

beforeEach(() => resetHost())
afterEach(cleanup)

const note = (): Promise<HTMLElement> => screen.findByTestId('command-note')
const upstairs = async (): Promise<void> => {
  fireEvent.click(await screen.findByRole('tab', { name: /Upstairs/ }))
}
const label = async (name: string): Promise<string | null> =>
  (await button(name)).getAttribute('aria-label')

/** Two pages that hold the same garage. */
function twoPages(tiles: readonly DeviceTile[]) {
  const hub = servePage(tiles)
  hub.more = tiles.map((one) => againWidget(one.authority))
  return hub
}

describe('the question', () => {
  it('ignores a yes given as soon as it opened', async () => {
    servePage([lockLocked(1, 'Front door')])
    answers(() => ok())
    open()
    await press('Front door')

    yesNow('Unlock')

    expect(sent()).toEqual([])
    expect(dialog()).not.toBeNull()
    await yes('Unlock')
    await waitFor(() => expect(sent()).toEqual(['unlock']))
  })

  it('sends once for two yeses', async () => {
    servePage([lockLocked(1, 'Front door')])
    answers(() => new Promise(() => {}))
    open()
    await press('Front door')
    await pause(420)
    const yesButton = within(dialog() ?? document.body).getByRole('button', { name: 'Unlock' })

    act(() => {
      yesButton.click()
      yesButton.click()
    })

    expect(sent()).toEqual(['unlock'])
  })

  it('sends nothing for a container whose chosen child changed, and says so', async () => {
    const of = (child: number): DeviceTile => ({
      ...lockLocked(9, 'Gate'),
      ref: { kind: 'device', deviceId: child },
    })
    const hub = servePage([of(2)])
    answers(() => ok())
    open()
    await press('Gate')

    hub.tiles.set(9, of(3))
    const before = reads()
    act(() => fireDeviceChange(9))
    await waitFor(() => expect(reads()).toBeGreaterThan(before))
    await pause()
    await yes('Unlock')

    await said('The state has changed, try again')
    expect(sent()).toEqual([])
  })

  it('is asked for a tile the hub calls guarded, whatever its kind', async () => {
    servePage([{ ...lampOff(1, 'Pump'), guarded: true }])
    open()

    await press('Pump')

    expect(dialog()).not.toBeNull()
    expect(sent()).toEqual([])
  })

  it.each([
    ['another page is chosen', upstairs],
    [
      'the person changes',
      async () => {
        cleanup()
        resetHost()
        servePage([lockLocked(1, 'Front door')])
        open()
        await button('Front door')
      },
    ],
  ])('closes when %s, with nothing sent', async (_, happens) => {
    twoPages([lockLocked(1, 'Front door')])
    open()
    await press('Front door')

    await happens()

    await waitFor(() => expect(dialog()).toBeNull())
    expect(host.attempts).toEqual([])
  })
})

describe('a command that outlives its page', () => {
  it('runs on: the same device is running on another page and takes no second command', async () => {
    twoPages([lampOff(1, 'Sofa')])
    let lost: (error: Error) => void = () => {}
    answers(() => new Promise((_, reject) => (lost = reject)))
    open()
    await press('Sofa')

    await upstairs()

    await waitFor(async () => expect(await label('Sofa')).toContain('Running'))
    await press('Sofa')
    expect(sent()).toEqual(['turnOn'])
    expect(host.sent[0]?.options?.signal?.aborted).toBe(false)
    await act(async () => lost(commandError('unknown')))
    await said('No answer: it may have run')
  })

  it('shows a lamp of a room as running too', async () => {
    const hub = servePage(
      [lampOff(2, 'Shelf')],
      [{ ...againWidget(2), widgetId: 'room-lights', devices: [], config: { roomId: 'room1' } }],
      { w: 4, h: 2 },
    )
    hub.room = [2]
    answers(() => new Promise(() => {}))
    open()

    await press('Shelf')

    await waitFor(async () => expect(await label('Shelf')).toContain('Running'))
  })

  it('keeps what became of it in another dashboard', async () => {
    twoPages([lampOff(1, 'Sofa')])
    answers(() => ({ status: 'refused', reason: 'no-access' }))
    open()
    await press('Sofa')
    await said('You cannot do this')

    fireEvent.click(await screen.findByRole('tab', { name: /Home/ }))
    fireEvent.click(await button('Garage'))

    await waitFor(async () => expect(await label('Sofa')).toContain('Not run'))
    await said('You cannot do this')
  })

  it('is let go when the app ends', async () => {
    servePage([lampOff(1, 'Sofa')])
    answers(() => new Promise(() => {}))
    const app = open()
    await press('Sofa')

    app.unmount()

    expect(host.sent[0]?.options?.signal?.aborted).toBe(true)
  })

  it('pins what did not run outside the scroll, naming the device, until it is closed', async () => {
    servePage([lampOff(1, 'Sofa')])
    answers(() => ({ status: 'refused', reason: 'no-access' }))
    open()

    await press('Sofa')

    const pinned = await note()
    expect(pinned.textContent).toContain('Sofa')
    expect(screen.getByTestId('scroll').contains(pinned)).toBe(false)
    fireEvent.click(within(pinned).getByRole('button', { name: 'Close' }))
    expect(screen.queryByTestId('command-note')).toBeNull()
  })

  it('says why a retry cannot send where the device is not on screen, and logs it', async () => {
    const hub = servePage([lampOff(1, 'Sofa'), lampOff(2, 'Desk')])
    hub.more = [againWidget(2)]
    answers(() => ({ status: 'refused', reason: 'no-access' }))
    open()
    await press('Sofa')
    await note()
    await upstairs()
    await button('Desk')

    fireEvent.click(screen.getByText('Retry'))

    await said('Not sent: open its page to try again')
    expect(sent()).toHaveLength(1)
    expect(host.logs.at(-1)?.data).toMatchObject({ tags: { deviceId: 1 } })
  })
})

describe('running', () => {
  const unlocking = (): DeviceTile => ({
    ...lockLocked(1, 'Front door'),
    stateText: text('Unlocking'),
  })

  async function unlockPending() {
    const hub = servePage([lockLocked(1, 'Front door')])
    answers(() => ok({ tile: unlocking(), pending: true }))
    open()
    await press('Front door')
    await yes('Unlock')
    await waitFor(() => expect(sent()).toHaveLength(1))
    await pause()
    return hub
  }

  const readAgainNow = async (): Promise<void> => {
    const before = reads()
    act(() => fireDeviceChange(1))
    await waitFor(() => expect(reads()).toBeGreaterThan(before))
    await pause()
  }

  it('goes on while the hub still says what it said before the command', async () => {
    const hub = await unlockPending()

    await readAgainNow()

    expect(await label('Front door')).toContain('Running')
    hub.tiles.set(1, { ...lockLocked(1, 'Front door'), stateText: text('Unlocked') })
    await readAgainNow()
    await waitFor(async () => expect(await label('Front door')).not.toContain('Running'))
  })
})

describe('values from before the app was away', () => {
  it.each([
    ['the background', { frameActive: false }, { frameActive: true }],
    ['a lost hub', { status: 'offline' as const }, { status: 'connected' as const }],
  ])('are old after %s until they are read again, and send nothing', async (_, gone, back) => {
    const hub = servePage([lockLocked(1, 'Front door')])
    open()
    await button('Front door')
    await pause()
    act(() => change(gone))
    await pause()
    let land: () => void = () => {}
    const read = host.answers.get('deviceTiles.getTiles')
    host.answers.set(
      'deviceTiles.getTiles',
      (input) => new Promise((done) => (land = () => done(read?.(input)))),
    )

    act(() => change(back))
    await pause()

    expect(await label('Front door')).toContain('Old value')
    await press('Front door')
    expect(dialog()).toBeNull()
    expect(host.attempts).toEqual([])
    host.answers.set('deviceTiles.getTiles', read ?? (() => hub.tiles))
    await act(async () => land())
    await waitFor(async () => expect(await label('Front door')).not.toContain('Old value'))
  })
})

describe('a tall cover', () => {
  it('takes its command at a press', async () => {
    servePage([blind(1, 60, 'Sofa blind')], undefined, { w: 2, h: 2 })
    answers(() => ok())
    open()

    await press('Sofa blind')

    await waitFor(() => expect(sent()).toEqual(['close']))
  })

  it('asks first where it is a garage', async () => {
    servePage([garage(1)], undefined, { w: 2, h: 2 })
    open()

    await press('Garage door')

    expect(dialog()).not.toBeNull()
  })
})
