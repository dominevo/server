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
import { DEFAULT_SUBTITLE_LOOK } from '../media-subtitle-look.js'
import { MediaSubtitleSheet } from '../MediaPlayerSheets.js'
import {
  describeSubtitleError,
  formatCount,
  parseOnlineResults,
  subtitleErrorCode,
} from '../media-online-subtitles.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { Linking } from './host-stubs/react-native.js'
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
const quota = { configured: true, account: 'set', remaining: 17, resetAt: null }

function mountSheet(
  hub: Record<string, unknown>,
  handlers: {
    onPicked?: (s: unknown, stay: boolean) => void
    onOpenSettings?: () => void
  } = {},
  isAdmin = false,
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
    (host) => {
      host.isAdmin = isAdmin
    },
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
        look: {
          look: DEFAULT_SUBTITLE_LOOK,
          customised: false,
          source: 'hub',
          preview: () => undefined,
          change: () => undefined,
          pick: () => undefined,
          reset: () => undefined,
        },
        drawing: 'app',
        panelWidth: 0,
        onHeight: () => undefined,
        onMoreLook: () => undefined,
        onText: () => undefined,
        onExternal: () => undefined,
        onDelay: () => undefined,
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
    await waitFor(() => expect(onPicked).toHaveBeenCalledWith(saved, false))
    expect(fakeHost.mutations).toContainEqual({
      method: 'fetchSubtitle',
      input: { itemId: 'm1', fileId: 7, language: 'it' },
    })
  })

  it('a build without the key says so, and sends nobody to the settings', async () => {
    const view = mountSheet(
      {
        'mediaLibrary.searchSubtitles': () => {
          throw new Error('not-configured: this build has no key for the service')
        },
        'mediaLibrary.subtitleQuota': {
          configured: false,
          account: 'none',
          remaining: null,
          resetAt: null,
        },
      },
      {},
      true,
    )
    await view.findByText(/not available in this installation/)
    expect(view.queryByText('Open settings')).toBeNull()
    expect(view.queryByText('Sign in for more')).toBeNull()
  })

  it('says the daily limit is used when a download is refused for it', async () => {
    const view = mountSheet({
      'mediaLibrary.searchSubtitles': [row(7, 'Heat.BluRay', 500)],
      'mediaLibrary.subtitleQuota': {
        configured: true,
        account: 'set',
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
    expect(describeSubtitleError('not-configured', true).action).toBe('none')
    expect(describeSubtitleError('rejected', true).action).toBe('settings')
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

const anonymous = { configured: true, account: 'none', remaining: 3, resetAt: null }
const refused = { configured: true, account: 'refused', remaining: 4, resetAt: null }

describe('without an account', () => {
  it('says how many of the 5 are left, and offers an administrator to sign in', async () => {
    const onOpenSettings = vi.fn()
    const view = mountSheet(
      { 'mediaLibrary.searchSubtitles': [], 'mediaLibrary.subtitleQuota': anonymous },
      { onOpenSettings },
      true,
    )
    expect((await view.findByTestId('media-online-quota')).textContent).toBe(
      '3 of 5 downloads left today',
    )
    fireEvent.click(view.getByText('Sign in for more'))
    expect(onOpenSettings).toHaveBeenCalledTimes(1)
  })

  it('offers no sign-in to someone who cannot change the settings, nor with an account', async () => {
    const view = mountSheet({
      'mediaLibrary.searchSubtitles': [],
      'mediaLibrary.subtitleQuota': anonymous,
    })
    await view.findByTestId('media-online-quota')
    expect(view.queryByText('Sign in for more')).toBeNull()
    cleanup()
    const signed = mountSheet(
      { 'mediaLibrary.searchSubtitles': [], 'mediaLibrary.subtitleQuota': quota },
      {},
      true,
    )
    await signed.findByTestId('media-online-quota')
    expect(signed.queryByText('Sign in for more')).toBeNull()
  })
})

describe('a refused account', () => {
  it('is said as such, with the settings for an administrator', async () => {
    const onOpenSettings = vi.fn()
    const view = mountSheet(
      { 'mediaLibrary.searchSubtitles': [], 'mediaLibrary.subtitleQuota': refused },
      { onOpenSettings },
      true,
    )
    await view.findByText(/account was refused.*not the e-mail address/)
    expect(view.getByTestId('media-online-quota').textContent).toBe('4 of 5 downloads left today')
    fireEvent.click(view.getByText('Open settings'))
    expect(onOpenSettings).toHaveBeenCalledTimes(1)
  })

  it('found out by a download keeps the sheet open on the notice', async () => {
    const onPicked = vi.fn()
    let answer = { ...quota }
    const view = mountSheet(
      {
        'mediaLibrary.searchSubtitles': [row(7, 'Heat.BluRay', 500)],
        'mediaLibrary.subtitleQuota': () => answer,
        'mediaLibrary.fetchSubtitle': () => {
          answer = { ...refused }
          return saved
        },
      },
      { onPicked },
    )
    await view.findByTestId('media-online-quota')
    fireEvent.click(await view.findByText('Heat.BluRay'))
    await waitFor(() => expect(onPicked).toHaveBeenCalledWith(saved, true))
    await view.findByText(/account was refused/)
  })
})

describe('the language of the search', () => {
  const languages = (container: HTMLElement): string[] =>
    [...container.querySelectorAll('[data-select="Language"] button')]
      .slice(1)
      .map((button) => button.textContent ?? '')

  it("is the person's, first and marked in the list", async () => {
    const view = mountSheet({
      'mediaLibrary.searchSubtitles': [],
      'mediaLibrary.subtitleQuota': quota,
    })
    const select = view.container.querySelector('[data-select="Language"]')
    expect(select?.getAttribute('data-value')).toBe('it')
    expect(languages(view.container)[0]).toBe('ItalianYour language')
    expect(languages(view.container)).toContain('English')
    expect(languages(view.container).filter((label) => label.startsWith('Italian'))).toHaveLength(1)
  })

  it('searches again in the one picked, stores nothing, and downloads in the row language', async () => {
    const onPicked = vi.fn()
    const view = mountSheet(
      {
        'mediaLibrary.searchSubtitles': (input: unknown) =>
          JSON.stringify(input).includes('"fr"')
            ? [{ ...row(8, 'Heat.French', 3), language: 'fr' }]
            : [],
        'mediaLibrary.subtitleQuota': quota,
        'mediaLibrary.fetchSubtitle': saved,
      },
      { onPicked },
    )
    await view.findByText(/No Italian subtitles found/)
    fireEvent.click(view.getByText('French'))
    fireEvent.click(await view.findByText('Heat.French'))
    await waitFor(() => expect(onPicked).toHaveBeenCalled())
    expect(fakeHost.mutations.map((mutation) => mutation.method)).toEqual(['fetchSubtitle'])
    expect(fakeHost.mutations[0]?.input).toEqual({ itemId: 'm1', fileId: 8, language: 'fr' })
  })

  it('stays usable while the search is unanswered and after it failed', async () => {
    const pending = mountSheet({
      'mediaLibrary.searchSubtitles': () => new Promise(() => undefined),
      'mediaLibrary.subtitleQuota': quota,
    })
    expect(pending.getByTestId('media-online-pending')).toBeTruthy()
    expect(pending.getByText('French')).toBeTruthy()
    cleanup()
    const failed = mountSheet({
      'mediaLibrary.searchSubtitles': () => {
        throw new Error('upstream: failed')
      },
      'mediaLibrary.subtitleQuota': quota,
    })
    await failed.findByText(/did not answer/)
    expect(failed.getByText('French')).toBeTruthy()
  })
})

describe('the credit', () => {
  for (const [state, search] of [
    ['results', [row(1, 'Heat.BluRay', 1)]],
    ['no result', []],
  ] as const) {
    it(`is shown with its link with ${state}`, async () => {
      Linking.opened.length = 0
      const view = mountSheet({
        'mediaLibrary.searchSubtitles': search,
        'mediaLibrary.subtitleQuota': quota,
      })
      fireEvent.click(view.getByText('Subtitles provided by OpenSubtitles.com'))
      expect(Linking.opened).toEqual(['https://opensubtitles.com'])
    })
  }
})
