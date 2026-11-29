import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  buildDiagnostics,
  buildMeshProvider,
  MeshNodeNotFoundError,
  buildTopology,
  lastSeenOf,
  type HeldMap,
  type MeshInputs,
} from '../z2m-mesh.js'
import {
  imageKeyOf,
  imageUrlOf,
  Z2M_IMAGE_RETRY_MS,
  Z2mImageCache,
  type ImageFetch,
} from '../z2m-images.js'
import type { Z2mDevice, Z2mState } from '../z2m-protocol.js'
import { recordingLogger, type LogLine } from './fakes.js'

const LAMP = '0x00158d0000000001'
const MAPONLY = '0x00158d0000000002'
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])

const lamp: Z2mDevice = {
  ieee_address: LAMP,
  type: 'EndDevice',
  friendly_name: 'lamp',
  power_source: 'Battery',
  model_id: 'TS0601',
  manufacturer: '_TZE200_x',
  software_build_id: '1.2.3',
  date_code: '20240101',
  network_address: 4660,
  supported: true,
  interview_completed: true,
  endpoints: {
    '1': { clusters: { input: ['genBasic', 'genOnOff'], output: ['genOta'] } },
    '2': {},
  },
  definition: { model: 'TS0601/A', vendor: 'Tuya', description: 'A lamp', exposes: [] },
}

function inputs(over: Partial<MeshInputs> = {}): MeshInputs {
  return {
    table: new Map<string, Z2mDevice>([[LAMP, lamp]]),
    held: null,
    availability: () => null,
    deviceIdOf: () => null,
    bridge: null,
    stateOf: () => null,
    imageRef: () => null,
    ...over,
  }
}

function map(readAt: number): HeldMap {
  return {
    readAt,
    map: {
      type: 'raw',
      value: {
        nodes: [
          { ieeeAddr: LAMP, friendlyName: 'lamp', type: 'EndDevice', lastSeen: 1_700_000_000_000 },
          { ieeeAddr: MAPONLY, friendlyName: 'ghost', type: 'Router' },
        ],
        links: [{ sourceIeeeAddr: MAPONLY, targetIeeeAddr: LAMP, linkquality: 77 }],
      },
    },
  }
}

const nodeOf = (t: ReturnType<typeof buildTopology>, key: string) =>
  t.nodes.find((n) => n.nodeKey === key)

describe('mesh node status', () => {
  it('reports unknown availability as null, never online', () => {
    const t = buildTopology(inputs())
    expect(nodeOf(t, LAMP)?.online).toBeNull()
  })

  it('carries a known availability through', () => {
    expect(nodeOf(buildTopology(inputs({ availability: () => false })), LAMP)?.online).toBe(false)
    expect(nodeOf(buildTopology(inputs({ availability: () => true })), LAMP)?.online).toBe(true)
  })

  it('takes the device state linkquality when no link exists, and last_seen as lastReadAt', () => {
    const state: Z2mState = { linkquality: 88, last_seen: '2024-01-02T03:04:05.000Z' }
    const node = nodeOf(buildTopology(inputs({ stateOf: () => state })), LAMP)
    expect(node?.lqi).toBe(88)
    expect(node?.lastReadAt).toBe(Date.parse('2024-01-02T03:04:05.000Z'))
  })

  it('keeps the scanned link lqi over the state linkquality, and falls back to the map lastSeen', () => {
    const state: Z2mState = { linkquality: 88 }
    const node = nodeOf(buildTopology(inputs({ held: map(5_000), stateOf: () => state })), LAMP)
    expect(node?.lqi).toBe(77)
    expect(node?.lastReadAt).toBe(1_700_000_000_000)
  })

  it('leaves lqi and lastReadAt null when nothing reported them, and for a map-only node', () => {
    const t = buildTopology(inputs({ held: map(5_000) }))
    expect(nodeOf(t, MAPONLY)).toMatchObject({ lqi: null, lastReadAt: null, online: null })
  })

  it('parses last_seen as epoch ms or ISO and refuses anything else', () => {
    expect(lastSeenOf(1_700_000_000_000)).toBe(1_700_000_000_000)
    expect(lastSeenOf('2024-01-02T03:04:05Z')).toBe(Date.parse('2024-01-02T03:04:05Z'))
    expect(lastSeenOf('nope')).toBeNull()
    expect(lastSeenOf(undefined)).toBeNull()
  })
})

describe('mesh node identity', () => {
  it('fills identity for an unadopted node and nulls it for a map-only one', () => {
    const t = buildTopology(
      inputs({ held: map(1), imageRef: (m) => (m === null ? null : '/addon/x/z2m-images/a.png') }),
    )
    expect(nodeOf(t, LAMP)).toMatchObject({
      deviceId: null,
      vendor: 'Tuya',
      model: 'TS0601/A',
      modelId: 'TS0601',
      description: 'A lamp',
      manufacturer: '_TZE200_x',
      firmware: '1.2.3',
      imageRef: '/addon/x/z2m-images/a.png',
    })
    expect(nodeOf(t, MAPONLY)).toMatchObject({ vendor: null, model: null, imageRef: null })
  })

  it('hands the model and the definition icon to the image lookup', () => {
    const seen: Array<[string | null, string | null]> = []
    buildTopology(
      inputs({
        table: new Map([
          [LAMP, { ...lamp, definition: { exposes: [], model: 'TS0601/A', icon: 'https://i' } }],
        ]),
        imageRef: (m, i) => {
          seen.push([m, i])
          return null
        },
      }),
    )
    expect(seen).toEqual([['TS0601/A', 'https://i']])
  })
})

describe('image key and url', () => {
  it('replaces / with - as Zigbee2MQTT does', () => {
    expect(imageKeyOf('E1524/E1810')).toBe('E1524-E1810')
    expect(imageUrlOf('E1524-E1810', null)).toBe(
      'https://www.zigbee2mqtt.io/images/devices/E1524-E1810.png',
    )
  })

  it.each([
    '../etc/passwd',
    '..',
    'a..b',
    '',
    'a b',
    'a%2e',
    'a\\b',
    '.hidden',
    'x'.repeat(81),
  ])('refuses the unsafe model %j', (model) => {
    expect(imageKeyOf(model)).toBeNull()
  })

  it('prefers a definition.icon only on the fixed host, https, under /images/devices/', () => {
    const ok = 'https://www.zigbee2mqtt.io/images/devices/Custom.png'
    expect(imageUrlOf('M', ok)).toBe(ok)
    const fallback = 'https://www.zigbee2mqtt.io/images/devices/M.png'
    for (const icon of [
      'https://evil.example/images/devices/M.png',
      'http://www.zigbee2mqtt.io/images/devices/M.png',
      'https://www.zigbee2mqtt.io@evil.example/images/devices/M.png',
      'https://www.zigbee2mqtt.io:8443/images/devices/M.png',
      'https://www.zigbee2mqtt.io/images/devices/../../x.png',
      'https://www.zigbee2mqtt.io/other/M.png',
      'file:///etc/passwd',
      'not a url',
    ])
      expect(imageUrlOf('M', icon)).toBe(fallback)
  })
})

describe('image cache', () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
  })

  function cache(fetchImpl: ImageFetch, clock: { t: number }, maxFiles?: number) {
    const dir = mkdtempSync(join(tmpdir(), 'z2m-img-'))
    dirs.push(dir)
    const lines: LogLine[] = []
    const c = new Z2mImageCache()
    c.configure({
      dir,
      logger: recordingLogger(lines),
      fetchImpl,
      now: () => clock.t,
      ...(maxFiles === undefined ? {} : { maxFiles }),
    })
    return { c, dir, lines }
  }

  const okFetch =
    (urls: string[]): ImageFetch =>
    async (url) => {
      urls.push(url)
      return { ok: true, status: 200, arrayBuffer: async () => PNG.buffer.slice(0) }
    }

  it('misses (null ref, one download), then hits from disk without fetching again', async () => {
    const urls: string[] = []
    const clock = { t: 1 }
    const { c, dir } = cache(okFetch(urls), clock)
    expect(c.refFor('addon', 'E1524/E1810', null)).toBeNull()
    await c.idle()
    expect(urls).toEqual(['https://www.zigbee2mqtt.io/images/devices/E1524-E1810.png'])
    expect(readdirSync(dir)).toEqual(['E1524-E1810.png'])
    expect(c.refFor('addon', 'E1524/E1810', null)).toBe('/addon/addon/z2m-images/E1524-E1810.png')
    expect(urls).toHaveLength(1)
  })

  it('survives a restart: a picture already on disk is a hit', () => {
    const urls: string[] = []
    const first = cache(okFetch(urls), { t: 1 })
    writeFileSync(join(first.dir, 'M.png'), PNG)
    const c = new Z2mImageCache()
    c.configure({ dir: first.dir, logger: recordingLogger(), fetchImpl: okFetch(urls) })
    expect(c.refFor('a', 'M', null)).toBe('/addon/a/z2m-images/M.png')
    expect(urls).toEqual([])
  })

  it('logs a failed download, keeps the ref null, and retries only after the cooldown', async () => {
    let calls = 0
    const failing: ImageFetch = async () => {
      calls += 1
      return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) }
    }
    const clock = { t: 1 }
    const { c, lines } = cache(failing, clock)
    expect(c.refFor('a', 'M', null)).toBeNull()
    await c.idle()
    expect(calls).toBe(1)
    expect(lines.some((l) => l.level === 'warn' && l.message.includes('picture'))).toBe(true)
    expect(c.refFor('a', 'M', null)).toBeNull()
    await c.idle()
    expect(calls).toBe(1)
    clock.t += Z2M_IMAGE_RETRY_MS + 1
    expect(c.refFor('a', 'M', null)).toBeNull()
    await c.idle()
    expect(calls).toBe(2)
  })

  it('rejects a body that is not a PNG and never writes it', async () => {
    const html: ImageFetch = async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => new TextEncoder().encode('<html>').buffer.slice(0) as ArrayBuffer,
    })
    const { c, dir } = cache(html, { t: 1 })
    c.refFor('a', 'M', null)
    await c.idle()
    expect(readdirSync(dir)).toEqual([])
    expect(c.refFor('a', 'M', null)).toBeNull()
  })

  it('never fetches for an unsafe model', async () => {
    const urls: string[] = []
    const { c } = cache(okFetch(urls), { t: 1 })
    expect(c.refFor('a', '../../x', null)).toBeNull()
    await c.idle()
    expect(urls).toEqual([])
  })

  it('evicts the oldest pictures past the bound', async () => {
    const urls: string[] = []
    const clock = { t: 1 }
    const { c, dir } = cache(okFetch(urls), clock, 2)
    for (const m of ['A', 'B', 'C']) {
      c.refFor('a', m, null)
      await c.idle()
    }
    expect(readdirSync(dir)).toHaveLength(2)
  })
})

describe('node diagnostics by nodeKey', () => {
  const state: Z2mState = { linkquality: 90, last_seen: 1_700_000_000_000 }

  it('describes a NON-adopted node: identity, endpoints, clusters, status', () => {
    const d = buildDiagnostics(
      LAMP,
      null,
      inputs({ stateOf: () => state, imageRef: () => '/addon/a/z2m-images/x.png' }),
    )
    expect(d).toMatchObject({
      deviceId: null,
      nodeKey: LAMP,
      address: LAMP,
      networkAddress: 4660,
      vendor: 'Tuya',
      model: 'TS0601/A',
      modelId: 'TS0601',
      description: 'A lamp',
      manufacturer: '_TZE200_x',
      softwareVersion: '1.2.3',
      dateCode: '20240101',
      power: 'battery',
      powerSource: 'Battery',
      interviewState: 'completed',
      supported: true,
      lqi: 90,
      lastSeenAt: 1_700_000_000_000,
      online: null,
      imageRef: '/addon/a/z2m-images/x.png',
    })
    expect(d.endpoints).toEqual([
      { id: '1', inputClusters: ['genBasic', 'genOnOff'], outputClusters: ['genOta'] },
      { id: '2', inputClusters: [], outputClusters: [] },
    ])
  })

  it('reports endpoints null when the server listed none', () => {
    const bare: Z2mDevice = { ...lamp }
    delete (bare as { endpoints?: unknown }).endpoints
    const d = buildDiagnostics(LAMP, null, inputs({ table: new Map([[LAMP, bare]]) }))
    expect(d.endpoints).toBeNull()
  })

  it('refuses an unknown nodeKey with a typed error', () => {
    expect(() => buildDiagnostics('0xdead', null, inputs())).toThrow(MeshNodeNotFoundError)
  })

  it('answers by nodeKey through the provider, with a null deviceId for an unadopted node', async () => {
    const mesh = buildMeshProvider({
      inputs: () => inputs(),
      scan: async () => {
        throw new Error('a diagnostics read must never scan')
      },
      ieeeOf: () => null,
      openJoin: async () => {
        throw new Error('unused')
      },
      joinState: () => ({ open: false, closesAt: null, via: null, supportsRouterJoin: true }),
      remove: async () => null,
    })
    const d = await mesh.getNodeDiagnostics({ deviceId: 1, nodeKey: LAMP })
    expect(d).toMatchObject({ deviceId: null, nodeKey: LAMP, model: 'TS0601/A' })
    await expect(
      mesh.getNodeDiagnostics({ deviceId: 1, nodeKey: '0xdead' }),
    ).rejects.toBeInstanceOf(MeshNodeNotFoundError)
  })
})
