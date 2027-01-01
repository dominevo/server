// @vitest-environment jsdom
/** The sheet of a group: the devices in it under its own controls, each opened in place, and back. */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { lampDetail } from '../../dashboards/__fixtures__/details'
import { action, lampOff, lampOn, lockLocked, offline } from '../../dashboards/__fixtures__/tiles'
import { answers, button, ok, open, pause, yes } from './command-screen'
import { fireDeviceChange, host, resetHost } from './host-stubs/viewer-kit'
import { deviceWidget, type PageHub, servePage } from './page-hub'

/** What the hub names as the group's devices; `null` = it names none. */
function serve(memberIds: readonly number[] | null = [21, 22, 23, 24, 20]): PageHub {
  const hub = servePage([lampOn(20, 'Downstairs')], [deviceWidget(20)])
  hub.tiles.set(21, lampOn(21, 'Hall'))
  hub.tiles.set(22, lampOff(22, 'Porch'))
  hub.tiles.set(23, lockLocked(23, 'Gate'))
  hub.tiles.set(24, { ...offline(24, 'Cellar'), primary: action('turnOn', 'Turn on') })
  host.answers.set('deviceTiles.getDetail', (input) => {
    const id = Number(Reflect.get(Object(input), 'deviceId'))
    const detail = lampDetail(id, id === 20 ? 'Downstairs' : 'Porch')
    const named = id === 20 && memberIds !== null ? { memberIds } : {}
    return { unchanged: false, revision: String(id), detail: { ...detail, ...named } }
  })
  answers(() => ok())
  host.commands.set('deviceTiles.runControl', () => ok())
  return hub
}

const sheet = (name: string): Promise<HTMLElement> =>
  screen.findByRole('dialog', { name }, { timeout: 3_000 })

async function openSheet(): Promise<HTMLElement> {
  open()
  fireEvent.contextMenu(await button('Downstairs'))
  return sheet('Downstairs')
}

const row = (shown: HTMLElement, id: number): Promise<HTMLElement> =>
  within(shown).findByTestId(`child-${id}`, undefined, { timeout: 3_000 })
const asked = (): unknown[] => host.sent.map((one) => Reflect.get(Object(one.input), 'ref'))

beforeEach(() => resetHost())
afterEach(() => cleanup())

describe('the devices of a group in its sheet', () => {
  it('lists them in the order of the group, under their own heading, and never the group', async () => {
    serve()
    const shown = await openSheet()
    await row(shown, 24)
    const ids = within(shown)
      .getAllByTestId(/^child-/)
      .map((one) => one.getAttribute('data-testid'))
    expect(ids).toEqual(['child-21', 'child-22', 'child-23', 'child-24'])
    within(shown).getByText('In this group')
    expect(within(shown).queryByText('Also in it')).toBeNull()
  })

  it('reads the tiles of the ones the page did not have', async () => {
    const hub = serve()
    const shown = await openSheet()
    await row(shown, 22)
    expect(hub.asked).toEqual(expect.arrayContaining([21, 22, 23, 24]))
  })

  it('says nothing of devices where the hub names none', async () => {
    const hub = serve(null)
    const shown = await openSheet()
    await within(shown).findByRole('button', { name: 'Chart and details' }, { timeout: 3_000 })
    await pause()
    expect(within(shown).queryAllByTestId(/^child-/)).toHaveLength(0)
    expect(within(shown).queryByText('In this group')).toBeNull()
    expect(hub.asked).not.toContain(21)
  })

  it('leaves out one the hub has no tile of, without a word about it', async () => {
    serve([21, 29])
    const shown = await openSheet()
    await row(shown, 21)
    await pause()
    expect(within(shown).getAllByTestId(/^child-/)).toHaveLength(1)
  })

  it('says an offline one is so, and gives it no control', async () => {
    serve()
    const shown = await openSheet()
    const cellar = await row(shown, 24)
    expect(cellar.textContent).toContain('Not reachable')
    expect(within(cellar).getAllByRole('button')).toHaveLength(1)
  })

  it('switches one of them with one command', async () => {
    serve()
    const shown = await openSheet()
    fireEvent.click(within(await row(shown, 22)).getByRole('button', { name: 'Porch: Turn on' }))
    await pause()
    expect(asked()).toEqual([{ kind: 'device', deviceId: 22 }])
  })

  it('asks about a lock among them, by its name, before sending', async () => {
    serve()
    const shown = await openSheet()
    fireEvent.click(within(await row(shown, 23)).getByRole('button', { name: 'Unlock' }))
    await within(shown).findByRole('heading', { name: 'Gate' })
    await pause()
    expect(host.sent).toHaveLength(0)
    await yes('Unlock')
    await pause()
    expect(asked()).toEqual([{ kind: 'device', deviceId: 23 }])
  })

  it('opens one in the same sheet, and goes back to the group', async () => {
    serve()
    const shown = await openSheet()
    fireEvent.click(within(await row(shown, 22)).getByRole('button', { name: /^Porch, / }))
    const member = await sheet('Porch')
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(within(member).queryAllByTestId(/^child-/)).toHaveLength(0)
    fireEvent.click(within(member).getByRole('button', { name: 'Back to Downstairs' }))
    const back = await sheet('Downstairs')
    await row(back, 22)
  })

  it('reads them no longer once the sheet is closed', async () => {
    const hub = serve()
    const shown = await openSheet()
    await row(shown, 22)
    fireEvent.click(within(shown).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await pause()
    hub.asked.length = 0
    fireDeviceChange(20)
    await waitFor(() => expect(hub.asked).toContain(20))
    expect(hub.asked).not.toContain(21)
  })
})

describe('a member of a group whose tile is not there to be listed', () => {
  /** The read of the members answers as `then` says; the page's own is answered as ever. */
  function members(then: () => unknown): void {
    const hub = serve()
    const answer = host.answers.get('deviceTiles.getTiles')
    host.answers.set('deviceTiles.getTiles', (input) => {
      const ids: readonly number[] = Reflect.get(Object(input), 'deviceIds')
      return ids.includes(23) ? then() : answer?.(input)
    })
    expect(hub.tiles.has(23)).toBe(true)
  }

  it('is said to be still read, never simply left out', async () => {
    members(() => new Promise(() => {}))
    const shown = await openSheet()

    await within(shown).findByText('4 devices are still being read')
    within(shown).getByText('In this group')
  })

  it('is said not to have been read', async () => {
    members(() => {
      throw new Error('no answer')
    })
    const shown = await openSheet()

    await within(shown).findByText('4 devices could not be read', undefined, { timeout: 3_000 })
  })
})
