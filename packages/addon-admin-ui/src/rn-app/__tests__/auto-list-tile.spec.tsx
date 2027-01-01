// @vitest-environment jsdom
/** An automatic list as a card: what the hub found, and never "nothing" for what did not answer. */
import type { ResolvedWidget } from '@dominevo/types'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { garage } from '../../dashboards/__fixtures__/controls'
import { widget } from '../../dashboards/__fixtures__/documents'
import { lampOff, lampOn, lockLocked } from '../../dashboards/__fixtures__/tiles'
import { answers, button, dialog, ok, open, press, said, yes } from './command-screen'
import { commandError, host, resetHost } from './host-stubs/viewer-kit'
import { servePage } from './page-hub'

beforeEach(() => resetHost())
afterEach(() => {
  vi.useRealTimers()
  cleanup()
})

/** Longer than a pressed row keeps its place. */
const OVER_MS = 6_000
const later = (ms: number): Promise<void> =>
  act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

type ListAnswer = Extract<ResolvedWidget, { kind: 'list' }>

const ID = 'autolist1'
const list = (over: Partial<ListAnswer> = {}): ListAnswer => ({
  widgetId: ID,
  kind: 'list',
  rows: [],
  matched: 0,
  checked: 5,
  unread: 0,
  unit: '%',
  decimals: 0,
  ...over,
})
const row = (deviceId: number, value: number | null, room: string | null = null) => ({
  deviceId,
  value,
  room,
})

const answered = (answer: ListAnswer) => () => ({
  unchanged: false,
  revision: 'r',
  widgets: [answer],
  watch: [],
})

const LOW = { rule: { kind: 'battery', test: { operator: 'lt', value: 20 } } }
const LIT = { rule: { kind: 'light', test: 'active' } }

function show(
  config: Record<string, unknown> = LOW,
  tiles = [lampOff(1, 'Bath'), lampOff(2, 'Key')],
) {
  servePage(tiles, [widget(ID, 'auto-list', [], config)], { w: 4, h: 2 })
  open()
}

describe('the automatic list widget', () => {
  it('lists name and value under its title, with how many at the right', async () => {
    const rows = [row(1, 8, 'Bathroom'), row(2, 15)]
    host.answers.set('deviceTiles.resolveWidgets', answered(list({ rows, matched: 3 })))
    show()

    expect((await button('Bath')).getAttribute('aria-label')).toBe('Bath, Bathroom, 8 %')
    expect((await button('Key')).getAttribute('aria-label')).toBe('Key, 15 %')
    await said('Batteries under 20 %')
    await said('3')
    await said('1 more')
    expect(screen.queryByText('Opens on the web page')).toBeNull()
  })

  it('says that some could not be read, and never that none were found then', async () => {
    host.answers.set('deviceTiles.resolveWidgets', answered(list({ unread: 2 })))
    show()

    await said('None found, 2 of 5 cannot be read')
    expect(screen.queryByText(/None now/)).toBeNull()
  })

  it('says the good news of an empty list only of devices that answered', async () => {
    host.answers.set('deviceTiles.resolveWidgets', answered(list()))
    show(LIT)

    await said('All off · 5 checked')
  })

  it('says a read that failed was not read, and reads again at a press', async () => {
    host.answers.set('deviceTiles.resolveWidgets', () => {
      throw new Error('no answer')
    })
    show()

    await said('Could not be read')
    expect(screen.queryByText(/None/)).toBeNull()
    host.answers.set(
      'deviceTiles.resolveWidgets',
      answered(list({ rows: [row(1, 8)], matched: 1 })),
    )
    fireEvent.click(await button('Batteries under 20 %'))
    await button('Bath')
  })

  it('says a hub that cannot work it out needs an update', async () => {
    host.answers.delete('deviceTiles.resolveWidgets')
    show()

    await said('The hub needs an update to show this')
  })

  it('opens the sheet of the device of a row', async () => {
    host.answers.set(
      'deviceTiles.resolveWidgets',
      answered(list({ rows: [row(1, 8)], matched: 1 })),
    )
    show()

    await press('Bath')
    await screen.findByRole('dialog', { name: 'Bath' }, { timeout: 3_000 })
    expect(host.sent).toHaveLength(0)
  })

  it('offers the command of a row where the rule is not about a number', async () => {
    answers(() => ok())
    host.answers.set(
      'deviceTiles.resolveWidgets',
      answered(list({ rows: [row(1, null)], matched: 1, unit: '' })),
    )
    show(LIT, [lampOn(1, 'Bath')])

    await press('Turn off: Bath')
    await waitFor(() => expect(host.sent).toHaveLength(1))
    expect(dialog()).toBeNull()
  })

  it('is hidden when empty only where it was set so and everything answered', async () => {
    host.answers.set('deviceTiles.resolveWidgets', answered(list()))
    show({ ...LIT, empty: 'hide' })

    await said('Everything here is hidden on this screen')
  })
})

const LOCKS = { rule: { kind: 'lock', test: 'active' } }

/** One locked door in the list; `then` is what the hub says of the list after the first read. */
async function showLock(then: () => unknown): Promise<void> {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  const found = answered(list({ rows: [row(1, null)], matched: 1, unit: '' }))
  let reads = 0
  host.answers.set('deviceTiles.resolveWidgets', () => (reads++ === 0 ? found() : then()))
  show(LOCKS, [lockLocked(1)])
  await button('Unlock: Front door')
}

const unread = (): unknown => {
  throw new Error('no answer')
}

describe('a lock pressed from a row of an automatic list', () => {
  it('asks first, sends nothing when called off, and keeps its place', async () => {
    answers(() => ok())
    await showLock(unread)

    await press('Unlock: Front door')
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }),
    )
    await later(OVER_MS)

    expect(host.attempts).toHaveLength(0)
    await button('Unlock: Front door')
  })

  it('keeps its place when the command does not run', async () => {
    answers(() => {
      throw commandError('refused')
    })
    await showLock(unread)

    await press('Unlock: Front door')
    await yes('Unlock')
    await waitFor(() => expect(host.sent).toHaveLength(1))
    await later(OVER_MS)

    await button('Front door')
  })

  it('stays for a moment once it ran, and leaves when the hub no longer finds it', async () => {
    answers(() => ok({ tile: lockLocked(1) }))
    await showLock(answered(list({ unit: '' })))

    await press('Unlock: Front door')
    await yes('Unlock')
    await waitFor(() => expect(host.sent).toHaveLength(1))
    await later(1_000)
    await button('Front door')
    await later(OVER_MS)

    expect(screen.queryByRole('button', { name: /^Front door/ })).toBeNull()
  })

  it('says beside its state that it did not run, and can be pressed again', async () => {
    answers(() => {
      throw commandError('refused')
    })
    await showLock(answered(list({ rows: [row(1, null)], matched: 1, unit: '' })))

    await press('Unlock: Front door')
    await yes('Unlock')

    await said('Not run')
    const label = (await button('Front door')).getAttribute('aria-label')
    expect(label).toBe('Front door, Locked, Not run')
    await button('Unlock: Front door')
  })

  it('says beside its state that nobody knows, and offers no second press', async () => {
    answers(() => {
      throw commandError('unknown')
    })
    await showLock(answered(list({ rows: [row(1, null)], matched: 1, unit: '' })))

    await press('Unlock: Front door')
    await yes('Unlock')

    await screen.findAllByText('No answer: it may have run')
    expect((await button('Front door')).getAttribute('aria-label')).toContain('Locked')
    expect(screen.queryByRole('button', { name: /^Unlock: / })).toBeNull()
  })

  it('asks before a garage too, and sends nothing when called off', async () => {
    answers(() => ok())
    host.answers.set(
      'deviceTiles.resolveWidgets',
      answered(list({ rows: [row(1, null)], matched: 1, unit: '' })),
    )
    show({ rule: { kind: 'cover', test: 'active' } }, [garage(1)])

    await press('Open: Garage door')
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }),
    )

    expect(dialog()).toBeNull()
    expect(host.attempts).toHaveLength(0)
  })
})
