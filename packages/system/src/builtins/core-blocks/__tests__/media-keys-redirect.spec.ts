import type {
  AddonApi,
  CapCall,
  DeviceCallAnswer,
  DeviceCallRedirect,
  MediaCommandMap,
} from '@dominevo/types'
import { EMPTY_MEDIA_COMMANDS } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { composeRedirects } from '../lock-door-gate.js'
import { mediaKeysRedirect } from '../media-keys-redirect.js'
import type { OwnKeyAction, OwnKeyReading } from '../media-roles.js'
import { RemoteService } from '../remote-service.js'
import { reportedStatusOver } from '../remote-wiring.js'
import { recordingLogger } from './fixtures.js'
import { layoutConfig, resolverOver } from './media-fixtures.js'

const TV = 12
const BOARD = 3
/** What every driver-read player offers on its own methods, whatever its features. */
const OWN = ['play', 'pause', 'play_pause']

/** Documented type boundary: the real `AddonApi` is the whole generated surface, a spec fakes the one call read. */
function fakeApi(status: unknown): AddonApi {
  return { mediaPlayer: { getStatus: { query: async () => status } } } as unknown as AddonApi
}

const irBinding = (tag: string): MediaCommandMap['roles'][string] => ({
  action: { kind: 'cap', deviceId: BOARD, cap: 'ir-transmitter', method: 'send', args: { tag } },
})

interface World {
  /** Roles the operator overrode with an infrared binding. */
  readonly bound?: readonly string[]
  readonly native?: readonly string[] | null
  readonly features?: readonly string[]
  readonly reading?: OwnKeyReading | null
  readonly performFails?: boolean
  readonly invokeFails?: boolean
}

/** The real resolver, the real remote and the real redirect over fakes of the devices. */
function world(config: World) {
  const invoked: CapCall[] = []
  const performed: OwnKeyAction[] = []
  const reads = { native: 0 }
  const log = recordingLogger()
  const commands: MediaCommandMap = {
    ...EMPTY_MEDIA_COMMANDS,
    roles: Object.fromEntries((config.bound ?? []).map((role) => [role, irBinding(role)])),
  }
  const roles = resolverOver(
    {
      commands: () => commands,
      hasNative: config.native !== null && config.native !== undefined,
      nativeKeys: config.native ?? [],
      features: new Set(config.features ?? []),
      onNativeRead: () => {
        reads.native += 1
      },
    },
    log.logger,
  )
  const perform = async (_deviceId: number, action: OwnKeyAction): Promise<void> => {
    if (config.performFails === true) throw new Error('speaker offline')
    performed.push(action)
  }
  const remote = new RemoteService({
    roles,
    perform,
    reading: async () => config.reading ?? null,
    store: { read: async () => layoutConfig(), write: async () => undefined },
    assumptions: { read: async () => null, write: async () => undefined },
    slice: { devices: async () => [], publish: async () => undefined },
    hasNative: () => config.native !== null && config.native !== undefined,
    plugDeviceOf: async () => null,
    invoke: async (call) => {
      invoked.push(call)
      if (config.invokeFails === true) throw new Error('board offline')
    },
    nativeFormats: async () => [],
    templateExists: async () => true,
    layoutPayloadOf: async () => null,
    isMediaPlayer: async () => true,
    reportedStatus: async () => null,
    runningState: async () => null,
    plugOn: async () => null,
    logger: log.logger,
  })
  const redirect = mediaKeysRedirect({ remote, roles, logger: log.logger })
  const call = (method: string, args: Record<string, unknown> = {}) =>
    redirect.attempt({
      capName: 'media-player',
      method,
      deviceId: TV,
      args: { deviceId: TV, ...args },
    })
  return {
    redirect,
    remote,
    call,
    invoked,
    performed,
    reads: () => reads.native,
    lines: log.lines,
  }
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

  it('lists the union of the overrides and the native keys, once each', async () => {
    const w = world({ bound: ['up', 'custom:netflix', 'ok'], native: ['ok', 'home'] })
    expect(result(await w.call('listKeys'))).toEqual(['up', 'custom:netflix', 'ok', 'home', ...OWN])
  })

  it('a key overridden on the device runs its binding even when the native has it', async () => {
    const w = world({ bound: ['ok'], native: ['ok'] })
    expect(result(await w.call('sendKey', { key: 'ok', repeat: 3 }))).toEqual({
      status: 'sent',
      sends: 3,
    })
    expect(w.invoked).toHaveLength(3)
    expect(w.invoked[0]).toMatchObject({ deviceId: BOARD, cap: 'ir-transmitter' })
  })

  it('a key the native lists and nothing overrides runs on the native', async () => {
    const w = world({ bound: ['up'], native: ['home'] })
    expect(result(await w.call('sendKey', { key: 'home' }))).toBe('not-redirected')
    expect(w.invoked).toEqual([])
  })

  it('a key nothing offers is refused unsupported-key and logged with the device', async () => {
    const w = world({ bound: ['up'], native: ['home'] })
    expect(result(await w.call('sendKey', { key: 'guide' }))).toEqual({
      status: 'refused',
      reason: 'unsupported-key',
    })
    expect(w.lines.some((l) => l.level === 'warn' && l.extras?.tags?.deviceId === TV)).toBe(true)
  })

  it('never reads a native status when no native reads the device', async () => {
    const w = world({ bound: ['up'], native: null })
    await w.call('listKeys')
    await w.call('sendKey', { key: 'guide' })
    expect(w.reads()).toBe(0)
  })

  it('a failed press is refused action-failed, never thrown and never run natively', async () => {
    const w = world({ bound: ['ok'], native: ['ok'], invokeFails: true })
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
        pressKey: async () => {
          throw new Error('socket closed')
        },
      },
      roles: {
        view: async () => {
          throw new Error('unused')
        },
      },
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

    it('an overridden role still wins over the player own method', async () => {
      const w = world({ ...SPEAKER, bound: ['next'] })
      await w.call('sendKey', { key: 'next' })
      expect(w.invoked).toHaveLength(1)
      expect(w.performed).toEqual([])
    })

    it('a remote-only device (no driver) derives nothing', async () => {
      const w = world({ bound: ['up'], native: null, features: ['media-player-next'] })
      expect(result(await w.call('listKeys'))).toEqual(['up'])
    })
  })
})

describe('media-player.sendKey and remote.sendCommand resolve a role the same way (planning#1340)', () => {
  it('an override: both run the SAME binding, even when the native key and an own method exist', async () => {
    const viaKey = world({ bound: ['play'], native: ['play'] })
    const viaRemote = world({ bound: ['play'], native: ['play'] })
    expect(result(await viaKey.call('sendKey', { key: 'play' }))).toMatchObject({ status: 'sent' })
    expect(await viaRemote.remote.sendCommand({ deviceId: TV, role: 'play', repeat: 1 })).toEqual({
      status: 'sent',
      sends: 1,
    })
    expect(viaKey.invoked).toEqual(viaRemote.invoked)
    expect(viaKey.invoked[0]).toMatchObject({ cap: 'ir-transmitter' })
    expect(viaKey.performed).toEqual([])
  })

  it('a native key: sendKey leaves it to the driver, the remote asks the driver for it', async () => {
    const viaKey = world({ native: ['home'] })
    const viaRemote = world({ native: ['home'] })
    expect(result(await viaKey.call('sendKey', { key: 'home' }))).toBe('not-redirected')
    expect(await viaRemote.remote.sendCommand({ deviceId: TV, role: 'home', repeat: 1 })).toEqual({
      status: 'sent',
      sends: 1,
    })
    expect(viaRemote.invoked).toEqual([
      { deviceId: TV, cap: 'media-player', method: 'sendKey', args: { key: 'home', repeat: 1 } },
    ])
    expect(viaKey.invoked).toEqual([])
  })

  it('an own method: both perform the same call on the player', async () => {
    const viaKey = world({ native: [], reading: { state: 'playing', isMuted: null } })
    const viaRemote = world({ native: [], reading: { state: 'playing', isMuted: null } })
    await viaKey.call('sendKey', { key: 'play_pause' })
    await viaRemote.remote.sendCommand({ deviceId: TV, role: 'play_pause', repeat: 1 })
    expect(viaKey.performed).toEqual([{ method: 'pause' }])
    expect(viaRemote.performed).toEqual(viaKey.performed)
  })

  it('absent: both refuse and neither presses anything', async () => {
    const viaKey = world({ native: ['home'] })
    const viaRemote = world({ native: ['home'] })
    expect(result(await viaKey.call('sendKey', { key: 'guide' }))).toMatchObject({
      status: 'refused',
      reason: 'unsupported-key',
    })
    expect(
      await viaRemote.remote.sendCommand({ deviceId: TV, role: 'guide', repeat: 1 }),
    ).toMatchObject({ status: 'refused', reason: 'unbound-role' })
    expect([...viaKey.invoked, ...viaRemote.invoked, ...viaKey.performed]).toEqual([])
  })
})
