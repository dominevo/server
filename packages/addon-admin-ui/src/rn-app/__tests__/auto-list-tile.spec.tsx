// @vitest-environment jsdom
/** An automatic list as a card: what the hub found, and never "nothing" for what did not answer. */
import type { ResolvedWidget } from '@dominevo/types'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { widget } from '../../dashboards/__fixtures__/documents'
import { lampOff, lampOn } from '../../dashboards/__fixtures__/tiles'
import { answers, button, dialog, ok, open, press, said } from './command-screen'
import { host, resetHost } from './host-stubs/viewer-kit'
import { servePage } from './page-hub'

beforeEach(() => resetHost())
afterEach(() => cleanup())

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
