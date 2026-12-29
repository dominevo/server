/** The days of a digest in words (planning#1740), the same in the text and in the drawn list. */
import type { CalendarEvent, Locale } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { digestBlocks, digestBody } from '../digest/digest-text.js'

/** Tue 2026-12-29, 07:00 on the hub's clock. */
const NOW = new Date(2026, 11, 29, 7).getTime()

function eventIn(days: number): CalendarEvent {
  const startMs = new Date(2026, 11, 29 + days, 9).getTime()
  const title = `In ${String(days)}`
  return { id: title, calendarId: 'work', title, startMs, endMs: startMs + 3_600_000 }
}

const EVENTS = [0, 1, 2, 6, 7].map(eventIn)

function textHeadings(locale: Locale): readonly string[] {
  return digestBody(locale, EVENTS, NOW, 14)
    .split('\n')
    .filter((line) => !line.startsWith('•') && !line.startsWith('─'))
}

function drawnHeadings(locale: Locale): readonly (string | undefined)[] {
  const block = digestBlocks(locale, EVENTS, NOW, () => '#112233')?.[0]
  return block?.kind === 'list' ? block.sections.map(({ title }) => title) : []
}

describe('the days of a digest', () => {
  it('Italian: in words up to six days ahead, tomorrow with its mark in the text only', () => {
    const near = ['Tra 2 giorni (gio 31 dic)', 'Tra 6 giorni (lun 4 gen)']
    expect(textHeadings('it')).toEqual([
      'Oggi (mar 29 dic)',
      '★ Domani (mer 30 dic)',
      ...near,
      'mar 5 gen',
    ])
    expect(drawnHeadings('it')).toEqual([
      'Oggi (mar 29 dic)',
      'Domani (mer 30 dic)',
      ...near,
      'Mar 5 gen',
    ])
  })

  it('English', () => {
    expect(drawnHeadings('en')).toEqual([
      'Today (Tue, Dec 29)',
      'Tomorrow (Wed, Dec 30)',
      'In 2 days (Thu, Dec 31)',
      'In 6 days (Mon, Jan 4)',
      'Tue, Jan 5',
    ])
    expect(textHeadings('en')[1]).toBe('★ Tomorrow (Wed, Dec 30)')
  })

  it('an all-day event is its calendar date', () => {
    const bins: CalendarEvent = {
      id: 'b',
      calendarId: 'work',
      title: 'Bins',
      allDay: true,
      startMs: Date.UTC(2026, 11, 30),
      endMs: Date.UTC(2026, 11, 31),
    }
    expect(digestBody('it', [bins], NOW, 7).split('\n')[0]).toBe('★ Domani (mer 30 dic)')
  })
})
