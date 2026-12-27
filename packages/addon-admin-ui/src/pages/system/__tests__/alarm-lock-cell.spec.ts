/** What the state cell says after a lock that did not lock (D1296). */
import { describe, expect, it } from 'vitest'
import { formatLocaleTime } from '@dominevo/ui-library'
import { adminUiText } from '../../../i18n/ui-text-bridge'
import { type AlarmStateShown, lockStateWords } from '../alarm-lock-cell'
import type { AlarmSensorCell } from '../alarm-sensor-table-model'

const NOW = Date.UTC(2026, 9, 9, 9, 30)
const HOUR = 3_600_000
const read: AlarmStateShown = { variant: 'default', words: { word: 'WORD', note: null } }
const open: AlarmSensorCell = { kind: 'open', word: 'unlocked', offline: false }
const clock = (at: number): string => formatLocaleTime(at, { hour: '2-digit', minute: '2-digit' })

const shown = (cell: AlarmSensorCell, at = NOW - HOUR, from = read): AlarmStateShown =>
  lockStateWords(cell, from, { reason: 'no-answer', at }, NOW, adminUiText)

describe('lockStateWords', () => {
  it('not locked, or not readable: the failure is the news', () => {
    const news = {
      variant: 'warning',
      words: { word: 'Did not lock', note: `no answer, ${clock(NOW - HOUR)}` },
    }
    expect(shown(open)).toEqual(news)
    expect(shown({ kind: 'unknown', why: 'read-failed' })).toEqual(news)
  })

  it('locked, or still being read: the reading stays, the failure is the note', () => {
    const cells: readonly AlarmSensorCell[] = [
      { kind: 'closed', word: 'locked', offline: false },
      { kind: 'checking' },
    ]
    for (const cell of cells) {
      expect(shown(cell)).toEqual({
        variant: 'default',
        words: { word: 'WORD', note: `Did not lock: no answer, ${clock(NOW - HOUR)}` },
      })
    }
  })

  it('a time alone would mislead after a day: then the day is said too', () => {
    const last = NOW - 23 * HOUR
    const older = NOW - 25 * HOUR
    expect(shown(open, last).words.note).toBe(`no answer, ${clock(last)}`)
    expect(shown(open, older).words.note).toContain('Oct')
    expect(shown(open, older).words.note).toContain(clock(older))
  })

  it('a note the reading already had (offline) is kept', () => {
    const offline: AlarmStateShown = { variant: 'warning', words: { word: 'x', note: 'Offline' } }
    expect(shown(open, NOW - HOUR, offline).words.note).toBe(
      `no answer, ${clock(NOW - HOUR)} · Offline`,
    )
  })
})
