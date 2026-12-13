import { describe, expect, it } from 'vitest'
import {
  LENS_CONTAINER_PRIMARY_PREFERENCE,
  lensChildConfigs,
  lensConfigOf,
  lensOwns,
  reolinkLensContainerSchema,
} from '../lens-container.js'
import { hubLensPlan, type LensPlan } from '../multifocal-topology.js'

const wide: LensPlan = {
  key: 'wide',
  channel: 0,
  variant: 'default',
  motion: true,
  intercom: true,
  presets: true,
  zoom: false,
  ptz: false,
}
const tele: LensPlan = {
  key: 'tele',
  channel: 1,
  variant: 'default',
  motion: false,
  intercom: false,
  presets: false,
  zoom: true,
  ptz: true,
}

const container = reolinkLensContainerSchema.parse({
  host: '192.0.2.20',
  username: 'admin',
  password: 'pw',
  deviceCache: { deviceType: 'multifocal', channelCount: 2, mac: 'aa:bb' },
  lenses: [lensConfigOf(wide), lensConfigOf(tele)],
})

describe('lensConfigOf', () => {
  it('maps a plan lens to the persisted lens block, functions included', () => {
    expect(lensConfigOf(tele)).toEqual({
      key: 'tele',
      channel: 1,
      variant: 'default',
      functions: {
        motion: false,
        intercom: false,
        presets: false,
        zoom: true,
        ptz: true,
      },
    })
  })
})

describe('lensOwns', () => {
  it('a camera with no lens owns every function', () => {
    expect(lensOwns(undefined, 'motion')).toBe(true)
  })
  it('a lens owns only what its functions list', () => {
    expect(lensOwns(lensConfigOf(wide), 'motion')).toBe(true)
    expect(lensOwns(lensConfigOf(wide), 'zoom')).toBe(false)
    expect(lensOwns(lensConfigOf(tele), 'motion')).toBe(false)
    expect(lensOwns(lensConfigOf(tele), 'zoom')).toBe(true)
  })
})

describe('lensChildConfigs', () => {
  const children = lensChildConfigs(container, 'mac-aabb')

  it('one child per lens, wide first, with the stable suffix the primary preference names', () => {
    expect(children.map((c) => c.suffix)).toEqual(['wide', 'tele'])
    expect(LENS_CONTAINER_PRIMARY_PREFERENCE).toEqual(['wide', 'tele'])
  })

  it('every child belongs to the group and carries its own lens block', () => {
    expect(children.every((c) => c.config.lensGroup === 'mac-aabb')).toBe(true)
    expect(children[1]?.config.lens?.channel).toBe(1)
    expect(children[0]?.config.lens?.channel).toBe(0)
  })

  it('a child carries the connection so it restores without the container', () => {
    expect(children[0]?.config.host).toBe('192.0.2.20')
    expect(children[1]?.config.username).toBe('admin')
  })

  it('names are the container name plus the lens noun', () => {
    expect(children.map((c) => c.label)).toEqual(['Wide', 'Tele'])
  })

  it('the same input yields the same ids (a re-sync never re-keys a lens)', () => {
    expect(lensChildConfigs(container, 'mac-aabb').map((c) => c.suffix)).toEqual(
      children.map((c) => c.suffix),
    )
  })
})

describe('a multi-lens camera behind a hub', () => {
  const hubContainer = reolinkLensContainerSchema.parse({
    host: '192.0.2.30',
    username: 'admin',
    uid: 'UID123',
    integrationId: 'hub-1',
    channel: 3,
    lenses: hubLensPlan(3).map(lensConfigOf),
  })
  const children = lensChildConfigs(hubContainer, 'hub-1-ch3')

  it('both lenses answer on the hub channel, told apart by variant', () => {
    expect(hubLensPlan(3).map((l) => [l.key, l.channel, l.variant])).toEqual([
      ['wide', 3, 'default'],
      ['tele', 3, 'telephoto'],
    ])
  })

  it('the wide lens carries motion, intercom and presets; the tele lens zoom and pan/tilt', () => {
    const [w, t] = hubLensPlan(3)
    expect([w?.motion, w?.intercom, w?.presets, w?.zoom]).toEqual([true, true, true, false])
    expect([t?.motion, t?.zoom, t?.ptz]).toEqual([false, true, true])
  })

  it('each lens is a hub child on that channel, with no stored password', () => {
    for (const child of children) {
      expect(child.config.integrationId).toBe('hub-1')
      expect(child.config.channel).toBe(3)
      expect(child.config.uid).toBe('UID123')
      expect(child.config.password).toBeUndefined()
    }
    expect(children[1]?.config.lens?.variant).toBe('telephoto')
  })
})
