import type { LinkedTriggerActionParams } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { endlessLoopOf, followersOf } from '../link-loops'

const PLUG = 1
const LAMP = 2
const FAN = 3

const followEachOther = (...args: Parameters<typeof followersOf>): boolean =>
  followersOf(...args).length > 0
const link = (
  from: number,
  becomes: boolean,
  to: number,
  actionId: string,
  onForSeconds?: number,
): LinkedTriggerActionParams => ({
  targetDeviceId: to,
  action: { actionId },
  ...(onForSeconds === undefined ? {} : { onForSeconds }),
  sources: [{ kind: 'device-becomes', deviceId: from, cap: 'switch', fieldPath: 'on', becomes }],
})
const loop = (...links: readonly LinkedTriggerActionParams[]): readonly number[] => {
  const [last, ...others] = [...links].reverse()
  if (last === undefined) throw new Error('no link')
  return [...endlessLoopOf(last, others)].sort((a, b) => a - b)
}

describe('links that switch each other', () => {
  it('two switches that follow each other close no endless circle, and are said to follow', () => {
    const follow = [
      link(PLUG, true, LAMP, 'switch.on'),
      link(PLUG, false, LAMP, 'switch.off'),
      link(LAMP, true, PLUG, 'switch.on'),
      link(LAMP, false, PLUG, 'switch.off'),
    ]
    expect(loop(...follow)).toEqual([])
    const [last] = follow.slice(-1)
    expect(last !== undefined && followEachOther(last, follow.slice(0, -1))).toBe(true)
  })

  it('one that follows while the other does the opposite never stops', () => {
    expect(
      loop(
        link(PLUG, true, LAMP, 'switch.on'),
        link(LAMP, true, PLUG, 'switch.off'),
        link(PLUG, false, LAMP, 'switch.off'),
        link(LAMP, false, PLUG, 'switch.on'),
      ),
    ).toEqual([PLUG, LAMP])
  })

  it('a toggle on every change of each other never stops', () => {
    const both = (from: number, to: number) => [
      link(from, true, to, 'switch.toggle'),
      link(from, false, to, 'switch.toggle'),
    ]
    expect(loop(...both(PLUG, LAMP), ...both(LAMP, PLUG))).toEqual([PLUG, LAMP])
    // toggled only when the other turns on, the chain ends at the first one that turns off
    expect(
      loop(link(PLUG, true, LAMP, 'switch.toggle'), link(LAMP, true, PLUG, 'switch.toggle')),
    ).toEqual([])
  })

  it('two "on for a while" that restart each other when they go off never stop', () => {
    expect(
      loop(link(PLUG, false, LAMP, 'switch.on', 60), link(LAMP, false, PLUG, 'switch.on', 60)),
    ).toEqual([PLUG, LAMP])
    // without the time nothing ever goes off
    expect(
      loop(link(PLUG, false, LAMP, 'switch.on'), link(LAMP, false, PLUG, 'switch.on')),
    ).toEqual([])
  })

  it('finds a circle through a third device, and only blames a link that is part of it', () => {
    const circle = [
      link(PLUG, true, LAMP, 'switch.on'),
      link(PLUG, false, LAMP, 'switch.off'),
      link(LAMP, true, FAN, 'switch.on'),
      link(LAMP, false, FAN, 'switch.off'),
      link(FAN, true, PLUG, 'switch.off'),
      link(FAN, false, PLUG, 'switch.on'),
    ]
    expect(loop(...circle)).toEqual([PLUG, LAMP, FAN])
    expect(loop(...circle.slice(0, -1))).toEqual([])
    expect(endlessLoopOf(link(9, true, PLUG, 'switch.on'), circle)).toEqual([])
  })

  it('a button and a motion sensor close no circle', () => {
    const pressed: LinkedTriggerActionParams = {
      targetDeviceId: LAMP,
      action: { actionId: 'switch.toggle' },
      sources: [{ kind: 'device-fired', deviceId: PLUG }],
    }
    expect(endlessLoopOf(pressed, [link(LAMP, true, PLUG, 'switch.off')])).toEqual([])
  })

  it('a floodlight with a motion sensor does not follow the lamp that switches its light', () => {
    const seen: LinkedTriggerActionParams = {
      targetDeviceId: LAMP,
      action: { actionId: 'switch.on' },
      sources: [
        {
          kind: 'device-becomes',
          deviceId: PLUG,
          cap: 'motion',
          fieldPath: 'detected',
          becomes: true,
        },
      ],
    }
    expect(followEachOther(seen, [link(LAMP, true, PLUG, 'switch.on')])).toBe(false)
  })

  it('two devices that switch each other off do not follow each other', () => {
    const interlock = [link(PLUG, true, LAMP, 'switch.off'), link(LAMP, true, PLUG, 'switch.off')]
    const [first, second] = interlock
    expect(first !== undefined && second !== undefined && followEachOther(first, [second])).toBe(
      false,
    )
    expect(
      followEachOther(link(PLUG, true, LAMP, 'switch.toggle'), [
        link(LAMP, true, PLUG, 'switch.on'),
      ]),
    ).toBe(true)
  })
})
