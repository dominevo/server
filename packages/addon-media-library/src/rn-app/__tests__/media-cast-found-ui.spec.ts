// @vitest-environment jsdom
/**
 * The TVs found on the network in the "Play on" sheet, mounted against a fake host: who sees them,
 * what each state of the search says, adding one, and when the hub is asked and no longer asked.
 */
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { MediaCastSheet, type CastRequest } from '../MediaCastSheet.js'
import { EN } from '../i18n/en.js'
import { ADD_DEADLINE_MS, ADDED_WAIT_MS, TV_SEARCH_POLL_MS } from '../use-found-tvs.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { setKitSheetIconButton } from './host-stubs/viewer-kit.js'
import { mountScreen } from './mount.js'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  setKitSheetIconButton(false)
})

const text = (key: string): string => EN.strings[key] ?? key
const tv = (deviceId: number, name: string, over: Record<string, unknown> = {}) => ({
  deviceId,
  name,
  state: 'idle',
  awaitingFirstReading: false,
  busy: false,
  sessionId: null,
  ...over,
})
const found = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id,
  name,
  model: 'VX-43',
  addonId: 'provider-dlna',
  addonName: 'DLNA',
  playsVideo: true,
  ...over,
})
const search = (over: Record<string, unknown> = {}) => ({
  state: 'finished',
  startedAt: 1,
  finishedAt: 2,
  providers: 'available',
  found: [],
  notSearched: [],
  switchedOff: [],
  ...over,
})
const SEARCHING = search({ state: 'searching', finishedAt: null, found: null })
const ADMIN_METHODS = ['startTvSearch', 'getTvSearch', 'addFoundTv']

interface Mounted {
  readonly view: ReturnType<typeof mountScreen>
  /** Every admin method asked of the hub, in order. */
  readonly asked: string[]
  readonly setRequest: (request: CastRequest | null) => void
}
const REQUEST: CastRequest = { itemId: 'm1', title: 'The Ash Lighthouse', positionMs: 0 }
let current: CastRequest | null = REQUEST
function Sheet(): React.JSX.Element {
  return createElement(MediaCastSheet, {
    request: current,
    onClose: () => undefined,
    onStarted: () => undefined,
    onOpenRemote: () => undefined,
  })
}
type Answers = Record<string, unknown>
function mount(hub: Answers, isAdmin = true): Mounted {
  current = REQUEST
  const asked: string[] = []
  const spied: Answers = {}
  for (const method of ADMIN_METHODS) {
    const key = `deviceManager.${method}`
    const given = hub[key]
    spied[key] = (input: Readonly<Record<string, unknown>>) => {
      asked.push(method)
      return typeof given === 'function' ? given(input) : (given ?? null)
    }
  }
  const view = mountScreen(
    createElement(Sheet),
    { 'auth.me': { id: 'u1' }, 'mediaCast.listTargets': [], ...hub, ...spied },
    (host) => {
      host.isAdmin = isAdmin
    },
  )
  const setRequest = (request: CastRequest | null): void => {
    current = request
    view.again()
  }
  return { view, asked, setRequest }
}
const settle = async (ms = 20): Promise<void> => {
  await act(async () => {
    await new Promise((done) => setTimeout(done, ms))
  })
}
const LIVING = tv(1, 'Living room TV')
const STUDY = tv(2, 'Study TV')
const adds = () => fakeHost.mutations.filter((m) => m.method === 'addFoundTv')

describe('who sees the TVs found on the network', () => {
  it('anybody else sees only the TVs that are there, and no admin method is asked', async () => {
    const { view, asked } = mount(
      {
        'mediaCast.listTargets': [LIVING],
        'deviceManager.startTvSearch': search({ found: [found('a', 'Bedroom TV')] }),
      },
      false,
    )
    await view.findByText('Living room TV')
    await settle()
    expect(asked).toEqual([])
    expect(view.queryByText('Bedroom TV')).toBeNull()
    expect(view.queryByText(text('media.cast.found.title'))).toBeNull()
    expect(view.queryByTestId('media-cast-search-again')).toBeNull()
  })

  it('anybody else with no TV is told to ask an administrator', async () => {
    const { view, asked } = mount({}, false)
    expect((await view.findByTestId('media-cast-none')).textContent).toBe(
      'No TV to play on yet. Ask an administrator to add one.',
    )
    expect(asked).toEqual([])
  })

  it('an administrator sees them after the known ones, each naming its add-on', async () => {
    const { view } = mount({
      'mediaCast.listTargets': [LIVING, STUDY],
      'deviceManager.startTvSearch': search({
        found: [
          found('a', 'Bedroom TV'),
          found('b', 'Bedroom TV', { model: null, addonName: 'Chromecast' }),
        ],
      }),
    })
    expect(await view.findByText('VX-43 · DLNA')).toBeTruthy()
    expect(view.getByText('Chromecast')).toBeTruthy()
    expect(view.getAllByText('Bedroom TV').length).toBe(2)
    expect(view.getAllByLabelText('Add Bedroom TV').length).toBe(2)
    const known = view.getByText('Study TV')
    const heading = view.getByText(text('media.cast.found.title'))
    expect(known.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('with no TV added yet, it says one of the found ones can be', async () => {
    const { view } = mount({
      'deviceManager.startTvSearch': search({ found: [found('a', 'Bedroom TV')] }),
    })
    expect(await view.findByText(text('media.cast.noneFound'))).toBeTruthy()
    expect(view.getByTestId('media-cast-start').hasAttribute('disabled')).toBe(true)
  })
})

describe('the state of the search', () => {
  it('while it runs the known TVs can be used, and nothing says "none found"', async () => {
    const { view } = mount({
      'mediaCast.listTargets': [LIVING, STUDY],
      'mediaCast.start': () => new Promise(() => undefined),
      'deviceManager.startTvSearch': SEARCHING,
      'deviceManager.getTvSearch': SEARCHING,
    })
    expect(await view.findByText(text('media.cast.found.searching'))).toBeTruthy()
    fireEvent.click(view.getByTestId('media-cast-target-2'))
    fireEvent.click(view.getByText('Play on Study TV'))
    await waitFor(() =>
      expect(fakeHost.mutations.filter((m) => m.method === 'start').length).toBe(1),
    )
  })

  it('with no TV added and the search running it is looking, not "none"', async () => {
    const { view } = mount({
      'deviceManager.startTvSearch': SEARCHING,
      'deviceManager.getTvSearch': SEARCHING,
    })
    expect(await view.findByText(text('media.cast.searching'))).toBeTruthy()
    expect(view.queryByTestId('media-cast-none')).toBeNull()
  })

  it('nothing found is said when the search answered, with "Search again"', async () => {
    let round = 0
    const { view, asked } = mount({
      'deviceManager.startTvSearch': () => {
        round += 1
        return round === 1 ? search() : search({ found: [found('a', 'Bedroom TV')] })
      },
    })
    expect((await view.findByTestId('media-cast-none')).textContent).toBe(
      text('media.cast.noneAdmin'),
    )
    fireEvent.click(view.getByTestId('media-cast-search-again'))
    expect(await view.findByText('Bedroom TV')).toBeTruthy()
    expect(asked.filter((m) => m === 'startTvSearch').length).toBe(2)
  })

  it('nothing found beside known TVs adds nothing to the sheet but the search in its header', async () => {
    const { view } = mount({
      'mediaCast.listTargets': [LIVING],
      'deviceManager.startTvSearch': search(),
    })
    await view.findByText('Living room TV')
    await waitFor(() =>
      expect(view.getByTestId('media-cast-search-again').hasAttribute('disabled')).toBe(false),
    )
    expect(view.queryByText(text('media.cast.found.title'))).toBeNull()
  })

  it.each([
    ['failed', search({ state: 'failed', found: null }), 'media.cast.found.searchFailed'],
    ['idle', search({ state: 'idle', found: null }), 'media.cast.found.unknown'],
    ['no answer', null, 'media.cast.found.unknown'],
    ['off', search({ providers: 'off' }), 'media.cast.found.addonOff'],
    ['no add-on', search({ providers: 'none' }), 'media.cast.found.noAddon'],
  ])('%s is its own state, never "none found"', async (_name, answer, key) => {
    const { view } = mount({ 'deviceManager.startTvSearch': answer })
    expect(await view.findByText(text(key))).toBeTruthy()
    expect(view.queryByTestId('media-cast-none')).toBeNull()
    expect(view.getByTestId('media-cast-search-again')).toBeTruthy()
  })

  it('a search that throws is "unknown", and the known TVs stay', async () => {
    const { view } = mount({
      'mediaCast.listTargets': [LIVING],
      'deviceManager.startTvSearch': () => {
        throw new Error('offline')
      },
    })
    expect(await view.findByText(text('media.cast.found.unknown'))).toBeTruthy()
    expect(view.getByText('Living room TV')).toBeTruthy()
  })

  it('an add-on that could not search is named', async () => {
    const { view } = mount({
      'deviceManager.startTvSearch': search({ notSearched: ['Chromecast', 'DLNA'] }),
    })
    expect(await view.findByText(/Chromecast, DLNA/)).toBeTruthy()
    expect(view.queryByTestId('media-cast-none')).toBeNull()
  })

  const FAILED = 'There may be other TVs: the search did not work with Chromecast.'
  const OFF = 'DLNA is switched off: its TVs are not searched.'
  it.each([
    ['off only', { switchedOff: ['DLNA'] }, [OFF]],
    ['failed only', { notSearched: ['Chromecast'] }, [FAILED]],
    ['both', { notSearched: ['Chromecast'], switchedOff: ['DLNA'] }, [FAILED, OFF]],
    [
      'two off',
      { switchedOff: ['DLNA', 'Other'] },
      [OFF, 'Other is switched off: its TVs are not searched.'],
    ],
  ])('add-ons not asked, %s: each sentence names only its own', async (_name, over, sentences) => {
    for (const targets of [[LIVING], []]) {
      const { view } = mount({
        'mediaCast.listTargets': targets,
        'deviceManager.startTvSearch': search(over),
      })
      await view.findByText(sentences[0] ?? '')
      const said = [
        ...view.queryAllByTestId('media-cast-found-note'),
        ...view.queryAllByTestId('media-cast-found-off'),
      ]
      expect(said.map((line) => line.textContent)).toEqual(sentences)
      cleanup()
    }
  })

  it('an add-on that is off is not said while the search runs', async () => {
    const { view } = mount({
      'mediaCast.listTargets': [LIVING],
      'deviceManager.startTvSearch': { ...SEARCHING, switchedOff: ['DLNA'] },
      'deviceManager.getTvSearch': { ...SEARCHING, switchedOff: ['DLNA'] },
    })
    await view.findByText(text('media.cast.found.searching'))
    expect(view.queryByTestId('media-cast-found-off')).toBeNull()
  })

  it('follows the search until it is over, then stops asking', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let reads = 0
    const { view, asked } = mount({
      'deviceManager.startTvSearch': SEARCHING,
      'deviceManager.getTvSearch': () => {
        reads += 1
        return reads < 3 ? SEARCHING : search({ found: [found('a', 'Bedroom TV')] })
      },
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4 * TV_SEARCH_POLL_MS)
    })
    expect(view.getByText('Bedroom TV')).toBeTruthy()
    const before = asked.length
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10 * TV_SEARCH_POLL_MS)
    })
    expect(asked.length).toBe(before)
  })

  it('a late read of the search before does not end the new one', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let reads = 0
    let starts = 0
    let answerLate: (raw: unknown) => void = () => undefined
    const { view, asked } = mount({
      'mediaCast.listTargets': [LIVING],
      'deviceManager.startTvSearch': () => {
        starts += 1
        return { ...SEARCHING, startedAt: starts }
      },
      'deviceManager.getTvSearch': () => {
        reads += 1
        if (reads === 1) throw new Error('offline')
        if (reads === 2)
          return new Promise((resolve) => {
            answerLate = resolve
          })
        return reads < 5
          ? { ...SEARCHING, startedAt: starts }
          : search({ startedAt: starts, found: [found('a', 'Bedroom TV')] })
      },
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2 * TV_SEARCH_POLL_MS + 200)
    })
    expect(reads).toBe(2)
    fireEvent.click(view.getByTestId('media-cast-search-again'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50)
    })
    expect(starts).toBe(2)
    answerLate(search({ startedAt: 1 }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50)
    })
    expect(view.getByText(text('media.cast.found.searching'))).toBeTruthy()
    const before = asked.length
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5 * TV_SEARCH_POLL_MS)
    })
    expect(asked.length).toBeGreaterThan(before)
    expect(view.getByText('Bedroom TV')).toBeTruthy()
  })

  it('is no longer read once the sheet is closed, and searched anew when it opens again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { asked, setRequest } = mount({
      'deviceManager.startTvSearch': SEARCHING,
      'deviceManager.getTvSearch': SEARCHING,
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2 * TV_SEARCH_POLL_MS)
    })
    expect(asked).toContain('getTvSearch')
    act(() => setRequest(null))
    const before = asked.length
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10 * TV_SEARCH_POLL_MS)
    })
    expect(asked.length).toBe(before)
    act(() => setRequest(REQUEST))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(asked[before]).toBe('startTvSearch')
  })

  it('does not show the finds of the last time while the new search has not answered', async () => {
    let first = true
    const { view, setRequest } = mount({
      'deviceManager.startTvSearch': () => {
        if (!first) return new Promise(() => undefined)
        first = false
        return search({ found: [found('a', 'Bedroom TV')] })
      },
    })
    await view.findByText('Bedroom TV')
    act(() => setRequest(null))
    act(() => setRequest(REQUEST))
    expect(await view.findByText(text('media.cast.searching'))).toBeTruthy()
    expect(view.queryByText('Bedroom TV')).toBeNull()
  })

  it("uses the kit's header button where the viewer has it", async () => {
    setKitSheetIconButton(true)
    const { view } = mount({
      'mediaCast.listTargets': [LIVING],
      'deviceManager.startTvSearch': search(),
    })
    await view.findByText('Living room TV')
    const button = view.getByTestId('media-cast-search-again')
    expect(button.dataset.kit).toBe('sheet-icon-button')
    expect(button.getAttribute('aria-label')).toBe('Search again')
  })
})

describe('adding a found TV', () => {
  const FOUND = search({ found: [found('a', 'Bedroom TV'), found('b', 'Kitchen TV')] })
  const NEW = tv(9, 'Bedroom TV')

  it('two taps are one add; only that row is busy', async () => {
    const { view } = mount({
      'mediaCast.listTargets': [LIVING, STUDY],
      'deviceManager.startTvSearch': FOUND,
      'deviceManager.addFoundTv': () => new Promise(() => undefined),
    })
    const button = await view.findByLabelText('Add Bedroom TV')
    // the same tick: nothing was drawn again in between
    act(() => {
      button.click()
      button.click()
    })
    await settle()
    expect(adds().map((m) => m.input)).toEqual([{ id: 'a' }])
    expect(view.getByLabelText('Add Bedroom TV').getAttribute('aria-busy')).toBe('true')
    expect(view.getByLabelText('Add Bedroom TV').hasAttribute('disabled')).toBe(true)
    expect(view.getByLabelText('Add Kitchen TV').hasAttribute('disabled')).toBe(false)
    fireEvent.click(view.getByTestId('media-cast-target-1'))
    expect(view.getByText('Play on Living room TV')).toBeTruthy()
  })

  it('stays busy until the hub has read it, then is in the list, chosen, and nothing starts', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let targets: unknown[] = [LIVING, STUDY]
    const { view } = mount({
      'mediaCast.listTargets': () => targets,
      'deviceManager.startTvSearch': FOUND,
      'deviceManager.addFoundTv': () => {
        targets = [LIVING, STUDY, { ...NEW, state: 'unknown', awaitingFirstReading: true }]
        return { ok: true, deviceId: 9, alreadyAdded: false }
      },
    })
    fireEvent.click(await view.findByLabelText('Add Bedroom TV'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000)
    })
    expect(view.getByLabelText('Add Bedroom TV').getAttribute('aria-busy')).toBe('true')
    expect(view.queryByTestId('media-cast-target-9')).toBeNull()
    targets = [LIVING, STUDY, NEW]
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000)
    })
    expect(view.queryByLabelText('Add Bedroom TV')).toBeNull()
    expect(view.getByTestId('media-cast-target-9').dataset.selected).toBe('true')
    expect(view.getByText('Just added. Ready.')).toBeTruthy()
    expect(view.getByText('Play on Bedroom TV')).toBeTruthy()
    expect(fakeHost.mutations.filter((m) => m.method === 'start')).toEqual([])
  })

  it('a TV picked while the add settles is not taken away', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let targets: unknown[] = [LIVING, STUDY]
    const { view } = mount({
      'mediaCast.listTargets': () => targets,
      'deviceManager.startTvSearch': FOUND,
      'deviceManager.addFoundTv': { ok: true, deviceId: 9, alreadyAdded: false },
    })
    fireEvent.click(await view.findByLabelText('Add Bedroom TV'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100)
    })
    fireEvent.click(view.getByTestId('media-cast-target-2'))
    targets = [LIVING, STUDY, NEW]
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000)
    })
    expect(view.getByTestId('media-cast-target-9')).toBeTruthy()
    expect(view.getByText('Play on Study TV')).toBeTruthy()
  })

  it.each([
    ['before the add', 'before', 'Play on Study TV'],
    ['while the add has not answered', 'during', 'Play on Study TV'],
    ['never', 'never', 'Play on Bedroom TV'],
  ])('another TV picked %s: the main button is for the right one', async (_name, when, label) => {
    let targets: unknown[] = [LIVING, STUDY]
    let answer: (raw: unknown) => void = () => undefined
    const { view } = mount({
      'mediaCast.listTargets': () => targets,
      'deviceManager.startTvSearch': FOUND,
      'deviceManager.addFoundTv': () =>
        new Promise((resolve) => {
          answer = resolve
        }),
    })
    const button = await view.findByLabelText('Add Bedroom TV')
    const pick = (): void => void fireEvent.click(view.getByTestId('media-cast-target-2'))
    if (when === 'before') pick()
    fireEvent.click(button)
    await settle()
    if (when === 'during') pick()
    targets = [LIVING, STUDY, NEW]
    answer({ ok: true, deviceId: 9, alreadyAdded: false })
    expect(await view.findByTestId('media-cast-target-9')).toBeTruthy()
    expect(view.getByTestId('media-cast-start').textContent).toBe(label)
  })

  it('the only TV, chosen without a tap, is not a pick: the added one is chosen', async () => {
    let targets: unknown[] = [LIVING]
    const { view } = mount({
      'mediaCast.listTargets': () => targets,
      'deviceManager.startTvSearch': FOUND,
      'deviceManager.addFoundTv': () => {
        targets = [LIVING, NEW]
        return { ok: true, deviceId: 9, alreadyAdded: false }
      },
    })
    const button = await view.findByLabelText('Add Bedroom TV')
    expect(view.getByTestId('media-cast-start').textContent).toBe('Play on Living room TV')
    fireEvent.click(button)
    expect(await view.findByTestId('media-cast-target-9')).toBeTruthy()
    expect(view.getByTestId('media-cast-start').textContent).toBe('Play on Bedroom TV')
  })

  it('of two TVs added with no pick, the last one is chosen', async () => {
    let targets: unknown[] = [LIVING, STUDY]
    const { view } = mount({
      'mediaCast.listTargets': () => targets,
      'deviceManager.startTvSearch': FOUND,
      'deviceManager.addFoundTv': ({ id }: Readonly<Record<string, unknown>>) => {
        const added = id === 'a' ? NEW : tv(10, 'Kitchen TV')
        targets = [...targets, added]
        return { ok: true, deviceId: added.deviceId, alreadyAdded: false }
      },
    })
    fireEvent.click(await view.findByLabelText('Add Bedroom TV'))
    await view.findByTestId('media-cast-target-9')
    fireEvent.click(view.getByLabelText('Add Kitchen TV'))
    await view.findByTestId('media-cast-target-10')
    expect(view.getByTestId('media-cast-start').textContent).toBe('Play on Kitchen TV')
  })

  it('a refusal says why on its row, and Retry adds again', async () => {
    let refuse = true
    const { view } = mount({
      'mediaCast.listTargets': () => (refuse ? [LIVING] : [LIVING, NEW]),
      'deviceManager.startTvSearch': FOUND,
      'deviceManager.addFoundTv': () =>
        refuse
          ? { ok: false, reason: 'integration-off' }
          : { ok: true, deviceId: 9, alreadyAdded: false },
    })
    fireEvent.click(await view.findByLabelText('Add Bedroom TV'))
    expect(await view.findByText(text('media.cast.found.refused.integrationOff'))).toBeTruthy()
    refuse = false
    fireEvent.click(view.getByLabelText('Retry adding Bedroom TV'))
    expect(await view.findByTestId('media-cast-target-9')).toBeTruthy()
    expect(adds().length).toBe(2)
  })

  it('an add the hub never answers is said, and can be tried again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { view } = mount({
      'mediaCast.listTargets': [LIVING],
      'deviceManager.startTvSearch': FOUND,
      'deviceManager.getTvSearch': FOUND,
      'deviceManager.addFoundTv': () => new Promise(() => undefined),
    })
    fireEvent.click(await view.findByLabelText('Add Bedroom TV'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ADD_DEADLINE_MS + 100)
    })
    expect(view.getByText('Not added: the server did not answer.')).toBeTruthy()
    fireEvent.click(view.getByLabelText('Retry adding Bedroom TV'))
    await settle()
    expect(adds().length).toBe(2)
  })

  it.each([
    ['while its row says it was not added', ADD_DEADLINE_MS + 5_000],
    ['before the wait for the answer is over', 5_000],
  ])('an add with no answer that worked, listed %s, is in one list only', async (_name, at) => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let added = false
    const { view } = mount({
      'mediaCast.listTargets': () => (added ? [LIVING, NEW] : [LIVING]),
      'deviceManager.startTvSearch': FOUND,
      // the hub no longer offers a TV that is a device
      'deviceManager.getTvSearch': () =>
        added ? search({ found: [found('b', 'Kitchen TV')] }) : FOUND,
      'deviceManager.addFoundTv': () => new Promise(() => undefined),
    })
    fireEvent.click(await view.findByLabelText('Add Bedroom TV'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(at)
    })
    added = true
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ADD_DEADLINE_MS + 20_000)
    })
    // what the last draw asked the hub
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50)
    })
    expect(view.getByTestId('media-cast-target-9')).toBeTruthy()
    expect(view.queryByTestId('media-cast-found-a')).toBeNull()
    expect(view.getByTestId('media-cast-found-b')).toBeTruthy()
  })

  it('an added TV the hub does not list in time is said so, not busy for ever', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { view } = mount({
      'mediaCast.listTargets': [LIVING],
      'deviceManager.startTvSearch': FOUND,
      'deviceManager.addFoundTv': { ok: true, deviceId: 9, alreadyAdded: false },
    })
    fireEvent.click(await view.findByLabelText('Add Bedroom TV'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ADDED_WAIT_MS + 1_000)
    })
    expect(view.getByText(text('media.cast.found.late'))).toBeTruthy()
    expect(view.queryByLabelText('Add Bedroom TV')).toBeNull()
  })
})

describe('a known TV the hub has not read yet', () => {
  it('is not called unreachable, and cannot be picked yet', async () => {
    const { view } = mount(
      {
        'mediaCast.listTargets': [
          tv(1, 'Living room TV', { state: 'unknown', awaitingFirstReading: true }),
        ],
      },
      false,
    )
    expect(await view.findByText(text('media.cast.status.reading'))).toBeTruthy()
    expect(view.queryByText('Not reachable')).toBeNull()
    expect(view.getByTestId('media-cast-target-1').hasAttribute('disabled')).toBe(true)
  })
})
