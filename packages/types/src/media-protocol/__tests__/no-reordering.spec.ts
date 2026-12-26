import { describe, expect, it } from 'vitest'
import { withoutReordering, withoutReorderingInSets } from '../no-reordering.js'
import { type BitField, fromHex, hex, nalOf, se, u, ue } from './bit-builder.js'

// ---- H.264 --------------------------------------------------------------------------------------

const HIGH_PREFIX = (chroma: number): readonly BitField[] => [
  u(8, 0x67),
  u(8, 100),
  u(8, 0),
  u(8, 41),
  ue(3),
  ue(chroma),
  ...(chroma === 3 ? [u(1, 1)] : []),
  ue(2),
  ue(1),
  u(1, 0),
]
/** One 4x4 list that ends early, one full, one 8x8, the rest absent. */
const scaling = (lists: number): readonly BitField[] => [
  u(1, 1),
  u(1, 1),
  se(2),
  se(-10),
  u(1, 1),
  se(4),
  ...Array.from({ length: 15 }, () => se(1)),
  ...Array.from({ length: 4 }, () => u(1, 0)),
  u(1, 1),
  ...Array.from({ length: 64 }, () => se(-1)).slice(0, 7),
  se(-1),
  ...Array.from({ length: lists - 7 }, () => u(1, 0)),
]
const SIZE: readonly BitField[] = [
  ue(5),
  u(1, 0),
  ue(119),
  ue(67),
  u(1, 0),
  u(1, 1),
  u(1, 1),
  u(1, 1),
  ue(1),
  ue(2),
  ue(3),
  ue(4),
]
/** Picture order type 2, two reference pictures, no cropping. */
const BASELINE: readonly BitField[] = [
  u(8, 0x67),
  u(8, 66),
  u(8, 0xc0),
  u(8, 30),
  ue(0),
  ue(4),
  ue(2),
  ue(2),
  u(1, 0),
  ue(39),
  ue(22),
  u(1, 1),
  u(1, 1),
  u(1, 0),
]
const hrd = (count: number): readonly BitField[] => [
  ue(count - 1),
  u(4, 3),
  u(4, 5),
  ...Array.from({ length: count }, (_, at) => [ue(900 + at), ue(1800 + at), u(1, at % 2)]).flat(),
  u(5, 23),
  u(5, 22),
  u(5, 21),
  u(5, 24),
]
const FULL_VUI: readonly BitField[] = [
  u(1, 1),
  u(1, 1),
  u(8, 255),
  u(16, 4),
  u(16, 3),
  u(1, 1),
  u(1, 1),
  u(1, 1),
  u(3, 5),
  u(1, 1),
  u(1, 1),
  u(8, 1),
  u(8, 13),
  u(8, 6),
  u(1, 1),
  ue(2),
  ue(3),
  u(1, 1),
  u(32, 0),
  u(32, 50),
  u(1, 1),
  u(1, 1),
  ...hrd(2),
  u(1, 1),
  ...hrd(1),
  u(1, 0),
  u(1, 1),
]
const restriction = (reorder: number, buffering: number): readonly BitField[] => [
  u(1, 1),
  u(1, 0),
  ue(3),
  ue(4),
  ue(9),
  ue(10),
  ue(reorder),
  ue(buffering),
]
/** What the standard has a decoder assume when the block is absent, plus the one statement. */
const ADDED = (refs: number): readonly BitField[] => [
  u(1, 1),
  u(1, 1),
  ue(2),
  ue(1),
  ue(15),
  ue(15),
  ue(0),
  ue(refs),
]

describe('H.264: "no reordering"', () => {
  it('adds the statement to a set without usability information', () => {
    const before = nalOf([...BASELINE, u(1, 0)])
    const after = nalOf([...BASELINE, u(1, 1), u(8, 0), ...ADDED(2)])
    expect(withoutReordering('h264', before)).toEqual({
      ok: true,
      value: { action: 'added', nal: after },
    })
  })

  it('adds it after usability information that does not carry it, keeping every field', () => {
    const head = [...HIGH_PREFIX(1), ...scaling(8), ue(4), ue(0), ue(6), ...SIZE, ...FULL_VUI]
    const result = withoutReordering('h264', nalOf([...head, u(1, 0)]))
    expect(result).toEqual({
      ok: true,
      value: { action: 'added', nal: nalOf([...head, ...ADDED(5)]) },
    })
  })

  it('changes only the reorder depth when the camera states another', () => {
    const cycle = [ue(1), u(1, 1), se(-3), se(4), ue(2), se(7), se(-8)]
    const head = [...HIGH_PREFIX(3), ...scaling(12), ue(4), ...cycle, ...SIZE, ...FULL_VUI]
    const result = withoutReordering('h264', nalOf([...head, ...restriction(4, 6)]))
    expect(result).toEqual({
      ok: true,
      value: { action: 'changed', nal: nalOf([...head, ...restriction(0, 6)]) },
    })
  })

  it('leaves a set alone that already says so: the same bytes', () => {
    const nal = nalOf([...BASELINE, ...FULL_VUI, ...restriction(0, 1)])
    const result = withoutReordering('h264', nal)
    expect(result.ok && result.value.action).toBe('unchanged')
    expect(result.ok && result.value.nal).toBe(nal)
  })

  it('refuses a set it did not read to the end', () => {
    const set = nalOf([...BASELINE, u(1, 0)])
    expect(withoutReordering('h264', Uint8Array.from([...set, 0xde, 0xad]))).toEqual({
      ok: false,
      reason: 'malformed',
    })
    // The fields of a high profile under a profile number this reader has no layout for.
    const unknown = [
      ...HIGH_PREFIX(1).with(1, u(8, 144)),
      u(1, 0),
      ue(4),
      ue(0),
      ue(6),
      ...SIZE,
      u(1, 0),
    ]
    expect(withoutReordering('h264', nalOf(unknown))).toEqual({ ok: false, reason: 'malformed' })
  })

  it('is stable: a second pass changes nothing', () => {
    const once = withoutReordering('h264', nalOf([...BASELINE, u(1, 0)]))
    if (!once.ok) throw new Error(once.reason)
    expect(withoutReordering('h264', once.value.nal)).toEqual({
      ok: true,
      value: { action: 'unchanged', nal: once.value.nal },
    })
  })

  it('writes at least one picture of buffer for a stream of keyframes only', () => {
    const intra = BASELINE.map((field, at) => (at === 7 ? ue(0) : field))
    const result = withoutReordering('h264', nalOf([...intra, u(1, 0)]))
    expect(result.ok && result.value.nal).toEqual(nalOf([...intra, u(1, 1), u(8, 0), ...ADDED(1)]))
  })

  it('handles the escape bytes of the bit stream on both sides', () => {
    const head = [...BASELINE, ...FULL_VUI]
    const before = nalOf([...head, ...restriction(2, 3)])
    expect(hex(before)).toMatch(/000003/)
    const result = withoutReordering('h264', before)
    expect(result.ok && result.value.nal).toEqual(nalOf([...head, ...restriction(0, 3)]))
  })

  it('refuses another NAL, and every truncation, without throwing', () => {
    expect(withoutReordering('h264', fromHex('68ee3c80'))).toEqual({
      ok: false,
      reason: 'not-a-sequence-set',
    })
    const whole = nalOf([...BASELINE, ...FULL_VUI, ...restriction(2, 3)])
    for (let length = 0; length < whole.length; length += 1) {
      const result = withoutReordering('h264', whole.subarray(0, length))
      expect(result.ok).toBe(false)
    }
    expect(withoutReordering('h264', new Uint8Array(5000).fill(0x67)).ok).toBe(false)
    expect(withoutReordering('h264', fromHex('67640029')).ok).toBe(false)
    expect(
      withoutReordering('h264', Uint8Array.from([0x67, 66, 0, 30, ...new Uint8Array(40)])).ok,
    ).toBe(false)
  })
})

// ---- H.265 --------------------------------------------------------------------------------------

interface Ordering {
  readonly buffering: number
  readonly reorder: number
  readonly latency: number
}

const profileTierLevel = (subLayers: number): readonly BitField[] => [
  u(2, 0),
  u(1, 0),
  u(5, 1),
  u(32, 0x60000000),
  u(4, 9),
  u(32, 0),
  u(11, 0),
  u(1, 0),
  u(8, 120),
  ...(subLayers === 0
    ? []
    : [
        ...Array.from({ length: subLayers }, (_, at) => [u(1, at === 0 ? 1 : 0), u(1, 1)]).flat(),
        ...Array.from({ length: 8 - subLayers }, () => u(2, 0)),
        ...Array.from({ length: subLayers }, (_, at) => [
          ...(at === 0 ? [u(32, 7), u(32, 8), u(24, 9)] : []),
          u(8, 90),
        ]).flat(),
      ]),
]
const hevc = (
  subLayers: number,
  perLayer: boolean,
  orderings: readonly Ordering[],
  chroma = 1,
): Uint8Array =>
  nalOf([
    u(16, 0x4201),
    u(4, 0),
    u(3, subLayers),
    u(1, 1),
    ...profileTierLevel(subLayers),
    ue(0),
    ue(chroma),
    ...(chroma === 3 ? [u(1, 0)] : []),
    ue(3840),
    ue(2160),
    u(1, 1),
    ue(0),
    ue(0),
    ue(0),
    ue(4),
    ue(2),
    ue(2),
    ue(4),
    u(1, perLayer ? 1 : 0),
    ...orderings.flatMap((o) => [ue(o.buffering), ue(o.reorder), ue(o.latency)]),
    ue(0),
    ue(3),
    ue(0),
    ue(3),
    ue(1),
    ue(2),
    u(1, 0),
    u(1, 1),
    u(1, 0),
    ue(5),
    u(32, 0),
    u(17, 77),
  ])

describe('H.265: "no reordering"', () => {
  it('changes only the reorder depth', () => {
    const at = (reorder: number): Uint8Array =>
      hevc(0, true, [{ buffering: 4, reorder, latency: 5 }])
    expect(withoutReordering('h265', at(2))).toEqual({
      ok: true,
      value: { action: 'changed', nal: at(0) },
    })
  })

  it('changes it for every sub-layer that is written', () => {
    const at = (a: number, b: number, c: number): Uint8Array =>
      hevc(
        2,
        true,
        [
          { buffering: 1, reorder: a, latency: 0 },
          { buffering: 3, reorder: b, latency: 2 },
          { buffering: 4, reorder: c, latency: 0 },
        ],
        3,
      )
    expect(withoutReordering('h265', at(0, 1, 3))).toEqual({
      ok: true,
      value: { action: 'changed', nal: at(0, 0, 0) },
    })
    const one = (reorder: number): Uint8Array =>
      hevc(2, false, [{ buffering: 4, reorder, latency: 0 }])
    expect(withoutReordering('h265', one(1))).toEqual({
      ok: true,
      value: { action: 'changed', nal: one(0) },
    })
  })

  it('leaves a set alone that already says so: the same bytes', () => {
    const nal = hevc(1, true, [
      { buffering: 1, reorder: 0, latency: 0 },
      { buffering: 2, reorder: 0, latency: 0 },
    ])
    const result = withoutReordering('h265', nal)
    expect(result.ok && result.value.action).toBe('unchanged')
    expect(result.ok && result.value.nal).toBe(nal)
  })

  it('refuses values the standard does not allow', () => {
    const at = (buffering: number, reorder: number, chroma = 1): Uint8Array =>
      hevc(0, true, [{ buffering, reorder, latency: 0 }], chroma)
    expect(withoutReordering('h265', at(2, 2)).ok).toBe(true)
    const layers = (count: number): Uint8Array =>
      hevc(count, false, [{ buffering: 2, reorder: 1, latency: 0 }])
    expect(withoutReordering('h265', layers(6)).ok).toBe(true)
    for (const nal of [at(2, 3), at(16, 1), at(2, 1, 4), layers(7)]) {
      expect(withoutReordering('h265', nal)).toEqual({ ok: false, reason: 'malformed' })
    }
  })

  it('refuses other sets, other layers and cut bytes', () => {
    expect(withoutReordering('h265', fromHex('4001 0c01'))).toEqual({
      ok: false,
      reason: 'not-a-sequence-set',
    })
    expect(withoutReordering('h265', fromHex('4209 0101'))).toEqual({
      ok: false,
      reason: 'not-a-sequence-set',
    })
    const whole = hevc(0, true, [{ buffering: 4, reorder: 2, latency: 0 }])
    for (let length = 0; length < 24; length += 1) {
      expect(withoutReordering('h265', whole.subarray(0, length)).ok).toBe(false)
    }
  })
})

describe('the sets of a config', () => {
  const sps = nalOf([...BASELINE, u(1, 0)])
  const pps = fromHex('68ee3c80')

  it('rewrites the sequence set and hands the others back as they are', () => {
    const result = withoutReorderingInSets('h264', [sps, pps])
    if (!result.ok) throw new Error(result.reason)
    expect(result.value.action).toBe('added')
    expect(result.value.parameterSets[0]).toEqual(
      nalOf([...BASELINE, u(1, 1), u(8, 0), ...ADDED(2)]),
    )
    expect(result.value.parameterSets[1]).toBe(pps)
  })

  it('refuses sets without a sequence set, or with one it cannot read', () => {
    expect(withoutReorderingInSets('h264', [pps])).toEqual({
      ok: false,
      reason: 'not-a-sequence-set',
    })
    expect(withoutReorderingInSets('h264', [fromHex('6742'), pps])).toEqual({
      ok: false,
      reason: 'malformed',
    })
  })
})
