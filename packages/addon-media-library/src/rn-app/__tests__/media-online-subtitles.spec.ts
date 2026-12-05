// @vitest-environment jsdom
/**
 * The online subtitle search, mounted against a fake host: the "Search online" row of the subtitle
 * sheet, the results with their language / release / downloads, the allowance, a pick that downloads
 * and selects the new track, and a typed refusal that names its cause. A pending search is not an
 * empty one.
 */
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, waitFor } from '@testing-library/react'
import { MediaOnlineSubtitleSheet } from '../MediaOnlineSubtitleSheet.js'
import { MediaSubtitleSheet } from '../MediaPlayerSheets.js'
import {
  describeSubtitleError,
  formatCount,
  parseOnlineResults,
  subtitleErrorCode,
} from '../media-online-subtitles.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { mountScreen } from './mount.js'

afterEach(cleanup)

const row = (fileId: number, release: string, downloadCount: number, hashMatch = false) => ({
  id: `r${fileId}`,
  fileId,
  language: 'it',
  release,
  hearingImpaired: false,
  downloadCount,
  hashMatch,
})
const saved = {
  id: 'sub1',
  language: 'it',
  forced: false,
  format: 'srt',
  label: 'Heat.it',
  path: '/subs/heat.it.srt',
}
const quota = { configured: true, remaining: 17, resetAt: null }

function mountSheet(
  hub: Record<string, unknown>,
  handlers: {
    onPicked?: (s: unknown) => void
    onOpenSettings?: () => void
  } = {},
) {
  return mountScreen(
    createElement(MediaOnlineSubtitleSheet, {
      itemId: 'm1',
      language: 'it',
      onPicked: handlers.onPicked ?? (() => undefined),
      onOpenSettings: handlers.onOpenSettings ?? (() => undefined),
      onClose: () => undefined,
    }),
    hub,
  )
}

describe('the "Search online" row', () => {
  it('opens the online search from the subtitle sheet, even with no track at all', () => {
    const onSearchOnline = vi.fn()
    const view = mountScreen(
      createElement(MediaSubtitleSheet, {
        textTracks: [],
        externalSubtitles: [],
        text: null,
        externalId: null,
        delayMs: 0,
        sizeAvailable: false,
        size: 'medium',
        onText: () => undefined,
        onExternal: () => undefined,
        onDelay: () => undefined,
        onSize: () => undefined,
        onSearchOnline,
        onClose: () => undefined,
      }),
    )
    fireEvent.click(view.getByText('Search online'))
    expect(onSearchOnline).toHaveBeenCalledTimes(1)
  })
})

describe('MediaOnlineSubtitleSheet', () => {
  it('shows skeletons while the search is unanswered, then the results and the quota', async () => {
    let release: (v: unknown) => void = () => undefined
    const pending = new Promise((resolve) => {
      release = resolve
    })
    const view = mountSheet({
      'mediaLibrary.searchSubtitles': () => pending,
      'mediaLibrary.subtitleQuota': quota,
    })
    expect(view.getByTestId('media-online-pending')).toBeTruthy()
    expect(view.queryByText(/No .* subtitles found/)).toBeNull()
    release([row(1, 'Heat.1995.BluRay', 1200), row(2, 'Heat.WEB', 90)])
    await view.findByText('Heat.1995.BluRay')
    expect(view.getByText('Heat.WEB')).toBeTruthy()
    expect(view.getByText('Italian · 1.2k')).toBeTruthy()
    await waitFor(() =>
      expect(view.getByTestId('media-online-quota').textContent).toBe('17 downloads left today'),
    )
  })

  it('says "none found" only after an answered search with nothing in it', async () => {
    const view = mountSheet({
      'mediaLibrary.searchSubtitles': [],
      'mediaLibrary.subtitleQuota': quota,
    })
    await view.findByText(/No .* subtitles found for this title/)
  })

  it('downloads the pick, then hands the new track back', async () => {
    const onPicked = vi.fn()
    const view = mountSheet(
      {
        'mediaLibrary.searchSubtitles': [row(7, 'Heat.BluRay', 500)],
        'mediaLibrary.subtitleQuota': quota,
        'mediaLibrary.fetchSubtitle': saved,
      },
      { onPicked },
    )
    fireEvent.click(await view.findByText('Heat.BluRay'))
    await waitFor(() => expect(onPicked).toHaveBeenCalledWith(saved))
    expect(fakeHost.mutations).toContainEqual({
      method: 'fetchSubtitle',
      input: { itemId: 'm1', fileId: 7, language: 'it' },
    })
  })

  it('names not-configured, and an administrator is taken to the settings', async () => {
    const onOpenSettings = vi.fn()
    const view = mountScreen(
      createElement(MediaOnlineSubtitleSheet, {
        itemId: 'm1',
        language: 'it',
        onPicked: () => undefined,
        onOpenSettings,
        onClose: () => undefined,
      }),
      {
        'mediaLibrary.searchSubtitles': () => {
          throw new Error('not-configured: set the API key, username and password')
        },
        'mediaLibrary.subtitleQuota': {
          configured: false,
          remaining: null,
          resetAt: null,
        },
      },
      (host) => {
        host.isAdmin = true
      },
    )
    await view.findByText(/Media > Settings/)
    fireEvent.click(view.getByText('Open settings'))
    expect(onOpenSettings).toHaveBeenCalledTimes(1)
  })

  it('offers no settings action to someone who cannot change them', async () => {
    const view = mountSheet({
      'mediaLibrary.searchSubtitles': () => {
        throw new Error('not-configured: set the API key')
      },
      'mediaLibrary.subtitleQuota': {
        configured: false,
        remaining: null,
        resetAt: null,
      },
    })
    await view.findByText(/administrator adds the OpenSubtitles account/)
    expect(view.queryByText('Open settings')).toBeNull()
  })

  it('says the daily limit is used when a download is refused for it', async () => {
    const view = mountSheet({
      'mediaLibrary.searchSubtitles': [row(7, 'Heat.BluRay', 500)],
      'mediaLibrary.subtitleQuota': {
        configured: true,
        remaining: 0,
        resetAt: null,
      },
      'mediaLibrary.fetchSubtitle': () => {
        throw new Error('quota-exhausted: the daily download quota is used')
      },
    })
    expect((await view.findByTestId('media-online-quota')).textContent).toBe(
      'No downloads left today',
    )
    fireEvent.click(await view.findByText('Heat.BluRay'))
    await view.findByText(/daily download limit is used up/)
  })
})

describe('the typed refusals', () => {
  it('gives every code its own message, and an action only where one exists', () => {
    const codes = [
      'not-configured',
      'quota-exhausted',
      'rate-limited',
      'not-found',
      'rejected',
      'upstream',
      'save-failed',
    ] as const
    const keys = codes.map((code) => describeSubtitleError(code, true).messageKey)
    // upstream shares the generic message with an unreadable answer; the other six are each their own
    expect(new Set(keys).size).toBe(codes.length)
    expect(describeSubtitleError('rate-limited', false).action).toBe('retry')
    expect(describeSubtitleError('quota-exhausted', true).action).toBe('none')
    expect(describeSubtitleError('not-configured', false).action).toBe('none')
    expect(subtitleErrorCode(new Error('tRPC: rejected: login refused (HTTP 401)'))).toBe(
      'rejected',
    )
    expect(subtitleErrorCode(new Error('not-found: no file; upstream said rate-limited: x'))).toBe(
      'not-found',
    )
    expect(subtitleErrorCode(new Error('boom'))).toBe('unknown')
  })

  it('orders results by exact match, then downloads, and formats counts', () => {
    const sorted = parseOnlineResults([row(1, 'a', 10), row(2, 'b', 900), row(3, 'c', 5, true)])
    expect(sorted.map((r) => r.release)).toEqual(['c', 'b', 'a'])
    expect(formatCount(999)).toBe('999')
    expect(formatCount(1200)).toBe('1.2k')
    expect(formatCount(3000)).toBe('3k')
  })
})
