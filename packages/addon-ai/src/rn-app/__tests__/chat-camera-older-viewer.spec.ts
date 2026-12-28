// @vitest-environment jsdom
/** On a viewer that cannot open a device, the picture of a camera is a picture and nothing to press. */
import { act, cleanup, fireEvent, type RenderResult, render } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CameraPictures } from '../CameraPictures.js'
import { CameraPicturesProvider } from '../use-camera-pictures.js'
import { host, resetHost } from './host-stubs/fake-host.js'

vi.mock('react-native', async () => (await import('./host-stubs/fake-host.js')).reactNative)
vi.mock('@dominevo/viewer-kit', async () => ({
  ...(await import('./host-stubs/fake-host.js')).kit,
  useKitOpenDevice: undefined,
}))

beforeEach(() => {
  resetHost()
  host.pictureLink = (deviceId) => ({
    deviceId,
    url: '/snapshot/7?sig=1',
    capturedAt: Date.now(),
    ageMs: 0,
    expiresAt: Date.now() + 120_000,
    stateReason: null,
  })
})
afterEach(cleanup)

it('shows it, named, with no press', async () => {
  const block = {
    type: 'pictures' as const,
    cameras: [
      { deviceId: 7, name: 'Giardino', picture: 'now' as const, takenAt: '21:14', why: null },
    ],
  }
  const view = await act(
    async (): Promise<RenderResult> =>
      render(createElement(CameraPicturesProvider, null, createElement(CameraPictures, { block }))),
  )
  expect(view.queryAllByTestId('camera-image')).toHaveLength(1)
  const frame = view.getByTestId('chat-camera')
  expect(frame.getAttribute('data-role')).toBeNull()
  expect(frame.getAttribute('aria-label')).toMatch(/^Giardino · \d\d:\d\d$/)
  fireEvent.click(frame)
  expect(host.opened).toEqual([])
})
