/** What a widget's own read says of itself. */
import { describe, expect, it } from 'vitest'
import { widgetReadOf } from '../widget-read'

const refetch = async (): Promise<never> => Promise.reject(new Error('not asked'))

describe('a widget read', () => {
  it('marks as old what it could not read again', () => {
    const read = widgetReadOf({ data: 1, isError: true, error: new Error('away'), refetch })
    expect(read).toEqual({ status: 'ok', data: 1, stale: true })
  })

  it('does not mark what was just read', () => {
    const read = widgetReadOf({ data: 1, isError: false, error: null, refetch })
    expect(read).toEqual({ status: 'ok', data: 1 })
  })
})
