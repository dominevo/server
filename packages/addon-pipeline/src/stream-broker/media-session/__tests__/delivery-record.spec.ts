import { describe, expect, it } from 'vitest'
import { DeliveryRecord } from '../delivery-record.js'

/** One picture of 1000 bytes each 40 ms, a keyframe each second: 200 kbit/s. */
function record(arrivesUpTo: (index: number) => boolean, ms: number, from = 0) {
  const all = new DeliveryRecord((position) => arrivesUpTo(position), from)
  for (let at = 0; at < ms; at += 40) {
    all.due(1_000, at % 1_000 === 0, from + at).position = at / 40
  }
  return all
}

describe('what was made and what arrived', () => {
  it('everything arrived', () => {
    const all = record(() => true, 4_000)
    expect(all.over(2_000, 4_000)).toEqual({ receivedKbps: 200, sentKbps: 200, windowMs: 2_000 })
    expect(all.gopMs).toBe(1_000)
    expect(all.needsKbps(4_000)).toBeCloseTo(200, 0)
  })

  it('a picture that has not had its time is not judged', () => {
    // The last half second is on its way.
    const all = record((index) => index * 40 < 3_500, 4_000)
    expect(all.over(2_000, 4_000)?.receivedKbps).toBe(200)
    expect(all.over(2_000, 4_400)?.receivedKbps).toBeLessThan(170)
  })

  it('one that never left did not arrive', () => {
    const all = record(() => true, 4_000)
    all.due(50_000, false, 4_000)
    const over = all.over(2_000, 5_000)
    expect(over?.sentKbps).toBeGreaterThan((over?.receivedKbps ?? 0) + 190)
  })

  it('one that was left out while the link was on time is no evidence, but the camera made it', () => {
    const all = record(() => true, 4_000)
    all.excuse([all.due(50_000, false, 4_000)])
    const over = all.over(2_000, 5_000)
    expect(over?.sentKbps).toBeLessThan(200)
    expect(over?.receivedKbps).toBe(over?.sentKbps)
    expect(all.totals.lost).toBe(0)
    expect(all.needsKbps(4_000)).toBeGreaterThan(280)
  })

  it('the link is behind when something had its time and is not there, and only then', () => {
    let arrivedUpTo = Infinity
    const all = record((index) => index <= arrivedUpTo, 4_000)
    expect(all.isLinkBehind(4_000)).toBe(false)
    arrivedUpTo = 90
    // Picture 91 was made at 3640.
    expect(all.isLinkBehind(4_140)).toBe(false)
    expect(all.isLinkBehind(4_141)).toBe(true)
    arrivedUpTo = Infinity
    const waits = all.due(1_000, false, 4_200)
    expect(all.isLinkBehind(4_701)).toBe(true)
    // Given up, it is not on its way any more.
    all.lost([waits])
    expect(all.isLinkBehind(4_701)).toBe(false)
  })

  it('knows nothing of a window that began before it did', () => {
    const all = record(() => true, 4_000)
    expect(all.over(2_000, 2_400)).toBeNull()
    all.begin(4_000)
    expect(all.over(2_000, 5_000)).toBeNull()
    expect(all.needsKbps(4_500)).toBeNull()
    expect(all.gopMs).toBeNull()
  })

  it('keeps what it needs and no more, and counts all', () => {
    const all = record(() => true, 60_000)
    expect(all.over(16_000, 60_000)?.sentKbps).toBeCloseTo(200, 0)
    expect(all.over(18_000, 60_000)?.sentKbps).toBeLessThan(200)
    all.lost([all.due(1, false, 60_000), all.due(1, false, 60_000)])
    expect(all.totals).toEqual({ due: 1_502, lost: 2 })
  })
})
