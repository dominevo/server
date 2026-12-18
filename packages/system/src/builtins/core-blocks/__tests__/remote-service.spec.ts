import {
  type CapCall,
  type MediaCommandMap,
  type MediaPlayerStatus,
  type RemoteAssumedState,
  type RemoteConfig,
  type RemoteSource,
  customRole,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { RemoteService, type RemoteServiceDeps } from '../remote-service.js'
import { recordingLogger } from './fixtures.js'
import { commandMap, layoutConfig, resolverOver } from './media-fixtures.js'

const TV = 12
const BOARD = 3

function ir(code: string): MediaCommandMap['roles'][string] {
  return {
    action: {
      kind: 'cap',
      deviceId: BOARD,
      cap: 'ir-transmitter',
      method: 'send',
      args: { timings: [9000, -4500], tag: code },
    },
  }
}

/** The device's command map, plus the template its layout links (`layoutTemplateId`). */
type WorldConfig = Partial<MediaCommandMap> & { readonly layoutTemplateId?: string | null }

function config(patch: WorldConfig = {}): WorldConfig {
  return patch
}

function nativeStatus(state: MediaPlayerStatus['state']): MediaPlayerStatus {
  return {
    state,
    stateSource: 'reported',
    assumedFields: [],
    keys: [],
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
    contentId: null,
    idleReason: null,
    lastChangedAt: 1,
  }
}

function world(
  initial: WorldConfig,
  options: {
    readonly failOn?: number
    /** Holds the nth send (1-based) until released: a press in flight. */
    readonly hold?: { readonly at: number; readonly until: Promise<void> }
    readonly lockTimeoutMs?: number
    /** Native formats the transmitter reports in getInfo. */
    readonly formats?: readonly 'tuya'[]
    readonly reported?: MediaPlayerStatus | null
    readonly templates?: readonly string[]
    /** Stored `remote` template payloads by id (what `getLayout` reads). */
    readonly payloads?: Readonly<Record<string, unknown>>
    readonly mediaPlayer?: boolean
    readonly running?: boolean | null
    /** The linked plug: true on, false off, null none / unknown. */
    readonly plug?: boolean | null
    /** A plug that changes during the test; wins over `plug`. */
    readonly plugState?: { current: boolean | null }
    readonly assumptions?: { current: RemoteAssumedState | null }
    /** A driver's native media-player cap reads the device. */
    readonly native?: boolean
    /** Answers `reportedStatus` instead of `reported` (the real hook's re-entry). */
    readonly reportedVia?: (deviceId: number) => Promise<MediaPlayerStatus | null>
    /** The device of the linked plug. */
    readonly plugDevice?: number | null
    /** Counts every read the service makes of the world. */
    readonly reads?: { count: number }
  } = {},
) {
  const { layoutTemplateId, ...initialCommands } = initial
  let stored: RemoteConfig = layoutConfig(layoutTemplateId ?? null)
  const commands = commandMap(initialCommands)
  const kept = options.assumptions ?? { current: null }
  const calls: CapCall[] = []
  /** The fake clock a send is stamped with; `sleep` is the only thing that moves it. */
  const clock = { at: 0 }
  const sentAt: number[] = []
  const published: {
    readonly deviceId: number
    readonly status: MediaPlayerStatus
  }[] = []
  const log = recordingLogger()
  const deps: RemoteServiceDeps = {
    roles: resolverOver(
      {
        commands: () => commands,
        hasNative: options.native ?? false,
        nativeKeys: options.reported?.keys ?? [],
      },
      log.logger,
    ),
    perform: async () => undefined,
    reading: async () => null,
    store: {
      read: async () => stored,
      write: async (_id, next) => {
        stored = next
      },
    },
    invoke: async (call) => {
      calls.push(call)
      sentAt.push(clock.at)
      if (options.hold !== undefined && calls.length === options.hold.at) await options.hold.until
      if (options.failOn !== undefined && calls.length === options.failOn) {
        throw new Error('board is off')
      }
    },
    nativeFormats: async () => options.formats ?? [],
    templateExists: async (id) => (options.templates ?? ['tpl']).includes(id),
    layoutPayloadOf: async (id) => options.payloads?.[id] ?? null,
    isMediaPlayer: async () => {
      if (options.reads) options.reads.count += 1
      return options.mediaPlayer ?? true
    },
    reportedStatus: async (deviceId) =>
      options.reportedVia ? options.reportedVia(deviceId) : (options.reported ?? null),
    runningState: async () => options.running ?? null,
    plugOn: async () => (options.plugState ? options.plugState.current : (options.plug ?? null)),
    sleep: async (ms) => {
      clock.at += ms
    },
    ...(options.lockTimeoutMs === undefined ? {} : { lockTimeoutMs: options.lockTimeoutMs }),
    assumptions: {
      read: async () => kept.current,
      write: async (_id, next) => {
        kept.current = next
      },
    },
    hasNative: () => options.native ?? false,
    plugDeviceOf: async () => {
      if (options.reads) options.reads.count += 1
      return options.plugDevice ?? null
    },
    slice: {
      devices: async () => [TV],
      publish: async (deviceId, status) => {
        published.push({ deviceId, status })
      },
    },
    logger: log.logger,
    now: () => 5,
  }
  return {
    service: new RemoteService(deps),
    published,
    log: log.lines,
    calls,
    sentAt,
    stored: () => stored,
    kept: () => kept.current,
  }
}

describe('RemoteService.sendCommand', () => {
  it('runs the bound action once by default and repeat times when asked', async () => {
    const w = world(config({ roles: { volume_up: ir('vol') } }))
    expect(
      await w.service.sendCommand({
        deviceId: TV,
        role: 'volume_up',
        repeat: 1,
      }),
    ).toEqual({
      status: 'sent',
      sends: 1,
    })
    expect(
      await w.service.sendCommand({
        deviceId: TV,
        role: 'volume_up',
        repeat: 5,
      }),
    ).toEqual({
      status: 'sent',
      sends: 5,
    })
    expect(w.calls).toHaveLength(6)
    expect(w.calls[0]).toMatchObject({
      deviceId: BOARD,
      cap: 'ir-transmitter',
      method: 'send',
    })
  })

  it('refuses an unbound role without calling anything', async () => {
    const w = world(config())
    expect(await w.service.sendCommand({ deviceId: TV, role: 'mute', repeat: 1 })).toMatchObject({
      status: 'refused',
      reason: 'unbound-role',
    })
    expect(w.calls).toEqual([])
  })

  it('stops at the first failing send and reports the cause', async () => {
    const w = world(config({ roles: { volume_up: ir('vol') } }), {
      failOn: 2,
    })
    expect(
      await w.service.sendCommand({
        deviceId: TV,
        role: 'volume_up',
        repeat: 4,
      }),
    ).toMatchObject({
      status: 'refused',
      reason: 'action-failed',
      detail: expect.stringContaining('board is off'),
    })
    expect(w.calls).toHaveLength(2)
  })

  it('sends a custom button by its custom: role', async () => {
    const w = world(
      config({
        roles: { [customRole('hdmi1')]: ir('hdmi') },
        customButtons: [{ key: 'hdmi1', name: 'HDMI 1' }],
      }),
    )
    expect(
      await w.service.sendCommand({
        deviceId: TV,
        role: customRole('hdmi1'),
        repeat: 1,
      }),
    ).toMatchObject({ status: 'sent' })
  })
})

describe('RemoteService.sendCommand — every key leaves one outcome line (D391)', () => {
  const outcomeLines = (w: ReturnType<typeof world>) =>
    w.log.filter((line) => line.message.startsWith('remote: key '))

  it('a refused unbound role logs a warn line with the device tag and the reason', async () => {
    const w = world(config())
    await w.service.sendCommand({ deviceId: TV, role: 'mute', repeat: 1 })
    expect(outcomeLines(w)).toEqual([
      {
        level: 'warn',
        message: 'remote: key refused',
        extras: {
          tags: { deviceId: TV },
          meta: {
            role: 'mute',
            outcome: 'unbound-role',
            detail: 'mute does nothing on this device',
          },
        },
      },
    ])
  })

  it('a successful send logs the role and the transmitter it went through', async () => {
    const w = world(config({ roles: { volume_up: ir('vol') } }))
    await w.service.sendCommand({ deviceId: TV, role: 'volume_up', repeat: 3 })
    expect(outcomeLines(w)).toEqual([
      {
        level: 'info',
        message: 'remote: key sent',
        extras: {
          tags: { deviceId: TV },
          meta: {
            role: 'volume_up',
            outcome: 'sent',
            sends: 3,
            targetDeviceId: BOARD,
            targetCap: 'ir-transmitter',
          },
        },
      },
    ])
  })

  it('a failed action logs a warn line with the reason and the transmitter', async () => {
    const w = world(config({ roles: { volume_up: ir('vol') } }), { failOn: 1 })
    await w.service.sendCommand({ deviceId: TV, role: 'volume_up', repeat: 1 })
    expect(outcomeLines(w)).toMatchObject([
      {
        level: 'warn',
        message: 'remote: key refused',
        extras: {
          tags: { deviceId: TV },
          meta: {
            role: 'volume_up',
            outcome: 'action-failed',
            targetDeviceId: BOARD,
            targetCap: 'ir-transmitter',
          },
        },
      },
    ])
  })

  it('a skipped power command logs one info line naming why nothing was sent', async () => {
    const w = world(config({ roles: { power: ir('pwr') } }), { running: true })
    await w.service.sendCommand({ deviceId: TV, role: 'power_on', repeat: 1 })
    expect(outcomeLines(w)).toMatchObject([
      {
        level: 'info',
        message: 'remote: key skipped',
        extras: { tags: { deviceId: TV }, meta: { role: 'power_on', outcome: 'already-in-state' } },
      },
    ])
    expect(w.calls).toEqual([])
  })
})

describe('power on a toggle remote', () => {
  const toggle = config({
    roles: { power: ir('pwr') },
  })

  it('sends only when the current state differs from the requested one', async () => {
    const w = world(toggle, { reported: nativeStatus('off') })
    expect(
      await w.service.sendMediaCommand({
        deviceId: TV,
        command: 'stop',
        repeat: 1,
      }),
    ).toEqual({
      status: 'skipped',
      reason: 'already-in-state',
    })
    expect(w.calls).toEqual([])
    expect(
      await w.service.sendMediaCommand({
        deviceId: TV,
        command: 'play',
        repeat: 1,
      }),
    ).toMatchObject({
      status: 'sent',
    })
    expect(w.calls).toHaveLength(1)
  })

  it('assumes the requested state after a send when nothing reports one', async () => {
    const w = world(toggle)
    await w.service.sendCommand({ deviceId: TV, role: 'power_on', repeat: 1 })
    expect(w.calls).toHaveLength(1)
    // already assumed on: a second power_on sends nothing
    expect(
      await w.service.sendCommand({
        deviceId: TV,
        role: 'power_on',
        repeat: 1,
      }),
    ).toEqual({
      status: 'skipped',
      reason: 'already-in-state',
    })
    expect(w.calls).toHaveLength(1)
    expect(await w.service.assumedStatus(TV)).toMatchObject({
      state: 'on',
      stateSource: 'assumed',
    })
    await w.service.sendCommand({ deviceId: TV, role: 'power_off', repeat: 1 })
    expect(w.calls).toHaveLength(2)
    expect(await w.service.assumedStatus(TV)).toMatchObject({ state: 'off' })
  })

  it('does not move the assumption when the send fails', async () => {
    const w = world(toggle, { failOn: 1 })
    await w.service.sendCommand({ deviceId: TV, role: 'power_on', repeat: 1 })
    expect(await w.service.assumedStatus(TV)).toBeNull()
  })

  it('prefers the running source over the assumption', async () => {
    const w = world(toggle, { reported: nativeStatus('on') })
    // the source reads `on` and nothing was assumed yet: a power_on is skipped on the reading
    expect(
      await w.service.sendCommand({
        deviceId: TV,
        role: 'power_on',
        repeat: 1,
      }),
    ).toMatchObject({
      status: 'skipped',
    })
    expect(w.calls).toHaveLength(0)
  })

  it('a remote with both power_on and power_off bound sends them explicitly, whatever the state', async () => {
    const w = world(config({ roles: { power_on: ir('on'), power_off: ir('off') } }))
    await w.service.sendCommand({ deviceId: TV, role: 'power_on', repeat: 1 })
    await w.service.sendCommand({ deviceId: TV, role: 'power_on', repeat: 1 })
    await w.service.sendCommand({ deviceId: TV, role: 'power_off', repeat: 1 })
    expect(w.calls.map((c) => c.args)).toEqual([
      { timings: [9000, -4500], tag: 'on' },
      { timings: [9000, -4500], tag: 'on' },
      { timings: [9000, -4500], tag: 'off' },
    ])
  })

  it('the pair wins over a power toggle bound next to it: no state guard, no toggle', async () => {
    const w = world(
      config({ roles: { power: ir('pwr'), power_on: ir('on'), power_off: ir('off') } }),
    )
    await w.service.sendCommand({ deviceId: TV, role: 'power_off', repeat: 1 })
    await w.service.sendCommand({ deviceId: TV, role: 'power_off', repeat: 1 })
    expect(w.calls.map((c) => c.args)).toEqual([
      { timings: [9000, -4500], tag: 'off' },
      { timings: [9000, -4500], tag: 'off' },
    ])
  })

  it('with only one of the pair bound, a bound power toggles for both directions', async () => {
    const w = world(config({ roles: { power: ir('pwr'), power_on: ir('on') } }))
    await w.service.sendCommand({ deviceId: TV, role: 'power_off', repeat: 1 })
    expect(w.calls.map((c) => c.args)).toEqual([{ timings: [9000, -4500], tag: 'pwr' }])
  })

  it('the Power key of a remote that only has the pair sends on when off, off when on', async () => {
    const w = world(config({ roles: { power_on: ir('on'), power_off: ir('off') } }), {
      running: false,
    })
    await w.service.sendCommand({ deviceId: TV, role: 'power', repeat: 1 })
    expect(w.calls.map((c) => c.args)).toEqual([{ timings: [9000, -4500], tag: 'on' }])
    const on = world(config({ roles: { power_on: ir('on'), power_off: ir('off') } }), {
      running: true,
    })
    await on.service.sendCommand({ deviceId: TV, role: 'power', repeat: 1 })
    expect(on.calls.map((c) => c.args)).toEqual([{ timings: [9000, -4500], tag: 'off' }])
  })

  it('the Power key with power AND the pair all bound follows the pair; the power setting forces the toggle', async () => {
    const roles = { power: ir('pwr'), power_on: ir('on'), power_off: ir('off') }
    const auto = world(config({ roles }), { running: false })
    await auto.service.sendCommand({ deviceId: TV, role: 'power', repeat: 1 })
    expect(auto.calls.map((c) => c.args)).toEqual([{ timings: [9000, -4500], tag: 'on' }])
    const forced = world(config({ roles, power: 'toggle' }))
    await forced.service.sendCommand({ deviceId: TV, role: 'power', repeat: 1 })
    expect(forced.calls.map((c) => c.args)).toEqual([{ timings: [9000, -4500], tag: 'pwr' }])
  })
})

describe('the power source', () => {
  const toggle = config({
    roles: { power: ir('pwr') },
  })

  it('reads the running-state source before anything else', async () => {
    const on = world(toggle, { running: true })
    expect(
      await on.service.sendCommand({
        deviceId: TV,
        role: 'power_on',
        repeat: 1,
      }),
    ).toEqual({
      status: 'skipped',
      reason: 'already-in-state',
    })
    const off = world(toggle, { running: false })
    expect(
      await off.service.sendCommand({
        deviceId: TV,
        role: 'power_on',
        repeat: 1,
      }),
    ).toMatchObject({ status: 'sent' })
    expect(off.calls).toHaveLength(1)
  })

  it('a running-state reading outranks a stale assumption', async () => {
    const assumptions = { current: null as RemoteAssumedState | null }
    const first = world(toggle, { assumptions })
    await first.service.sendCommand({
      deviceId: TV,
      role: 'power_on',
      repeat: 1,
    })
    const second = world(toggle, { assumptions, running: false })
    expect(
      await second.service.sendCommand({
        deviceId: TV,
        role: 'power_on',
        repeat: 1,
      }),
    ).toMatchObject({ status: 'sent' })
  })

  it('reports the power as read and lists no assumed field when the source answers', async () => {
    const w = world(toggle, { running: true })
    expect(await w.service.assumedStatus(TV)).toMatchObject({
      state: 'on',
      stateSource: 'reported',
      assumedFields: [],
      keys: [],
    })
  })

  it('keeps an assumption across a restart', async () => {
    const assumptions = { current: null as RemoteAssumedState | null }
    const before = world(toggle, { assumptions })
    await before.service.sendCommand({
      deviceId: TV,
      role: 'power_on',
      repeat: 1,
    })
    const after = world(toggle, { assumptions })
    expect(
      await after.service.sendCommand({
        deviceId: TV,
        role: 'power_on',
        repeat: 1,
      }),
    ).toEqual({
      status: 'skipped',
      reason: 'already-in-state',
    })
    expect(await after.service.assumedStatus(TV)).toMatchObject({
      state: 'on',
      stateSource: 'assumed',
      assumedFields: ['state'],
      keys: [],
    })
  })
})

describe('mute on a device that does not report it', () => {
  const withMute = config({ roles: { mute: ir('mute'), power: ir('pwr') } })
  const press = { deviceId: TV, command: 'setMute', muted: true, repeat: 1 } as const

  it('sends the key and keeps no mute state: the key is momentary', async () => {
    const w = world(withMute, { running: true })
    expect(await w.service.sendMediaCommand(press)).toMatchObject({ status: 'sent' })
    expect(await w.service.assumedStatus(TV)).toMatchObject({
      isMuted: null,
      muteReadback: false,
    })
    expect(await w.service.getAssumedStatus({ deviceId: TV })).toBeNull()
  })

  it('sends on every press, whichever way it asks', async () => {
    const w = world(withMute, { running: true })
    await w.service.sendMediaCommand(press)
    expect(await w.service.sendMediaCommand(press)).toMatchObject({ status: 'sent' })
    expect(await w.service.sendMediaCommand({ ...press, muted: false })).toMatchObject({
      status: 'sent',
    })
    expect(w.calls).toHaveLength(3)
    expect(await w.service.assumedStatus(TV)).toMatchObject({ isMuted: null })
  })

  it('a native reading of the mute still skips a press that changes nothing', async () => {
    const reported = { ...nativeStatus('on'), isMuted: true }
    const w = world(withMute, { reported })
    expect(
      await w.service.sendMediaCommand({
        deviceId: TV,
        command: 'setMute',
        muted: true,
        repeat: 1,
      }),
    ).toEqual({ status: 'skipped', reason: 'already-in-state' })
  })
})

describe('RemoteService.sendMediaCommand', () => {
  it('routes a bound media command and passes the caller count through', async () => {
    const w = world(config({ roles: { next: ir('nx') } }))
    expect(
      await w.service.sendMediaCommand({
        deviceId: TV,
        command: 'next',
        repeat: 3,
      }),
    ).toEqual({
      status: 'sent',
      sends: 3,
    })
  })

  it('answers not-routed for an unbound role so the native cap runs', async () => {
    const w = world(config())
    expect(
      await w.service.sendMediaCommand({
        deviceId: TV,
        command: 'pause',
        repeat: 1,
      }),
    ).toEqual({
      status: 'not-routed',
    })
    expect(w.calls).toEqual([])
  })

  it('answers not-routed for a device with no remote at all', async () => {
    const w = world(config({ roles: {} }), { mediaPlayer: false })
    expect(
      await w.service.sendMediaCommand({
        deviceId: TV,
        command: 'play',
        repeat: 1,
      }),
    ).toEqual({
      status: 'not-routed',
    })
  })

  it('a custom button is a button, not a source: selectSource of its name is left to the native cap', async () => {
    const w = world(
      config({
        roles: { [customRole('hdmi1')]: ir('hdmi') },
        customButtons: [{ key: 'hdmi1', name: 'HDMI 1' }],
      }),
    )
    expect(
      await w.service.sendMediaCommand({
        deviceId: TV,
        command: 'selectSource',
        source: 'HDMI 1',
        repeat: 1,
      }),
    ).toEqual({ status: 'not-routed' })
    expect(w.calls).toEqual([])
  })

  it('maps setMute to the mute role', async () => {
    const w = world(config({ roles: { mute: ir('m') } }))
    expect(
      await w.service.sendMediaCommand({
        deviceId: TV,
        command: 'setMute',
        muted: true,
        repeat: 1,
      }),
    ).toMatchObject({ status: 'sent' })
  })
})

describe('RemoteService config', () => {
  it('round-trips the layout link', async () => {
    const w = world(config())
    const next = layoutConfig('tpl')
    expect(await w.service.setConfig({ deviceId: TV, config: next })).toEqual({
      status: 'saved',
    })
    expect(await w.service.getConfig({ deviceId: TV })).toEqual(next)
  })

  it('refuses a template that does not exist and a device that is not a media player', async () => {
    const w = world(config())
    expect(
      await w.service.setConfig({
        deviceId: TV,
        config: layoutConfig('ghost'),
      }),
    ).toMatchObject({ status: 'refused', reason: 'unknown-template' })
    const other = world(config(), { mediaPlayer: false })
    expect(await other.service.setConfig({ deviceId: TV, config: layoutConfig() })).toMatchObject({
      status: 'refused',
      reason: 'not-a-media-player',
    })
    expect(w.stored().layoutTemplateId).toBeNull()
  })
})

describe('RemoteService — a repeat is N full sends, 150 ms apart (D964)', () => {
  it('volumeUp x5 sends five trains, each one 150 ms after the one before', async () => {
    const w = world(config({ roles: { volume_up: ir('vol') } }))
    const result = await w.service.sendMediaCommand({
      deviceId: TV,
      command: 'volumeUp',
      repeat: 5,
    })
    expect(result).toEqual({ status: 'sent', sends: 5 })
    expect(w.sentAt).toEqual([0, 150, 300, 450, 600])
  })

  it('a single send waits for nothing', async () => {
    const w = world(config({ roles: { channel_up: ir('ch') } }))
    await w.service.sendMediaCommand({
      deviceId: TV,
      command: 'channelUp',
      repeat: 1,
    })
    expect(w.sentAt).toEqual([0])
  })
})

describe('RemoteService.assumedStatus — power truth from the linked plug', () => {
  const standing = config({
    roles: { power: ir('power') },
  })

  it('a plug that is off reports the television off, as a reading', async () => {
    const w = world(standing, { plug: false })
    expect(await w.service.assumedStatus(TV)).toMatchObject({
      state: 'off',
      stateSource: 'reported',
      assumedFields: [],
      keys: [],
    })
  })

  it('a plug that is on and no power command sent reports standby, assumed', async () => {
    const w = world(standing, { plug: true })
    expect(await w.service.assumedStatus(TV)).toMatchObject({
      state: 'standby',
      stateSource: 'assumed',
      assumedFields: ['state'],
      keys: [],
    })
  })

  it('after a power command the plug-on television reports what the remote sent', async () => {
    const w = world(standing, { plug: true })
    await w.service.sendMediaCommand({
      deviceId: TV,
      command: 'turnOn',
      repeat: 1,
    })
    expect(await w.service.assumedStatus(TV)).toMatchObject({
      state: 'on',
      stateSource: 'assumed',
    })
  })

  it('an unreadable plug and nothing sent knows no state (never off, D393)', async () => {
    const w = world(standing, { plug: null })
    expect(await w.service.assumedStatus(TV)).toBeNull()
  })

  it('getAssumedStatus is only what the remote sent, whatever the plug says', async () => {
    const w = world(standing, { plug: false })
    expect(await w.service.getAssumedStatus({ deviceId: TV })).toBeNull()
    await w.service.sendMediaCommand({
      deviceId: TV,
      command: 'turnOn',
      repeat: 1,
    })
    expect(await w.service.getAssumedStatus({ deviceId: TV })).toMatchObject({
      state: 'on',
      assumedFields: ['state'],
      keys: [],
    })
  })
})

describe('RemoteService — ONE power truth for the status and the toggle guard', () => {
  const standing = config({
    roles: { power: ir('power') },
  })

  it('a plug cut after turnOn makes the next turnOn send, not skip as already-on', async () => {
    const plugState = { current: true as boolean | null }
    const w = world(standing, { plugState })
    await w.service.sendMediaCommand({
      deviceId: TV,
      command: 'turnOn',
      repeat: 1,
    })
    expect(w.calls).toHaveLength(1)
    plugState.current = false
    expect((await w.service.assumedStatus(TV))?.state).toBe('off')
    plugState.current = true
    const again = await w.service.sendMediaCommand({
      deviceId: TV,
      command: 'turnOn',
      repeat: 1,
    })
    expect(again).not.toMatchObject({ status: 'skipped' })
    expect(w.calls).toHaveLength(2)
  })

  it('an assumed off is dropped when the plug is on', async () => {
    const stale = world(standing, {
      plug: true,
      assumptions: { current: { power: { state: 'off', at: 1 }, muted: null, source: null } },
    })
    expect(await stale.service.assumedStatus(TV)).toMatchObject({
      state: 'standby',
    })
  })

  it('the toggle guard sees the plug off, so a turnOff is skipped as already off', async () => {
    const w = world(standing, { plug: false })
    const result = await w.service.sendMediaCommand({
      deviceId: TV,
      command: 'turnOff',
      repeat: 1,
    })
    expect(result).toMatchObject({ status: 'skipped' })
    expect(w.calls).toHaveLength(0)
  })
})

describe('RemoteService — the device media-player slice is written, not only answered', () => {
  const tvConfig = config({
    roles: { power: ir('power') },
  })

  it('seeds the slice at registration from the assumed status', async () => {
    const w = world(tvConfig, { plug: true })
    await w.service.refreshSlices()
    expect(w.published).toHaveLength(1)
    expect(w.published[0]).toMatchObject({
      deviceId: TV,
      status: {
        state: 'standby',
        stateSource: 'assumed',
        assumedFields: ['state'],
        keys: [],
      },
    })
  })

  it('writes nothing when the remote knows no power state', async () => {
    const w = world(tvConfig)
    await w.service.refreshSlices()
    expect(w.published).toEqual([])
  })

  it('writes nothing when a native source reads the device', async () => {
    const w = world(tvConfig, {
      plug: true,
      native: true,
    })
    await w.service.refreshSlices()
    expect(w.published).toEqual([])
  })

  it('patches the slice after an accepted power send', async () => {
    const w = world(tvConfig, { plug: true })
    await w.service.refreshSlices()
    await w.service.sendCommand({ deviceId: TV, role: 'power_on', repeat: 1 })
    expect(w.published.at(-1)).toMatchObject({
      deviceId: TV,
      status: { state: 'on', stateSource: 'assumed' },
    })
  })

  it('does not touch the slice when the send was refused', async () => {
    const w = world(tvConfig, { plug: true, failOn: 1 })
    await w.service.refreshSlices()
    const before = w.published.length
    await w.service.sendCommand({ deviceId: TV, role: 'power', repeat: 1 })
    expect(w.published).toHaveLength(before)
  })

  it('follows the plug when it changes', async () => {
    const plugState = { current: true as boolean | null }
    const w = world(tvConfig, { plugState })
    await w.service.refreshSlices()
    plugState.current = false
    await w.service.refreshSlices()
    expect(w.published.at(-1)).toMatchObject({ status: { state: 'off' } })
  })

  it('writes the slice when a config is saved after registration', async () => {
    const w = world(tvConfig, { plug: true })
    await w.service.onCommandsChanged(TV)
    expect(w.published).toHaveLength(1)
    expect(w.published[0]).toMatchObject({
      deviceId: TV,
      status: { state: 'standby' },
    })
  })

  it('an input event refreshes only the TV it feeds', async () => {
    const PLUG = 40
    const plugState = { current: true as boolean | null }
    const reads = { count: 0 }
    const w = world(tvConfig, { plugState, plugDevice: PLUG, reads })
    await w.service.refreshSlices()
    plugState.current = false
    reads.count = 0
    const before = w.published.length
    await w.service.onInputChanged(999)
    expect(reads.count).toBe(0)
    expect(w.published).toHaveLength(before)
    await w.service.onInputChanged(PLUG)
    expect(w.published.at(-1)).toMatchObject({
      deviceId: TV,
      status: { state: 'off' },
    })
    await w.service.onInputChanged(TV)
    expect(reads.count).toBeGreaterThan(0)
  })

  it('coalesces overlapping refreshes of one device: one in flight, one pending', async () => {
    const w = world(tvConfig, { plug: true })
    await Promise.all([
      w.service.refreshSlice(TV),
      w.service.refreshSlice(TV),
      w.service.refreshSlice(TV),
      w.service.refreshSlice(TV),
    ])
    expect(w.published).toHaveLength(2)
  })
})

describe('declared sources (planning#460)', () => {
  const press = (code: string) => ir(code)
  const keys = Object.fromEntries(
    Array.from({ length: 10 }, (_, d) => [`digit_${d}`, press(`d${d}`)]),
  )
  const RAI1: RemoteSource = {
    kind: 'digits',
    id: 'rai1',
    name: 'Rai 1',
    number: '1',
  }
  const C24: RemoteSource = {
    kind: 'digits',
    id: 'c24',
    name: 'Canale 24',
    number: '25',
  }
  const HDMI: RemoteSource = {
    kind: 'sequence',
    id: 'hdmi1',
    name: 'HDMI 1',
    steps: ['input', 'down', 'ok'],
  }
  const declared = (patch: Partial<MediaCommandMap> = {}) =>
    config({
      roles: {
        ...keys,
        input: press('in'),
        down: press('dn'),
        ok: press('ok'),
        channel_up: press('ch+'),
        power: press('pwr'),
        power_off: press('off'),
      },
      sources: [RAI1, C24, HDMI],
      ...patch,
    })
  const tags = (calls: readonly CapCall[]) =>
    calls.map((c) => (c.args as { tag?: string } | undefined)?.tag)
  const select = (w: ReturnType<typeof world>, source: string) =>
    w.service.sendMediaCommand({
      deviceId: TV,
      command: 'selectSource',
      source,
      repeat: 1,
    })

  it('lists exactly the declared sources, with their kind and number', async () => {
    const w = world(declared({ customButtons: [{ key: 'x', name: 'Not a source' }] }), {
      plug: true,
    })
    await select(w, 'Rai 1')
    expect(await w.service.assumedStatus(TV)).toMatchObject({
      availableSources: ['Rai 1', 'Canale 24', 'HDMI 1'],
      declaredSources: [
        { name: 'Rai 1', kind: 'digits', number: '1' },
        { name: 'Canale 24', kind: 'digits', number: '25' },
        { name: 'HDMI 1', kind: 'sequence' },
      ],
    })
  })

  const HDMI2: RemoteSource = {
    kind: 'ir',
    id: 'hdmi2',
    name: 'HDMI 2',
    transmitterId: 7,
    payload: { kind: 'raw', timings: [9000, -4500, 560, -560], settings: { carrierHz: 38000 } },
  }

  it('an infrared source sends its own code through its transmitter, once, and is not remembered as a state', async () => {
    const w = world(declared({ sources: [RAI1, HDMI2] }), { plug: true })
    expect(await select(w, 'HDMI 2')).toEqual({ status: 'sent', sends: 1 })
    expect(w.calls).toEqual([
      {
        deviceId: 7,
        cap: 'ir-transmitter',
        method: 'send',
        args: { timings: [9000, -4500, 560, -560], settings: { carrierHz: 38000 } },
      },
    ])
    expect(w.kept()?.source ?? null).toBeNull()
    expect(await w.service.assumedStatus(TV)).toMatchObject({
      source: '',
      declaredSources: [
        { name: 'Rai 1', kind: 'digits', number: '1' },
        { name: 'HDMI 2', kind: 'ir' },
      ],
    })
  })

  const NATIVE: RemoteSource = {
    kind: 'ir',
    id: 'tv',
    name: 'Native TV',
    transmitterId: 7,
    payload: { kind: 'native', format: 'tuya', code: 'AxAAIABAAw==' },
  }

  it('a native source goes verbatim to a transmitter that replays its format', async () => {
    const w = world(declared({ sources: [RAI1, NATIVE] }), { formats: ['tuya'] })
    expect(await select(w, 'Native TV')).toEqual({ status: 'sent', sends: 1 })
    expect(w.calls).toEqual([
      {
        deviceId: 7,
        cap: 'ir-transmitter',
        method: 'send',
        args: { native: { format: 'tuya', code: 'AxAAIABAAw==' } },
      },
    ])
  })

  it('a native source falls back to timings on a transmitter that does not replay its format', async () => {
    const w = world(declared({ sources: [RAI1, NATIVE] }), { formats: [] })
    expect(await select(w, 'Native TV')).toEqual({ status: 'sent', sends: 1 })
    expect(w.calls[0]?.args).toEqual({ timings: [16, -32, 16, -32], settings: {} })
  })

  it('an infrared source with no emitter goes through the remote default transmitter', async () => {
    const { transmitterId: _own, ...noEmitter } = HDMI2
    const w = world(declared({ sources: [RAI1, noEmitter], defaultTransmitterId: 9 }))
    expect(await select(w, 'HDMI 2')).toEqual({ status: 'sent', sends: 1 })
    expect(w.calls.map((c) => c.deviceId)).toEqual([9])
  })

  it('an infrared source naming its own emitter overrides the remote default', async () => {
    const w = world(declared({ sources: [RAI1, HDMI2], defaultTransmitterId: 9 }))
    await select(w, 'HDMI 2')
    expect(w.calls.map((c) => c.deviceId)).toEqual([7])
  })

  it('an infrared source with no emitter and no default is refused no-transmitter, sending nothing', async () => {
    const { transmitterId: _own, ...noEmitter } = HDMI2
    const w = world(declared({ sources: [RAI1, noEmitter], defaultTransmitterId: null }))
    expect(await select(w, 'HDMI 2')).toMatchObject({
      status: 'refused',
      reason: 'no-transmitter',
    })
    expect(w.calls).toHaveLength(0)
    expect(w.kept()?.source ?? null).toBeNull()
  })

  it('an infrared source whose transmitter fails is refused as action-failed and forgets nothing', async () => {
    const w = world(declared({ sources: [RAI1, HDMI2] }), { failOn: 1 })
    expect(await select(w, 'HDMI 2')).toMatchObject({ status: 'refused', reason: 'action-failed' })
    expect(w.kept()?.source ?? null).toBeNull()
  })

  it('selectSource of a number runs 2 then 5 in order, stepDelayMs apart', async () => {
    const w = world(declared({ stepDelayMs: 700 }))
    expect(await select(w, 'Canale 24')).toEqual({ status: 'sent', sends: 2 })
    expect(tags(w.calls)).toEqual(['d2', 'd5'])
    expect(w.sentAt).toEqual([0, 700])
  })

  it('the name and the number reach the same source', async () => {
    const byName = world(declared())
    const byNumber = world(declared())
    await select(byName, 'canale 24')
    await select(byNumber, '25')
    expect(tags(byName.calls)).toEqual(tags(byNumber.calls))
    expect(byNumber.kept()?.source ?? null).toBeNull()
  })

  it('runs a sequence source step by step', async () => {
    const w = world(declared())
    await select(w, 'HDMI 1')
    expect(tags(w.calls)).toEqual(['in', 'dn', 'ok'])
  })

  it('playMedia channel presses the declared digits and keeps no source', async () => {
    const w = world(declared())
    expect(
      await w.service.sendMediaCommand({
        deviceId: TV,
        command: 'playMedia',
        mediaType: 'channel',
        mediaId: '25',
        repeat: 1,
      }),
    ).toEqual({ status: 'sent', sends: 2 })
    expect(tags(w.calls)).toEqual(['d2', 'd5'])
    expect(w.kept()?.source ?? null).toBeNull()
  })

  it('refuses a channel number no source declares, sending nothing', async () => {
    const w = world(declared())
    expect(
      await w.service.sendMediaCommand({
        deviceId: TV,
        command: 'playMedia',
        mediaType: 'channel',
        mediaId: '7',
        repeat: 1,
      }),
    ).toMatchObject({ status: 'refused', reason: 'undeclared-channel' })
    expect(w.calls).toEqual([])
  })

  it('refuses an unknown source name, sending nothing', async () => {
    const w = world(declared())
    expect(await select(w, 'Nope')).toMatchObject({
      status: 'refused',
      reason: 'unknown-source',
    })
    expect(w.calls).toEqual([])
  })

  it('refuses a source with an unbound step before the first press, naming the step', async () => {
    const roles = { ...declared().roles }
    delete roles['digit_5']
    const w = world(declared({ roles }))
    expect(await select(w, 'Canale 24')).toMatchObject({
      status: 'refused',
      reason: 'unbound-step',
      step: { index: 2, role: 'digit_5' },
    })
    expect(w.calls).toEqual([])
  })

  it('a failed step stops the sequence, names that step and keeps no source', async () => {
    const w = world(declared(), { failOn: 2 })
    expect(await select(w, 'HDMI 1')).toMatchObject({
      status: 'refused',
      reason: 'action-failed',
      step: { index: 2, role: 'down' },
      detail: expect.stringContaining('step 2/3 (down)'),
    })
    expect(w.calls).toHaveLength(2)
    expect(w.kept()?.source ?? null).toBeNull()
  })

  it('an interleaved press waits for the whole sequence', async () => {
    let release: () => void = () => undefined
    const until = new Promise<void>((resolve) => {
      release = resolve
    })
    const w = world(declared(), { hold: { at: 1, until } })
    const sequence = select(w, 'Canale 24')
    const other = w.service.sendCommand({
      deviceId: TV,
      role: 'channel_up',
      repeat: 1,
    })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(tags(w.calls)).toEqual(['d2'])
    release()
    await Promise.all([sequence, other])
    expect(tags(w.calls)).toEqual(['d2', 'd5', 'ch+'])
  })

  it('a sent source is never a state: no source, never assumed', async () => {
    const w = world(declared(), { plug: true })
    await select(w, 'HDMI 1')
    const status = await w.service.assumedStatus(TV)
    expect(status?.source).toBe('')
    expect(status?.assumedFields).not.toContain('source')
    expect(w.kept()?.source ?? null).toBeNull()
  })

  it('a source comes only from a native reading', async () => {
    const reported: MediaPlayerStatus = { ...nativeStatus('on'), source: 'HDMI 2' }
    const w = world(declared(), { plug: true, native: true, reported })
    await select(w, 'HDMI 1')
    const status = await w.service.assumedStatus(TV)
    expect(status?.source).toBe('HDMI 2')
    expect(status?.assumedFields).not.toContain('source')
  })

  it('without a native media-player the status never asks getStatus, which the remote itself answers', async () => {
    // The real dispatch hook answers getStatus for a device with no native
    // provider FROM this service: a status that asked it would recurse forever.
    let asked = 0
    const w = world(declared(), {
      plug: true,
      reportedVia: async (deviceId) => {
        asked += 1
        if (asked > 3) throw new Error('getStatus re-entered the remote status')
        return w.service.assumedStatus(deviceId)
      },
    })
    expect((await w.service.assumedStatus(TV))?.source).toBe('')
    expect(asked).toBe(0)
  })

  it('a native source reading is not shown while the set is off', async () => {
    const reported: MediaPlayerStatus = { ...nativeStatus('on'), source: 'HDMI 2' }
    const w = world(declared(), { plug: false, reported })
    expect((await w.service.assumedStatus(TV))?.source).toBe('')
  })

  it('a press that never finishes is given up and does not wedge the presses behind it', async () => {
    const never = new Promise<void>(() => undefined)
    const w = world(declared(), { hold: { at: 1, until: never }, lockTimeoutMs: 20 })
    const hung = await w.service.sendCommand({ deviceId: TV, role: 'channel_up', repeat: 1 })
    expect(hung).toMatchObject({ status: 'refused', reason: 'press-timeout' })
    const next = await w.service.sendCommand({ deviceId: TV, role: 'channel_up', repeat: 1 })
    expect(next).toMatchObject({ status: 'sent' })
  })

  it('an abandoned sequence never sends its next step when the hung one finally resolves', async () => {
    let release: () => void = () => undefined
    const until = new Promise<void>((resolve) => {
      release = resolve
    })
    const w = world(declared(), { hold: { at: 1, until }, lockTimeoutMs: 20 })
    expect(await select(w, 'Canale 24')).toMatchObject({
      status: 'refused',
      reason: 'press-timeout',
    })
    release()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(tags(w.calls)).toEqual(['d2'])
    expect(w.kept()?.source ?? null).toBeNull()
  })
})

describe('RemoteService.getLayout', () => {
  const GRID = {
    columns: 1,
    rows: 1,
    buttons: [{ id: 'a', role: 'power', col: 0, row: 0, colSpan: 1, rowSpan: 1 }],
  }

  it('answers the grid of the linked template and nothing else', async () => {
    const w = world(config({ layoutTemplateId: 'tpl' }), { payloads: { tpl: GRID } })
    const layout = await w.service.getLayout({ deviceId: TV })
    expect(layout).toMatchObject({ columns: 1, rows: 1 })
    expect(layout?.buttons).toHaveLength(1)
  })

  it('answers null when no template is linked and no role resolves', async () => {
    const w = world(config({ layoutTemplateId: null }), { payloads: { tpl: GRID } })
    expect(await w.service.getLayout({ deviceId: TV })).toBeNull()
  })

  it('derives a layout from the resolved roles when no template is linked', async () => {
    const w = world(config({ roles: { power: ir('p'), volume_up: ir('v') } }), {
      native: true,
      reported: { ...nativeStatus('on'), keys: ['home'] },
    })
    const layout = await w.service.getLayout({ deviceId: TV })
    const roles = layout?.buttons.map((button) => button.role) ?? []
    expect(roles).toContain('power')
    expect(roles).toContain('volume_up')
    expect(roles).toContain('home')
    expect(roles).not.toContain('digit_1')
  })

  it('a linked template wins over the derived layout', async () => {
    const w = world(config({ layoutTemplateId: 'tpl', roles: { volume_up: ir('v') } }), {
      payloads: { tpl: GRID },
    })
    expect(await w.service.getLayout({ deviceId: TV })).toMatchObject({ columns: 1, rows: 1 })
  })

  it('a device that is not a media player has no derived layout', async () => {
    const w = world(config({ roles: { power: ir('p') } }), { mediaPlayer: false })
    expect(await w.service.getLayout({ deviceId: TV })).toBeNull()
  })

  it('answers null, not a throw, when the template is gone or unreadable', async () => {
    const gone = world(config({ layoutTemplateId: 'tpl' }))
    expect(await gone.service.getLayout({ deviceId: TV })).toBeNull()
    const bad = world(config({ layoutTemplateId: 'tpl' }), { payloads: { tpl: { columns: 0 } } })
    expect(await bad.service.getLayout({ deviceId: TV })).toBeNull()
  })

  it('warns once per device while the template stays unreadable, not on every poll', async () => {
    const w = world(config({ layoutTemplateId: 'tpl' }))
    for (let i = 0; i < 5; i += 1) await w.service.getLayout({ deviceId: TV })
    const warns = w.log.filter((l) => l.level === 'warn')
    expect(warns).toHaveLength(1)
    expect(warns[0]?.extras).toMatchObject({ tags: { deviceId: TV } })
  })

  it('warns again after the template recovered and broke again', async () => {
    const payloads: Record<string, unknown> = {}
    const w = world(config({ layoutTemplateId: 'tpl' }), { payloads })
    await w.service.getLayout({ deviceId: TV })
    payloads['tpl'] = GRID
    await w.service.getLayout({ deviceId: TV })
    delete payloads['tpl']
    await w.service.getLayout({ deviceId: TV })
    expect(w.log.filter((l) => l.level === 'warn')).toHaveLength(2)
  })
})
