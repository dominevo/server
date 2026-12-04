/** What a camera offers decides what its ONVIF device advertises. */
import { describe, expect, it } from 'vitest'
import { idlePtz } from './fakes.js'
import {
  type BrokerProfile,
  type CameraGateway,
  loadCameraFacts,
  soundEmitter,
} from '../camera-bridge.js'
import type { OnvifEvent } from '../onvif/types.js'

function profile(name: BrokerProfile['profile']): BrokerProfile {
  return {
    profile: name,
    url: `rtsp://hub/11/${name}`,
    width: 1280,
    height: 720,
    videoCodec: 'H264',
  }
}

function gatewayOf(caps: readonly string[], profiles: readonly BrokerProfile[]): CameraGateway {
  return {
    profiles: async () => profiles,
    capNames: async () => new Set(caps),
    snapshot: async () => null,
    ptzMove: async () => undefined,
    ptzStop: async () => undefined,
    ...idlePtz,
    talkStart: async () => undefined,
    talkPush: async () => true,
    talkEnd: async () => undefined,
    hubHost: async () => '192.0.2.9',
    watchEvents: () => () => undefined,
  }
}

describe('camera bridge facts', () => {
  it('a camera without a ptz provider yields hasPtz=false', async () => {
    const facts = await loadCameraFacts(gatewayOf(['snapshot'], [profile('high')]), 11)
    expect(facts.capabilities.hasPtz).toBe(false)
    expect(facts.capabilities.hasBackchannel).toBe(false)
  })

  it('ptz and intercom providers switch PTZ and the backchannel on', async () => {
    const facts = await loadCameraFacts(gatewayOf(['ptz', 'intercom'], [profile('high')]), 11)
    expect(facts.capabilities.hasPtz).toBe(true)
    expect(facts.capabilities.hasBackchannel).toBe(true)
  })

  it('profiles are ordered high, mid, low whatever order the broker lists them in', async () => {
    const facts = await loadCameraFacts(
      gatewayOf([], [profile('low'), profile('high'), profile('mid')]),
      11,
    )
    expect(facts.profiles.map((p) => p.profile)).toEqual(['high', 'mid', 'low'])
  })

  it('advertises audio only when the picked restream carries an audio track', async () => {
    const quiet = await loadCameraFacts(gatewayOf([], [profile('high')]), 11)
    expect(quiet.capabilities.hasAudio).toBe(false)
    const loud = await loadCameraFacts(gatewayOf([], [{ ...profile('high'), hasAudio: true }]), 11)
    expect(loud.capabilities.hasAudio).toBe(true)
  })

  it('a sound event is emitted when sound starts and when it stops, not on every window', () => {
    const seen: OnvifEvent[] = []
    const heard = soundEmitter((event) => seen.push(event))
    heard(false)
    heard(true)
    heard(true)
    heard(false)
    expect(seen.map((e) => [e.kind, e.active])).toEqual([
      ['sound', true],
      ['sound', false],
    ])
  })
})
