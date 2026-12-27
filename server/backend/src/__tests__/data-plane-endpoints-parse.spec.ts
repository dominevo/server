import { describe, expect, it } from 'vitest'
import { parseDataPlaneEndpoints } from '../core/addon/addon-registry.service.js'

describe('parseDataPlaneEndpoints', () => {
  const base = {
    prefix: 'event-media',
    access: 'authenticated',
    baseUrl: 'http://127.0.0.1:1',
    secret: 's',
  }

  it('carries the share opt-in through, and only for known kinds', () => {
    const [ep] = parseDataPlaneEndpoints([{ ...base, share: ['events-view'] }])
    expect(ep?.share).toEqual(['events-view'])
    const [none] = parseDataPlaneEndpoints([base])
    expect(none?.share).toBeUndefined()
  })

  it('refuses an unknown share kind rather than admitting it silently', () => {
    expect(() => parseDataPlaneEndpoints([{ ...base, share: ['admin-everything'] }])).toThrow(
      /share kind/,
    )
  })

  it('keeps the websocket and frameable flags an addon declared (only boolean true)', () => {
    const [on] = parseDataPlaneEndpoints([{ ...base, websocket: true, frameable: true }])
    expect(on?.websocket).toBe(true)
    expect(on?.frameable).toBe(true)
    const [off] = parseDataPlaneEndpoints([{ ...base, websocket: 'yes', frameable: 1 }])
    expect(off).not.toHaveProperty('websocket')
    expect(off).not.toHaveProperty('frameable')
    const [none] = parseDataPlaneEndpoints([base])
    expect(none).not.toHaveProperty('websocket')
    expect(none).not.toHaveProperty('frameable')
  })

  it('keeps the flag that asks for a ticket in the name of the caller (only boolean true)', () => {
    const [on] = parseDataPlaneEndpoints([{ ...base, actsForPerson: true }])
    expect(on?.actsForPerson).toBe(true)
    const [off] = parseDataPlaneEndpoints([{ ...base, actsForPerson: 'yes' }])
    expect(off).not.toHaveProperty('actsForPerson')
    const [none] = parseDataPlaneEndpoints([base])
    expect(none).not.toHaveProperty('actsForPerson')
  })
})
