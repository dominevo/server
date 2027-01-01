// @vitest-environment jsdom
/** A page nobody looks at asks the hub nothing at an interval, and reads once when it is seen again. */
import { act, cleanup } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { widget } from '../../dashboards/__fixtures__/documents'
import { ENERGY_STATUS } from '../../dashboards/__fixtures__/readings'
import { tile } from '../../dashboards/__fixtures__/tiles'
import { open } from './command-screen'
import { change, host, resetHost } from './host-stubs/viewer-kit'
import { servePage } from './page-hub'

beforeEach(() => resetHost())
afterEach(() => {
  vi.useRealTimers()
  cleanup()
})

const later = (ms: number): Promise<void> =>
  act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

/** What the page polls beside its tiles. */
const POLLED = [
  'deviceTiles.resolveWidgets',
  'energySystem.getStatus',
  'deviceManager.listAll',
  'places.list',
]
const counts = (): number[] => POLLED.map((path) => host.calls.filter((one) => one === path).length)

describe('the dashboards app while it is not seen', () => {
  it('stops its polls, and reads once when it is seen again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    host.answers.set('deviceTiles.resolveWidgets', () => ({
      unchanged: false,
      revision: 'r',
      widgets: [],
      watch: [],
    }))
    host.answers.set('energySystem.getStatus', () => ENERGY_STATUS)
    host.answers.set('deviceManager.listAll', () => [])
    host.answers.set('places.list', () => [])
    servePage(
      [tile(4, { name: 'Plant' })],
      [
        widget('autolist1', 'auto-list', [], { rule: { kind: 'light', test: 'active' } }),
        widget('energy001', 'energy', [4], {}),
        widget('people001', 'people', [], {}),
      ],
      { w: 4, h: 2 },
    )
    open()
    await later(1_000)
    expect(counts().every((count) => count > 0)).toBe(true)

    act(() => change({ frameActive: false }))
    await later(1_000)
    const unseen = counts()
    await later(15 * 60_000)
    expect(counts()).toEqual(unseen)

    act(() => change({ frameActive: true }))
    await later(1_000)
    expect(counts().every((count, at) => count > (unseen[at] ?? 0))).toBe(true)
  })
})
