/** A camera link limited to areas of the picture (planning#1710). */
import {
  type LinkedTriggerActionParams,
  type LinkedTriggerSource,
  linkedTriggerActionValues,
  type TemplateInstance,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { areaView, withRowZones } from '../link-areas'
import {
  type TriggerConditions,
  triggerRows,
  withActionHold,
  withConditions,
  withoutRow,
  withRowSource,
} from '../linked-triggers-model'

const camera = (deviceIds: number[], zones?: string[]): LinkedTriggerSource => ({
  kind: 'detection',
  deviceIds,
  subjects: [{ macro: 'person' }],
  ...(zones === undefined ? {} : { zones }),
})
const button = (deviceId: number): LinkedTriggerSource => ({ kind: 'device-fired', deviceId })
const params = (
  sources: LinkedTriggerSource[],
  more: Partial<LinkedTriggerActionParams> = {},
): LinkedTriggerActionParams => ({
  targetDeviceId: 1,
  action: { actionId: 'switch.on' },
  onForSeconds: 60,
  sources,
  ...more,
})
const instance = (p: LinkedTriggerActionParams): TemplateInstance => ({
  blockId: 'b',
  name: 'b',
  enabled: true,
  updatedAt: 1,
  templateId: 'builtin:linked-trigger',
  values: linkedTriggerActionValues(p),
})
const UNTOUCHED: TriggerConditions = { fired: null, classes: null, condition: undefined }

describe('the areas of a link row', () => {
  it('a row carries the areas of its own camera, and none for the whole picture', () => {
    const { rows } = triggerRows([
      instance(params([camera([9], ['gate']), camera([8]), button(7)], { onForAreaEmpty: true })),
    ])
    expect(rows.map((r) => [r.deviceId, r.area, r.onForAreaEmpty])).toEqual([
      [9, { zones: ['gate'], shared: false }, true],
      [8, null, true],
      [7, null, true],
    ])
  })

  it('the last camera with an area leaves with "when the area is empty"; another one keeps it', () => {
    const held = { onForAreaEmpty: true } as const
    expect(withoutRow(instance(params([camera([9], ['gate']), button(7)], held)), 9)).toEqual({
      kind: 'update',
      params: params([button(7)]),
    })
    const two = [camera([9], ['gate']), camera([8], ['yard']), button(7)]
    expect(withoutRow(instance(params(two, held)), 9)).toEqual({
      kind: 'update',
      params: params([camera([8], ['yard']), button(7)], held),
    })
  })

  it('picking areas on one camera of a shared source leaves the others as they are', () => {
    const next = withRowZones(params([camera([8, 9]), button(7)]), 9, ['gate'])
    expect(next?.sources).toEqual([camera([8]), camera([9], ['gate']), button(7)])
  })

  it('no area picked is the whole picture: the key goes away', () => {
    const next = withRowZones(params([camera([9], ['gate'])]), 9, [])
    expect(next?.sources).toEqual([camera([9])])
  })

  it('refuses the split a link has no room for', () => {
    const full = [camera([8, 9]), ...Array.from({ length: 9 }, (_, i) => button(20 + i))]
    expect(withRowZones(params(full), 9, ['gate'])).toBeNull()
  })

  it('an untouched area is saved exactly as stored, a deleted one included', () => {
    const p = params([camera([9], ['deleted'])])
    expect(withConditions(instance(p), 9, { ...UNTOUCHED, zones: null })?.sources).toEqual(
      p.sources,
    )
    expect(withConditions(instance(p), 9, { ...UNTOUCHED, zones: ['gate'] })?.sources).toEqual([
      camera([9], ['gate']),
    ])
  })

  it('another camera never inherits the areas, and the other cameras keep theirs', () => {
    expect(
      withRowSource(instance(params([camera([9], ['gate'])])), 9, 5, 'camera', 'camera')?.sources,
    ).toEqual([camera([5])])
    expect(
      withRowSource(instance(params([camera([8, 9], ['a', 'b'])])), 9, 5, 'camera', 'camera')
        ?.sources,
    ).toEqual([camera([8], ['a', 'b']), camera([5])])
  })
})

describe('off again when the area is empty', () => {
  const ON = { actionId: 'switch.on' }
  it('is stored only with a time and an area', () => {
    const zoned = params([camera([9], ['gate'])])
    expect(withActionHold(zoned, ON, 60, true).onForAreaEmpty).toBe(true)
    expect(withActionHold(zoned, ON, null, true)).not.toHaveProperty('onForAreaEmpty')
    expect(withActionHold(params([camera([9])]), ON, 60, true)).not.toHaveProperty('onForAreaEmpty')
    expect(withActionHold({ ...zoned, onForAreaEmpty: true }, ON, 60, false)).not.toHaveProperty(
      'onForAreaEmpty',
    )
  })
})

describe('what a row says about its areas', () => {
  const zones = [
    { id: 'gate', name: 'Main gate' },
    { id: 'road', name: 'Road' },
  ]
  it('names them as they are called now', () => {
    expect(areaView({ zones: ['gate', 'road'], shared: false }, zones)).toEqual({
      names: ['Main gate', 'Road'],
      gone: [],
    })
  })
  it('counts what was deleted', () => {
    expect(areaView({ zones: ['gate', 'old'], shared: false }, zones)).toEqual({
      names: ['Main gate'],
      gone: ['old'],
    })
  })
  it('an area of another camera of the same source is not a deleted one, unless none is left', () => {
    expect(areaView({ zones: ['gate', 'theirs'], shared: true }, zones)).toEqual({
      names: ['Main gate'],
      gone: [],
    })
    expect(areaView({ zones: ['theirs'], shared: true }, zones).gone).toEqual(['theirs'])
  })
})
