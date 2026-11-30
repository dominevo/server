import { describe, expect, it } from 'vitest'
import { toTransportSafe } from '../matter-safe-value.js'
import { collectAttributeReports, collectEventReports } from '../matter-subscription.js'

describe('toTransportSafe', () => {
  it('turns a safe BigInt into a number and an unsafe one into a string', () => {
    expect(toTransportSafe(42n)).toBe(42)
    expect(toTransportSafe(2n ** 63n)).toBe('9223372036854775808')
  })

  it('converts BigInt nested in structs and lists without mutating the input', () => {
    const input = { a: [1n, { b: 2n ** 64n }], keep: 'x' }
    expect(toTransportSafe(input)).toEqual({
      a: [1, { b: '18446744073709551616' }],
      keep: 'x',
    })
    expect(input.a[0]).toBe(1n)
  })
})

describe('report boundary', () => {
  it('delivers an attribute report whose value holds a BigInt as a plain value', async () => {
    const reports = await collectAttributeReports('7', [
      [
        {
          kind: 'attr-value',
          path: { endpointId: 1, clusterId: 6, attributeId: 0 },
          value: { n: 5n },
        },
      ],
    ])
    expect(reports[0]?.value).toEqual({ n: 5 })
  })

  it('delivers a bare BigInt attribute value as a number', async () => {
    const reports = await collectAttributeReports('7', [
      [
        {
          kind: 'attr-value',
          path: { endpointId: 1, clusterId: 6, attributeId: 0 },
          value: 5n,
        },
      ],
    ])
    expect(reports[0]?.value).toBe(5)
  })

  it('delivers an event whose payload holds a BigInt as a plain value', async () => {
    const events = await collectEventReports('7', [
      [
        {
          kind: 'event-value',
          path: { endpointId: 1, clusterId: 257, eventId: 2 },
          number: 9n,
          value: { fabricIndex: 1n },
        },
      ],
    ])
    expect(events[0]?.value).toEqual({ fabricIndex: 1 })
  })
})
