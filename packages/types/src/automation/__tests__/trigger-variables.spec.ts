/**
 * One list of trigger variables: what a trigger's decision really carries and what
 * `triggerVariablesOf` names (which the editor reads) are the same set; that the run's
 * bag holds it too is in `automation-behaviour.spec.ts`.
 */
import { describe, expect, it } from 'vitest'
import {
  type AutomationWhen,
  DetectionTriggerFilter,
  DeviceFiredWatch,
  evaluateAudioTrigger,
  evaluateStationaryTrigger,
  triggerVariablesOf,
} from '../index.js'

const names = (when: AutomationWhen) => triggerVariablesOf(when).map((v) => v.name)

const detection: AutomationWhen = {
  kind: 'detection',
  deviceIds: [7],
  subjects: [{ macro: 'person' }],
}
const stationary: AutomationWhen = { kind: 'stationary', deviceIds: [7], phase: 'appeared' }

describe('triggerVariablesOf', () => {
  it('device-fired names exactly what a fire decision carries, and its device is shared with a camera row', () => {
    const fired: AutomationWhen = { kind: 'device-fired', deviceId: 40 }
    if (fired.kind !== 'device-fired') throw new Error('fixture')
    const decision = new DeviceFiredWatch(fired).onEvent({
      deviceId: 40,
      eventType: 'PRESS_LONG',
      sourceId: '3',
      data: null,
      timestamp: 1,
      seq: 1,
    })
    if (decision.kind === 'ignore') throw new Error(decision.why)
    expect([...names(fired)].sort()).toEqual(Object.keys(decision.vars).sort())
    expect(names({ kind: 'any', children: [fired, detection] })).toEqual(['deviceId'])
  })

  it('detection names exactly what a detection decision carries', () => {
    if (detection.kind !== 'detection') throw new Error('fixture')
    const filter = new DetectionTriggerFilter(detection)
    const decision = filter.evaluate(
      {
        deviceId: 7,
        trackId: 't1',
        bestClassName: 'person',
        bestConfidence: 0.9,
        phase: 'start',
      },
      Date.now(),
    )
    if (decision.kind === 'ignore') throw new Error(decision.why)
    expect([...names(detection)].sort()).toEqual(Object.keys(decision.vars).sort())
  })

  it('stationary names exactly what a stationary decision carries', () => {
    if (stationary.kind !== 'stationary') throw new Error('fixture')
    const decision = evaluateStationaryTrigger(stationary, {
      deviceId: 7,
      className: 'car',
      phase: 'appeared',
      entryId: 'e1',
      zones: [],
    })
    if (decision.kind === 'ignore') throw new Error(decision.why)
    expect([...names(stationary)].sort()).toEqual(Object.keys(decision.vars).sort())
  })

  it('audio names exactly what an audio decision carries', () => {
    const audio: AutomationWhen = { kind: 'audio', deviceId: 7, labels: ['scream'] }
    if (audio.kind !== 'audio') throw new Error('fixture')
    const decision = evaluateAudioTrigger(audio, {
      deviceId: 7,
      origin: 'classified',
      className: 'scream',
      score: 0.9,
      dbfs: -20,
    })
    if (decision.kind === 'ignore' || decision.kind === 'malformed') throw new Error(decision.why)
    expect([...names(audio)].sort()).toEqual(Object.keys(decision.vars).sort())
  })

  it('a tree offers the intersection; a tree with no event row or a silent one offers none', () => {
    expect(names({ kind: 'any', children: [detection, stationary] })).toEqual([
      'deviceId',
      'className',
    ])
    expect(names({ kind: 'any', children: [detection, { kind: 'manual' }] })).toEqual([])
    expect(
      names({
        kind: 'device-is',
        deviceId: 3,
        cap: 'lock',
        fieldPath: 'locked',
        operator: 'eq',
        value: true,
      }),
    ).toEqual([])
  })

  it('a fault row offers its device and the fired code, and does not hide the other rows', () => {
    const fault: AutomationWhen = { kind: 'device-fault-raised', deviceId: 9, codes: [] }
    expect(names(fault)).toEqual(['deviceId', 'faultCode'])
    // A tree offers the intersection by name: the other row keeps its own variables.
    expect(names({ kind: 'any', children: [fault, detection] })).toEqual(['deviceId'])
    expect(names({ kind: 'any', children: [detection, fault] })).toEqual(['deviceId'])
    // A state row of the same kind adds no event row and takes nothing away.
    expect(
      names({
        kind: 'all',
        children: [fault, { kind: 'device-fault-is', deviceId: 9, codes: [] }],
      }),
    ).toEqual(['deviceId', 'faultCode'])
  })
})
