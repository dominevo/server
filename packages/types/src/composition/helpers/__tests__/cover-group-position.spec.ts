/**
 * A cover group reports one position: the mean of its members' positions,
 * rounded, and only while EVERY member reports one. A member with no position
 * makes the group's position unknown (null), never 0 (D393). The open / closed
 * state keeps the group-active derivation.
 */
import { describe, expect, it } from 'vitest'
import { coverCapability } from '../../../capabilities/cover.cap.js'
import { groupActiveCapability } from '../../../capabilities/group-active.cap.js'
import { groupStatusCapability } from '../../../capabilities/group-status.cap.js'
import { DeviceType } from '../../../device/device-type.js'
import {
  type CompositionAggregateSource,
  type CompositionFieldRead,
  compositionSourceKey,
  type Composition,
} from '../../composition.js'
import { evaluateCompositionField, type SourceReading } from '../../evaluate-field.js'
import {
  buildCapabilityLookup,
  type CompositionSourceDescription,
  validateComposition,
} from '../../validate-composition.js'
import { evaluateAggregate } from '../aggregate.js'
import { compileHelper, rederiveHelperFeatures } from '../compile.js'
import { type GroupHelperSpec, helperMembers } from '../spec.js'

const lookupCap = buildCapabilityLookup([
  coverCapability,
  groupActiveCapability,
  groupStatusCapability,
])

function coverGroup(
  count: number,
  active: 'at-least-one' | 'all' = 'at-least-one',
): GroupHelperSpec {
  return {
    kind: 'group',
    templateId: 'cover',
    aggregate: active === 'all' ? 'all' : 'any',
    active,
    members: Array.from({ length: count }, (_, index) => ({
      source: { addonId: 'provider-demo', stableId: `cover-${index + 1}` },
      cap: 'cover',
      fieldPath: 'state',
    })),
  }
}

function compiled(count: number, active: 'at-least-one' | 'all' = 'at-least-one'): Composition {
  const out = compileHelper(coverGroup(count, active))
  if (!out.ok) throw new Error('did not compile')
  return out.composition
}

function coverFeature(composition: Composition) {
  const feature = composition.features.find(
    (item) => item.kind === 'fields' && item.cap === 'cover',
  )
  if (feature === undefined || feature.kind !== 'fields') throw new Error('no cover feature')
  return feature
}

function aggregateOf(composition: Composition, field: string): CompositionAggregateSource {
  const source = coverFeature(composition).fields[field]
  if (source === undefined || source.kind !== 'aggregate')
    throw new Error(`${field} is no aggregate`)
  return source
}

type Positions = Readonly<Record<string, number | null | 'gone'>>

/** Members answer by stable id; `gone` is a member whose device is unreachable. */
function readerOf(positions: Positions) {
  return (read: CompositionFieldRead): SourceReading => {
    const value = positions[read.source.stableId]
    if (value === undefined || value === 'gone') {
      return { state: 'unavailable', fatal: false, reason: 'unreachable' }
    }
    return { state: 'fresh', value }
  }
}

function positionOf(composition: Composition, positions: Positions) {
  const outcome = evaluateCompositionField({
    source: aggregateOf(composition, 'position'),
    read: readerOf(positions),
    now: 1,
  })
  return outcome.state === 'fresh' ? outcome.value : 'unavailable'
}

describe('the position of a cover group', () => {
  const group = compiled(2)

  it('is the mean of the members when every member reports one', () => {
    expect(positionOf(group, { 'cover-1': 0, 'cover-2': 100 })).toBe(50)
    expect(positionOf(group, { 'cover-1': 40, 'cover-2': 40 })).toBe(40)
  })

  it('is rounded to an integer', () => {
    expect(positionOf(group, { 'cover-1': 10, 'cover-2': 21 })).toBe(16)
    expect(positionOf(compiled(3), { 'cover-1': 0, 'cover-2': 0, 'cover-3': 1 })).toBe(0)
  })

  it('is unknown, never 0, when one member reports no position', () => {
    expect(positionOf(group, { 'cover-1': 80, 'cover-2': null })).toBeNull()
    expect(positionOf(group, { 'cover-1': null, 'cover-2': null })).toBeNull()
  })

  it('is unknown, never the other member alone, when one member is unreachable', () => {
    expect(positionOf(group, { 'cover-1': 80, 'cover-2': 'gone' })).toBeNull()
  })

  it('recomputes when a member moves', () => {
    expect(positionOf(group, { 'cover-1': 100, 'cover-2': 100 })).toBe(100)
    expect(positionOf(group, { 'cover-1': 100, 'cover-2': 20 })).toBe(60)
    expect(positionOf(group, { 'cover-1': 100, 'cover-2': null })).toBeNull()
    expect(positionOf(group, { 'cover-1': 100, 'cover-2': 0 })).toBe(50)
  })

  it('reads the position of every member, and each member only once', () => {
    const source = aggregateOf(group, 'position')
    expect(source.reads.map((read) => [read.source.stableId, read.cap, read.fieldPath])).toEqual([
      ['cover-1', 'cover', 'position'],
      ['cover-2', 'cover', 'position'],
    ])
  })
})

describe('the rest of a cover group slice', () => {
  it('publishes the cover cap whole: state, position, tilt and clock, so the slice validates', () => {
    const composition = compiled(2)
    expect(Object.keys(coverFeature(composition).fields).toSorted()).toEqual([
      'lastChangedAt',
      'position',
      'state',
      'tiltPosition',
    ])
    const sources = new Map<string, CompositionSourceDescription>()
    for (const [index, item] of (composition.helper === undefined
      ? []
      : helperMembers(composition.helper)
    ).entries()) {
      sources.set(compositionSourceKey(item.source), {
        kind: 'found',
        deviceId: 5000 + index,
        caps: new Set([item.cap]),
        deviceType: DeviceType.Cover,
        quantity: 'none',
      })
    }
    expect(
      validateComposition(composition, {
        lookupCap,
        sources,
        self: null,
        blockId: null,
        target: null,
        peers: [],
      }).problems,
    ).toEqual([])
  })

  it('keeps the open / closed state on the active criterion of the group', () => {
    const any = aggregateOf(compiled(2), 'state')
    const all = aggregateOf(compiled(2, 'all'), 'state')
    expect([any.reducer, all.reducer]).toEqual(['any', 'all'])
    expect(any.activeWhen).toEqual(['open', 'opening', 'stopped'])
    const read = (reducer: 'any' | 'all', states: readonly string[]) =>
      evaluateAggregate({
        reducer,
        activeWhen: any.activeWhen ?? [],
        ...(any.labels === undefined ? {} : { labels: any.labels }),
        publish: 'value',
        empty: 'offline',
        members: states.map((value) => ({ state: 'fresh' as const, value })),
      })
    expect(read('any', ['closed', 'opening'])).toMatchObject({ value: 'open' })
    expect(read('any', ['closed', 'closing'])).toMatchObject({
      value: 'closed',
    })
    expect(read('all', ['open', 'closed'])).toMatchObject({ value: 'closed' })
  })

  it('leaves the group-active output as it was', () => {
    const active = compiled(2).features.find(
      (item) => item.kind === 'fields' && item.cap === 'group-active',
    )
    expect(active).toBeDefined()
  })
})

/** A cover group stored before the cover feature existed: same helper, features without it. */
function storedBeforeCoverFeature(): Composition {
  const current = compiled(2)
  return { ...current, features: current.features.filter((item) => item.cap !== 'cover') }
}

function validates(composition: Composition) {
  const sources = new Map<string, CompositionSourceDescription>()
  for (const [index, item] of (composition.helper === undefined
    ? []
    : helperMembers(composition.helper)
  ).entries()) {
    sources.set(compositionSourceKey(item.source), {
      kind: 'found',
      deviceId: 5000 + index,
      caps: new Set([item.cap]),
      deviceType: DeviceType.Cover,
      quantity: 'none',
    })
  }
  return validateComposition(composition, {
    lookupCap,
    sources,
    self: null,
    blockId: null,
    target: null,
    peers: [],
  }).problems
}

describe('a cover group stored before the cover feature', () => {
  const old = storedBeforeCoverFeature()

  it('is not refused on save: the helper re-derives its features', () => {
    expect(validates(old)).toEqual([])
  })

  it('a hand-edited body of the same helper is still refused', () => {
    const edited = { ...old, features: old.features.slice(0, 1) }
    expect(validates(edited).map((item) => item.code)).toContain('helper-mismatch')
  })

  it('gets the cover feature when loaded, and its position evaluates', () => {
    const loaded = rederiveHelperFeatures(old)
    expect(positionOf(loaded, { 'cover-1': 20, 'cover-2': 60 })).toBe(40)
    expect(positionOf(loaded, { 'cover-1': 20, 'cover-2': null })).toBeNull()
  })

  it('is rewritten when the stored features spell their keys in another order', () => {
    const reordered: Composition = {
      ...old,
      features: old.features.map((feature) =>
        JSON.parse(
          JSON.stringify(feature, (_key, value) =>
            value !== null && typeof value === 'object' && !Array.isArray(value)
              ? Object.fromEntries(Object.entries(value).reverse())
              : value,
          ),
        ),
      ),
    }
    expect(JSON.stringify(reordered.features)).not.toBe(JSON.stringify(old.features))
    const loaded = rederiveHelperFeatures(reordered)
    expect(loaded).not.toBe(reordered)
    expect(loaded.features.some((f) => f.kind === 'fields' && f.cap === 'cover')).toBe(true)
  })

  it('validates once loaded', () => {
    expect(validates(rederiveHelperFeatures(old))).toEqual([])
  })

  it('leaves a current group, a light group and a hand-edited body exactly as stored', () => {
    const current = compiled(2)
    expect(rederiveHelperFeatures(current)).toBe(current)
    const light = compileHelper({
      kind: 'group',
      templateId: 'light',
      aggregate: 'any',
      active: 'at-least-one',
      members: [{ source: { addonId: 'p', stableId: 'l1' }, cap: 'switch', fieldPath: 'on' }],
    })
    if (!light.ok) throw new Error('light did not compile')
    expect(rederiveHelperFeatures(light.composition)).toBe(light.composition)
    const edited = { ...old, features: old.features.slice(0, 1) }
    expect(rederiveHelperFeatures(edited)).toBe(edited)
  })
})
