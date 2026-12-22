// @vitest-environment jsdom
/** The app's sentences: the viewer answers a key in the person's language, the addon's English is the fallback. */
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useCalendarText } from '../use-calendar-text.js'

vi.mock('@dominevo/viewer-kit', () => ({
  useT: () => (_key: string, fallback: string, vars?: Record<string, string | number>): string =>
    fallback.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(vars?.[name] ?? '')),
}))

describe('useCalendarText', () => {
  it('falls back to the addon English for a known key', () => {
    const { result } = renderHook(() => useCalendarText())
    expect(result.current('v2.calendarApp.title')).toBe('Calendar')
  })

  it('picks the singular and the plural by count', () => {
    const { result } = renderHook(() => useCalendarText())
    expect(result.current('v2.calendarApp.dayLabelCount', { day: 'Mon', count: 1 })).toBe('Mon, 1 event')
    expect(result.current('v2.calendarApp.dayLabelCount', { day: 'Mon', count: 3 })).toBe('Mon, 3 events')
  })

  it('shows the key for a sentence nobody wrote, never an empty string', () => {
    const { result } = renderHook(() => useCalendarText())
    expect(result.current('v2.calendarApp.noSuchSentence')).toBe('v2.calendarApp.noSuchSentence')
  })
})
