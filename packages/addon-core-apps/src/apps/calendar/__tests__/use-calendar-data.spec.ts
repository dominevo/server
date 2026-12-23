// @vitest-environment jsdom
/** The Calendar's hub reads: a read that has not answered, failed or is waiting for the network is never "nothing". */
import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useCalendarEvents, useCalendars, useEditFeature } from '../use-calendar-data.js'

interface Query {
  data: unknown
  isError: boolean
  isPending: boolean
  isFetching: boolean
  refetch: () => void
}
const kit = vi.hoisted((): { query: unknown; feature: string } => ({ query: null, feature: 'pending' }))
vi.mock('@dominevo/viewer-kit', () => ({
  useCapQuery: () => kit.query,
  useCapMutation: () => vi.fn(),
}))
vi.mock('../kit-parts.js', () => ({ useKitFeature: () => kit.feature }))

function query(overrides: Partial<Query>): Query {
  return { data: undefined, isError: false, isPending: true, isFetching: true, refetch: () => undefined, ...overrides }
}
const WINDOW = { startMs: 0, endMs: 1000 }

describe('hub reads', () => {
  beforeEach(() => {
    kit.query = query({})
  })

  it('an unanswered read has no data and is not paused', () => {
    const { result } = renderHook(() => useCalendars())
    expect(result.current.data).toBeUndefined()
    expect(result.current.paused).toBe(false)
    expect(result.current.isError).toBe(false)
  })

  it('a read waiting for the network is paused, not empty', () => {
    kit.query = query({ isPending: true, isFetching: false })
    expect(renderHook(() => useCalendarEvents(WINDOW)).result.current.paused).toBe(true)
    expect(renderHook(() => useCalendars()).result.current.paused).toBe(true)
  })

  it('a failed read is an error with no data', () => {
    kit.query = query({ isError: true, isPending: false, isFetching: false })
    const { result } = renderHook(() => useCalendarEvents(WINDOW))
    expect(result.current.isError).toBe(true)
    expect(result.current.data).toBeUndefined()
  })

  it('a hub without the cap answers nothing here, and only enabled visible calendars are listed', () => {
    kit.query = query({ data: null, isPending: false, isFetching: false })
    expect(renderHook(() => useCalendars()).result.current.data).toEqual([])
    kit.query = query({
      isPending: false,
      isFetching: false,
      data: [
        { id: 'a', enabled: true, visible: true },
        { id: 'b', enabled: false, visible: true },
        { id: 'c', enabled: true, visible: false },
      ],
    })
    expect(renderHook(() => useCalendars()).result.current.data?.map((c) => c.id)).toEqual(['a'])
  })
})

describe('useEditFeature', () => {
  it.each([
    ['pending', false, 'pending'],
    ['granted', true, 'answered'],
    ['denied', false, 'answered'],
    ['unavailable', false, 'unavailable'],
  ])('%s: granted %s, answer %s', (state, granted, answer) => {
    kit.feature = state
    const { result } = renderHook(() => useEditFeature())
    expect(result.current).toEqual({ granted, answer })
  })
})
