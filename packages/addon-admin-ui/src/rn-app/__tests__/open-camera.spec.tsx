// @vitest-environment jsdom
/** A camera's page is the viewer's own: asked from its tile and its sheet, never a live view. */
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { widget } from '../../dashboards/__fixtures__/documents'
import { camera } from '../../dashboards/__fixtures__/tiles'
import { button, open, pause } from './command-screen'
import { host, resetHost } from './host-stubs/viewer-kit'
import { servePage } from './page-hub'

const NAME = 'Entrance'
const serve = (live: 'auto' | 'never' = 'never', size = { w: 2, h: 2 }) =>
  servePage([camera(2, NAME)], [widget('camwidget', 'camera', [2], { live })], size)

const playing = (): string | null => screen.getByTestId('picture').getAttribute('data-playing')

beforeEach(() => resetHost())
afterEach(() => cleanup())

describe('the page of a camera', () => {
  it('is opened by a tap on its picture, which starts nothing live', async () => {
    serve()
    open()
    fireEvent.click(await button(NAME))
    await pause()
    expect(host.opened).toEqual([2])
    expect(playing()).toBe('false')
    expect(host.attempts).toHaveLength(0)
  })

  it('is not opened where a tap plays the picture in the tile', async () => {
    serve('auto')
    open()
    fireEvent.click(await button(NAME))
    await pause()
    expect(host.opened).toEqual([])
    expect(playing()).toBe('true')
  })

  it('is opened by a tap on a picture that already plays by itself', async () => {
    host.pictureState = 'live'
    serve('auto')
    open()
    fireEvent.click(await button(NAME))
    await pause()
    expect(host.opened).toEqual([2])
    expect(playing()).toBe('false')
  })

  it('says to try again while the viewer is not ready', async () => {
    host.openAnswer = 'pending'
    serve()
    open()
    fireEvent.click(await button(NAME))
    await pause()
    expect(host.notices).toEqual(['Not yet: try again in a moment'])
  })

  it('is opened by a tap on a small tile', async () => {
    serve('never', { w: 1, h: 1 })
    open()
    fireEvent.click(await button(NAME))
    await pause()
    expect(host.opened).toEqual([2])
  })

  it('is opened from the sheet', async () => {
    serve('auto')
    open()
    fireEvent.contextMenu(await button(NAME))
    const sheet = await screen.findByRole('dialog', { name: NAME })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Open the camera' }))
    expect(host.opened).toEqual([2])
    expect(host.notices).toEqual([])
  })

  it('says why when the viewer does not open it', async () => {
    host.openAnswer = 'unavailable'
    serve()
    open()
    fireEvent.click(await button(NAME))
    await pause()
    expect(host.notices).toEqual(['This camera cannot be opened'])
  })
})
