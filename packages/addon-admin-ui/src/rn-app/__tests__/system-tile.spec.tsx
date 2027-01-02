// @vitest-environment jsdom
/** The tile of the administrators on the phone: each view, what is not read, and a person it is not for. */
import { act, cleanup, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { widget } from '../../dashboards/__fixtures__/documents'
import {
  clusterSummary,
  recordingSummary,
  systemFine,
  systemSummary,
} from '../../dashboards/__fixtures__/system-answers'
import { button, open, press } from './command-screen'
import { change, host, resetHost } from './host-stubs/viewer-kit'
import { type Cells, servePage } from './page-hub'

beforeEach(() => {
  resetHost()
  host.admin = true
})
afterEach(() => cleanup())

const BIG = { w: 4, h: 2 }
/** The tile counts from the minute it last looked at: a little before that is whole hours for it. */
const before = (): number => Date.now() - 90_000

function show(view: string | undefined, cells: Cells): void {
  servePage([], [widget('systemone1', 'system', [], view === undefined ? {} : { view })], cells)
  open()
}
const said = (words: string | RegExp): Promise<HTMLElement> =>
  screen.findByText(words, undefined, { timeout: 3_000 })

describe('the tile of the administrators', () => {
  it('counts the six parts of the system, a dash for the one nobody knows', async () => {
    host.answers.set('deviceTiles.getSystemSummary', () => systemSummary())
    show(undefined, BIG)

    expect(await said('batteries')).toBeTruthy()
    expect(screen.getByText('System')).toBeTruthy()
    for (const label of ['batteries', 'consum.', 'offline', 'node off', 'updates', 'storage']) {
      expect(screen.getByText(label)).toBeTruthy()
    }
    expect(screen.getByText('7')).toBeTruthy()
    expect(screen.getByLabelText('storage, –')).toBeTruthy()
    expect(screen.queryByText('0')).toBeNull()
  })

  it('never breaks a count: in a narrow summary it sits under its icon, on one line', async () => {
    host.answers.set('deviceTiles.getSystemSummary', () => systemFine())
    show('system', { w: 2, h: 2 })
    expect(await said('41%')).toBeTruthy()
    const narrow = screen.getAllByTestId('system-count')
    expect(narrow).toHaveLength(6)
    for (const count of narrow) {
      expect(count.getAttribute('data-lines')).toBe('1')
    }
    for (const counter of screen.getAllByTestId('system-counter')) {
      expect(JSON.parse(counter.getAttribute('data-style') ?? '{}').flexDirection).toBeUndefined()
    }
    cleanup()

    show('system', BIG)
    expect(await said('storage')).toBeTruthy()
    const [wide] = screen.getAllByTestId('system-counter')
    expect(JSON.parse(wide?.getAttribute('data-style') ?? '{}')).toMatchObject({
      flexDirection: 'row',
    })
  })

  it('small, says how many parts want a look, or that all is fine', async () => {
    host.answers.set('deviceTiles.getSystemSummary', () => systemSummary())
    show('system', { w: 2, h: 1 })
    expect(await said('5 to see')).toBeTruthy()
    cleanup()

    host.answers.set('deviceTiles.getSystemSummary', () => systemFine())
    show('system', { w: 1, h: 1 })
    expect(await said('All fine')).toBeTruthy()
  })

  it('draws the processor and the memory of each node, and says a node is off', async () => {
    host.answers.set('deviceTiles.getClusterSummary', () => clusterSummary(before()))
    show('cluster', BIG)

    expect(await said('3 of 4')).toBeTruthy()
    expect(screen.getByLabelText('Hub, CPU 34%, RAM 61%')).toBeTruthy()
    expect(screen.getByLabelText('Garage, off for 5 h')).toBeTruthy()
    expect(screen.getAllByRole('progressbar')).toHaveLength(6)
  })

  it('says what each camera keeps and what is left on the disk; a camera opens its page', async () => {
    host.answers.set('deviceTiles.getRecordingSummary', () => recordingSummary(before()))
    show('recordings', BIG)

    expect(await said('7 of 8')).toBeTruthy()
    expect(await said('stopped for 2 h')).toBeTruthy()
    expect(screen.getByText('1.2 TB left')).toBeTruthy()
    // Six lines: the title, the disk and four cameras; the title says there are eight.
    expect(screen.getByText('Garage')).toBeTruthy()
    expect(screen.queryByText('Porch')).toBeNull()
    expect(screen.queryByText(/more/)).toBeNull()
    await press('Entrance, 14 days')
    expect(host.opened).toEqual([42])
  })

  it('draws how full each class of the storage is, and no bar for the one not measured', async () => {
    host.answers.set('deviceTiles.getRecordingSummary', () => recordingSummary(before()))
    show('storage', BIG)

    expect(await said('Footage')).toBeTruthy()
    expect(screen.getByLabelText('Small footage, 91%')).toBeTruthy()
    expect(screen.getByLabelText('Event pictures, –')).toBeTruthy()
    // Two classes and the disk: the class nobody measured has none.
    expect(screen.getAllByRole('progressbar')).toHaveLength(3)
  })

  it.each([
    'recordings',
    'storage',
  ])('in a narrow tile says what is left on the disk in figures, without a sliver of a bar (%s)', async (view) => {
    host.answers.set('deviceTiles.getRecordingSummary', () => recordingSummary(before()))
    show(view, { w: 2, h: 2 })

    expect(await said('1.2 TB left')).toBeTruthy()
    expect(screen.getAllByText('68%').length).toBeGreaterThan(0)
    expect(screen.queryAllByRole('progressbar')).toHaveLength(0)
  })

  it('says a read that failed was not read: a dash, never a zero and never "all fine"', async () => {
    host.answers.set('deviceTiles.getClusterSummary', () => {
      throw new Error('no answer')
    })
    show('cluster', BIG)

    expect(await said('Not read')).toBeTruthy()
    expect(screen.getByText('–')).toBeTruthy()
    expect(screen.queryByText('0')).toBeNull()
    expect(screen.queryByText('All fine')).toBeNull()
    expect(screen.queryByRole('progressbar')).toBeNull()
  })

  it.each([
    ['en-GB', /^Not read since \d\d:\d\d$/],
    ['en-US', /^Not read since \d\d:\d\d (AM|PM)$/],
  ])('says since when it was not read, in the clock of the person (%s)', async (locale, words) => {
    let away = false
    host.dateLocale = locale
    host.answers.set('deviceTiles.getClusterSummary', () => {
      if (away) throw new Error('no answer')
      return clusterSummary(before())
    })
    show('cluster', BIG)
    expect(await said('3 of 4')).toBeTruthy()

    // The hub stops answering, and the app is looked at again.
    away = true
    act(() => change({ frameActive: false }))
    act(() => change({ frameActive: true }))

    expect(await said(words)).toBeTruthy()
    expect(screen.getByText('–')).toBeTruthy()
    expect(screen.queryByText('Hub')).toBeNull()
    expect(screen.queryByRole('progressbar')).toBeNull()
  })

  it('is quiet words for a person who is no administrator: no error and no data', async () => {
    host.admin = false
    host.answers.set('deviceTiles.getSystemSummary', () => ({
      status: 'refused',
      reason: 'not-admin',
    }))
    for (const cells of [BIG, { w: 1, h: 1 }]) {
      show('system', cells)
      expect(await said(/^(Only for administrators|Admins only)$/)).toBeTruthy()
      expect(screen.queryByText('–')).toBeNull()
      expect(screen.queryByText('Not read')).toBeNull()
      expect(screen.queryByRole('button', { name: /Retry/ })).toBeNull()
      cleanup()
    }
  })

  it('is the same quiet words when the hub refuses the read itself, in every view: never "not read", nothing to try again', async () => {
    host.admin = false
    const refuse = (): never => {
      throw Object.assign(new Error('refused'), { data: { code: 'FORBIDDEN' } })
    }
    for (const [view, read] of [
      ['system', 'getSystemSummary'],
      ['cluster', 'getClusterSummary'],
      ['recordings', 'getRecordingSummary'],
      ['storage', 'getRecordingSummary'],
    ]) {
      host.answers.set(`deviceTiles.${read}`, refuse)
      show(view, BIG)
      expect(await said('Only for administrators')).toBeTruthy()
      expect(screen.queryByText('–')).toBeNull()
      expect(screen.queryByText(/Not read/)).toBeNull()
      expect(screen.queryByRole('button', { name: /Retry/ })).toBeNull()
      cleanup()
    }
  })

  it('reads again at a press on what was not read', async () => {
    let fails = true
    host.answers.set('deviceTiles.getSystemSummary', () => {
      if (fails) throw new Error('no answer')
      return systemSummary()
    })
    show('system', { w: 2, h: 1 })
    expect(await said('Not read')).toBeTruthy()
    fails = false
    await press('System, Not read')
    expect(await said('5 to see')).toBeTruthy()
    expect(await button('System, 5 to see')).toBeTruthy()
  })
})
