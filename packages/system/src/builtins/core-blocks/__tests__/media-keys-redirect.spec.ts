import type { DeviceCallAnswer, RemoteSendResult } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { AddonApi, DeviceCallRedirect } from '@dominevo/types'
import { composeRedirects } from '../lock-door-gate.js'
import { reportedStatusOver } from '../remote-wiring.js'
import {
  mediaKeysRedirect,
  type MediaKeysRedirectDeps,
  type OwnKeyAction,
  type OwnKeyReading,
} from '../media-keys-redirect.js'
import { recordingLogger } from './fixtures.js'

const TV = 12
/** What every driver-read player offers on its own methods, whatever its features. */
const OWN = ['play', 'pause', 'play_pause']

/** Documented type boundary: the real `AddonApi` is the whole generated surface, a spec fakes the one call read. */
function fakeApi(status: unknown): AddonApi {
  return { mediaPlayer: { getStatus: { query: async () => status } } } as unknown as AddonApi
}

interface World {
  readonly bound?: readonly string[]
  readonly native?: readonly string[] | null
  readonly sent?: RemoteSendResult
  readonly noRemote?: boolean
  readonly features?: readonly string[]
  readonly reading?: OwnKeyReading | null
  readonly performFails?: boolean
}

function world(config: World) {
  const pressed: { role: string; repeat: number }[] = []
  const performed: OwnKeyAction[] = []
  let statusReads = 0
  const log = recordingLogger()
  const remote: NonNullable<MediaKeysRedirectDeps['remote']> = {
    listCommands: async () => ({
      layoutTemplateId: null,
      sources: [],
      commands: (config.bound ?? []).map((role) => ({ role, custom: role.startsWith('custom:') })),
    }),
    sendCommand: async ({ role, repeat }) => {
      pressed.push({ role, repeat })
      return config.sent ?? { status: 'sent', sends: repeat }
    },
  }
  const redirect = mediaKeysRedirect({
    ...(config.noRemote === true ? {} : { remote }),
    hasNative: () => config.native !== null && config.native !== undefined,
    nativeKeys: async () => {
      statusReads += 1
      return config.native ?? []
    },
    features: async () => new Set(config.features ?? []),
    reading: async () => config.reading ?? null,
    perform: async (_deviceId, action) => {
      if (config.performFails === true) throw new Error('speaker offline')
      performed.push(action)
    },
    logger: log.logger,
  })
  const call = (method: string, args: Record<string, unknown> = {}) =>
    redirect.attempt({
      capName: 'media-player',
      method,
      deviceId: TV,
      args: { deviceId: TV, ...args },
    })
  return { redirect, call, pressed, performed, reads: () => statusReads, lines: log.lines }
}

const result = (answer: DeviceCallAnswer) =>
  answer.kind === 'redirected' ? answer.result : answer.kind

describe('mediaKeysRedirect (planning#1315)', () => {
  it('covers sendKey and listKeys of the media player, nothing else', () => {
    const { redirect } = world({})
    expect(redirect.covers('media-player', 'sendKey')).toBe(true)
    expect(redirect.covers('media-player', 'listKeys')).toBe(true)
    expect(redirect.covers('media-player', 'play')).toBe(false)
    expect(redirect.covers('remote', 'sendKey')).toBe(false)
  })

  it('lists the union of the remote roles and the native keys, once each', async () => {
    const w = world({ bound: ['up', 'custom:netflix', 'ok'], native: ['ok', 'home'] })
    expect(result(await w.call('listKeys'))).toEqual(['up', 'custom:netflix', 'ok', 'home', ...OWN])
  })

  it('a key bound on the remote goes through the remote even when the native has it', async () => {
    const w = world({ bound: ['ok'], native: ['ok'] })
    expect(result(await w.call('sendKey', { key: 'ok', repeat: 3 }))).toEqual({
      status: 'sent',
      sends: 3,
    })
    expect(w.pressed).toEqual([{ role: 'ok', repeat: 3 }])
  })

  it('an unbound key the native lists runs on the native', async () => {
    const w = world({ bound: ['up'], native: ['home'] })
    expect(result(await w.call('sendKey', { key: 'home' }))).toBe('not-redirected')
    expect(w.pressed).toEqual([])
  })

  it('a key neither offers is refused unsupported-key and logged with the device', async () => {
    const w = world({ bound: ['up'], native: ['home'] })
    expect(result(await w.call('sendKey', { key: 'guide' }))).toEqual({
      status: 'refused',
      reason: 'unsupported-key',
    })
    expect(w.lines.some((l) => l.level === 'warn' && l.extras?.tags?.deviceId === TV)).toBe(true)
  })

  it('without a remote the native keys alone answer', async () => {
    const w = world({ noRemote: true, native: ['home'] })
    expect(result(await w.call('listKeys'))).toEqual(['home', ...OWN])
    expect(result(await w.call('sendKey', { key: 'home' }))).toBe('not-redirected')
    expect(result(await w.call('sendKey', { key: 'up' }))).toMatchObject({
      status: 'refused',
      reason: 'unsupported-key',
    })
  })

  it('never reads a native status when no native reads the device', async () => {
    const w = world({ bound: ['up'], native: null })
    await w.call('listKeys')
    await w.call('sendKey', { key: 'guide' })
    expect(w.reads()).toBe(0)
  })

  it('a failed press is refused action-failed, never thrown and never run natively', async () => {
    const w = world({
      bound: ['ok'],
      native: ['ok'],
      sent: { status: 'refused', reason: 'no-transmitter', detail: 'board offline' },
    })
    expect(result(await w.call('sendKey', { key: 'ok' }))).toEqual({
      status: 'refused',
      reason: 'action-failed',
      detail: 'board offline',
    })
  })

  it('a remote that throws on press is refused action-failed, logged with the device', async () => {
    const w = world({ bound: ['ok'] })
    const throwing = mediaKeysRedirect({
      remote: {
        listCommands: async () => ({
          layoutTemplateId: null,
          sources: [],
          commands: [{ role: 'ok', custom: false }],
        }),
        sendCommand: async () => {
          throw new Error('socket closed')
        },
      },
      hasNative: () => false,
      nativeKeys: async () => [],
      features: async () => new Set(),
      reading: async () => null,
      perform: async () => {},
      logger: recordingLogger().logger,
    })
    const answer = await throwing.attempt({
      capName: 'media-player',
      method: 'sendKey',
      deviceId: TV,
      args: { deviceId: TV, key: 'ok' },
    })
    expect(result(answer)).toEqual({
      status: 'refused',
      reason: 'action-failed',
      detail: 'socket closed',
    })
    expect(w.lines).toBeDefined()
  })

  it('a remote that throws on list answers the native keys, never throws', async () => {
    const answer = await mediaKeysRedirect({
      remote: {
        listCommands: async () => {
          throw new Error('boom')
        },
        sendCommand: async () => ({ status: 'sent', sends: 1 }),
      },
      hasNative: () => true,
      nativeKeys: async () => ['home'],
      features: async () => new Set(),
      reading: async () => null,
      perform: async () => {},
      logger: recordingLogger().logger,
    }).attempt({ capName: 'media-player', method: 'listKeys', deviceId: TV, args: {} })
    expect(result(answer)).toEqual(['home', ...OWN])
  })

  it('composed after a status redirect, the key methods still reach this redirect', async () => {
    const statusOnly: DeviceCallRedirect = {
      covers: (cap, method) => cap === 'media-player' && method === 'getStatus',
      attempt: async () => ({ kind: 'redirected', result: 'status' }),
    }
    const composed = composeRedirects([statusOnly, world({ bound: ['up'] }).redirect])
    expect(
      result(
        await composed.attempt({
          capName: 'media-player',
          method: 'listKeys',
          deviceId: TV,
          args: {},
        }),
      ),
    ).toEqual(['up'])
  })

  it('the native keys come only from a REPORTED status', async () => {
    const reported = (stateSource: 'reported' | 'assumed') =>
      reportedStatusOver(
        () =>
          fakeApi({
            state: 'on',
            stateSource,
            assumedFields: [],
            keys: ['home'],
            volumeLevel: null,
            isMuted: null,
            source: '',
            availableSources: [],
            currentMedia: null,
            position: null,
            duration: null,
            shuffle: null,
            repeat: null,
            positionUpdatedAt: null,
            lastChangedAt: 1,
          }),
        recordingLogger().logger,
      )(TV)
    expect((await reported('reported'))?.keys).toEqual(['home'])
    expect(await reported('assumed')).toBeNull()
  })

  describe('a player with no remote (a speaker)', () => {
    const SPEAKER = {
      noRemote: true,
      native: [] as string[],
      features: ['media-player-next', 'media-player-volume-step', 'media-player-mute'],
    }

    it('lists the keys its own methods cover, and no arrow', async () => {
      const keys = result(await world(SPEAKER).call('listKeys'))
      expect(keys).toEqual([
        'play',
        'pause',
        'play_pause',
        'next',
        'volume_up',
        'volume_down',
        'mute',
      ])
      expect(keys).not.toContain('up')
    })

    it('PLAY_PAUSE pauses a playing player and plays a paused one', async () => {
      const playing = world({ ...SPEAKER, reading: { state: 'playing', isMuted: null } })
      expect(result(await playing.call('sendKey', { key: 'play_pause' }))).toEqual({
        status: 'sent',
        sends: 1,
      })
      expect(playing.performed).toEqual([{ method: 'pause' }])
      const paused = world({ ...SPEAKER, reading: { state: 'paused', isMuted: null } })
      await paused.call('sendKey', { key: 'play_pause' })
      expect(paused.performed).toEqual([{ method: 'play' }])
    })

    it('next, volume and mute call the player methods', async () => {
      const w = world({ ...SPEAKER, reading: { state: 'playing', isMuted: true } })
      await w.call('sendKey', { key: 'next' })
      await w.call('sendKey', { key: 'volume_up', repeat: 3 })
      await w.call('sendKey', { key: 'mute' })
      expect(w.performed).toEqual([
        { method: 'next' },
        { method: 'volumeUp', steps: 3 },
        { method: 'setMute', muted: false },
      ])
    })

    it('an arrow key is refused and nothing is performed', async () => {
      const w = world(SPEAKER)
      expect(result(await w.call('sendKey', { key: 'up' }))).toMatchObject({
        status: 'refused',
        reason: 'unsupported-key',
      })
      expect(w.performed).toEqual([])
    })

    it('a stop the features do not give is refused; a failing method is action-failed', async () => {
      expect(result(await world(SPEAKER).call('sendKey', { key: 'stop' }))).toMatchObject({
        reason: 'unsupported-key',
      })
      expect(
        result(await world({ ...SPEAKER, performFails: true }).call('sendKey', { key: 'play' })),
      ).toEqual({ status: 'refused', reason: 'action-failed', detail: 'speaker offline' })
    })

    it('a bound remote role still wins over the player own method', async () => {
      const w = world({ ...SPEAKER, noRemote: false, bound: ['next'] })
      await w.call('sendKey', { key: 'next' })
      expect(w.pressed).toEqual([{ role: 'next', repeat: 1 }])
      expect(w.performed).toEqual([])
    })

    it('a remote-only device (no driver) derives nothing', async () => {
      const w = world({ bound: ['up'], native: null, features: ['media-player-next'] })
      expect(result(await w.call('listKeys'))).toEqual(['up'])
    })
  })
})
