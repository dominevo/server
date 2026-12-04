// @vitest-environment jsdom
/**
 * `EventStream.entryFilter` drops rows in BOTH paths: the history answer
 * (`systemEvents.getRecent`) and the live subscription (`systemEvents.subscribe`).
 */
import { act, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { EventStream, type EventStreamEntry } from '../event-stream'
import type { LiveBuffer } from '../../hooks/use-live-buffer'

type LiveHandler = (raw: unknown) => void
let liveHandler: LiveHandler | undefined

function row(id: string, addonId: string): EventStreamEntry {
  return {
    id,
    timestamp: '2026-01-01T10:00:00.000Z',
    category: 'addon.started',
    source: { type: 'addon', id: addonId, addonId },
    data: { addonId },
  }
}

const HISTORY = [row('h-keep', 'history-keep'), row('h-drop', 'history-drop')]

vi.mock('../../trpc-react', () => ({
  trpc: {
    systemEvents: {
      getRecent: { useQuery: () => ({ data: HISTORY, isLoading: false }) },
      subscribe: {
        useSubscription: (_input: unknown, opts: { onData: LiveHandler }) => {
          liveHandler = opts.onData
        },
      },
    },
  },
}))

const DROPPED = new Set(['history-drop', 'live-drop'])
const keepOnly = (entry: EventStreamEntry): boolean => !DROPPED.has(String(entry.data['addonId']))

/** A buffer the test owns: the subscription check is what keeps a dropped row out of it. */
function recordingBuffer(): LiveBuffer<EventStreamEntry> & {
  readonly appended: EventStreamEntry[]
} {
  const appended: EventStreamEntry[] = []
  return {
    entries: appended,
    appended,
    append: (e) => void appended.push(e),
    reset: () => undefined,
  }
}

function emitLive(...entries: EventStreamEntry[]): void {
  act(() => {
    for (const entry of entries) liveHandler?.(entry)
  })
}

Element.prototype.scrollTo = vi.fn()

describe('EventStream entryFilter', () => {
  it('drops non-matching rows from the history and from the live subscription', () => {
    const buffer = recordingBuffer()
    render(
      <EventStream
        defaultCategories={['addon.started']}
        entryFilter={keepOnly}
        liveBuffer={buffer}
      />,
    )
    emitLive(row('l-keep', 'live-keep'), row('l-drop', 'live-drop'))
    // Live path: the dropped row never enters the ring, so it cannot evict a kept one.
    expect(buffer.appended.map((e) => e.id)).toEqual(['l-keep'])
    expect(screen.getByText('addon: history-keep')).toBeTruthy()
    expect(screen.queryByText('addon: history-drop')).toBeNull()
  })

  it('shows live rows through the display filter too', () => {
    render(<EventStream defaultCategories={['addon.started']} entryFilter={keepOnly} />)
    emitLive(row('l-keep', 'live-keep'), row('l-drop', 'live-drop'))
    expect(screen.getByText('addon: live-keep')).toBeTruthy()
    expect(screen.queryByText('addon: live-drop')).toBeNull()
  })

  it('leaves the list unchanged without a filter', () => {
    render(<EventStream defaultCategories={['addon.started']} />)
    emitLive(row('l-keep', 'live-keep'), row('l-drop', 'live-drop'))
    for (const id of ['history-keep', 'history-drop', 'live-keep', 'live-drop']) {
      expect(screen.getByText(`addon: ${id}`)).toBeTruthy()
    }
  })
})
