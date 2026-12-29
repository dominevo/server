/** Which choices of "Opens on" a rule can make (planning#1715), for every editor; the forms of each are tested there. */
import { describe, expect, it } from 'vitest'
import * as client from '../../client.js'
import {
  eventRuleOpensOn,
  opensOnDevices,
  type OpensOnSubject,
  ruleOpensOnBlocks,
  TIMELAPSE_OPENS_ON,
} from '../opens-on-choices.js'

const subject = (over: Partial<OpensOnSubject> = {}): OpensOnSubject => ({
  kind: 'detection',
  sendsClip: false,
  sendsGif: false,
  ...over,
})
const isOne = (id: number): boolean => id === 1

describe('what a rule can open on', () => {
  it('live: blocked only when every named device is known not to be a camera', () => {
    const live = (over: Partial<OpensOnSubject>) => eventRuleOpensOn(subject(over), isOne).live
    expect(live({})).toBeUndefined()
    expect(live({ devices: [] })).toBeUndefined()
    expect(live({ devices: [1, 2] })).toBeUndefined()
    expect(live({ devices: [2] })).toEqual({ reason: 'liveNone' })
    expect(live({ kind: 'sensor', devices: [2] })).toBeUndefined()
    expect(live({ kind: 'system', systemEvent: { kinds: ['backup-completed'] } })).toEqual({
      reason: 'liveNone',
    })
  })

  it('names the devices whose type is asked, and none where the type decides nothing', () => {
    expect(opensOnDevices(subject({ devices: [1, 2] }))).toEqual([1, 2])
    expect(opensOnDevices(subject({ kind: 'alarm', devices: [1] }))).toEqual([])
    const systemEvent: OpensOnSubject['systemEvent'] = { kinds: ['device-offline'], deviceIds: [7] }
    expect(opensOnDevices(subject({ kind: 'device-events', systemEvent }))).toEqual([7])
  })

  it('clip needs a clip or a GIF, debug tools a destination that has them', () => {
    const blocks = (over: Partial<OpensOnSubject>, debugOn: boolean) =>
      ruleOpensOnBlocks(eventRuleOpensOn(subject(over), isOne), debugOn)
    expect(blocks({}, false)).toEqual({
      clip: { reason: 'clipOff' },
      debug: { reason: 'debugRule' },
    })
    expect(blocks({ sendsGif: true }, true)).toEqual({})
    expect(ruleOpensOnBlocks(TIMELAPSE_OPENS_ON, true)).toEqual({
      debug: { reason: 'debugNothing' },
    })
  })

  it('is on the client entry, for the apps', () => {
    expect(client.eventRuleOpensOn).toBe(eventRuleOpensOn)
    expect(client.NOTIFICATION_OPENS_ON).toEqual(['live', 'clip', 'debug'])
  })
})
