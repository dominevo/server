/**
 * The digest editor's `SUMMARY_*` bounds, proved against the schema the hub really parses with.
 *
 * Every bound is probed on both sides of the edge through the SERVER input schema: the value itself is
 * accepted and the value one past it is refused. A mirror constant that drifts from the hub (or a hub bound
 * that moves) fails here. The key set of the stored rule is pinned too, so a field the hub adds cannot be
 * silently dropped by the app's local mirror.
 */
import { describe, expect, it } from 'vitest'
import {
  NcSummaryRuleInputSchema as ServerInputSchema,
  NcSummaryRuleSchema as ServerRuleSchema,
} from '../../../notification-center/summary/summary-rule.js'
import { NcSummaryRuleInputSchema, NcSummaryRuleSchema } from '../nc-wire.js'
import * as summaryForm from '../summary-form.js'

type Payload = Record<string, unknown>

const BASE: Payload = {
  name: 'Garden digest',
  deviceIds: [1],
  window: { kind: 'motion', quietSeconds: 120, maxWindowSeconds: 1800 },
  targets: [{ targetId: 't1' }],
}

const text = (n: number): string => 'a'.repeat(Math.max(0, n))
const numbers = (n: number): number[] => Array.from({ length: Math.max(0, n) }, (_, i) => i + 1)
const names = (n: number): string[] => Array.from({ length: Math.max(0, n) }, (_, i) => `c${i}`)

const motion = (quietSeconds: number, maxWindowSeconds: number): Payload => ({
  ...BASE,
  window: { kind: 'motion', quietSeconds, maxWindowSeconds },
})

interface Probe {
  readonly kind: 'min' | 'max'
  /** The payload that carries `n` in the field the constant bounds. */
  readonly at: (n: number) => Payload
}

const PROBES: Readonly<Record<string, Probe>> = {
  SUMMARY_QUIET_MIN_SEC: { kind: 'min', at: (n) => motion(n, 1800) },
  SUMMARY_QUIET_MAX_SEC: { kind: 'max', at: (n) => motion(n, 1800) },
  SUMMARY_MAX_WINDOW_MIN_SEC: { kind: 'min', at: (n) => motion(120, n) },
  SUMMARY_MAX_WINDOW_MAX_SEC: { kind: 'max', at: (n) => motion(120, n) },
  SUMMARY_PRIORITY_MIN: { kind: 'min', at: (n) => ({ ...BASE, priority: n }) },
  SUMMARY_PRIORITY_MAX: { kind: 'max', at: (n) => ({ ...BASE, priority: n }) },
  SUMMARY_MAX_DEVICES: { kind: 'max', at: (n) => ({ ...BASE, deviceIds: numbers(n) }) },
  SUMMARY_BARRIER_MIN_SEC: { kind: 'min', at: (n) => ({ ...BASE, barrierSeconds: n }) },
  SUMMARY_BARRIER_MAX_SEC: { kind: 'max', at: (n) => ({ ...BASE, barrierSeconds: n }) },
  SUMMARY_TILES_MIN: { kind: 'min', at: (n) => ({ ...BASE, maxTiles: n }) },
  SUMMARY_TILES_MAX: { kind: 'max', at: (n) => ({ ...BASE, maxTiles: n }) },
  SUMMARY_AI_IMAGES_MIN: { kind: 'min', at: (n) => ({ ...BASE, maxAiImages: n }) },
  SUMMARY_AI_IMAGES_MAX: { kind: 'max', at: (n) => ({ ...BASE, maxAiImages: n }) },
  SUMMARY_CLASSES_MAX: { kind: 'max', at: (n) => ({ ...BASE, filters: { classes: names(n) } }) },
  SUMMARY_CLASS_NAME_MAX: {
    kind: 'max',
    at: (n) => ({ ...BASE, filters: { classes: [text(n)] } }),
  },
  SUMMARY_ZONES_MAX: { kind: 'max', at: (n) => ({ ...BASE, filters: { zones: names(n) } }) },
  SUMMARY_IMPORTANCE_MIN: { kind: 'min', at: (n) => ({ ...BASE, filters: { minImportance: n } }) },
  SUMMARY_IMPORTANCE_MAX: { kind: 'max', at: (n) => ({ ...BASE, filters: { minImportance: n } }) },
  SUMMARY_DWELL_MIN_SEC: { kind: 'min', at: (n) => ({ ...BASE, filters: { minDwellSeconds: n } }) },
  SUMMARY_DWELL_MAX_SEC: { kind: 'max', at: (n) => ({ ...BASE, filters: { minDwellSeconds: n } }) },
  SUMMARY_CAPTION_MAX: { kind: 'max', at: (n) => ({ ...BASE, captionText: text(n) }) },
  SUMMARY_TITLE_MAX: { kind: 'max', at: (n) => ({ ...BASE, template: { title: text(n) } }) },
  SUMMARY_BODY_MAX: { kind: 'max', at: (n) => ({ ...BASE, template: { body: text(n) } }) },
  SUMMARY_AI_PROMPT_MAX: {
    kind: 'max',
    at: (n) => ({ ...BASE, ai: { enabled: true, prompt: text(n) } }),
  },
  SUMMARY_AI_IMAGE_PX_MIN: {
    kind: 'min',
    at: (n) => ({ ...BASE, ai: { enabled: true, maxImagePx: n } }),
  },
  SUMMARY_AI_IMAGE_PX_MAX: {
    kind: 'max',
    at: (n) => ({ ...BASE, ai: { enabled: true, maxImagePx: n } }),
  },
  // The form counts seconds, the hub milliseconds.
  SUMMARY_AI_TIMEOUT_MIN_SEC: {
    kind: 'min',
    at: (n) => ({ ...BASE, ai: { enabled: true, timeoutMs: n * 1000 } }),
  },
  SUMMARY_AI_TIMEOUT_MAX_SEC: {
    kind: 'max',
    at: (n) => ({ ...BASE, ai: { enabled: true, timeoutMs: n * 1000 } }),
  },
}

/** Every exported bound: `SUMMARY_*`, minus the defaults the form seeds with. */
const BOUNDS: readonly (readonly [string, number])[] = Object.entries(summaryForm).flatMap(
  ([name, value]) =>
    name.startsWith('SUMMARY_') && !name.includes('DEFAULT') && typeof value === 'number'
      ? [[name, value] as const]
      : [],
)

describe('SUMMARY_* bounds against the hub schema', () => {
  it('probes every exported bound (a new one without a probe fails here)', () => {
    expect(BOUNDS.map(([name]) => name).sort()).toEqual(Object.keys(PROBES).sort())
  })

  for (const [name, value] of BOUNDS) {
    const probe = PROBES[name]
    if (probe === undefined) continue
    const outside = probe.kind === 'min' ? value - 1 : value + 1
    it(`${name} = ${value}: the hub accepts it and refuses ${outside}`, () => {
      expect(ServerInputSchema.safeParse(probe.at(value)).success, 'at the bound').toBe(true)
      expect(ServerInputSchema.safeParse(probe.at(outside)).success, 'past the bound').toBe(false)
    })
    it(`${name}: the app mirror draws the same line`, () => {
      // The mirror leaves the hub's defaulted fields required, because it never writes a default back.
      const withRequired = (n: number): Payload => ({ enabled: true, priority: 3, ...probe.at(n) })
      expect(NcSummaryRuleInputSchema.safeParse(withRequired(value)).success, 'at the bound').toBe(
        true,
      )
      expect(
        NcSummaryRuleInputSchema.safeParse(withRequired(outside)).success,
        'past the bound',
      ).toBe(false)
    })
  }
})

describe('the digest mirror carries the hub rule shape', () => {
  it('has exactly the key set of the server summary rule', () => {
    expect(Object.keys(NcSummaryRuleSchema.shape).sort()).toEqual(
      Object.keys(ServerRuleSchema.shape).sort(),
    )
  })
  it('has exactly the key set of the server summary input', () => {
    expect(Object.keys(NcSummaryRuleInputSchema.shape).sort()).toEqual(
      Object.keys(ServerInputSchema.shape).sort(),
    )
  })
})
