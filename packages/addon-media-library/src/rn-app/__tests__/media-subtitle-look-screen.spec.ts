// @vitest-environment jsdom
/** The page of the subtitle look: a ready look, a change in it, and the way back. */
import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, waitFor } from '@testing-library/react'
import { MediaSubtitleLookScreen } from '../MediaSubtitleLookScreen.js'
import { SUBTITLE_PRESETS } from '../media-subtitle-look.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { mountScreen } from './mount.js'

afterEach(cleanup)

const prefs = (subtitleLook: unknown) => ({ subtitleLook })
const saved = (): unknown[] =>
  fakeHost.mutations
    .filter((m) => m.method === 'mediaLibrary.setPlaybackPrefs' || m.method === 'setPlaybackPrefs')
    .map((m) => m.input)

describe('the subtitle look page', () => {
  it('saves a ready look for the person, and offers no way back while nothing differs', async () => {
    const view = mountScreen(createElement(MediaSubtitleLookScreen), {
      'mediaLibrary.getPlaybackPrefs': prefs(null),
    })
    await view.findByText('Applies to you, on all your devices.')
    expect(view.queryByTestId('media-subtitle-reset')).toBeNull()
    fireEvent.click(view.getByTestId('media-subtitle-preset-box'))
    await waitFor(() =>
      expect(saved()).toEqual([{ values: { subtitleLook: SUBTITLE_PRESETS.box } }]),
    )
  })

  it('offers the way back once something was changed, and takes it', async () => {
    const changed = { ...SUBTITLE_PRESETS.box, size: 120 }
    const view = mountScreen(createElement(MediaSubtitleLookScreen), {
      'mediaLibrary.getPlaybackPrefs': prefs(changed),
      'mediaLibrary.setPlaybackPrefs': prefs(SUBTITLE_PRESETS.box),
    })
    fireEvent.click(await view.findByTestId('media-subtitle-reset'))
    await waitFor(() =>
      expect(saved()).toEqual([{ values: { subtitleLook: SUBTITLE_PRESETS.box } }]),
    )
    await waitFor(() => expect(view.queryByTestId('media-subtitle-reset')).toBeNull())
  })
})
