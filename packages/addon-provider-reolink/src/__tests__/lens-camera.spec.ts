import type { ReolinkBaichuanApi, ReolinkSimpleEvent } from '@apocaliss92/nodelink-js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { lensConfigOf } from '../lens-container.js'
import { type LensMember, reolinkLensGroups } from '../lens-group.js'
import { hubLensPlan, type LensPlan } from '../multifocal-topology.js'
import { ReolinkCamera } from '../reolink-camera.js'
import { reolinkHubSessions } from '../reolink-hub-session.js'

const wideLens = lensConfigOf({
  key: 'wide',
  channel: 0,
  variant: 'default',
  motion: true,
  intercom: true,
  presets: true,
  zoom: false,
  ptz: false,
} satisfies LensPlan)
const teleLens = lensConfigOf({
  key: 'tele',
  channel: 1,
  variant: 'default',
  motion: false,
  intercom: false,
  presets: false,
  zoom: true,
  ptz: true,
} satisfies LensPlan)

const logger = { info: vi.fn(), debug: vi.fn(), warn: vi.fn() }
const session: ReolinkBaichuanApi = Object.create(null)

/**
 * A real `ReolinkCamera` prototype over a config map: every lens method under test is the
 * production one, only the state the constructor would build is supplied.
 */
function lensCamera(config: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  const camera: ReolinkCamera = Object.create(ReolinkCamera.prototype)
  Object.defineProperties(camera, {
    id: { value: 7 },
    ctx: { value: { logger }, configurable: true },
    disabled: { value: false, writable: true, configurable: true },
    config: { value: { get: (k: string) => config[k] } },
    lensMember: { value: null, writable: true },
    lensOwnerHandle: { value: { getApi: async () => session } },
  })
  Object.defineProperties(
    camera,
    Object.fromEntries(
      Object.entries(extra).map(([k, value]) => [k, { value, writable: true, configurable: true }]),
    ),
  )
  return camera
}

const standalone = (lens: typeof wideLens, group: string) => ({
  lens,
  lensGroup: group,
  host: '192.0.2.5',
})

function memberOf(camera: ReolinkCamera): LensMember {
  const member = camera['lensMember']
  if (member === null) throw new Error('the lens did not attach')
  return member
}

afterEach(() => {
  reolinkHubSessions.clear()
  vi.clearAllMocks()
})

describe('the tele lens borrows the wide lens session (ensureApi)', () => {
  it('hands back the session the wide lens opened, and never logs in itself', async () => {
    const wide = lensCamera(standalone(wideLens, 'borrow-ok'))
    wide['attachToLensGroup']()
    const tele = lensCamera(standalone(teleLens, 'borrow-ok'))
    expect(await tele.ensureApi()).toBe(session)
    wide['detachFromLensGroup']()
  })

  it('names the wait when the wide lens is switched off (never an anonymous failure)', async () => {
    const wide = lensCamera(standalone(wideLens, 'borrow-off'), { disabled: true })
    wide['attachToLensGroup']()
    const tele = lensCamera(standalone(teleLens, 'borrow-off'))
    await expect(tele.ensureApi()).rejects.toMatchObject({ reason: 'wide-switched-off' })
    wide['detachFromLensGroup']()
  })

  it('names the wait when the wide lens has not opened a session yet', async () => {
    const tele = lensCamera(standalone(teleLens, 'borrow-none'))
    await expect(tele.ensureApi()).rejects.toMatchObject({ reason: 'wide-starting' })
  })

  it('behind a hub nothing is borrowed from a sibling lens', () => {
    const tele = lensCamera({ ...standalone(teleLens, 'hg'), integrationId: 'hub', channel: 3 })
    expect(tele['borrowsLensSession']()).toBe(false)
  })
})

describe('a lens reads the connection from its container', () => {
  it('waits, by name, when the container has not published', () => {
    const wide = lensCamera({ ...standalone(wideLens, 'conn-none'), password: '' })
    expect(() => wide['connectionValue']('password')).toThrowError(/waiting for its container/)
  })

  it('reads the live published value, never the stored copy', () => {
    reolinkLensGroups.publishConnection('conn-ok', () => ({
      host: '192.0.2.77',
      port: 9000,
      username: 'admin',
      password: 'from-container',
      transport: 'tcp',
    }))
    const wide = lensCamera({ ...standalone(wideLens, 'conn-ok'), password: '' })
    expect(wide['connectionValue']('password')).toBe('from-container')
  })
})

describe('the speaking lens mirrors the box state', () => {
  function pair(group: string) {
    const wide = lensCamera(standalone(wideLens, group))
    const tele = lensCamera(standalone(teleLens, group))
    wide['attachToLensGroup']()
    tele['attachToLensGroup']()
    const teleOnline = vi.fn()
    const teleSleep = vi.fn()
    // Watch what the tele lens receives.
    reolinkLensGroups.attach(group, {
      ...memberOf(tele),
      markOnline: teleOnline,
      applyHubSleepState: teleSleep,
    })
    return { wide, tele, teleOnline, teleSleep }
  }

  it('online: the wide lens tells the tele lens', () => {
    const { wide, teleOnline } = pair('mirror-online')
    wide['mirrorLensOnline'](true)
    expect(teleOnline).toHaveBeenCalledExactlyOnceWith(true)
  })

  it('sleep: the wide lens tells the tele lens', () => {
    const { wide, teleSleep } = pair('mirror-sleep')
    wide['mirrorLensSleep'](true)
    expect(teleSleep).toHaveBeenCalledExactlyOnceWith(true)
  })

  it('the tele lens never speaks for the box', () => {
    const { tele, teleOnline } = pair('mirror-quiet')
    tele['mirrorLensOnline'](false)
    tele['mirrorLensSleep'](true)
    expect(teleOnline).not.toHaveBeenCalled()
  })

  it('a committed sleep state is mirrored (commitSleepState → mirrorLensSleep)', () => {
    const mirror = vi.fn()
    const subject = lensCamera(
      {},
      {
        isBattery: true,
        sleeping: false,
        sleepStateChangedAt: 0,
        lastVideoFlowAt: 0,
        isOnAdapterPower: () => false,
        state: { battery: { sleeping: false } },
        mirrorLensSleep: mirror,
      },
    )
    expect(subject['commitSleepState'](true, 'sleep-poll')).toBe(true)
    expect(mirror).toHaveBeenCalledExactlyOnceWith(true)
  })

  it('wide announces its session to the tele lens when it logs in', () => {
    const group = 'announce'
    const wide = lensCamera(standalone(wideLens, group))
    const tele = lensCamera(standalone(teleLens, group))
    const ready = vi.fn()
    wide['attachToLensGroup']()
    tele['attachToLensGroup']()
    reolinkLensGroups.attach(group, { ...memberOf(tele), sessionReady: ready })
    wide['announceLensSession']()
    expect(ready).toHaveBeenCalledOnce()
  })
})

describe('a detection goes to the one lens that owns motion', () => {
  const motion: ReolinkSimpleEvent = { type: 'motion', channel: 0, timestamp: 1 }

  it('handed on from a lens that does not own it, never fanned out', () => {
    const group = 'route'
    const wide = lensCamera(standalone(wideLens, group))
    const tele = lensCamera(standalone(teleLens, group))
    wide['attachToLensGroup']()
    tele['attachToLensGroup']()
    const wideHandle = vi.fn()
    reolinkLensGroups.attach(group, { ...memberOf(wide), handleSimpleEvent: wideHandle })
    expect(tele['routeEventToMotionLens'](motion)).toBe(true)
    expect(wideHandle).toHaveBeenCalledExactlyOnceWith(motion)
  })

  it('the owner keeps its own event', () => {
    const wide = lensCamera(standalone(wideLens, 'route-own'))
    wide['attachToLensGroup']()
    expect(wide['routeEventToMotionLens'](motion)).toBe(false)
  })

  it('connectivity events stay with the lens that received them', () => {
    const tele = lensCamera(standalone(teleLens, 'route-state'))
    tele['attachToLensGroup']()
    expect(tele['routeEventToMotionLens']({ ...motion, type: 'sleeping' })).toBe(false)
  })
})

describe('behind a hub: only the lens that owns motion takes the hub pushes', () => {
  const hubLens = (lens: typeof wideLens) => ({
    lens,
    lensGroup: 'hg',
    integrationId: 'hub-1',
    channel: 3,
  })
  const attach = (config: Record<string, unknown>) => {
    const camera = lensCamera(config, { hubChildHandle: { id: Number(config['channel']) } })
    camera['attachToHubSession']()
    return camera
  }
  const lenses = hubLensPlan(3).lenses.map(lensConfigOf)
  const [wideCfg, teleCfg] = lenses
  if (wideCfg === undefined || teleCfg === undefined) throw new Error('hub plan has two lenses')

  it('the wide (motion) lens attaches, the tele lens does not', () => {
    attach(hubLens(wideCfg))
    expect(reolinkHubSessions.childrenOf('hub-1')).toHaveLength(1)
    attach(hubLens(teleCfg))
    expect(reolinkHubSessions.childrenOf('hub-1')).toHaveLength(1)
  })

  it('a motion owner that is the tele lens is the one attached', () => {
    const teleOwns = { ...teleCfg, functions: { ...teleCfg.functions, motion: true } }
    const wideOff = { ...wideCfg, functions: { ...wideCfg.functions, motion: false } }
    attach(hubLens(wideOff))
    expect(reolinkHubSessions.childrenOf('hub-1')).toHaveLength(0)
    attach(hubLens(teleOwns))
    expect(reolinkHubSessions.childrenOf('hub-1')).toHaveLength(1)
  })
})

describe('registration follows lens ownership', () => {
  const registerNativeCap = vi.fn()
  const withCaps = (config: Record<string, unknown>) =>
    lensCamera(config, {
      ctx: { logger, registerNativeCap, api: { deviceState: {} } },
      ptzRegistered: false,
      getProbeFlags: () => ({ hasPtz: true }),
    })
  const noFunctions = lensConfigOf({
    key: 'wide',
    channel: 0,
    variant: 'default',
    motion: false,
    intercom: false,
    presets: false,
    zoom: false,
    ptz: false,
  } satisfies LensPlan)

  it('the tele lens registers no motion and no accessories', () => {
    const tele = withCaps(standalone(teleLens, 'reg'))
    tele['registerMotionCap']()
    expect(registerNativeCap).not.toHaveBeenCalled()
    expect(tele.getAccessoryChildren()).toEqual([])
  })

  it('the wide lens, which owns motion, does register it', () => {
    const wide = withCaps(standalone(wideLens, 'reg'))
    wide['registerMotionCap']()
    expect(registerNativeCap).toHaveBeenCalledOnce()
  })

  it('a lens with no ptz, zoom or presets registers no PTZ even on a PTZ-capable camera', () => {
    const lens = withCaps(standalone(noFunctions, 'reg'))
    lens['registerPtzIfSupported']()
    expect(lens['ptzRegistered']).toBe(false)
    expect(registerNativeCap).not.toHaveBeenCalled()
  })

  it('the tele lens (zoom, ptz) passes the gate and goes on to read the probe', () => {
    const probe = vi.fn(() => ({ hasPtz: false }))
    const tele = lensCamera(standalone(teleLens, 'reg'), {
      ptzRegistered: false,
      getProbeFlags: probe,
    })
    tele['registerPtzIfSupported']()
    expect(probe).toHaveBeenCalledOnce()
  })
})
