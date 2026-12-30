import { type IScopedLogger, SpeakerBusyError } from '@dominevo/types'
import { vi } from 'vitest'

import type { TalkIntercomPort, TalkIntercomStatus, TalkPushFrame } from '../talk-sessions.js'

export function quietLogger(): IScopedLogger & {
  readonly debug: ReturnType<typeof vi.fn>
} {
  const l = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => l,
  }
  return l as unknown as IScopedLogger & {
    readonly debug: ReturnType<typeof vi.fn>
  }
}

export interface FakeIntercom extends TalkIntercomPort {
  readonly frames: TalkPushFrame[]
  readonly starts: number[]
  readonly ends: number[]
  /** The camera session each end named. */
  readonly ended: string[]
  status: TalkIntercomStatus | null | 'throw'
  failStart: boolean
  /** Somebody talks through the camera by a way that is not the broker's. */
  taken: boolean
  bound: boolean | 'throw'
}

export function fakeIntercom(
  status: TalkIntercomStatus | null | 'throw' = {
    ability: { codecs: ['g711ulaw'] },
  },
): FakeIntercom {
  const fake: FakeIntercom = {
    frames: [],
    starts: [],
    ends: [],
    ended: [],
    status,
    failStart: false,
    taken: false,
    bound: true,
    hasIntercom: async () => {
      if (fake.bound === 'throw') throw new Error('bindings unreadable')
      return fake.bound
    },
    getStatus: async () => {
      if (fake.status === 'throw') throw new Error('no intercom provider')
      return fake.status
    },
    startTalkSession: async (deviceId) => {
      if (fake.failStart) throw new Error('camera refused')
      if (fake.taken) throw new Error(`rpc: ${new SpeakerBusyError().message}`)
      fake.starts.push(deviceId)
      return `camera-${String(fake.starts.length)}`
    },
    pushTalkAudio: async (frame) => {
      fake.frames.push(frame)
      return { accepted: true }
    },
    endTalkSession: async (deviceId, sessionId) => {
      fake.ends.push(deviceId)
      fake.ended.push(sessionId)
    },
  }
  return fake
}
