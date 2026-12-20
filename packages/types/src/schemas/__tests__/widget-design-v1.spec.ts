import { describe, expect, it } from 'vitest'
import {
  WidgetDesignSchema,
  convertWidgetDesignList,
  convertWidgetDesignV1,
  widgetDesignBoundsViolation,
} from '../../index.js'

/** `marker` rides on every field the conversion must carry over. */
const base = {
  version: 1,
  id: 'mk-id',
  name: 'mk-name',
  families: ['small', 'medium', 'accessoryCircular', 'accessoryRectangular', 'accessoryInline'],
  style: { colorRole: 'sensor', icon: 'battery' },
  tap: 'primary-action',
} as const

const bindingA = { key: 'k1', deviceId: 41, cap: 'lock', path: 'state', label: 'mk-label' }

function converted(raw: object) {
  const result = convertWidgetDesignV1(raw)
  if (result.status !== 'converted') throw new Error(`not converted: ${JSON.stringify(result)}`)
  expect(WidgetDesignSchema.safeParse(result.design).success).toBe(true)
  expect(widgetDesignBoundsViolation(result.design)).toBeNull()
  return result.design
}

describe('v1 -> v2, per template', () => {
  it('device-state: keeps id, name, tap, style; the binding becomes a source; a tree per family', () => {
    const d = converted({ ...base, template: 'device-state', bindings: [bindingA] })
    expect(d).toMatchObject({ version: 2, id: 'mk-id', name: 'mk-name', tap: 'primary-action' })
    expect(d.style).toEqual(base.style)
    expect(d.sources).toEqual([
      { key: 'k1', kind: 'device', deviceId: 41, cap: 'lock', path: 'state', label: 'mk-label' },
    ])
    expect(d.families).toEqual(base.families)
    expect(Object.keys(d.sizes).toSorted()).toEqual([...base.families].toSorted())
    // the trees bind the design's own source key, not the template's `main`
    expect(JSON.stringify(d.sizes.small)).toContain('"k1.text"')
    expect(JSON.stringify(d.sizes.small)).not.toContain('main')
    expect(d.sizes.medium).toMatchObject({ kind: 'row' })
  })

  it('value: the v1 format moves onto the source', () => {
    const d = converted({
      ...base,
      template: 'value',
      bindings: [{ key: 'v', deviceId: 5, path: 'temperature' }],
      format: { unit: 'mk-unit', precision: 2 },
    })
    expect(d.sources[0]).toMatchObject({ format: { unit: 'mk-unit', precision: 2 } })
    expect(d.sizes.small).toMatchObject({ kind: 'column' })
    expect(JSON.stringify(d.sizes.small)).toContain('"bind":"v"')
  })

  it('gauge: a device-bound range end becomes a source key, added when the bindings lack it', () => {
    const d = converted({
      ...base,
      template: 'gauge',
      bindings: [{ key: 'lvl', deviceId: 7, path: 'level' }],
      range: {
        min: { kind: 'fixed', value: 3 },
        max: { kind: 'device', binding: { key: 'cap', deviceId: 7, path: 'capacity' } },
      },
    })
    expect(d.sources.map((s) => s.key)).toEqual(['lvl', 'cap'])
    expect(d.sources[0]).toMatchObject({
      range: { min: { kind: 'fixed', value: 3 }, max: { kind: 'source', key: 'cap' } },
    })
    expect(d.sizes.small).toMatchObject({ kind: 'column' })
    expect(d.sizes.accessoryCircular).toMatchObject({ kind: 'gauge', bind: 'lvl' })
  })

  it('camera-snapshot: a camera source, the image tree', () => {
    const d = converted({
      ...base,
      families: ['small', 'medium', 'accessoryInline'],
      tap: 'open-camera-live',
      template: 'camera-snapshot',
      bindings: [{ key: 'c', deviceId: 99 }],
    })
    expect(d.sources).toEqual([{ key: 'cam', kind: 'camera', deviceId: 99 }])
    expect(d.sizes.small).toMatchObject({
      kind: 'column',
      children: [{ kind: 'image', bind: 'cam' }],
    })
    expect(d.sizes.accessoryInline).toMatchObject({ kind: 'text' })
  })

  it('multi: one row per binding, at most 4 at medium; the format reaches every source', () => {
    const bindings = ['a', 'b', 'c', 'd', 'e'].map((key, i) => ({
      key,
      deviceId: i + 1,
      path: 'x',
      label: key,
    }))
    const d = converted({
      ...base,
      families: ['small', 'medium'],
      template: 'multi',
      bindings,
      format: { precision: 1 },
    })
    expect(d.sources).toHaveLength(5)
    expect(d.sources.every((s) => s.kind === 'device' && s.format?.precision === 1)).toBe(true)
    const medium = d.sizes.medium
    expect(medium?.kind === 'column' && medium.children.length).toBe(1 + 4)
  })

  it('a v1 family the template never drew keeps no tree; accessoryCorner reads the circular tree', () => {
    const d = converted({
      ...base,
      families: ['small', 'accessoryCorner'],
      template: 'value',
      bindings: [{ key: 'v', deviceId: 5, path: 'x' }],
    })
    expect(d.families).toEqual(['small', 'accessoryCorner'])
    expect(d.sizes.accessoryCorner).toEqual(d.sizes.accessoryCircular ?? d.sizes.accessoryCorner)
  })

  it('refuses what it cannot lay out, with the reason', () => {
    expect(convertWidgetDesignV1({ ...base, template: 'value', bindings: [] })).toMatchObject({
      status: 'unconvertible',
      failure: { reason: 'no-binding' },
    })
    expect(
      convertWidgetDesignV1({ ...base, template: 'clock', bindings: [bindingA] }),
    ).toMatchObject({
      status: 'unconvertible',
      failure: { reason: 'not-v1' },
    })
    expect(convertWidgetDesignV1('nope')).toMatchObject({ status: 'unconvertible' })
  })
})

describe('a stored list', () => {
  it('converts v1, passes v2 untouched, names what it drops, and is idempotent', () => {
    const v2 = converted({
      ...base,
      id: 'already',
      template: 'value',
      bindings: [{ key: 'v', deviceId: 5, path: 'x' }],
    })
    const first = convertWidgetDesignList({
      designs: [
        { ...base, id: 'old', template: 'device-state', bindings: [bindingA] },
        v2,
        { ...base, id: 'broken', template: 'value', bindings: [] },
        { nothing: true },
      ],
    })
    expect(first.isList).toBe(true)
    expect(first.converted).toBe(1)
    expect(first.designs.map((d) => d.id)).toEqual(['old', 'already'])
    expect(first.dropped).toEqual([
      { id: 'broken', failure: expect.objectContaining({ reason: 'no-binding' }) },
      { id: null, failure: expect.objectContaining({ reason: 'not-v1' }) },
    ])
    const second = convertWidgetDesignList({ designs: first.designs })
    expect(second.converted).toBe(0)
    expect(second.dropped).toEqual([])
    expect(second.designs).toEqual(first.designs)
  })

  it('a value that is not a list is not touched', () => {
    expect(convertWidgetDesignList({ theme: 'dark' }).isList).toBe(false)
    expect(convertWidgetDesignList(null).isList).toBe(false)
  })
})

describe('a colour role the palette no longer has', () => {
  const stale = { ...base, template: 'device-state', bindings: [bindingA] }

  it('drops only the colorRole, keeps the design and notes it', () => {
    const result = convertWidgetDesignV1({
      ...stale,
      style: { colorRole: 'gone', icon: 'battery' },
    })
    if (result.status !== 'converted') throw new Error(JSON.stringify(result))
    expect(result.design.style).toEqual({ icon: 'battery' })
    expect(result.notes).toHaveLength(1)
    expect(result.notes[0]).toContain('colorRole')
  })

  it('a known colorRole is kept and noted nowhere', () => {
    const result = convertWidgetDesignV1(stale)
    if (result.status !== 'converted') throw new Error(JSON.stringify(result))
    expect(result.design.style?.colorRole).toBe('sensor')
    expect(result.notes).toEqual([])
  })
})

describe('a stored list keeps v2 designs as stored', () => {
  it('writes the raw object, not the schema-stripped copy', () => {
    const v2 = converted({ ...base, template: 'device-state', bindings: [bindingA] })
    const withExtra = { ...v2, futureField: { kept: true } }
    const list = convertWidgetDesignList({ designs: [withExtra] })
    expect(list.converted).toBe(0)
    expect(list.designs[0]).toBe(withExtra)
  })
})
