import {
  type DeviceConstructor,
  DeviceType,
  type DiscoveryHit,
  type IDevice,
  makeInMemoryRecords,
} from '@dominevo/types'
import { fakeAddonContext } from '@dominevo/types/testing'
import { afterEach, describe, expect, it } from 'vitest'
import { DlnaProviderAddon } from '../addon.js'
import { dlnaDiscoveryModes, readSightings, sightingsOf } from '../discovery.js'
import { macOfUdn } from '../identity.js'
import { type FakeOptions, FakeRenderer } from './support/fake-renderer.js'
import { configOf, type LogLine, recordingLogger, rig } from './support/rig.js'

const RENDERER = 'urn:schemas-upnp-org:device:MediaRenderer'
const open: FakeRenderer[] = []
async function tv(options: FakeOptions = {}): Promise<FakeRenderer> {
  const one = await new FakeRenderer(options).on()
  open.push(one)
  return one
}
afterEach(async () => {
  await Promise.all(open.splice(0).map((one) => one.off()))
})

function hit(location: string, headers: Record<string, string>, port: number): DiscoveryHit {
  return {
    modeIndex: 0,
    host: '127.0.0.1',
    port,
    http: { status: 200, bodyText: '', headers: { location, ...headers } },
  }
}
/** What the scan hands over for the answer to a search. */
const answer = (location: string): DiscoveryHit =>
  hit(location, { st: `${RENDERER}:1`, usn: `uuid:x::${RENDERER}:1` }, 49_152)
/** What the passive listener hands over for an announcement. */
const announcement = (location: string): DiscoveryHit =>
  hit(location, { nt: `${RENDERER}:1`, nts: 'ssdp:alive', usn: `uuid:x::${RENDERER}:1` }, 1900)

/** Test-double boundary: the double carries the members `toSummary` and the provider read. */
class RegisteredDevice {
  readonly type = DeviceType.MediaPlayer
  readonly parentDeviceId = null
  readonly online = false
  readonly features = []
  readonly config = { entries: () => [] }
  constructor(
    readonly id: number,
    readonly stableId: string,
    readonly name: string,
  ) {}
}

interface Created {
  readonly stableId: string
  readonly config: Record<string, unknown>
  /** What the device is registered with, the first time. */
  readonly meta: unknown
}

async function provider(adopted: readonly IDevice[] = []) {
  const live: IDevice[] = [...adopted]
  const created: Created[] = []
  const logs: LogLine[] = []
  const base = fakeAddonContext({ id: 'provider-dlna' })
  const ctx = {
    ...base,
    logger: recordingLogger(logs),
    records: makeInMemoryRecords('provider-dlna').records,
    kernel: {
      localNodeId: 'hub',
      devices: {
        ...base.kernel.devices,
        getAll: async (): Promise<readonly IDevice[]> => live,
        create: async <T extends IDevice>(
          stableId: string,
          _Class: DeviceConstructor<T>,
          config: Record<string, unknown>,
          _parentDeviceId?: number | null,
          meta?: unknown,
        ): Promise<T> => {
          created.push({ stableId, config, meta })
          const device = new RegisteredDevice(41 + live.length, stableId, 'TV') as unknown as T
          live.push(device)
          return device
        },
      },
    },
  }
  const addon = new DlnaProviderAddon()
  await addon.initialize(ctx)
  return { addon, created, logs }
}

describe('finding renderers', () => {
  it('declares a search for each version of the renderer type', () => {
    expect(dlnaDiscoveryModes()).toEqual(
      [1, 2, 3].map((v) => ({ kind: 'ssdp', searchTarget: `${RENDERER}:${v}` })),
    )
  })

  it('a search answer and an announcement are the same candidate, read once, by its UDN', async () => {
    const one = await tv()
    const { addon } = await provider()
    const [searched] = await addon.classifyDiscoveryHits({ hits: [answer(one.location)] })
    const [announced] = await addon.classifyDiscoveryHits({ hits: [announcement(one.location)] })
    expect({ ...announced, identifiers: null }).toEqual({ ...searched, identifiers: null })
    expect(searched).toEqual({
      stableId: `dlna:${one.udn}`,
      type: DeviceType.MediaPlayer,
      suggestedName: 'Living & Dining',
      prefilledConfig: configOf(one),
      model: 'TV 1',
      playsVideo: true,
      identifiers: {
        'vendor-uid': expect.objectContaining({ value: `upnp:${one.udn}` }),
      },
    })
    one.requests.length = 0
    const both = await addon.classifyDiscoveryHits({
      hits: [answer(one.location), announcement(one.location)],
    })
    expect(both).toHaveLength(1)
    expect(one.requests.filter((r) => r === '/desc.xml')).toHaveLength(1)
  })

  it('takes a newer version and a renderer inside another device', async () => {
    const one = await tv()
    one.options = {
      description: (base) => {
        const renderer = /<device>.*<\/device>/.exec(one.description(base, `${RENDERER}:3`))?.[0]
        return `<root><device><deviceType>urn:x:device:Tv:1</deviceType><UDN>uuid:box</UDN><deviceList>${renderer}</deviceList></device></root>`
      },
    }
    const { addon } = await provider()
    const found = await addon.classifyDiscoveryHits({ hits: [answer(one.location)] })
    expect(found.map((c) => c.stableId)).toEqual([`dlna:${one.udn}`])
  })

  it('does not propose a speaker, and says so; keeps one that does not say what it takes', async () => {
    const speaker = await tv({ udn: 'speaker', sink: 'http-get:*:audio/mpeg:*' })
    const silent = await tv({ udn: 'silent', sink: null })
    const { addon, logs } = await provider()
    const found = await addon.classifyDiscoveryHits({
      hits: [answer(speaker.location), answer(silent.location)],
    })
    expect(found.map((c) => c.stableId)).toEqual(['dlna:silent'])
    expect(found[0]).not.toHaveProperty('playsVideo')
    expect(logs.some((l) => l.msg.includes('takes no video'))).toBe(true)
  })

  it('asks nothing of a description on another host than the one that answered', async () => {
    const one = await tv()
    const { addon, logs } = await provider()
    const elsewhere = { ...answer(one.location), host: '192.0.2.7' }
    expect(await addon.classifyDiscoveryHits({ hits: [elsewhere] })).toEqual([])
    expect(one.requests).toEqual([])
    expect(logs.some((l) => l.msg.includes('no description address'))).toBe(true)
  })

  it('a silent one is dropped, said, does not hold up the others, and is found the next time', async () => {
    const stuck = await tv({ udn: 'stuck', onDescription: () => undefined })
    const others = await Promise.all(Array.from({ length: 8 }, (_, i) => tv({ udn: `tv-${i}` })))
    const logs: LogLine[] = []
    const logger = recordingLogger(logs)
    const timing = { requestMs: 250, batchMs: 5_000 }
    const hits = [stuck, ...others].map((one) => answer(one.location))
    const seen = await readSightings(sightingsOf(hits, logger), () => false, logger, timing)
    expect(seen.map((s) => s.config.udn).sort()).toEqual(others.map((o) => o.udn).sort())
    expect(logs.some((l) => l.msg.includes('could not be read'))).toBe(true)
    stuck.options = { udn: 'stuck' }
    const next = sightingsOf([announcement(stuck.location)], logger)
    const again = await readSightings(next, () => false, logger, timing)
    expect(again.map((s) => s.config.udn)).toEqual(['stuck'])
  })

  it('a batch of silent ones ends in time, with those that answered', async () => {
    const good = await tv({ udn: 'good' })
    const stuck = await Promise.all(
      Array.from({ length: 7 }, (_, i) => tv({ udn: `s${i}`, onDescription: () => undefined })),
    )
    const logs: LogLine[] = []
    const logger = recordingLogger(logs)
    const hits = [good, ...stuck].map((one) => answer(one.location))
    const started = Date.now()
    const seen = await readSightings(sightingsOf(hits, logger), () => false, logger, {
      requestMs: 3_000,
      batchMs: 200,
    })
    expect(Date.now() - started).toBeLessThan(1_500)
    expect(seen.map((s) => s.config.udn)).toEqual(['good'])
    expect(logs.some((l) => l.msg.includes('left for the next time'))).toBe(true)
  })
})

describe('what a renderer is', () => {
  it('has the MAC inside a time-based id, and none otherwise', () => {
    expect(macOfUdn('f0a1b2c3-1dd2-11b2-8000-02005e100001')).toBe('02005e100001')
    expect(macOfUdn('f0a1b2c3-1dd2-41b2-8000-02005e100001')).toBeNull()
    expect(macOfUdn('f0a1b2c3-1dd2-11b2-8000-03005e100001')).toBeNull()
    expect(macOfUdn('living-room')).toBeNull()
  })

  it('is told with what was found, and the MAC as worked out, not read', async () => {
    const one = await tv({ udn: 'f0a1b2c3-1dd2-11b2-8000-02005e100001' })
    const { addon } = await provider()
    const [found] = await addon.classifyDiscoveryHits({ hits: [answer(one.location)] })
    expect(found?.identifiers?.mac).toMatchObject([
      { value: '02:00:5e:10:00:01', origin: 'derived' },
    ])
    expect((await addon.getStatus()).findsOnNetwork).toEqual(['video-player'])
  })
})

describe('adopting a renderer', () => {
  it('registers it with the integration it was adopted into; again, it keeps its device id', async () => {
    const one = await tv()
    const { addon, created } = await provider()
    const [candidate] = await addon.classifyDiscoveryHits({ hits: [answer(one.location)] })
    if (candidate === undefined) throw new Error('not found')
    const first = await addon.adoptDiscoveredDevice({ candidate, integrationId: 'int-7' })
    expect(created).toEqual([
      {
        stableId: `dlna:${one.udn}`,
        config: configOf(one),
        meta: { type: DeviceType.MediaPlayer, name: 'Living & Dining', integrationId: 'int-7' },
      },
    ])
    await one.off()
    await one.on()
    const [moved] = await addon.classifyDiscoveryHits({ hits: [announcement(one.location)] })
    if (moved === undefined) throw new Error('not found')
    expect(moved).toMatchObject({ stableId: `dlna:${one.udn}`, alreadyOnboarded: true })
    const second = await addon.adoptDiscoveredDevice({ candidate: moved, integrationId: 'int-7' })
    expect(created).toHaveLength(1)
    expect(second.id).toBe(first.id)
  })

  it('names no integration when none was given', async () => {
    const one = await tv()
    const { addon, created } = await provider()
    const [candidate] = await addon.classifyDiscoveryHits({ hits: [answer(one.location)] })
    if (candidate === undefined) throw new Error('not found')
    await addon.adoptDiscoveredDevice({ candidate })
    expect(created[0]?.meta).toEqual({ type: DeviceType.MediaPlayer, name: 'Living & Dining' })
  })

  it('an adopted renderer seen on another port gets the address and is not proposed again', async () => {
    const one = await tv()
    const { device, persisted } = rig(configOf(one))
    await one.off()
    await one.on()
    const { addon } = await provider([device])
    const [seen] = await addon.classifyDiscoveryHits({ hits: [announcement(one.location)] })
    expect(persisted.at(-1)).toMatchObject({ location: one.location })
    expect(seen).toMatchObject({ alreadyOnboarded: true, onboardedDeviceId: 41 })
    await device.removeDevice()
  })

  it('refuses a candidate whose description is on another host', async () => {
    const { addon, created } = await provider()
    const candidate = {
      stableId: 'dlna:x',
      type: DeviceType.MediaPlayer,
      suggestedName: 'x',
      prefilledConfig: {
        udn: 'x',
        host: '192.0.2.7',
        location: 'http://192.0.2.8/d.xml',
        model: null,
      },
    }
    await expect(addon.adoptDiscoveredDevice({ candidate })).rejects.toThrow('renderer itself')
    expect(created).toEqual([])
  })
})
