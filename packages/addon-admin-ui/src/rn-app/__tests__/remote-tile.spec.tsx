// @vitest-environment jsdom
/**
 * The remote of a player as a tile of four by four: the same pad as in the sheet, on the page. The
 * name opens the sheet and the keys do not, and whatever takes the person away takes the pad away.
 */
import type { DeviceTile } from '@dominevo/types'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { detailOf } from '../../dashboards/__fixtures__/details'
import { lockLocked, playerPlaying } from '../../dashboards/__fixtures__/tiles'
import { button, dialog, open, pause } from './command-screen'
import { change, host, resetHost, STUB_REPEAT_MS } from './host-stubs/viewer-kit'
import { againWidget, type Cells, deviceWidget, type PageHub, servePage } from './page-hub'

const BIG: Cells = { w: 4, h: 4 }
const SMALL: Cells = { w: 2, h: 1 }

function serve(tile: DeviceTile, cells: Cells): PageHub {
  const hub = servePage([tile], undefined, cells)
  host.answers.set('deviceTiles.getDetail', () => ({
    unchanged: false,
    revision: 'r',
    detail: detailOf(tile),
  }))
  return hub
}

const tv = (over: Partial<DeviceTile> = {}): DeviceTile => ({ ...playerPlaying(1, 'TV'), ...over })
const pads = (): HTMLElement[] => screen.queryAllByTestId('remote-pad-1')
const pad = async (): Promise<HTMLElement> =>
  screen.findByTestId('remote-pad-1', {}, { timeout: 3_000 })
const openSheet = async (): Promise<void> => {
  fireEvent.contextMenu(await button('TV'))
  await screen.findByRole('dialog', { name: 'TV' }, { timeout: 3_000 })
}

/** A finger left on a key: it repeats until something ends it. */
async function hold(): Promise<void> {
  fireEvent.pointerDown(screen.getByRole('button', { name: 'Up' }))
  await pause(STUB_REPEAT_MS * 6)
  expect(host.keys.length).toBeGreaterThan(0)
}

/** Nothing repeats any more. */
async function stopped(): Promise<void> {
  await pause(STUB_REPEAT_MS * 4)
  const before = host.keys.length
  await pause(STUB_REPEAT_MS * 8)
  expect(host.keys).toHaveLength(before)
}

const later = async (next: Parameters<typeof change>[0]): Promise<void> => {
  await act(async () => change(next))
}

beforeEach(() => resetHost())
afterEach(() => cleanup())

describe('the remote on a tile of four by four', () => {
  it('draws the pad in the tile, and no tile smaller than that does', async () => {
    serve(tv(), BIG)
    open()
    await pad()
    cleanup()
    resetHost()
    for (const cells of [SMALL, { w: 4, h: 3 }, { w: 2, h: 4 }]) {
      serve(tv(), cells)
      open()
      await button('TV')
      expect(pads()).toHaveLength(0)
      cleanup()
      resetHost()
    }
  })

  it('keeps the tile as it was for a player that is offline, only looked at or no remote', async () => {
    const { remote: _, ...plain } = tv()
    const looked = tv({ primaryGated: true, primary: null, rowActions: [] })
    for (const one of [tv({ state: 'offline' }), looked, plain]) {
      serve(one, BIG)
      open()
      await button('TV')
      await pause()
      expect(pads()).toHaveLength(0)
      cleanup()
      resetHost()
    }
  })

  it('opens the sheet from the name, never from the keys, and sends nothing by it', async () => {
    serve(tv(), BIG)
    open()
    const keys = await pad()
    fireEvent.contextMenu(keys)
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Up' }))
    fireEvent.click(keys)
    await pause()
    expect(dialog()).toBeNull()
    await openSheet()
    expect(host.attempts).toHaveLength(0)
    expect(host.keys).toHaveLength(0)
  })

  it('stops a held key when the page changes', async () => {
    const hub = serve(tv(), BIG)
    hub.more = [againWidget(1)]
    hub.widgets = [...hub.widgets]
    open()
    await pad()
    await hold()
    fireEvent.click(await screen.findByRole('tab', { name: 'Upstairs' }))
    await stopped()
  })

  it('stops a held key when the app goes to the background', async () => {
    serve(tv(), BIG)
    open()
    await pad()
    await hold()
    await later({ frameActive: false })
    await stopped()
  })

  it('stops a held key when the connection drops', async () => {
    serve(tv(), BIG)
    open()
    await pad()
    await hold()
    await later({ status: 'connecting' })
    expect(pads()).toHaveLength(0)
    await stopped()
  })

  it('offers the sheet instead of a pad taller than the tile', async () => {
    serve(tv(), BIG)
    host.heights.set('remote-room', 300)
    host.heights.set('remote-keys', 440)
    open()
    fireEvent.click(
      await screen.findByRole('button', { name: 'Open the remote' }, { timeout: 3_000 }),
    )
    await screen.findByRole('dialog', { name: 'TV' }, { timeout: 3_000 })
    // The one of the sheet, which scrolls; none is left cut in the tile.
    expect(pads()).toHaveLength(1)
  })

  it('takes its pad away under a sheet and a question, and ends a held key', async () => {
    const hub = serve(tv(), BIG)
    hub.tiles.set(2, lockLocked(2, 'Front door'))
    hub.widgets = [...hub.widgets, deviceWidget(2)]
    open()
    await pad()
    await hold()
    fireEvent.click(await button('Front door'))
    await screen.findByRole('dialog', { name: 'Unlock Front door?' })
    expect(pads()).toHaveLength(0)
    await stopped()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await pad()
    await hold()
    await openSheet()
    // Only the sheet's own, which is inside the dialog.
    expect(pads()).toHaveLength(1)
    expect(dialog()?.contains(pads()[0] ?? null)).toBe(true)
    await stopped()
  })

  it('takes its pad away under the choice of dashboards', async () => {
    serve(tv(), BIG)
    open()
    await pad()
    fireEvent.click(screen.getByRole('tab', { name: /opens your dashboards/ }))
    await screen.findByRole('dialog')
    expect(pads()).toHaveLength(0)
  })
})
