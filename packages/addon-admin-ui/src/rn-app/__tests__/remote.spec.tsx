// @vitest-environment jsdom
/**
 * The remote of a player in its sheet: the kit's pad. The pad sends and repeats by itself; what is
 * proved here is where the app puts it, and that whatever takes the person away takes the pad away
 * too, which is what ends a held key.
 */
import type { DeviceTile } from '@dominevo/types'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { detailOf } from '../../dashboards/__fixtures__/details'
import { playerPlaying, text } from '../../dashboards/__fixtures__/tiles'
import { button, dialog, open, pause, press } from './command-screen'
import { change, fireDeviceChange, host, resetHost, STUB_REPEAT_MS } from './host-stubs/viewer-kit'
import { type PageHub, servePage } from './page-hub'

const SMALL = { w: 2, h: 1 }

function serve(tile: DeviceTile): PageHub {
  const hub = servePage([tile], undefined, SMALL)
  host.answers.set('deviceTiles.getDetail', () => ({
    unchanged: false,
    revision: 'r',
    detail: detailOf(tile, {
      facts: [{ id: 'source', icon: 'tv', text: text('HDMI 1'), tone: 'muted' }],
    }),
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

describe('the sheet of a player with a remote', () => {
  it('draws the kit pad of the device, beside what the sheet offers already', async () => {
    serve(tv())
    open()
    await openSheet()
    await pad()
    expect(pads()).toHaveLength(1)
    expect(await screen.findByText('HDMI 1')).toBeTruthy()
  })

  it('draws no pad for a player without a remote, or for whoever may only look', async () => {
    const { remote: _, ...plain } = tv()
    serve(plain)
    open()
    await openSheet()
    await pause()
    expect(pads()).toHaveLength(0)
    cleanup()
    resetHost()
    serve(tv({ primaryGated: true, primary: null, rowActions: [] }))
    open()
    await openSheet()
    await pause()
    expect(pads()).toHaveLength(0)
  })

  it('stops a held key when the sheet is closed', async () => {
    serve(tv())
    open()
    await openSheet()
    await pad()
    await hold()
    await press('Close')
    expect(dialog()).toBeNull()
    await stopped()
  })

  it('stops a held key when the device goes offline', async () => {
    const hub = serve(tv())
    open()
    await openSheet()
    await pad()
    await hold()
    hub.tiles.set(1, tv({ state: 'offline' }))
    await act(async () => fireDeviceChange(1))
    await waitFor(() => expect(pads()).toHaveLength(0), { timeout: 3_000 })
    await stopped()
  })

  it('stops a held key when the app goes to the background', async () => {
    serve(tv())
    open()
    await openSheet()
    await pad()
    await hold()
    await later({ frameActive: false })
    await stopped()
  })

  it('stops a held key when the connection drops', async () => {
    serve(tv())
    open()
    await openSheet()
    await pad()
    await hold()
    await later({ status: 'connecting' })
    expect(pads()).toHaveLength(0)
    await stopped()
  })
})
