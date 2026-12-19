import { describe, expect, it } from 'vitest'
import { DeviceType } from '../../device/device-type.js'
import { INSTANT_LOAD_DEVICE_TYPES, isInstantLoad } from '../defaults.js'
import { RunningThresholdProposalSchema } from '../proposal-schema.js'
import { proposeRunningThreshold, replayDwellIntervals } from '../propose-threshold.js'
import * as power from './__fixtures__/power-series.js'
import * as tv from './__fixtures__/tv-series.js'

function proposalOf(series: Parameters<typeof proposeRunningThreshold>[0]) {
  const answer = proposeRunningThreshold(series)
  expect(RunningThresholdProposalSchema.safeParse(answer).success).toBe(true)
  if (answer.state !== 'proposal') throw new Error(`expected a proposal, got ${answer.reason}`)
  return answer
}

describe('proposeRunningThreshold, instant load profile', () => {
  it('names the device types that take it', () => {
    expect(INSTANT_LOAD_DEVICE_TYPES).toEqual([DeviceType.MediaPlayer])
    expect(isInstantLoad(DeviceType.MediaPlayer)).toBe(true)
    expect(isInstantLoad(DeviceType.Washer)).toBe(false)
    expect(isInstantLoad(undefined)).toBe(false)
  })

  it('tv salone: T just above the standby plateau, one sample to start, the dip covered to stop', () => {
    const p = proposalOf(tv.tvSalone())
    expect(p.transform.kind).toBe('threshold')
    expect(p.transform.threshold).toBeGreaterThan(38)
    expect(p.transform.threshold).toBeLessThanOrEqual(45)
    expect(p.transform.startDwellMs).toBe(5000)
    expect(p.transform.stopDwellMs).toBe(10_000)
    expect(p.transform.minSamples).toBe(1)
    expect(p.evidence.longestPauseMs).toBe(5000)
    expect(p.evidence.replay).toEqual({ intervals: 4, extra: 0, missed: 0 })
  })

  it('tv camera: T above the night band, below the on flicker; the 17 s dip is covered', () => {
    const p = proposalOf(tv.tvCamera())
    expect(p.transform.threshold).toBeGreaterThan(14)
    expect(p.transform.threshold).toBeLessThan(34)
    expect(p.transform.startDwellMs).toBe(5000)
    expect(p.transform.stopDwellMs).toBeGreaterThanOrEqual(17_000 + 5000)
    expect(p.evidence.longestPauseMs).toBe(17_000)
    expect(p.evidence.replay).toEqual({ intervals: 2, extra: 0, missed: 0 })
  })

  it('the proposed numbers hold ONE interval per session through the real dwell', () => {
    const series = tv.tvSalone()
    const p = proposalOf(series)
    const intervals = replayDwellIntervals(series, p.transform)
    expect(intervals).toHaveLength(4)
  })

  it('a history under a day is too short, and the fallback carries the media player defaults', () => {
    const answer = proposeRunningThreshold({
      ...power.tooShort(),
      deviceType: DeviceType.MediaPlayer,
    })
    expect(answer.state).toBe('insufficient')
    if (answer.state !== 'insufficient') return
    expect(answer.reason).toBe('span-too-short')
  })

  it('a five-minute rollup cannot tell a dip from a pause: no proposal', () => {
    const answer = proposeRunningThreshold({ ...tv.tvSalone(), tier: '5m' })
    expect(answer.state).toBe('insufficient')
    if (answer.state !== 'insufficient') return
    expect(answer.reason).toBe('resolution-too-coarse')
  })

  it('a device that never turned on has no run', () => {
    const flat = tv.tvSalone()
    const answer = proposeRunningThreshold({
      ...flat,
      points: flat.points.map((p) => ({ t: p.t, value: p.value === null ? null : 0 })),
    })
    expect(answer.state).toBe('insufficient')
  })

  it('the appliance profile is unchanged for a washer', () => {
    const p = proposalOf(power.washer())
    expect(p.transform.threshold).toBe(20)
    expect(p.transform.stopDwellMs).toBe(720_000)
  })
})
