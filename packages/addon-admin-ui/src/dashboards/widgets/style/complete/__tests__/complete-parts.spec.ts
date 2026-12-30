/** What the "Complete" style shows of a device, in which order, and what of it fits (planning#1695). */
import type { DeviceDetail, DeviceHistorySeriesInfo } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { blind, colourDetail, fanDetail, thermostat } from '../../../../__fixtures__/controls'
import {
  alarmDetail,
  detailOf,
  garageDetail,
  lockDetail,
  slider,
} from '../../../../__fixtures__/details'
import { text } from '../../../../__fixtures__/tiles'
import { statesAtRest } from '../../../../model/history-series'
import { COLUMN_GAP_PX, type Column, fitParts, PART_GAP_PX, partPx } from '../complete-fit'
import { type CompletePart, partKey, partsOf, powerOf } from '../complete-parts'
import { historiesOf } from '../history-parts'

const kept = (key: string, kind: DeviceHistorySeriesInfo['kind']): DeviceHistorySeriesInfo => ({
  key,
  scope: '',
  kind,
  unit: null,
  values: null,
  displayName: key,
  firstTs: 0,
  lastTs: 0,
  source: 'cap',
})
const ON = kept('cap:switch.on', 'boolean')
const LEVEL = kept('cap:brightness.level', 'gauge')
const BATTERY = kept('cap:battery.level', 'gauge')

const NO_COLOUR = { white: false, colours: false }
const timerRow: DeviceDetail['rows'][number] = {
  id: 'run-for',
  icon: 'clock',
  label: null,
  status: text('Stops in 25 min'),
  pills: [],
  controls: [
    {
      kind: 'action',
      id: 'timed-run.cancel',
      label: text('Stop'),
      icon: 'timer-off',
      emphasis: 'normal',
      confirm: null,
    },
  ],
}
const LIGHT: DeviceDetail = {
  ...colourDetail(1),
  rows: [...colourDetail(1).rows, timerRow],
}
const LIGHT_PARTS = partsOf(LIGHT, {
  colour: { white: true, colours: true },
  histories: historiesOf(LIGHT.tile, [LEVEL, ON], null).slice(0, 1),
  said: '',
})
const keysOf = (parts: readonly CompletePart[]): readonly string[] => parts.map(partKey)
const drawnIn = (columns: readonly Column[]): readonly (readonly string[])[] =>
  columns.map(({ parts }) => keysOf(parts))

/** The room of the parts at a height in rows, at the width of four cells and of six. */
const NARROW = 338
const WIDE = 670
const roomOf = (rows: number, width: number) => ({
  width,
  height: rows * 94 + (rows - 1) * 10 - 72,
})

describe('a light', () => {
  it('has the order of the drawing', () => {
    expect(keysOf(LIGHT_PARTS).slice(0, 5)).toEqual([
      'brightness.level',
      'white',
      'colours',
      'history-cap:switch.on',
      'presses-run-for',
    ])
  })

  it('shows in four rows its bars, its colours and its day, and in five its timer too', () => {
    const [four] = drawnIn(fitParts(LIGHT_PARTS, roomOf(4, NARROW), false))
    expect(four).toEqual(['brightness.level', 'white', 'colours', 'history-cap:switch.on'])
    const [five] = drawnIn(fitParts(LIGHT_PARTS, roomOf(5, NARROW), false))
    expect(five).toContain('presses-run-for')
  })

  it('has its day at the right of a wide one, with the timer under it', () => {
    const [left, right] = drawnIn(fitParts(LIGHT_PARTS, roomOf(5, WIDE), true))
    expect(left).toEqual(expect.arrayContaining(['brightness.level', 'white', 'colours']))
    expect(right?.slice(0, 2)).toEqual(['history-cap:switch.on', 'presses-run-for'])
  })

  it('keeps the whole right side of a wide one for its day: a second chart takes none of it', () => {
    const parts = partsOf(LIGHT, {
      colour: { white: true, colours: true },
      histories: historiesOf(LIGHT.tile, [ON, LEVEL], null),
      said: '',
    })
    const [, right] = drawnIn(fitParts(parts, roomOf(5, WIDE), true))
    expect(right).toEqual(['history-cap:switch.on', 'presses-run-for'])
  })

  it('has its main switch in the header, and never among the buttons', () => {
    expect(powerOf(LIGHT)).toMatchObject({ from: 'tile', on: true })
    expect(keysOf(LIGHT_PARTS)).not.toContain('presses-tile')
  })
})

describe('what does not fit', () => {
  const histories = historiesOf(LIGHT.tile, [ON, LEVEL], null)
  const all: readonly (readonly [string, readonly CompletePart[]])[] = [
    ['a light', LIGHT_PARTS],
    ...[
      ['a fan', fanDetail(1)] as const,
      ['a lock', lockDetail(1)] as const,
      ['an alarm', alarmDetail(1)] as const,
      ['a garage', garageDetail(1)] as const,
    ].map(
      ([name, detail]) =>
        [name, partsOf(detail, { colour: NO_COLOUR, histories, said: '' })] as const,
    ),
  ]

  it.each(all)('of %s is left out, and nothing is cut at any size', (_name, parts) => {
    for (const wide of [false, true]) {
      for (let rows = 3; rows <= 12; rows += 1) {
        const room = roomOf(rows, wide ? WIDE : NARROW)
        const columns = fitParts(parts, room, wide)
        const width = columns.length > 1 ? (room.width - COLUMN_GAP_PX) / 2 : room.width
        for (const column of columns) {
          const needed = column.parts.reduce((sum, part) => sum + partPx(part, width), 0)
          expect(needed + (column.parts.length - 1) * PART_GAP_PX).toBeLessThanOrEqual(room.height)
        }
        // A larger one never shows less.
        const taller = fitParts(parts, roomOf(rows + 1, room.width), wide)
        expect(taller.flatMap((one) => one.parts).length).toBeGreaterThanOrEqual(
          columns.flatMap((one) => one.parts).length,
        )
      }
    }
  })

  it('does not stretch the few buttons of a lock over a column of their own', () => {
    const parts = partsOf(lockDetail(1), {
      colour: NO_COLOUR,
      histories: [kept('cap:lock-control.state', 'enum')],
      said: '',
    })
    expect(fitParts(parts, roomOf(4, WIDE), true)).toHaveLength(1)
  })
})

describe('the parts of the other kinds', () => {
  it('of a garage are its buttons and never a bar: it moves by them only', () => {
    const parts = partsOf(garageDetail(1), { colour: NO_COLOUR, histories: [], said: '' })
    expect(parts.some(({ type }) => type === 'level')).toBe(false)
    expect(parts.some(({ type }) => type === 'presses')).toBe(true)
  })

  it('of a blind are the bar of its position and its buttons', () => {
    const detail = detailOf(blind(1), {
      rows: [
        {
          id: 'cover',
          icon: 'blinds',
          label: null,
          status: null,
          pills: [],
          controls: [slider('cover.position', 'Position', 60)],
        },
      ],
    })
    const parts = partsOf(detail, { colour: NO_COLOUR, histories: [], said: '' })
    expect(keysOf(parts).slice(0, 2)).toEqual(['cover.position', 'presses-tile'])
  })

  it('of an alarm are all its modes, once', () => {
    const parts = partsOf(alarmDetail(1), { colour: NO_COLOUR, histories: [], said: '' })
    expect(parts.filter(({ type }) => type === 'alarm')).toHaveLength(1)
    expect(parts.some(({ type }) => type === 'presses')).toBe(false)
  })

  it('do not repeat what the header says', () => {
    const detail = detailOf(blind(1), {
      facts: [
        { id: 'since', icon: 'clock', text: text('2 h ago'), tone: 'muted' },
        { id: 'said', icon: 'info', text: text('Open'), tone: 'muted' },
      ],
    })
    const parts = partsOf(detail, { colour: NO_COLOUR, histories: [], said: 'Open' })
    const facts = parts.find((part) => part.type === 'facts')
    expect(facts?.type === 'facts' && facts.facts.map(({ id }) => id)).toEqual(['since'])
  })

  it('are all said, also two that read the same', () => {
    const percent = { icon: 'droplets', text: text('48%'), tone: 'muted' } as const
    const detail = detailOf(blind(1), {
      facts: [
        { ...percent, id: 'battery' },
        { ...percent, id: 'humidity' },
        { ...percent, id: 'humidity' },
      ],
    })
    const parts = partsOf(detail, { colour: NO_COLOUR, histories: [], said: '' })
    const facts = parts.find((part) => part.type === 'facts')
    expect(facts?.type === 'facts' && facts.facts.map(({ id }) => id)).toEqual([
      'battery',
      'humidity',
    ])
  })
})

describe('the day that is drawn', () => {
  it('of a light is when it was on, and of a thermostat what it measured', () => {
    expect(historiesOf(LIGHT.tile, [LEVEL, ON], null)[0]?.key).toBe(ON.key)
    const list = [
      kept('cap:climate-control.mode', 'enum'),
      kept('cap:climate-control.currentTemp', 'gauge'),
    ]
    expect(historiesOf(thermostat(1, 'heating'), list, null)[0]?.kind).toBe('gauge')
  })

  it('is never that of its battery, unless there is no other', () => {
    expect(historiesOf(LIGHT.tile, [BATTERY, ON], null)).toEqual([ON])
    expect(historiesOf(LIGHT.tile, [BATTERY], null)).toEqual([BATTERY])
  })

  it('is of the whole device, and not a meter that only grows', () => {
    const zone = { ...ON, scope: 'porch' }
    expect(
      historiesOf(LIGHT.tile, [zone, kept('cap:power-meter.energy', 'counter')], null),
    ).toEqual([])
  })

  it('has the states in which nothing goes on recede', () => {
    expect(statesAtRest(['locked', 'unlocked'])).toEqual(['locked'])
    expect(statesAtRest(['false', 'true'])).toEqual(['false'])
  })
})
