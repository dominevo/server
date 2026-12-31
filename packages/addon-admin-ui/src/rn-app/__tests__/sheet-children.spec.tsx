// @vitest-environment jsdom
/** The sheet of a container: its main child's controls, its other children under them, and back. */
import { QueryClient } from '@tanstack/react-query'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { lampDetail } from '../../dashboards/__fixtures__/details'
import { action, lampOff, lampOn, lockLocked, offline } from '../../dashboards/__fixtures__/tiles'
import { answers, button, dialog, ok, open, pause, yes } from './command-screen'
import { fireDeviceChange, host, resetHost } from './host-stubs/viewer-kit'
import { deviceWidget, type PageHub, servePage } from './page-hub'

const CHILDREN = [11, 12, 13, 14, 15, 16]

function serve(primaryChildId: number | null = 11): PageHub {
  const main = lampOn(11, 'Cabinet')
  const hub = servePage([main], [deviceWidget(10)])
  hub.tiles.set(10, main)
  hub.tiles.set(11, lampOn(11, 'Strip'))
  hub.tiles.set(12, lampOff(12, 'Shelf'))
  hub.tiles.set(13, lockLocked(13, 'Safe'))
  // 14 is not answered: this person may not see it.
  hub.tiles.set(15, { ...offline(15, 'Extractor'), primary: action('turnOn', 'Turn on') })
  // A panel that wants a code: it is typed on the pad of its own sheet.
  hub.tiles.set(16, {
    ...lockLocked(16, 'Panel'),
    kind: 'alarm',
    primary: { ...action('turnOff', 'Disarm'), needsInput: true },
  })
  hub.containers = [{ id: 10, primaryChildId, childIds: CHILDREN }]
  host.answers.set('deviceTiles.getDetail', (input) => {
    const id = Number(Reflect.get(Object(input), 'deviceId'))
    const detail = lampDetail(id, id === 12 ? 'Shelf' : 'Cabinet')
    return { unchanged: false, revision: String(id), detail }
  })
  answers(() => ok())
  host.commands.set('deviceTiles.runControl', () => ok())
  return hub
}

const sheet = (name: string): Promise<HTMLElement> =>
  screen.findByRole('dialog', { name }, { timeout: 3_000 })

async function openSheet(queries?: QueryClient): Promise<HTMLElement> {
  open(queries)
  fireEvent.contextMenu(await button('Cabinet'))
  const shown = await sheet('Cabinet')
  await within(shown).findByTestId('child-12', undefined, { timeout: 3_000 })
  return shown
}

const row = (shown: HTMLElement, id: number): HTMLElement =>
  within(shown).getByTestId(`child-${id}`)
const enter = (shown: HTMLElement, id: number, name: string): void => {
  fireEvent.click(within(row(shown, id)).getByRole('button', { name: new RegExp(`^${name}, `) }))
}
const asked = (): unknown[] => host.sent.map((one) => Reflect.get(Object(one.input), 'ref'))

beforeEach(() => resetHost())
afterEach(() => cleanup())

describe('the children of a container in its sheet', () => {
  it('lists the others that may be seen, under the controls of the main one', async () => {
    serve()
    const shown = await openSheet()
    expect(within(shown).queryByTestId('child-11')).toBeNull()
    expect(within(shown).queryByTestId('child-14')).toBeNull()
    expect(within(shown).getAllByTestId(/^child-/)).toHaveLength(4)
  })

  it('says an offline one is so, and gives it no control', async () => {
    serve()
    const shown = await openSheet()
    expect(row(shown, 15).textContent).toContain('Not reachable')
    expect(within(row(shown, 15)).getAllByRole('button')).toHaveLength(1)
  })

  it('leaves a panel that wants a code to its own sheet', async () => {
    serve()
    const shown = await openSheet()
    expect(within(row(shown, 16)).getAllByRole('button')).toHaveLength(1)
  })

  it('lists every child of a container without a main one', async () => {
    serve(null)
    const shown = await openSheet()
    within(shown).getByTestId('child-11')
  })

  it('switches a child with one command, however fast it is pressed', async () => {
    serve()
    const shown = await openSheet()
    const power = within(row(shown, 12)).getByRole('button', { name: 'Shelf: Turn on' })
    fireEvent.click(power)
    fireEvent.click(power)
    await pause()
    expect(asked()).toEqual([{ kind: 'device', deviceId: 12 }])
  })

  it('asks about a lock among them, by its name, before sending', async () => {
    serve()
    const shown = await openSheet()
    fireEvent.click(within(row(shown, 13)).getByRole('button', { name: 'Unlock' }))
    await within(shown).findByRole('heading', { name: 'Safe' })
    await pause()
    expect(host.sent).toHaveLength(0)
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    await yes('Unlock')
    await pause()
    expect(asked()).toEqual([{ kind: 'device', deviceId: 13 }])
  })

  it('takes nothing for a child while a question is open', async () => {
    serve()
    const shown = await openSheet()
    fireEvent.click(within(row(shown, 13)).getByRole('button', { name: 'Unlock' }))
    await within(shown).findByRole('button', { name: 'Cancel' })
    expect(within(shown).queryByTestId('child-12')).toBeNull()
    expect(host.sent).toHaveLength(0)
  })

  it('opens a child in the same sheet, and goes back to the container', async () => {
    serve()
    const shown = await openSheet()
    const name = within(row(shown, 12)).getByRole('button', { name: /^Shelf, / })
    fireEvent.click(name)
    fireEvent.click(name)
    const child = await sheet('Shelf')
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(within(child).queryAllByTestId(/^child-/)).toHaveLength(0)
    fireEvent.click(within(child).getByRole('button', { name: 'Back to Cabinet' }))
    await sheet('Cabinet')
    expect(host.sent).toHaveLength(0)
  })

  it('takes the back gesture as one step, out of the child first', async () => {
    serve()
    const shown = await openSheet()
    enter(shown, 12, 'Shelf')
    fireEvent.click(within(await sheet('Shelf')).getByTestId('modal-back'))
    await sheet('Cabinet')
  })

  it('opens on the container again after it was closed on a child', async () => {
    serve()
    const shown = await openSheet()
    enter(shown, 12, 'Shelf')
    fireEvent.click(within(await sheet('Shelf')).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(dialog()).toBeNull())
    fireEvent.contextMenu(await button('Cabinet'))
    await sheet('Cabinet')
  })

  it('goes back by itself when the child leaves the container, and drops its question', async () => {
    const hub = serve()
    // Also on the page by itself: its tile stays read when it leaves the container.
    hub.widgets = [deviceWidget(10), deviceWidget(13)]
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const shown = await openSheet(queries)
    enter(shown, 13, 'Safe')
    const child = await sheet('Safe')
    fireEvent.click(await within(child).findByRole('button', { name: 'Unlock' }))
    await within(child).findByRole('button', { name: 'Cancel' })
    hub.containers = [{ id: 10, primaryChildId: 11, childIds: [11, 12] }]
    await queries.invalidateQueries()
    fireDeviceChange(11)
    await waitFor(() => expect(dialog()?.getAttribute('aria-label')).toBe('Cabinet'))
    expect(within(shown).queryByRole('button', { name: 'Cancel' })).toBeNull()
    expect(host.attempts).toHaveLength(0)
  })

  it('acts on the main child from the tile of the container', async () => {
    serve()
    open()
    fireEvent.click(await button('Cabinet'))
    await pause()
    expect(asked()).toEqual([{ kind: 'device', deviceId: 11 }])
  })
})
