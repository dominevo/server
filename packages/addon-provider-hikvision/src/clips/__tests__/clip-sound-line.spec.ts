/** Where each sample of the sound lands, packet by packet. A real mux is asked in `clip-stream-sound-gaps`. */
import { describe, expect, it } from 'vitest'

import { createSoundLine, type SoundLine } from '../clip-sound-line.js'

const PACKET = 320
const PICTURE_MS = 80
const SILENT = 0xff

interface Rig {
  readonly line: SoundLine
  /** One byte per sample: the number of its packet, or {@link SILENT}. */
  written(): Buffer
}

function rig(): Rig {
  const parts: Buffer[] = []
  return {
    line: createSoundLine((bytes) => parts.push(bytes)),
    written: () => Buffer.concat(parts),
  }
}

/** The packet `n` (up to 200) is made of its own number, so that it is found again in what was written. */
const packet = (n: number): Buffer => Buffer.alloc(PACKET, n)

/** Pictures of 80 ms, each with the two packets of its time. */
function play(
  { line }: Rig,
  pictures: number,
  comes: (n: number) => boolean,
  firstTimestamp = 1_000,
): void {
  for (let picture = 0; picture < pictures; picture += 1) {
    for (const n of [picture * 2, picture * 2 + 1]) {
      if (comes(n)) line.sound(packet(n), (firstTimestamp + n * PACKET) % 2 ** 32)
    }
    line.pictures((picture + 1) * PICTURE_MS)
  }
}

/** Every packet that is heard is where its number says. */
function expectInPlace(written: Buffer): void {
  for (let at = 0; at < written.length; at += 1) {
    const n = written[at] ?? 0
    if (n !== SILENT && n !== Math.floor(at / PACKET)) {
      throw new Error(`sample ${String(at)} is of packet ${String(n)}`)
    }
  }
}

describe('the sound of a clip on the clock of its pictures', () => {
  it('is left as it comes when nothing is missing', () => {
    const it = rig()
    play(it, 50, () => true)
    expect(it.written()).toHaveLength(100 * PACKET)
    expect(it.written().includes(SILENT)).toBe(false)
    expect(it.line.facts()).toEqual({ filledMs: 0, latePackets: 0, overtakenMs: 0, moves: 0 })
  })

  it.each([
    ['one packet', (n: number) => n !== 21],
    ['one in twenty', (n: number) => n % 20 !== 13],
    ['a second', (n: number) => n < 20 || n >= 45],
    ['three seconds', (n: number) => n < 20 || n >= 95],
  ])('has silence where %s is missing, and goes on in its place', (_name, comes) => {
    const it = rig()
    play(it, 80, comes)
    expectInPlace(it.written())
    expect(it.written()).toHaveLength(160 * PACKET)
    const missing = Array.from({ length: 160 }, (_, n) => n).filter((n) => !comes(n)).length
    expect(it.line.facts().filledMs).toBe(missing * 40)
  })

  it('goes on over the end of the clock of its timestamps', () => {
    const it = rig()
    play(it, 40, (n) => n < 9 || n > 11, 2 ** 32 - 10 * PACKET)
    expectInPlace(it.written())
    expect(it.line.facts()).toEqual({ filledMs: 120, latePackets: 0, overtakenMs: 0, moves: 0 })
  })

  it('leaves out what comes doubled or after a newer packet', () => {
    const it = rig()
    for (const n of [0, 1, 1, 3, 2, 4]) it.line.sound(packet(n), n * PACKET)
    it.line.pictures(200)
    expectInPlace(it.written())
    expect(it.written()).toHaveLength(5 * PACKET)
    expect(it.line.facts().latePackets).toBe(2)
  })

  it('is at most half a second behind the pictures while none comes, and ends with them', () => {
    const it = rig()
    play(it, 100, (n) => n < 20)
    expect(it.written()).toHaveLength(200 * PACKET - 4_000)
    it.line.finish()
    expect(it.written()).toHaveLength(200 * PACKET)
  })

  it('begins where the pictures are when it comes late', () => {
    const it = rig()
    play(it, 60, (n) => n >= 60)
    expectInPlace(it.written())
    expect(it.written()).toHaveLength(120 * PACKET)
  })

  it('takes sound that was only late, without what silence was written for', () => {
    const it = rig()
    play(it, 10, () => true)
    for (let picture = 11; picture <= 20; picture += 1) it.line.pictures(picture * PICTURE_MS)
    for (let n = 20; n < 40; n += 1) it.line.sound(packet(n), 1_000 + n * PACKET)
    expectInPlace(it.written())
    expect(it.written()).toHaveLength(40 * PACKET)
    expect(it.line.facts()).toEqual({ filledMs: 300, latePackets: 0, overtakenMs: 300, moves: 0 })
  })

  it('writes no more silence than the pictures are long, whatever a timestamp says', () => {
    const it = rig()
    play(it, 10, () => true)
    it.line.sound(packet(20), 2 ** 31 - 1)
    expect(it.written().length).toBeLessThanOrEqual(20 * PACKET + 1_600 + PACKET)
    // The clock the camera had goes on: that packet was the odd one.
    it.line.sound(packet(21), 1_000 + 21 * PACKET)
    expect(it.line.facts().latePackets).toBe(0)
  })

  it('is moved now and then when the pictures were measured too fast', () => {
    const it = rig()
    // 3 % too fast: after a minute the sound would be 1.8 s behind.
    let worst = 0
    for (let picture = 1; picture <= 750; picture += 1) {
      for (const n of [picture * 2 - 2, picture * 2 - 1]) {
        it.line.sound(packet(n % 200), n * PACKET)
      }
      it.line.pictures(picture * PICTURE_MS * 1.03)
      worst = Math.max(worst, picture * PICTURE_MS * 1.03 - it.written().length / 8)
    }
    expect(worst).toBeLessThan(500)
    expect(it.line.facts().overtakenMs).toBe(0)
  })
})

/** One packet of a camera in trouble. */
interface Sent {
  readonly atMs: number
  readonly timestamp: number
}

interface Heard {
  readonly n: number
  readonly arrivedMs: number
  /** Where its first sample that is heard lies, less the pictures there were when it came. */
  readonly offMs: number
  readonly samples: number
}

const MINUTE_MS = 60_000
const PACKET_MS = 40

/** A minute of a camera that sends as fast as it plays. @param stretch how much too long a picture is taken for. */
function minute(sent: (n: number) => Sent, stretch = 1) {
  const heard: Heard[] = []
  let [written, shownMs, now, moved, worstBehindMs] = [0, 0, { n: 0, arrivedMs: 0 }, 0, 0]
  const line = createSoundLine(
    (bytes) => {
      if (bytes[0] !== SILENT) {
        heard.push({ ...now, offMs: written / 8 - shownMs, samples: bytes.length })
      }
      written += bytes.length
    },
    () => {
      moved += 1
    },
  )
  const packets = Array.from({ length: MINUTE_MS / PACKET_MS }, (_, n) => ({
    n,
    ...sent(n),
  })).toSorted((a, b) => a.atMs - b.atMs)
  let next = 0
  for (let picture = 1; picture * PICTURE_MS <= MINUTE_MS; picture += 1) {
    for (; (packets[next]?.atMs ?? Infinity) < picture * PICTURE_MS; next += 1) {
      const { n, atMs, timestamp } = packets[next] ?? { n: 0, atMs: 0, timestamp: 0 }
      now = { n, arrivedMs: atMs }
      line.sound(packet(n % 200), timestamp)
    }
    shownMs = picture * PICTURE_MS * stretch
    line.pictures(shownMs)
    worstBehindMs = Math.max(worstBehindMs, shownMs - written / 8)
  }
  return { heard, moved, worstBehindMs, facts: line.facts() }
}

const TROUBLE_MS = 20_000
const inOrder = (n: number): Sent => ({ atMs: n * PACKET_MS, timestamp: n * PACKET })
const isBefore = (n: number): boolean => n * PACKET_MS < TROUBLE_MS

const pausedFor =
  (ms: number) =>
  (n: number): Sent => ({
    atMs: n * PACKET_MS + (isBefore(n) ? 0 : ms),
    timestamp: n * PACKET,
  })
const clockBackBy =
  (ms: number) =>
  (n: number): Sent => ({
    atMs: n * PACKET_MS,
    timestamp: n * PACKET - (isBefore(n) ? 0 : ms * 8),
  })
/** Over ten seconds it comes later and later, and then stays so late. */
const later = (n: number): Sent => ({
  atMs: n * PACKET_MS + Math.min(1, Math.max(0, n * PACKET_MS - TROUBLE_MS) / 10_000) * 550,
  timestamp: n * PACKET,
})

describe('sound that keeps coming is heard again', () => {
  it.each([
    ['a pause of 0.6 s that its clock does not tell', pausedFor(600), 600],
    ['a pause of 3 s that its clock does not tell', pausedFor(3_000), 3_000],
    ['a clock that goes back by 1 s', clockBackBy(1_000), 0],
    ['a clock that goes back by 3 s', clockBackBy(3_000), 0],
    ['a clock that goes back by 4.9 s', clockBackBy(4_900), 0],
    ['sound that comes 550 ms late in the end', later, 10_000],
  ] as const)('about a second after %s', (_name, sent, lastsMs) => {
    const { heard, moved, worstBehindMs, facts } = minute(sent)
    const isBackMs = TROUBLE_MS + lastsMs + 1_100
    const after = heard.filter(({ arrivedMs }) => arrivedMs >= isBackMs)
    const came = Array.from({ length: MINUTE_MS / PACKET_MS }, (_, n) => sent(n)).filter(
      (one) => one.atMs >= isBackMs && one.atMs < MINUTE_MS,
    )
    expect(after).toHaveLength(came.length)
    expect(after.every(({ samples }) => samples === PACKET)).toBe(true)
    expect(Math.max(...heard.map(({ offMs }) => Math.abs(offMs)))).toBeLessThanOrEqual(600)
    expect(worstBehindMs).toBeLessThanOrEqual(500)
    expect(moved).toBe(1)
    expect(facts.moves).toBeGreaterThan(0)
  })

  it('all along when a picture is taken for 10 % longer than it is', () => {
    const { heard, moved, worstBehindMs, facts } = minute(inOrder, 1 / 0.9)
    expect(heard).toHaveLength(MINUTE_MS / PACKET_MS)
    expect(facts.overtakenMs).toBe(0)
    expect(Math.max(...heard.map(({ offMs }) => Math.abs(offMs)))).toBeLessThanOrEqual(600)
    expect(worstBehindMs).toBeLessThanOrEqual(500)
    expect(facts.moves).toBeGreaterThan(5)
    expect(moved).toBe(1)
  })

  it('and goes back to its pictures when what was late is caught up', () => {
    // 3 s of nothing, then everything at twice the speed until it is there again.
    const { heard } = minute((n) => {
      const atMs = n * PACKET_MS
      const isLate = atMs >= TROUBLE_MS && atMs < TROUBLE_MS + 6_000
      return {
        atMs: isLate ? TROUBLE_MS + 3_000 + (atMs - TROUBLE_MS) / 2 : atMs,
        timestamp: n * PACKET,
      }
    })
    const last = heard.filter(({ arrivedMs }) => arrivedMs >= TROUBLE_MS + 7_000)
    expect(last.length).toBeGreaterThan(800)
    expect(Math.max(...last.map(({ offMs }) => Math.abs(offMs)))).toBeLessThanOrEqual(600)
  })
})
