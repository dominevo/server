import {
  DeviceFeature,
  DeviceType,
  createEvent,
  type DeviceContext,
  EventCategory,
  type IDevice,
  type IDeviceRuntimeState,
  type IMediaPlayerProvider,
  type IScopedLogger,
  makeInMemoryRecords,
  MEDIA_PLAYER_NOT_READ_AT,
  type MediaPlayerStatus,
  type SystemEvent,
} from '@dominevo/types'
import { fakeAddonContext } from '@dominevo/types/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChromecastProviderAddon } from '../addon.js'
import {
  DEFAULT_MEDIA_RECEIVER_APP_ID,
  type CastLoadRequest,
  type CastReceiverSnapshot,
} from '../cast/messages.js'
import {
  ChromecastPlayerDevice,
  OFFLINE_AFTER_GONE_MS,
  RECONNECT_MAX_MS,
  RECONNECT_START_MS,
  type CastLink,
} from '../devices/chromecast-player-device.js'

const NOW = 1_800_000_000_000

function snapshot(over: Partial<CastReceiverSnapshot>): CastReceiverSnapshot {
  return {
    appId: DEFAULT_MEDIA_RECEIVER_APP_ID,
    sessionId: 's1',
    playerState: null,
    idleReason: null,
    currentTimeMs: null,
    positionReportedAtMs: null,
    mediaPending: false,
    durationMs: null,
    contentId: null,
    volume: null,
    muted: null,
    ...over,
  }
}

class FakeLink implements CastLink {
  readonly calls: string[] = []
  readonly loads: CastLoadRequest[] = []
  closed = false
  private status: Array<(s: CastReceiverSnapshot) => void> = []
  private gone: Array<() => void> = []
  constructor(
    readonly host: string,
    private readonly onConnect: CastReceiverSnapshot | null,
  ) {}
  connect(): void {
    this.calls.push('connect')
    // The receiver answers the status request the real connection sends.
    if (this.onConnect !== null) this.emit(this.onConnect)
  }
  async launchDefaultReceiver() {
    this.calls.push('launch')
    this.emit(snapshot({ sessionId: 's-launch' }))
    return { appId: DEFAULT_MEDIA_RECEIVER_APP_ID, sessionId: 's-launch', transportId: 't1' }
  }
  async load(req: CastLoadRequest): Promise<void> {
    this.calls.push('load')
    this.loads.push(req)
  }
  async play(): Promise<void> {
    this.calls.push('play')
  }
  async pause(): Promise<void> {
    this.calls.push('pause')
  }
  async seek(ms: number): Promise<void> {
    this.calls.push(`seek:${ms}`)
  }
  async stop(): Promise<void> {
    this.calls.push('stop')
  }
  async setVolume(level: number): Promise<void> {
    this.calls.push(`volume:${level}`)
  }
  async setMuted(muted: boolean): Promise<void> {
    this.calls.push(`mute:${muted}`)
  }
  onStatus(cb: (s: CastReceiverSnapshot) => void): void {
    this.status.push(cb)
  }
  onGone(cb: () => void): void {
    this.gone.push(cb)
  }
  close(): void {
    this.closed = true
  }
  emit(s: CastReceiverSnapshot): void {
    for (const cb of this.status) cb(s)
  }
  drop(): void {
    for (const cb of this.gone) cb()
  }
}

interface Rig {
  readonly device: ChromecastPlayerDevice
  readonly links: FakeLink[]
  readonly opened: Array<{ host: string; port: number; at: number }>
  readonly logs: Array<{ msg: string; opts: unknown }>
  readonly persisted: unknown[]
  readonly failOpens: { value: boolean }
  /** A dial of a host in here waits for its promise. */
  readonly held: Map<string, Promise<void>>
  readonly onConnect: { value: CastReceiverSnapshot | null }
  /** The operator flips the switch: the kernel emits this event on the bus. */
  toggle(category: EventCategory.DeviceEnabled | EventCategory.DeviceDisabled, id?: number): void
  readonly subscriptions: { live: number }
  slice(): MediaPlayerStatus | undefined
  provider(): IMediaPlayerProvider
}

function makeLogger(logs: Rig['logs']): IScopedLogger {
  const rec = (msg: string, opts?: unknown): void => {
    logs.push({ msg, opts })
  }
  const logger: IScopedLogger = {
    debug: rec,
    info: rec,
    warn: rec,
    error: rec,
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

const CONFIG = { castId: 'abc', host: '192.0.2.10', port: 8009, model: 'Chromecast' }

/**
 * A DeviceContext stand-in. The kernel's context is a wide object the device only touches
 * through these members; the one widening is this documented test-boundary cast.
 */
// Stub boundary: the real DeviceContext is far wider than the members the device reads.
function rig(config: Record<string, unknown> = CONFIG, disabled = false): Rig {
  const links: FakeLink[] = []
  const opened: Rig['opened'] = []
  const logs: Rig['logs'] = []
  const persisted: unknown[] = []
  const failOpens = { value: false }
  const held: Rig['held'] = new Map()
  const onConnect: { value: CastReceiverSnapshot | null } = { value: snapshot({}) }
  const providers = new Map<string, unknown>()
  const handlers = new Map<string, Set<(e: SystemEvent) => void>>()
  const subscriptions = { live: 0 }
  let runtime: IDeviceRuntimeState | null = null
  const ctx = {
    id: 41,
    stableId: `cast:${String(config['castId'])}`,
    parentDeviceId: null,
    deviceMeta: {
      type: DeviceType.MediaPlayer,
      name: 'Living room TV',
      location: null,
      disabled,
      addonId: 'provider-chromecast',
      metadata: {},
    },
    persistedConfig: config,
    initialRuntimeState: {},
    logger: makeLogger(logs),
    eventBus: {
      emit: vi.fn(),
      getRecent: vi.fn(() => []),
      subscribe: vi.fn((filter: { category: string }, cb: (e: SystemEvent) => void) => {
        const set = handlers.get(filter.category) ?? new Set()
        set.add(cb)
        handlers.set(filter.category, set)
        subscriptions.live += 1
        return () => {
          set.delete(cb)
          subscriptions.live -= 1
        }
      }),
    },
    persistConfig: vi.fn(async (data: unknown) => {
      persisted.push(data)
    }),
    bindRuntimeState: (rs: IDeviceRuntimeState) => {
      runtime = rs
    },
    registerNativeCap: vi.fn((cap: { name: string; runtimeState?: unknown }, provider: unknown) => {
      providers.set(cap.name, provider)
      if (cap.runtimeState && runtime) {
        runtime.installCapSchema(
          cap.name,
          cap.runtimeState as Parameters<IDeviceRuntimeState['installCapSchema']>[1],
        )
      }
    }),
    devices: {},
    api: {},
  } as unknown as DeviceContext
  const openLink = async (host: string, port: number): Promise<FakeLink> => {
    opened.push({ host, port, at: Date.now() })
    await held.get(host)
    if (failOpens.value) throw new Error('connect refused')
    const link = new FakeLink(host, onConnect.value)
    links.push(link)
    return link
  }
  const device = new ChromecastPlayerDevice(ctx, openLink)
  return {
    device,
    links,
    opened,
    logs,
    persisted,
    failOpens,
    held,
    onConnect,
    subscriptions,
    toggle: (category, id = 41) => {
      const event = createEvent(
        category,
        { type: 'core', id: 'kernel' },
        { deviceId: id, integrationId: 'provider-chromecast' },
      )
      for (const cb of handlers.get(category) ?? []) cb(event)
    },
    slice: () => device.runtimeState.getCapState<MediaPlayerStatus>('media-player'),
    provider: () => providers.get('media-player') as IMediaPlayerProvider,
  }
}

async function flush(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0)
}

describe('ChromecastPlayerDevice', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('declares the cast features', () => {
    const { device } = rig()
    expect(device.features).toEqual([
      DeviceFeature.MediaPlayerPlayMedia,
      DeviceFeature.MediaPlayerSeek,
      DeviceFeature.MediaPlayerStop,
      DeviceFeature.MediaPlayerVolume,
      DeviceFeature.MediaPlayerMute,
      DeviceFeature.MediaPlayerAcceptedFormats,
    ])
  })

  it('serves the accepted formats of its model', async () => {
    const r = rig()
    const formats = await r.provider().getAcceptedFormats?.({ deviceId: 41 })
    expect(formats?.videoCodecs).toContain('h264')
  })

  it('launches once, then loads; a second playMedia with the app running skips the launch', async () => {
    const r = rig()
    await r.device.onActivate()
    await flush()
    const link = r.links[0]
    if (link === undefined) throw new Error('no link opened')
    const input = {
      deviceId: 41,
      mediaId: 'http://hub/m.mp4',
      mediaType: 'movie',
      contentType: 'video/mp4',
      title: 'M',
    }
    await r.provider().playMedia?.(input)
    expect(link.calls).toEqual(['connect', 'launch', 'load'])
    expect(link.loads[0]).toMatchObject({ mediaId: 'http://hub/m.mp4', contentType: 'video/mp4' })
    await r.provider().playMedia?.({ ...input, mediaId: 'http://hub/n.mp4' })
    expect(link.calls).toEqual(['connect', 'launch', 'load', 'load'])
  })

  it('launches again after the app went away', async () => {
    const r = rig()
    await r.device.onActivate()
    await flush()
    const link = r.links[0]
    if (link === undefined) throw new Error('no link opened')
    const input = { deviceId: 41, mediaId: 'u', mediaType: 'movie', contentType: 'video/mp4' }
    await r.provider().playMedia?.(input)
    link.emit(snapshot({ appId: null, sessionId: null }))
    await r.provider().playMedia?.(input)
    expect(link.calls.filter((c) => c === 'launch')).toHaveLength(2)
  })

  it('refuses a playMedia without a contentType, and says so', async () => {
    const r = rig()
    await r.device.onActivate()
    await flush()
    const link = r.links[0]
    await expect(
      r.provider().playMedia?.({ deviceId: 41, mediaId: 'u', mediaType: 'movie' }),
    ).rejects.toThrow(/contentType/)
    expect(link?.calls).toEqual(['connect'])
    expect(r.logs.some((l) => /contentType/.test(l.msg))).toBe(true)
  })

  it('maps the transport and volume calls onto the link', async () => {
    const r = rig()
    await r.device.onActivate()
    await flush()
    const p = r.provider()
    await p.play({ deviceId: 41 })
    await p.pause({ deviceId: 41 })
    await p.stop?.({ deviceId: 41 })
    await p.seek?.({ deviceId: 41, position: 5000 })
    await p.setVolume?.({ deviceId: 41, volumeLevel: 30 })
    await p.setMute?.({ deviceId: 41, muted: true })
    expect(r.links[0]?.calls.slice(1)).toEqual([
      'play',
      'pause',
      'stop',
      'seek:5000',
      'volume:0.3',
      'mute:true',
    ])
  })

  it('pushes a snapshot through the media-player slice', async () => {
    const r = rig()
    await r.device.onActivate()
    await flush()
    r.links[0]?.emit(
      snapshot({
        playerState: 'PLAYING',
        currentTimeMs: 3000,
        positionReportedAtMs: NOW - 400,
        contentId: 'u',
      }),
    )
    expect(r.slice()).toMatchObject({
      state: 'playing',
      position: 3000,
      contentId: 'u',
      positionUpdatedAt: NOW - 400,
    })
  })

  it('an enable event while a link is open does not open a second one', async () => {
    const r = rig()
    await r.device.onActivate()
    await flush()
    r.toggle(EventCategory.DeviceEnabled)
    await flush()
    expect(r.opened).toHaveLength(1)
    expect(r.links[0]?.closed).toBe(false)
  })

  it('a gone connection turns the player off after 60 s, not before', async () => {
    const r = rig()
    await r.device.onActivate()
    await flush()
    r.failOpens.value = true
    r.links[0]?.emit(snapshot({ playerState: 'PLAYING', contentId: 'u' }))
    r.links[0]?.drop()
    await vi.advanceTimersByTimeAsync(OFFLINE_AFTER_GONE_MS - 1)
    expect(r.slice()?.state).toBe('playing')
    expect(r.device.online).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(r.slice()?.state).toBe('off')
    expect(r.device.online).toBe(false)
  })

  it('retries with a bounded backoff, never in a tight loop', async () => {
    const r = rig()
    await r.device.onActivate()
    await flush()
    r.failOpens.value = true
    r.links[0]?.drop()
    await vi.advanceTimersByTimeAsync(20 * 60_000)
    const times = r.opened.map((o) => o.at)
    const gaps = times.slice(1).map((t, i) => t - (times[i] ?? t))
    expect(r.opened.length).toBeGreaterThan(5)
    expect(r.opened.length).toBeLessThan(40)
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(RECONNECT_START_MS)
    expect(Math.max(...gaps)).toBeLessThanOrEqual(RECONNECT_MAX_MS)
    expect(gaps[gaps.length - 1]).toBe(RECONNECT_MAX_MS)
  })

  it('a reconnect inside the 60 s keeps the player on and cancels the off timer', async () => {
    const r = rig()
    await r.device.onActivate()
    await flush()
    r.links[0]?.emit(snapshot({ playerState: 'PAUSED', contentId: 'u' }))
    r.links[0]?.drop()
    await vi.advanceTimersByTimeAsync(RECONNECT_START_MS)
    expect(r.links).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(OFFLINE_AFTER_GONE_MS * 2)
    expect(r.slice()?.state).not.toBe('off')
    expect(r.device.online).toBe(true)
  })

  describe('a sighting at another address while a connection is open', () => {
    const NEXT = { host: '192.0.2.99', port: 8009 }
    const playing = (contentId: string) => snapshot({ playerState: 'PLAYING', contentId })

    async function connected(): Promise<Rig> {
      const r = rig()
      r.onConnect.value = playing('first')
      await r.device.onActivate()
      await flush()
      return r
    }

    /** Hold every dial of `host` until the returned function is called. */
    function hold(r: Rig, host: string): () => void {
      let release: () => void = () => {}
      r.held.set(host, new Promise<void>((resolve) => (release = resolve)))
      return () => release()
    }

    it('dials beside the open connection, then takes over without a moment offline', async () => {
      const r = await connected()
      const marked = vi.spyOn(r.device, 'markOnline')
      const release = hold(r, NEXT.host)
      r.onConnect.value = playing('second')
      await r.device.updateReceiverAddress(NEXT)
      await flush()
      expect(r.persisted.at(-1)).toMatchObject({ castId: 'abc', ...NEXT })
      expect(r.opened.at(-1)).toMatchObject(NEXT)
      expect(r.links[0]?.closed).toBe(false)
      expect(r.slice()?.contentId).toBe('first')
      release()
      await flush()
      expect(r.links[0]?.closed).toBe(true)
      expect(r.slice()).toMatchObject({ state: 'playing', contentId: 'second' })
      // A late word from the replaced connection says nothing, and neither does its end.
      r.links[0]?.emit(playing('late'))
      r.links[0]?.drop()
      await vi.advanceTimersByTimeAsync(OFFLINE_AFTER_GONE_MS * 2)
      expect(r.slice()?.contentId).toBe('second')
      expect(r.opened).toHaveLength(2)
      expect(marked.mock.calls.filter(([online]) => !online)).toEqual([])
      expect(r.device.online).toBe(true)
    })

    it('leaves another receiver that took the old address', async () => {
      const r = await connected()
      r.links[0]?.drop()
      r.onConnect.value = playing('on the other receiver')
      await vi.advanceTimersByTimeAsync(RECONNECT_START_MS)
      expect(r.opened.at(-1)?.host).toBe(CONFIG.host)
      expect(r.slice()?.contentId).toBe('on the other receiver')
      r.onConnect.value = playing('on this receiver')
      await r.device.updateReceiverAddress(NEXT)
      await flush()
      expect(r.links[1]?.closed).toBe(true)
      expect(r.slice()?.contentId).toBe('on this receiver')
      await r.provider().pause({ deviceId: 41 })
      expect(r.links[2]?.calls).toContain('pause')
      expect(r.links[1]?.calls).not.toContain('pause')
    })

    it('keeps the open connection when the dial fails, and dials again at the next sighting', async () => {
      const r = await connected()
      r.failOpens.value = true
      await r.device.updateReceiverAddress(NEXT)
      await flush()
      expect(r.opened).toHaveLength(2)
      expect(r.links[0]?.closed).toBe(false)
      expect(r.device.online).toBe(true)
      r.failOpens.value = false
      await r.device.updateReceiverAddress(NEXT)
      await flush()
      expect(r.opened).toHaveLength(3)
      expect(r.links[0]?.closed).toBe(true)
    })

    it('keeps the open connection when the new address opens but never answers', async () => {
      const r = await connected()
      r.onConnect.value = null
      await r.device.updateReceiverAddress(NEXT)
      await flush()
      expect(r.links).toHaveLength(2)
      expect(r.links[0]?.closed).toBe(false)
      r.links[1]?.drop()
      await vi.advanceTimersByTimeAsync(OFFLINE_AFTER_GONE_MS * 2)
      expect(r.device.online).toBe(true)
      await r.device.updateReceiverAddress(NEXT)
      await flush()
      expect(r.links).toHaveLength(3)
    })

    it.each<[string, (r: Rig) => Promise<void> | void]>([
      ['removed', (r) => r.device.removeDevice()],
      ['disabled', (r) => r.toggle(EventCategory.DeviceDisabled)],
    ])('closes the new connection when the device is %s during the dial', async (_what, end) => {
      const r = await connected()
      const release = hold(r, NEXT.host)
      await r.device.updateReceiverAddress(NEXT)
      await flush()
      await end(r)
      release()
      await vi.advanceTimersByTimeAsync(OFFLINE_AFTER_GONE_MS)
      expect(r.links.map((l) => [l.host, l.closed])).toEqual([
        [CONFIG.host, true],
        [NEXT.host, true],
      ])
      expect(r.opened).toHaveLength(2)
    })

    it.each<[string, (r: Rig) => Promise<void> | void]>([
      ['removed', (r) => r.device.removeDevice()],
      ['disabled', (r) => r.toggle(EventCategory.DeviceDisabled)],
    ])('closes a new connection still waiting for an answer when %s', async (_what, end) => {
      const r = await connected()
      r.onConnect.value = null
      await r.device.updateReceiverAddress(NEXT)
      await flush()
      await end(r)
      expect(r.links.map((l) => l.closed)).toEqual([true, true])
    })

    it('a newer address during the dial replaces the one being dialled', async () => {
      const r = await connected()
      const release = hold(r, NEXT.host)
      await r.device.updateReceiverAddress(NEXT)
      await flush()
      await r.device.updateReceiverAddress({ host: '192.0.2.77', port: 8009 })
      await flush()
      release()
      await flush()
      const open = r.links.filter((l) => !l.closed).map((l) => l.host)
      expect(r.opened.map((o) => o.host)).toEqual([CONFIG.host, NEXT.host, '192.0.2.77'])
      expect(open).toEqual(['192.0.2.77'])
    })

    it('the same sighting during the dial starts no second one', async () => {
      const r = await connected()
      const release = hold(r, NEXT.host)
      await r.device.updateReceiverAddress(NEXT)
      await r.device.updateReceiverAddress(NEXT)
      release()
      await flush()
      expect(r.opened).toHaveLength(2)
      expect(r.links[1]?.closed).toBe(false)
    })

    it('a sighting back at the address in use stops the dial and keeps the connection', async () => {
      const r = await connected()
      const release = hold(r, NEXT.host)
      await r.device.updateReceiverAddress(NEXT)
      await r.device.updateReceiverAddress({ host: CONFIG.host, port: CONFIG.port })
      release()
      await flush()
      expect(r.persisted.at(-1)).toMatchObject({ host: CONFIG.host })
      expect(r.links.map((l) => l.closed)).toEqual([false, true])
    })

    it('a connection lost during the dial is not dialled twice, and a failed dial is retried', async () => {
      const r = await connected()
      const release = hold(r, NEXT.host)
      await r.device.updateReceiverAddress(NEXT)
      await flush()
      r.links[0]?.drop()
      await vi.advanceTimersByTimeAsync(RECONNECT_START_MS * 2)
      expect(r.opened).toHaveLength(2)
      r.failOpens.value = true
      release()
      await flush()
      r.failOpens.value = false
      await vi.advanceTimersByTimeAsync(RECONNECT_START_MS)
      expect(r.opened.at(-1)?.host).toBe(NEXT.host)
      expect(r.device.online).toBe(true)
    })
  })

  it('a receiver with no connection is dialled at once at its newer address', async () => {
    const r = rig()
    r.failOpens.value = true
    await r.device.onActivate()
    await flush()
    r.failOpens.value = false
    await r.device.updateReceiverAddress({ host: '192.0.2.99', port: 8009 })
    await flush()
    expect(r.opened.map((o) => o.host)).toEqual([CONFIG.host, '192.0.2.99'])
    expect(r.device.online).toBe(true)
  })

  it('a stored .local host is tried until a sighting brings the address, then heals', async () => {
    const r = rig({ ...CONFIG, host: 'abc.local' })
    r.failOpens.value = true
    await r.device.onActivate()
    await vi.advanceTimersByTimeAsync(RECONNECT_START_MS)
    expect(r.opened.map((o) => o.host)).toEqual(['abc.local', 'abc.local'])
    r.failOpens.value = false
    await r.device.updateReceiverAddress({ host: CONFIG.host, port: CONFIG.port })
    await flush()
    expect(r.persisted.at(-1)).toMatchObject({ host: CONFIG.host })
    expect(r.opened.at(-1)?.host).toBe(CONFIG.host)
    expect(r.device.online).toBe(true)
  })

  it('the same address again changes nothing', async () => {
    const r = rig()
    await r.device.onActivate()
    await flush()
    await r.device.updateReceiverAddress({ host: CONFIG.host, port: CONFIG.port })
    expect(r.persisted).toHaveLength(0)
    expect(r.opened).toHaveLength(1)
  })

  it('open-then-drop without ever answering keeps growing the backoff', async () => {
    const r = rig()
    r.onConnect.value = null
    await r.device.onActivate()
    await flush()
    let dropped = 0
    for (let i = 0; i < 400; i += 1) {
      while (dropped < r.links.length) {
        r.links[dropped]?.drop()
        dropped += 1
      }
      await vi.advanceTimersByTimeAsync(1000)
    }
    const times = r.opened.map((o) => o.at)
    const gaps = times.slice(1).map((t, i) => t - (times[i] ?? t))
    expect(gaps.slice(0, 5)).toEqual([2000, 4000, 8000, 16000, 32000])
    expect(Math.max(...gaps)).toBeLessThanOrEqual(RECONNECT_MAX_MS)
  })

  it('a reconnect while the receiver is playing never writes idle', async () => {
    const r = rig()
    r.onConnect.value = snapshot({ playerState: 'PLAYING', contentId: 'u' })
    await r.device.onActivate()
    await flush()
    const states: string[] = []
    const real = r.device.runtimeState.setCapState.bind(r.device.runtimeState)
    vi.spyOn(r.device.runtimeState, 'setCapState').mockImplementation((cap, value) => {
      real(cap, value)
      if (cap === 'media-player') states.push(r.slice()?.state ?? 'none')
    })
    r.links[0]?.drop()
    await vi.advanceTimersByTimeAsync(RECONNECT_START_MS)
    expect(r.links).toHaveLength(2)
    expect(states).not.toContain('idle')
    expect(r.slice()?.state).toBe('playing')
  })

  it('is marked as not read until the receiver answers', async () => {
    const r = rig()
    r.onConnect.value = null
    await r.device.onActivate()
    await flush()
    expect(r.slice()).toMatchObject({ state: 'off', lastChangedAt: MEDIA_PLAYER_NOT_READ_AT })
    r.links[0]?.emit(snapshot({}))
    expect(r.slice()?.lastChangedAt).toBe(NOW)
  })

  it('a receiver that never answers ends up read as off', async () => {
    const r = rig()
    r.failOpens.value = true
    await r.device.onActivate()
    await vi.advanceTimersByTimeAsync(OFFLINE_AFTER_GONE_MS)
    expect(r.slice()?.state).toBe('off')
    expect(r.slice()?.lastChangedAt).toBe(NOW + OFFLINE_AFTER_GONE_MS)
  })

  it('a receiver that stays away is said once and stamped off once, and its return is said', async () => {
    const r = rig()
    r.failOpens.value = true
    await r.device.onActivate()
    await vi.advanceTimersByTimeAsync(OFFLINE_AFTER_GONE_MS)
    const stampedAt = r.slice()?.lastChangedAt
    expect(stampedAt).toBe(NOW + OFFLINE_AFTER_GONE_MS)
    // Ten more minutes of failed dials: the same absence, nothing new to say or to stamp.
    await vi.advanceTimersByTimeAsync(OFFLINE_AFTER_GONE_MS * 10)
    expect(r.opened.length).toBeGreaterThan(8)
    expect(r.logs.filter((l) => l.msg.includes('gone for a minute'))).toHaveLength(1)
    expect(r.slice()?.lastChangedAt).toBe(stampedAt)
    expect(r.logs.some((l) => l.msg.includes('answers again'))).toBe(false)

    r.failOpens.value = false
    await vi.advanceTimersByTimeAsync(OFFLINE_AFTER_GONE_MS)
    r.links.at(-1)?.emit(snapshot({}))
    const back = r.logs.filter((l) => l.msg.includes('answers again'))
    expect(back).toHaveLength(1)
    expect(back[0]?.opts).toMatchObject({
      tags: { deviceId: r.device.id },
      meta: { awayMs: expect.any(Number) },
    })

    // A second absence is a new episode: said again, once.
    r.failOpens.value = true
    r.links.at(-1)?.drop()
    await vi.advanceTimersByTimeAsync(OFFLINE_AFTER_GONE_MS * 5)
    expect(r.logs.filter((l) => l.msg.includes('gone for a minute'))).toHaveLength(2)
  })

  it('a return at a new address ends the absence, so the next one is said and stamped again', async () => {
    const r = rig()
    r.failOpens.value = true
    await r.device.onActivate()
    await vi.advanceTimersByTimeAsync(OFFLINE_AFTER_GONE_MS)
    expect(r.logs.filter((l) => l.msg.includes('gone for a minute'))).toHaveLength(1)
    // The old address opens again, and nothing answers on it: the absence goes on.
    r.failOpens.value = false
    r.onConnect.value = null
    await vi.advanceTimersByTimeAsync(OFFLINE_AFTER_GONE_MS * 5)
    expect(r.links.length).toBeGreaterThan(0)
    expect(r.logs.some((l) => l.msg.includes('answers again'))).toBe(false)

    r.onConnect.value = snapshot({})
    await r.device.updateReceiverAddress({ host: '192.0.2.99', port: 8009 })
    await flush()
    expect(r.device.online).toBe(true)
    expect(r.logs.filter((l) => l.msg.includes('answers again'))).toHaveLength(1)

    r.failOpens.value = true
    r.links.at(-1)?.drop()
    await vi.advanceTimersByTimeAsync(OFFLINE_AFTER_GONE_MS * 5)
    expect(r.logs.filter((l) => l.msg.includes('gone for a minute'))).toHaveLength(2)
    expect(r.device.online).toBe(false)
    expect(r.slice()?.state).toBe('off')
  })

  it('disabling ends the absence: after enabling, a receiver still away is said and stamped again', async () => {
    const r = rig()
    r.failOpens.value = true
    await r.device.onActivate()
    await vi.advanceTimersByTimeAsync(OFFLINE_AFTER_GONE_MS)
    expect(r.logs.filter((l) => l.msg.includes('gone for a minute'))).toHaveLength(1)

    r.toggle(EventCategory.DeviceDisabled)
    r.toggle(EventCategory.DeviceEnabled)
    await vi.advanceTimersByTimeAsync(OFFLINE_AFTER_GONE_MS * 2)
    expect(r.logs.filter((l) => l.msg.includes('gone for a minute'))).toHaveLength(2)
    expect(r.logs.some((l) => l.msg.includes('answers again'))).toBe(false)
    expect(r.device.online).toBe(false)
  })

  it('a device disabled from the start is read as off, not as waiting', async () => {
    const r = rig(CONFIG, true)
    await r.device.onActivate()
    expect(r.slice()).toMatchObject({ state: 'off', lastChangedAt: NOW })
  })

  it('a device disabled at activation stays shut until it is enabled, then connects', async () => {
    const r = rig(CONFIG, true)
    await r.device.onActivate()
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(r.opened).toHaveLength(0)
    expect(r.logs.some((l) => /disabled/.test(l.msg))).toBe(true)
    r.toggle(EventCategory.DeviceEnabled, 99)
    await flush()
    expect(r.opened).toHaveLength(0)
    r.toggle(EventCategory.DeviceEnabled)
    await flush()
    expect(r.opened).toHaveLength(1)
    expect(r.device.online).toBe(true)
  })

  it('disabling closes the connection, reads as off and never reconnects', async () => {
    const r = rig()
    await r.device.onActivate()
    await flush()
    r.toggle(EventCategory.DeviceDisabled)
    expect(r.links[0]?.closed).toBe(true)
    expect(r.slice()?.state).toBe('off')
    expect(r.device.online).toBe(false)
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(r.opened).toHaveLength(1)
  })

  it('removing the device unsubscribes from the switch events', async () => {
    const r = rig()
    await r.device.onActivate()
    expect(r.subscriptions.live).toBe(2)
    await r.device.removeDevice()
    expect(r.subscriptions.live).toBe(0)
  })

  it('stops reconnecting once the device is removed', async () => {
    const r = rig()
    await r.device.onActivate()
    await flush()
    r.failOpens.value = true
    r.links[0]?.drop()
    await r.device.removeDevice()
    const before = r.opened.length
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(r.opened.length).toBe(before)
  })

  it('tags every log line with the device id', async () => {
    const r = rig()
    await r.device.onActivate()
    await flush()
    r.failOpens.value = true
    r.links[0]?.drop()
    await vi.advanceTimersByTimeAsync(3 * 60_000)
    await r
      .provider()
      .playMedia?.({ deviceId: 41, mediaId: 'u', mediaType: 'm' })
      .catch(() => {})
    await r.device.updateReceiverAddress({ host: '192.0.2.77', port: 8009 })
    expect(r.logs.length).toBeGreaterThan(0)
    for (const l of r.logs) {
      expect(l.opts, l.msg).toMatchObject({ tags: { deviceId: 41 } })
    }
  })
})

describe('a re-sighted receiver (discovery)', () => {
  it('updates the known device and never creates a second one', async () => {
    const r = rig()
    const base = fakeAddonContext({ id: 'provider-chromecast' })
    const world = makeInMemoryRecords('provider-chromecast')
    const created: string[] = []
    const ctx = {
      ...base,
      records: world.records,
      kernel: {
        localNodeId: 'hub',
        devices: {
          ...base.kernel.devices,
          getAll: async (): Promise<readonly IDevice[]> => [r.device],
          create: async (stableId: string): Promise<never> => {
            created.push(stableId)
            throw new Error('a known receiver must not be created again')
          },
        },
      },
    }
    const addon = new ChromecastProviderAddon()
    await addon.initialize(ctx)
    const out = await addon.classifyDiscoveryHits({
      hits: [
        {
          modeIndex: 0,
          host: '192.0.2.50',
          port: 8009,
          mdns: {
            instance: 'Chromecast-abc._googlecast._tcp.local',
            host: 'abc.local',
            port: 8009,
            txt: { id: 'abc', fn: 'Living room TV', md: 'Chromecast' },
          },
        },
      ],
    })
    expect(out).toHaveLength(1)
    expect(created).toEqual([])
    expect(r.persisted.at(-1)).toMatchObject({ castId: 'abc', host: '192.0.2.50' })
  })
})
