/** The time and a note on a page of the phone. */
import type { DashboardWidget } from '@dominevo/types/client'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { widget } from '../../dashboards/__fixtures__/documents'
import { open } from './command-screen'
import { change, host, resetHost } from './host-stubs/viewer-kit'
import { type Cells, servePage } from './page-hub'

const ROW: Cells = { w: 2, h: 1 }

beforeEach(() => {
  resetHost()
  host.dateLocale = 'en-GB'
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
  // A Tuesday.
  vi.setSystemTime(new Date(2026, 11, 29, 21, 40, 0))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function serve(one: DashboardWidget, cells: Cells = ROW): void {
  servePage([], [one], cells)
  open()
}
const clock = (settings: Record<string, string> = {}): DashboardWidget =>
  widget('clock001', 'clock', [], settings)
const note = (settings: Record<string, string> = {}): DashboardWidget =>
  widget('note0001', 'note', [], settings)
const said = (words: string | RegExp): Promise<HTMLElement> =>
  screen.findByText(words, undefined, { timeout: 3_000 })
const pass = (ms: number): Promise<void> =>
  act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

describe('the time on a page of the phone', () => {
  it('says the time and the day', async () => {
    serve(clock())
    await said('21:40')
    screen.getByText('Time')
    screen.getByText(/^Tuesday,? 29 December$/)
  })

  it('writes the day and the hour as the phone does', async () => {
    host.language = 'it'
    host.dateLocale = 'it-IT'
    serve(clock({ title: 'Casa' }))
    await said('Martedì 29 dicembre')
    screen.getByText('Casa')
    cleanup()
    host.language = 'en'
    host.dateLocale = 'en-US'
    serve(clock())
    await said('09:40 PM')
  })

  it('reads the zone it was set to, and the one of the phone for a zone nobody knows', async () => {
    const there = new Intl.DateTimeFormat('en', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: 'Asia/Kathmandu',
    }).format(Date.now())
    host.dateLocale = 'en-GB'
    serve(clock({ timeZone: 'Asia/Kathmandu' }))
    await said(there)
    cleanup()
    serve(clock({ timeZone: 'Nowhere/Nothing' }))
    await said('21:40')
  })

  it('goes on by the minute, stands still while nobody looks and is right again after', async () => {
    serve(clock())
    await said('21:40')
    await pass(60_000)
    screen.getByText('21:41')
    act(() => change({ frameActive: false }))
    await pass(5 * 60_000)
    screen.getByText('21:41')
    act(() => change({ frameActive: true }))
    await said('21:46')
  })
})

describe('a note on a page of the phone', () => {
  it('shows the first line large and the rest under it, as plain text', async () => {
    serve(note({ text: 'Water the plants\nBy <b>Friday</b> https://x.test' }))
    await said('Water the plants')
    screen.getByText('Note')
    screen.getByText('By <b>Friday</b> https://x.test')
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('goes by its title, and says where nothing was written', async () => {
    serve(note({ title: 'Kitchen' }))
    await said('Kitchen')
    screen.getByText(/Nothing written/i)
  })

  it('opens the page it was set to open', async () => {
    const hub = servePage(
      [],
      [{ ...note({ text: 'Hello' }), tap: { kind: 'page', pageId: 'pagetwo2' } }],
      ROW,
    )
    hub.more = [widget('note0002', 'note', [], { text: 'Up here' })]
    open()
    fireEvent.click(await said('Hello'))
    await said('Up here')
  })
})
