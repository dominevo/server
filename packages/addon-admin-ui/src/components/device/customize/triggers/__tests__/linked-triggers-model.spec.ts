import {
  type LinkedTriggerActionParams,
  type LinkedTriggerSource,
  linkedTriggerActionParamsOf,
  linkedTriggerActionValues,
  type TemplateInstance,
} from '@dominevo/types'
import { defaultActionOf } from '../../../../device-do-action/default-action'
import { deviceActions } from '../../../../device-do-action/action-picker-model'
import { canTurnOff } from '../../../../device-do-action/turn-off'
import { describe, expect, it } from 'vitest'
import {
  chipIds,
  chipsOff,
  eventChipsOff,
  eventsNeed,
  FIRED_LIST_MAX,
  savedFired,
  dialogMissing,
  withActionHold,
  dialogSourceEnd,
  filterSummary,
  pickedOf,
  newTriggerParams,
  triggerRows,
  withCondition,
  sourceKindsOf,
  defaultKindOf,
  rowSourceKindOf,
  withRowClasses,
  withRowAudio,
  withConditions,
  withRowFilter,
  withRowSource,
  withoutRow,
} from '../linked-triggers-model'
import { linkValues, withSettledWait } from '../link-values'

/** The parameters of a stored instance, which the specs know to be readable. */
function paramsOf(i: TemplateInstance) {
  const params = linkedTriggerActionParamsOf(i.values)
  if (params === null) throw new Error('unreadable fixture')
  return params
}

function instance(blockId: string, values: TemplateInstance['values']): TemplateInstance {
  return {
    blockId,
    name: blockId,
    enabled: true,
    templateId: 'builtin:linked-trigger',
    values,
    updatedAt: 0,
  }
}

/** The instance that runs on the hub: one button, short press, channels 1 and 2, toggles a light. */
const live = instance(
  '4864c0cc',
  linkedTriggerActionValues({
    targetDeviceId: 5767,
    action: { actionId: 'switch.toggle' },
    sources: [
      {
        kind: 'device-fired',
        deviceId: 12,
        sourceIds: ['1'],
        eventIds: ['PRESS_SHORT'],
      },
      {
        kind: 'device-fired',
        deviceId: 12,
        sourceIds: ['2'],
        eventIds: ['PRESS_SHORT'],
      },
    ],
  }),
)

describe('triggerRows', () => {
  it('shows two sources of one device as one row with both parts', () => {
    const read = triggerRows([live])
    expect(read.unreadable).toEqual([])
    expect(read.rows).toEqual([
      {
        key: '4864c0cc:12',
        blockId: '4864c0cc',
        deviceId: 12,
        action: { actionId: 'switch.toggle' },
        onForSeconds: null,
        onForAreaEmpty: false,
        onForSourceEnds: false,
        sourceEnd: 'other',
        area: null,
        condition: null,
        enabled: true,
        flagged: false,
        filter: { kind: 'fired', events: ['PRESS_SHORT'], parts: ['1', '2'] },
      },
    ])
  })

  it('gives one row per source device of an instance', () => {
    const read = triggerRows([
      instance(
        'b',
        linkedTriggerActionValues({
          targetDeviceId: 1,
          action: { actionId: 'switch.on' },
          sources: [
            { kind: 'device-fired', deviceId: 7 },
            { kind: 'device-event', deviceId: 8, category: 'doorbell' },
          ],
        }),
      ),
    ])
    expect(read.rows.map((r) => [r.deviceId, r.filter])).toEqual([
      [7, { kind: 'fired', events: [], parts: [] }],
      [8, { kind: 'category', categories: ['doorbell'] }],
    ])
  })

  it('never flattens a filter one source cannot say', () => {
    const read = triggerRows([
      instance(
        'c',
        linkedTriggerActionValues({
          targetDeviceId: 1,
          action: { actionId: 'switch.on' },
          sources: [
            {
              kind: 'device-fired',
              deviceId: 7,
              sourceIds: ['1'],
              eventIds: ['A'],
            },
            {
              kind: 'device-fired',
              deviceId: 7,
              sourceIds: ['2'],
              eventIds: ['B'],
            },
          ],
        }),
      ),
      instance(
        'd',
        linkedTriggerActionValues({
          targetDeviceId: 1,
          action: { actionId: 'switch.on' },
          sources: [{ kind: 'device-fired', deviceId: 9, kinds: ['press'] }],
        }),
      ),
    ])
    expect(read.rows.map((r) => r.filter.kind)).toEqual(['custom', 'custom'])
  })

  it('names an instance it cannot read instead of dropping it', () => {
    const read = triggerRows([instance('x', { target: 1 })])
    expect(read.rows).toEqual([])
    expect(read.unreadable).toEqual([{ blockId: 'x', name: 'x' }])
  })
})

describe('row edits', () => {
  it('changes the action of the instance', () => {
    const next = withActionHold(paramsOf(live), { actionId: 'switch.off' }, null, false)
    expect(next.action).toEqual({ actionId: 'switch.off' })
    expect(next.sources).toHaveLength(2)
  })

  it('rewrites one device’s sources as a single source and keeps the others', () => {
    const two = instance(
      'b',
      linkedTriggerActionValues({
        targetDeviceId: 1,
        action: { actionId: 'switch.on' },
        sources: [
          { kind: 'device-fired', deviceId: 7, sourceIds: ['1'] },
          { kind: 'device-fired', deviceId: 8 },
        ],
      }),
    )
    expect(withRowFilter(two, 7, { events: ['PRESS_LONG'], parts: [] })?.sources).toEqual([
      { kind: 'device-fired', deviceId: 7, eventIds: ['PRESS_LONG'] },
      { kind: 'device-fired', deviceId: 8 },
    ])
  })

  it('removing the last source device asks for the instance to be deleted', () => {
    expect(withoutRow(live, 12)).toEqual({ kind: 'delete' })
  })

  it('removing one of two source devices keeps the instance', () => {
    const two = instance(
      'b',
      linkedTriggerActionValues({
        targetDeviceId: 1,
        action: { actionId: 'switch.on' },
        sources: [
          { kind: 'device-fired', deviceId: 7 },
          { kind: 'device-fired', deviceId: 8 },
        ],
      }),
    )
    const next = withoutRow(two, 7)
    expect(next.kind === 'update' ? next.params.sources : null).toEqual([
      { kind: 'device-fired', deviceId: 8 },
    ])
  })

  it('a new trigger is any event of the picked device, toggling when the cap can', () => {
    expect(newTriggerParams(5767, 12, { actionId: 'switch.toggle' })).toEqual({
      targetDeviceId: 5767,
      action: { actionId: 'switch.toggle' },
      sources: [{ kind: 'device-fired', deviceId: 12 }],
    })
  })
})

describe('what a device can be commanded with', () => {
  const offered = (caps: readonly string[]) => deviceActions({ id: 1, caps })

  it('a switch starts toggled by a button and turned on by a state source', () => {
    expect(defaultActionOf(offered(['switch']), true)).toEqual({
      actionId: 'switch.toggle',
    })
    expect(defaultActionOf(offered(['switch']), false)).toEqual({
      actionId: 'switch.on',
    })
  })

  it('a device that is no switch starts from its first action that asks for nothing', () => {
    expect(defaultActionOf(offered(['button']), true)).toEqual({
      actionId: 'button.press',
    })
    // brightness.set asks for a level: never picked on the operator's behalf
    expect(defaultActionOf(offered(['brightness']), true)?.actionId).not.toBe('brightness.set')
  })

  it('offers nothing to start from when the device offers nothing', () => {
    expect(defaultActionOf(offered(['motion']), true)).toBeNull()
    expect(defaultActionOf([], true)).toBeNull()
  })

  it('only switch.on can be held', () => {
    expect(canTurnOff('switch.on')).toBe(true)
    expect(
      ['switch.off', 'switch.toggle', 'fan.oscillateOn', 'button.press'].some(canTurnOff),
    ).toBe(false)
  })
})

describe('the event and part chips', () => {
  it('offers the declared ids and any stored id the device no longer declares', () => {
    expect(chipIds(['1', '2'], ['2', '9'])).toEqual(['1', '2', '9'])
  })

  it('a stored pick naming no part is every part: every chip on', () => {
    expect([...chipsOff(['1', '2', '3'], [])]).toEqual([])
    expect([...chipsOff(['1', '2', '3'], ['2'])]).toEqual(['1', '3'])
  })

  it('writes every part on as no part list and refuses an empty pick', () => {
    expect(pickedOf(['1', '2'], new Set())).toEqual([])
    expect(pickedOf(['1', '2'], new Set(['1']))).toEqual(['2'])
    expect(pickedOf(['1', '2'], new Set(['1', '2']))).toBeNull()
  })

  it("a stored link naming no event shows every event on; the dialog's own pick is exactly what it names", () => {
    expect([...eventChipsOff(['a', 'b'], [], false)]).toEqual([])
    expect([...eventChipsOff(['a', 'b'], ['b'], false)]).toEqual(['a'])
    expect([...eventChipsOff(['a', 'b'], [], true)]).toEqual(['a', 'b'])
    expect([...eventChipsOff(['a', 'b'], ['a'], true)]).toEqual(['b'])
  })

  it('events the operator did not touch are saved exactly as stored', () => {
    // Nothing touched: the stored link is left alone.
    expect(savedFired({ fired: null, eventsTouched: false, chips: ['a', 'b'] })).toBeNull()
    // Only a part chip changed on a link that names no event: it still names none.
    const partsOnly = { events: [], parts: ['1'] }
    expect(savedFired({ fired: partsOnly, eventsTouched: false, chips: ['a', 'b'] })).toBe(
      partsOnly,
    )
  })

  it('touched events are the list picked, and every chip on is no list', () => {
    const one = { events: ['a'], parts: ['1'] }
    expect(savedFired({ fired: one, eventsTouched: true, chips: ['a', 'b'] })).toBe(one)
    expect(
      savedFired({
        fired: { events: ['b', 'a'], parts: ['1'] },
        eventsTouched: true,
        chips: ['a', 'b'],
      }),
    ).toEqual({ events: [], parts: ['1'] })
    // Unknown chips are never "every chip on".
    expect(savedFired({ fired: one, eventsTouched: true, chips: null })).toBe(one)
  })

  it('an event link the operator picked needs at least one event', () => {
    const base = {
      kind: 'emitter' as const,
      explicit: true,
      pick: { events: [], parts: [] },
      chips: ['a', 'b'],
    }
    expect(eventsNeed(base)).toBe('missing')
    expect(eventsNeed({ ...base, pick: { events: ['a'], parts: [] } })).toBe('ok')
    expect(eventsNeed({ ...base, chips: null })).toBe('loading')
    // A device that declares no event has nothing to pick: its link is unfiltered.
    expect(eventsNeed({ ...base, chips: [] })).toBe('ok')
    expect(eventsNeed({ ...base, kind: 'motion' })).toBe('ok')
    // Stored events the operator did not touch are saved as they are, none named included.
    expect(eventsNeed({ ...base, explicit: false })).toBe('ok')
  })

  it('never lets a list longer than a link stores go out', () => {
    const many = Array.from({ length: FIRED_LIST_MAX + 2 }, (_, i) => `e${i}`)
    const base = { kind: 'emitter' as const, explicit: true, chips: many }
    expect(eventsNeed({ ...base, pick: { events: many.slice(1), parts: [] } })).toBe('tooMany')
    expect(
      eventsNeed({ ...base, pick: { events: many.slice(0, FIRED_LIST_MAX), parts: [] } }),
    ).toBe('ok')
    // Every chip on is stored as no list, however many there are.
    expect(eventsNeed({ ...base, pick: { events: many, parts: [] } })).toBe('ok')
    expect(eventsNeed({ ...base, pick: { events: ['e0'], parts: many.slice(1) } })).toBe('tooMany')
  })
})

describe('filterSummary', () => {
  it('says the events and the parts by their tokens', () => {
    expect(
      filterSummary({
        kind: 'fired',
        events: ['PRESS_SHORT'],
        parts: ['1', '2'],
      }),
    ).toEqual({
      events: ['PRESS_SHORT'],
      parts: ['1', '2'],
      custom: false,
    })
    expect(filterSummary({ kind: 'category', categories: ['doorbell'] })).toEqual({
      events: ['doorbell'],
      parts: [],
      custom: false,
    })
    expect(filterSummary({ kind: 'custom' })).toEqual({
      events: [],
      parts: [],
      custom: true,
    })
  })
})

describe('on for a time, motion and cameras', () => {
  const MOTION = {
    kind: 'device-becomes',
    deviceId: 8,
    cap: 'motion',
    fieldPath: 'detected',
    becomes: true,
  } as const
  const held = instance(
    'hall',
    linkedTriggerActionValues({
      targetDeviceId: 4,
      action: { actionId: 'switch.on' },
      onForSeconds: 300,
      sources: [MOTION],
    }),
  )
  const camera = instance(
    'porch',
    linkedTriggerActionValues({
      targetDeviceId: 4,
      action: { actionId: 'switch.on' },
      onForSeconds: 120,
      sources: [
        {
          kind: 'detection',
          deviceIds: [9, 10],
          subjects: [{ macro: 'person' }],
        },
      ],
    }),
  )

  it('reads a motion source held on for a time as one row', () => {
    const [row] = triggerRows([held]).rows
    expect(row).toMatchObject({
      deviceId: 8,
      action: { actionId: 'switch.on' },
      onForSeconds: 300,
      condition: null,
      filter: { kind: 'motion' },
    })
  })

  it('reads a camera source as one row per camera, with its classes', () => {
    const rows = triggerRows([camera]).rows
    expect(rows.map((r) => r.deviceId)).toEqual([9, 10])
    expect(rows[0]?.filter).toEqual({ kind: 'detection', classes: ['person'] })
  })

  it('a camera source narrowed to a named person is shown, never rewritten', () => {
    const named = instance(
      'named',
      linkedTriggerActionValues({
        targetDeviceId: 4,
        action: { actionId: 'switch.on' },
        sources: [
          {
            kind: 'detection',
            deviceIds: [9],
            subjects: [
              {
                macro: 'person',
                label: { kind: 'identity', identityId: 'p1', name: 'Ada' },
              },
            ],
          },
        ],
      }),
    )
    expect(triggerRows([named]).rows[0]?.filter).toEqual({
      kind: 'custom',
      of: 'camera',
    })
  })

  it('another held-capable action keeps the time; one that cannot be held drops it', () => {
    const time = paramsOf(held).onForSeconds ?? null
    expect(
      withActionHold(paramsOf(held), { actionId: 'switch.on' }, time, false).onForSeconds,
    ).toBe(300)
    const plain = withActionHold(paramsOf(held), { actionId: 'switch.toggle' }, time, false)
    expect(plain.action).toEqual({ actionId: 'switch.toggle' })
    expect('onForSeconds' in plain).toBe(false)
    // the values the template takes agree: no duration is written for a toggle
    expect('onFor' in linkedTriggerActionValues(plain)).toBe(false)
  })

  it('the args of an action travel with it', () => {
    const next = withActionHold(
      paramsOf(live),
      { actionId: 'brightness.set', args: { level: 30 } },
      null,
      false,
    )
    expect(next.action).toEqual({
      actionId: 'brightness.set',
      args: { level: 30 },
    })
  })

  it('changes the time, the window and the classes of an instance', () => {
    expect(withActionHold(paramsOf(held), paramsOf(held).action, 3_600, false).onForSeconds).toBe(
      3_600,
    )
    const window = { days: ['sat' as const, 'sun' as const] }
    expect(withCondition(held, { kind: 'time-is', ...window })?.condition).toEqual({
      kind: 'time-is',
      ...window,
    })
    const cleared = withCondition(
      instance(
        'w',
        linkedTriggerActionValues({
          targetDeviceId: 4,
          action: { actionId: 'switch.on' },
          condition: { kind: 'time-is' as const, ...window },
          sources: [MOTION],
        }),
      ),
      undefined,
    )
    expect(cleared === null ? null : 'condition' in cleared).toBe(false)
    expect(withRowClasses(camera, 9, ['person', 'vehicle'])?.sources).toEqual([
      {
        kind: 'detection',
        deviceIds: [9, 10],
        subjects: [{ macro: 'person' }, { macro: 'vehicle' }],
      },
    ])
    expect(withRowClasses(camera, 9, [])).toBeNull()
  })

  it('removing one camera keeps the other; removing the last deletes the instance', () => {
    const removal = withoutRow(camera, 9)
    expect(removal).toMatchObject({
      kind: 'update',
      params: { sources: [{ deviceIds: [10] }] },
    })
    expect(withoutRow(held, 8)).toEqual({ kind: 'delete' })
  })

  it('a new motion or camera trigger is "on for five minutes"; a button still toggles', () => {
    const on = { actionId: 'switch.on' }
    // what follows motion goes off when the motion is over (planning#1826)
    expect(newTriggerParams(4, 8, on, 'motion')).toEqual({
      targetDeviceId: 4,
      action: on,
      onForSeconds: 300,
      onForSourceEnds: true,
      sources: [MOTION],
    })
    expect(newTriggerParams(4, 9, on, 'camera')).not.toHaveProperty('onForSourceEnds')
    expect(newTriggerParams(4, 9, on, 'camera')?.sources).toEqual([
      { kind: 'detection', deviceIds: [9], subjects: [{ macro: 'person' }] },
    ])
    expect(newTriggerParams(4, 12, { actionId: 'switch.toggle' }, 'emitter')?.action).toEqual({
      actionId: 'switch.toggle',
    })
    // an action that cannot be held starts no timer
    expect(newTriggerParams(4, 8, { actionId: 'button.press' }, 'motion')).not.toHaveProperty(
      'onForSeconds',
    )
  })

  it('knows every kind of source a picked device is, in the dialog order', () => {
    expect(sourceKindsOf('camera', ['motion'])).toEqual(['motion', 'camera'])
    expect(sourceKindsOf('camera', ['motion', 'event-emitter'])).toEqual([
      'emitter',
      'motion',
      'camera',
    ])
    expect(sourceKindsOf('sensor', ['motion'])).toEqual(['motion'])
    expect(sourceKindsOf('button', ['event-emitter'])).toEqual(['emitter'])
    expect(sourceKindsOf('sensor', [])).toEqual([])
    // a doorbell camera detects and has a button; a PIR reports motion and a tamper event
    expect(sourceKindsOf('camera', ['event-emitter'])).toEqual(['emitter', 'camera'])
    expect(sourceKindsOf('sensor', ['motion', 'event-emitter'])).toEqual(['emitter', 'motion'])
  })
})

describe('a camera as a sound source', () => {
  const AUDIO = { kind: 'audio' as const, deviceId: 9, labels: ['alarm', 'scream'], minScore: 0.6 }
  const heard = instance(
    'blk-audio',
    linkedTriggerActionValues({
      targetDeviceId: 5767,
      action: { actionId: 'switch.on' },
      onForSeconds: 300,
      sources: [AUDIO],
    }),
  )

  it('is offered only while audio analysis is bound on that camera', () => {
    expect(sourceKindsOf('camera', ['audio-analysis'])).toEqual(['camera', 'audio'])
    expect(sourceKindsOf('camera', [])).toEqual(['camera'])
    expect(sourceKindsOf('camera', ['motion'])).toEqual(['motion', 'camera'])
    // the cap alone makes nothing a sound source, nor an event source
    expect(sourceKindsOf('sensor', ['audio-analysis'])).toEqual([])
  })

  it('reads a stored audio source as a sound row with what it matches', () => {
    const [row] = triggerRows([heard]).rows
    expect(row?.deviceId).toBe(9)
    expect(row?.filter).toEqual({
      kind: 'audio',
      match: { labels: ['alarm', 'scream'], minScore: 0.6, loudDbfs: null },
    })
    expect(row === undefined ? null : rowSourceKindOf(row.filter)).toBe('audio')
  })

  it('a new sound link listens for an alarm and holds a switch on, like the other camera kinds', () => {
    const fresh = newTriggerParams(5767, 9, { actionId: 'switch.on' }, 'audio')
    expect(fresh?.sources).toEqual([{ kind: 'audio', deviceId: 9, labels: ['alarm'] }])
    expect(fresh?.onForSeconds).toBe(300)
  })

  it('stores what the dialog changed, with no key for what is not asked', () => {
    const loudOnly = withConditions(heard, 9, {
      fired: null,
      classes: null,
      audio: { labels: [], minScore: 0.6, loudDbfs: -25 },
      condition: undefined,
    })
    expect(loudOnly?.sources).toEqual([{ kind: 'audio', deviceId: 9, loudDbfs: -25 }])
    const untouched = withConditions(heard, 9, {
      fired: null,
      classes: null,
      audio: null,
      condition: undefined,
    })
    expect(untouched?.sources).toEqual([AUDIO])
  })

  it('refuses a sound link that asks for nothing, and the dialog names it', () => {
    expect(withRowAudio(heard, 9, { labels: [], minScore: null, loudDbfs: null })).toBeNull()
    expect(
      dialogMissing({
        deviceId: 9,
        kind: 'audio',
        eventsMissing: false,
        eventsLoading: false,
        audioEmpty: true,
        action: { actionId: 'switch.on' },
        conditionBroken: false,
      }),
    ).toEqual(['audio'])
  })

  it('moving a detection row to sound starts from the default sound source, in place', () => {
    const detects = instance(
      'blk-cam',
      linkedTriggerActionValues({
        targetDeviceId: 5767,
        action: { actionId: 'switch.on' },
        sources: [{ kind: 'detection', deviceIds: [9], subjects: [{ macro: 'person' }] }],
      }),
    )
    expect(withRowSource(detects, 9, 9, 'camera', 'audio')?.sources).toEqual([
      { kind: 'audio', deviceId: 9, labels: ['alarm'] },
    ])
  })
})

describe('the condition limit of a row', () => {
  const MOTION = {
    kind: 'device-becomes' as const,
    deviceId: 3,
    cap: 'motion',
    fieldPath: 'detected',
    becomes: true,
  }
  const night = {
    deviceId: 77,
    cap: 'binary',
    fieldPath: 'on',
    operator: 'eq' as const,
    value: false,
  }
  const base = instance(
    'n',
    linkedTriggerActionValues({
      targetDeviceId: 4,
      action: { actionId: 'switch.on' },
      sources: [MOTION],
    }),
  )
  // any tree, whatever its shape: window or state under a NOT, an ANY, nested
  const tree = {
    kind: 'any' as const,
    children: [
      { kind: 'time-is' as const, preset: 'night' as const },
      {
        kind: 'all' as const,
        children: [
          { kind: 'device-is' as const, ...night },
          {
            kind: 'not' as const,
            child: { kind: 'time-is' as const, days: ['sat' as const] },
          },
        ],
      },
    ],
  }

  it('an instance takes any tree as stored and drops it with undefined', () => {
    const limited = withCondition(base, tree)
    expect(limited?.condition).toEqual(tree)
    const read = triggerRows([
      instance(
        'n',
        linkedTriggerActionValues(
          limited ?? {
            targetDeviceId: 4,
            action: { actionId: 'switch.on' },
            sources: [MOTION],
          },
        ),
      ),
    ])
    expect(read.rows[0]?.condition).toEqual(tree)
    const cleared = withCondition(
      instance(
        'n',
        linkedTriggerActionValues(
          limited ?? {
            targetDeviceId: 4,
            action: { actionId: 'switch.on' },
            sources: [MOTION],
          },
        ),
      ),
      undefined,
    )
    expect(cleared === null ? null : 'condition' in cleared).toBe(false)
  })

  it('a row without a condition reads null', () => {
    expect(triggerRows([base]).rows[0]?.condition).toBeNull()
  })
})

describe('moving a row to another source device', () => {
  const perPart = instance(
    'pp',
    linkedTriggerActionValues({
      targetDeviceId: 5767,
      action: { actionId: 'switch.toggle' },
      sources: [
        {
          kind: 'device-fired',
          deviceId: 12,
          sourceIds: ['1'],
          eventIds: ['PRESS_SHORT'],
        },
        {
          kind: 'device-fired',
          deviceId: 12,
          sourceIds: ['2'],
          eventIds: ['PRESS_LONG'],
        },
        { kind: 'device-fired', deviceId: 30, eventIds: ['PRESS_SHORT'] },
      ],
    }),
  )

  it('the same kind keeps every condition, and only the device changes', () => {
    const params = withRowSource(perPart, 12, 13, 'emitter', 'emitter')
    expect(params?.sources).toEqual([
      {
        kind: 'device-fired',
        deviceId: 13,
        sourceIds: ['1'],
        eventIds: ['PRESS_SHORT'],
      },
      {
        kind: 'device-fired',
        deviceId: 13,
        sourceIds: ['2'],
        eventIds: ['PRESS_LONG'],
      },
      { kind: 'device-fired', deviceId: 30, eventIds: ['PRESS_SHORT'] },
    ])
    expect(params?.action).toEqual({ actionId: 'switch.toggle' })
  })

  it('a camera keeps its classes and its other cameras', () => {
    const cameras = instance(
      'cam',
      linkedTriggerActionValues({
        targetDeviceId: 5767,
        action: { actionId: 'switch.on' },
        sources: [
          {
            kind: 'detection',
            deviceIds: [40, 41],
            subjects: [{ macro: 'person' }, { macro: 'vehicle' }],
          },
        ],
      }),
    )
    expect(withRowSource(cameras, 40, 42, 'camera', 'camera')?.sources).toEqual([
      {
        kind: 'detection',
        deviceIds: [42, 41],
        subjects: [{ macro: 'person' }, { macro: 'vehicle' }],
      },
    ])
  })

  it("another kind starts from that kind's default sources, in the old position", () => {
    const params = withRowSource(perPart, 12, 14, 'emitter', 'motion')
    expect(params?.sources).toEqual([
      {
        kind: 'device-becomes',
        deviceId: 14,
        cap: 'motion',
        fieldPath: 'detected',
        becomes: true,
      },
      { kind: 'device-fired', deviceId: 30, eventIds: ['PRESS_SHORT'] },
    ])
  })

  it('reads the kind of a row from its filter', () => {
    expect(rowSourceKindOf({ kind: 'motion' })).toBe('motion')
    expect(rowSourceKindOf({ kind: 'detection', classes: ['person'] })).toBe('camera')
    expect(rowSourceKindOf({ kind: 'category', categories: ['doorbell'] })).toBe('emitter')
    expect(rowSourceKindOf({ kind: 'custom' })).toBe('emitter')
    expect(rowSourceKindOf({ kind: 'custom', of: 'motion' })).toBe('motion')
    expect(rowSourceKindOf({ kind: 'custom', of: 'camera' })).toBe('camera')
  })

  it('a new link on a camera starts on motion, any other device on its first kind', () => {
    expect(defaultKindOf(['emitter', 'motion', 'camera'])).toBe('motion')
    expect(defaultKindOf(['motion', 'camera'])).toBe('motion')
    expect(defaultKindOf(['emitter', 'camera'])).toBe('emitter')
    expect(defaultKindOf(['emitter', 'motion'])).toBe('emitter')
    expect(defaultKindOf([])).toBeNull()
  })

  it('the same device with another kind is rebuilt for that kind', () => {
    const stored = instance('k', {
      ...linkedTriggerActionValues({
        targetDeviceId: 4,
        action: { actionId: 'switch.on' },
        sources: [
          {
            kind: 'detection',
            deviceIds: [9],
            subjects: [{ macro: 'person' }],
          },
        ],
      }),
    })
    expect(withRowSource(stored, 9, 9, 'camera', 'emitter')?.sources).toEqual([
      { kind: 'device-fired', deviceId: 9 },
    ])
  })

  it('a stored custom state source is a State row, and a same-kind swap keeps its value', () => {
    const contact = {
      kind: 'device-becomes' as const,
      deviceId: 21,
      cap: 'contact',
      fieldPath: 'open',
      becomes: true,
    }
    const stored = instance('s', {
      ...linkedTriggerActionValues({
        targetDeviceId: 4,
        action: { actionId: 'switch.on' },
        sources: [contact],
      }),
    })
    const [row] = triggerRows([stored]).rows
    expect(row?.filter).toEqual({ kind: 'custom', of: 'state' })
    expect(rowSourceKindOf(row?.filter ?? { kind: 'custom' })).toBe('state')
    expect(withRowSource(stored, 21, 22, 'state', 'state')?.sources).toEqual([
      { ...contact, deviceId: 22 },
    ])
  })
  describe('the link dialog', () => {
    const params = {
      targetDeviceId: 5,
      action: { actionId: 'switch.on' },
      onForSeconds: 300,
      sources: [{ kind: 'device-fired' as const, deviceId: 12 }],
    }

    it('keeps the hold only for an action that can be held', () => {
      expect(withActionHold(params, { actionId: 'switch.on' }, 60, false).onForSeconds).toBe(60)
      expect(withActionHold(params, { actionId: 'switch.on' }, null, false)).not.toHaveProperty(
        'onForSeconds',
      )
      const toggled = withActionHold(params, { actionId: 'switch.toggle' }, 60, false)
      expect(toggled.action).toEqual({ actionId: 'switch.toggle' })
      expect(toggled).not.toHaveProperty('onForSeconds')
    })

    it('carries the args of a generic action, and stays a valid plain form', () => {
      const generic = withActionHold(
        params,
        { actionId: 'light.setBrightness', args: { level: 40 } },
        null,
        false,
      )
      expect(generic.action.args).toEqual({ level: 40 })
      const plain = withActionHold(params, { actionId: 'switch.off' }, null, false)
      expect(linkedTriggerActionValues(plain)['action']).toEqual({
        actionId: 'switch.off',
      })
    })

    it('names what a link still needs before it can be saved', () => {
      const ok = {
        deviceId: 12,
        kind: 'emitter' as const,
        eventsMissing: false,
        eventsLoading: false,
        action: { actionId: 'switch.toggle' },
        conditionBroken: false,
      }
      expect(dialogMissing(ok)).toEqual([])
      expect(dialogMissing({ ...ok, deviceId: null, kind: null })).toEqual(['source'])
      expect(dialogMissing({ ...ok, eventsMissing: true })).toEqual(['events'])
      expect(dialogMissing({ ...ok, eventsLoading: true })).toEqual(['eventsLoading'])
      expect(dialogMissing({ ...ok, eventsTooMany: true })).toEqual(['eventsTooMany'])
      expect(dialogMissing({ ...ok, action: null })).toEqual(['action'])
      expect(dialogMissing({ ...ok, conditionBroken: true })).toEqual(['condition'])
      expect(dialogMissing({ ...ok, action: null, eventsMissing: true })).toEqual([
        'events',
        'action',
      ])
    })
  })
})

describe('off when the source ends (planning#1826)', () => {
  const on = { actionId: 'switch.on' }
  const door: LinkedTriggerSource = {
    kind: 'device-becomes',
    deviceId: 9,
    cap: 'contact',
    fieldPath: 'entryOpen',
    becomes: true,
  }
  const button: LinkedTriggerSource = { kind: 'device-fired', deviceId: 12 }
  const MOTION: LinkedTriggerSource = {
    kind: 'device-becomes',
    deviceId: 8,
    cap: 'motion',
    fieldPath: 'detected',
    becomes: true,
  }
  const link = (
    sources: readonly LinkedTriggerSource[],
    ends = true,
  ): LinkedTriggerActionParams => ({
    targetDeviceId: 4,
    action: on,
    onForSeconds: 5,
    ...(ends ? { onForSourceEnds: true as const } : {}),
    sources: [...sources],
  })

  it('a row reads the choice, and a link stored before it has none', () => {
    const [row] = triggerRows([instance('m', linkValues(link([MOTION])))]).rows
    expect(row).toMatchObject({ onForSeconds: 5, onForSourceEnds: true, onForAreaEmpty: false })
    const [before] = triggerRows([instance('m', linkValues(link([MOTION], false)))]).rows
    expect(before).toMatchObject({ onForSeconds: 5, onForSourceEnds: false })
  })

  it('the hold keeps it only on two-state sources, and never beside the empty area', () => {
    expect(withActionHold(link([MOTION], false), on, 5, false, true)).toMatchObject({
      onForSeconds: 5,
      onForSourceEnds: true,
    })
    expect(withActionHold(link([MOTION, door]), on, 5, false, true).onForSourceEnds).toBe(true)
    // the operator chose "after a time": the stored choice goes
    expect(withActionHold(link([MOTION]), on, 5, false, false)).not.toHaveProperty(
      'onForSourceEnds',
    )
    expect(withActionHold(link([MOTION]), on, null, false, true)).not.toHaveProperty(
      'onForSourceEnds',
    )
    expect(withActionHold(link([MOTION, button], false), on, 5, false, true)).not.toHaveProperty(
      'onForSourceEnds',
    )
    expect(
      withActionHold(link([MOTION]), { actionId: 'switch.toggle' }, 5, false, true),
    ).not.toHaveProperty('onForSourceEnds')
  })

  it('it leaves with the first source that has no end, so the link can still be stored', () => {
    const mixed = { ...link([MOTION]), sources: [MOTION, button] }
    expect(() => linkedTriggerActionValues(mixed)).toThrow(/becomes true or false/)
    expect(withSettledWait(mixed)).not.toHaveProperty('onForSourceEnds')
    expect(linkValues(mixed)).not.toHaveProperty('onForSourceEnds')
    expect(linkValues(link([MOTION, door]))).toMatchObject({ onForSourceEnds: true })
    // the source of a row swapped for a button: the time stays, counted from the start
    const moved = withRowSource(
      instance('m', linkValues(link([MOTION]))),
      8,
      12,
      'motion',
      'emitter',
    )
    expect(moved).not.toBeNull()
    if (moved !== null) expect(linkValues(moved)).toMatchObject({ onFor: 5 })
    if (moved !== null) expect(linkValues(moved)).not.toHaveProperty('onForSourceEnds')
  })

  it('the dialog offers it when every source of the link, as it stands, has an end', () => {
    const origin = { cap: 'contact', field: 'entryOpen', becomes: true }
    expect(dialogSourceEnd(null, null, 8, 'motion', null)).toBe('motion')
    expect(dialogSourceEnd(null, null, 9, 'state', origin)).toBe('closes')
    expect(dialogSourceEnd(null, null, 9, 'state', { ...origin, becomes: false })).toBe('other')
    // no reading picked yet, another kind of source, no device
    expect(dialogSourceEnd(null, null, 9, 'state', null)).toBeNull()
    expect(dialogSourceEnd(null, null, 9, 'camera', null)).toBeNull()
    expect(dialogSourceEnd(null, null, 12, 'emitter', null)).toBeNull()
    expect(dialogSourceEnd(null, null, null, 'motion', null)).toBeNull()
    // the other sources of the stored link count too
    const shared = instance('s', linkValues(link([MOTION, button], false)))
    expect(dialogSourceEnd(shared, 8, 8, 'motion', null)).toBeNull()
    const both = instance('b', linkValues(link([MOTION, door], false)))
    expect(dialogSourceEnd(both, 8, 8, 'motion', null)).toBe('other')
    // the row being edited is replaced by what the dialog shows, not counted twice
    expect(dialogSourceEnd(shared, 12, 9, 'state', origin)).toBe('other')
  })

  it('a stored source the dialog has no words for keeps its choice', () => {
    const inverse: LinkedTriggerSource = { ...MOTION, becomes: false }
    const kept = instance('k', linkValues(link([inverse])))
    // without it the dialog would word a motion that starts, and the save would say another thing
    expect(dialogSourceEnd(kept, 8, 8, 'motion', null, true)).toBe('other')
    const button12 = instance('e', linkValues(link([button], false)))
    expect(dialogSourceEnd(button12, 12, 12, 'emitter', null, true)).toBeNull()
  })

  it('a row words the end by every source of its link', () => {
    const words = (sources: readonly LinkedTriggerSource[]): readonly string[] =>
      triggerRows([instance('m', linkValues(link(sources)))]).rows.map((row) => row.sourceEnd)
    expect(words([MOTION])).toEqual(['motion'])
    expect(words([door])).toEqual(['closes'])
    expect(words([MOTION, door])).toEqual(['other', 'other'])
  })
})
