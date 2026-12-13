import type { ReolinkBaichuanApi, ReolinkSimpleEvent } from '@apocaliss92/nodelink-js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type LensMember, reolinkLensGroups } from '../lens-group.js'
import { lensConfigOf } from '../lens-container.js'
import { hubLensPlan, type LensPlan } from '../multifocal-topology.js'
import { reolinkHubSessions } from '../reolink-hub-session.js'
import { ReolinkCamera } from '../reolink-camera.js'

const proto = ReolinkCamera.prototype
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

interface Fake {
  [key: string]: unknown
}

/** A camera shell carrying the REAL lens methods over a config map. */
function lensCamera(config: Record<string, unknown>, extra: Fake = {}): Fake {
  const subject: Fake = {
    id: 7,
    ctx: { logger },
    disabled: false,
    removed: false,
    config: { get: (k: string) => config[k] },
    lensAddress: proto['lensAddress'],
    lensGroupId: proto['lensGroupId'],
    lensOwns: proto['lensOwns'],
    isHubChild: proto['isHubChild'],
    hubIntegrationId: proto['hubIntegrationId'],
    hubSession: proto['hubSession'],
    borrowsLensSession: proto['borrowsLensSession'],
    speaksForLensGroup: proto['speaksForLensGroup'],
    connectionValue: proto['connectionValue'],
    buildLensMember: proto['buildLensMember'],
    attachToLensGroup: proto['attachToLensGroup'],
    detachFromLensGroup: proto['detachFromLensGroup'],
    announceLensSession: proto['announceLensSession'],
    mirrorLensOnline: proto['mirrorLensOnline'],
    mirrorLensSleep: proto['mirrorLensSleep'],
    routeEventToMotionLens: proto['routeEventToMotionLens'],
    lensMember: null,
    lensOwnerHandle: { getApi: async () => api },
    ...extra,
  }
  return subject
}

const api: ReolinkBaichuanApi = ReolinkBaichuanApi_proto()
function ReolinkBaichuanApi_proto(): ReolinkBaichuanApi {
  return Object.create(null)
}

const standalone = (lens: typeof wideLens) => ({ lens, lensGroup: 'g', host: '192.0.2.5' })

afterEach(() => {
  reolinkHubSessions.clear()
  vi.clearAllMocks()
})

const call = <T>(subject: Fake, name: string, ...args: unknown[]): T => {
  const fn = subject[name]
  if (typeof fn !== 'function') throw new Error(`no ${name}`)
  return fn.apply(subject, args)
}

describe('the tele lens borrows the wide lens session (ensureApi)', () => {
  const ensure = (s: Fake) => proto.ensureApi.call(s as never)

  it('hands back the session the wide lens opened, and never logs in itself', async () => {
    const group = 'borrow-ok'
    const wide = lensCamera({ ...standalone(wideLens), lensGroup: group })
    call(wide, 'attachToLensGroup')
    const tele = lensCamera({ ...standalone(teleLens), lensGroup: group })
    const got = await ensure(tele)
    expect(got).toBe(api)
    call(wide, 'detachFromLensGroup')
  })

  it('names the wait when the wide lens is switched off (never an anonymous failure)', async () => {
    const group = 'borrow-off'
    const wide = lensCamera({ ...standalone(wideLens), lensGroup: group }, { disabled: true })
    call(wide, 'attachToLensGroup')
    const tele = lensCamera({ ...standalone(teleLens), lensGroup: group })
    await expect(ensure(tele)).rejects.toMatchObject({ reason: 'wide-switched-off' })
    call(wide, 'detachFromLensGroup')
  })

  it('names the wait when the wide lens has not opened a session yet', async () => {
    const tele = lensCamera({ ...standalone(teleLens), lensGroup: 'borrow-none' })
    await expect(ensure(tele)).rejects.toMatchObject({ reason: 'wide-starting' })
  })

  it('behind a hub nothing is borrowed from a sibling lens', () => {
    const tele = lensCamera({
      ...standalone(teleLens),
      integrationId: 'hub',
      channel: 3,
    })
    expect(call(tele, 'borrowsLensSession')).toBe(false)
  })
})

describe('a lens reads the connection from its container', () => {
  it('waits, by name, when the container has not published', () => {
    const wide = lensCamera({ ...standalone(wideLens), lensGroup: 'conn-none', password: '' })
    expect(() => call(wide, 'connectionValue', 'password')).toThrowError(
      /waiting for its container/,
    )
  })

  it('reads the live published value, never the stored copy', () => {
    reolinkLensGroups.publishConnection('conn-ok', () => ({
      host: '192.0.2.77',
      port: 9000,
      username: 'admin',
      password: 'from-container',
      transport: 'tcp',
    }))
    const wide = lensCamera({ ...standalone(wideLens), lensGroup: 'conn-ok', password: '' })
    expect(call(wide, 'connectionValue', 'password')).toBe('from-container')
  })
})

describe('the speaking lens mirrors the box state', () => {
  function pair(group: string) {
    const wide = lensCamera({ ...standalone(wideLens), lensGroup: group })
    const tele = lensCamera({ ...standalone(teleLens), lensGroup: group })
    const teleOnline = vi.fn()
    const teleSleep = vi.fn()
    call(wide, 'attachToLensGroup')
    call(tele, 'attachToLensGroup')
    // observe what the tele lens receives
    const teleMember = tele['lensMember'] as LensMember
    reolinkLensGroups.detach(group, teleMember)
    reolinkLensGroups.attach(group, {
      ...teleMember,
      markOnline: teleOnline,
      applyHubSleepState: teleSleep,
    })
    return { wide, tele, teleOnline, teleSleep }
  }

  it('online: the wide lens tells the tele lens', () => {
    const { wide, teleOnline } = pair('mirror-online')
    call(wide, 'mirrorLensOnline', true)
    expect(teleOnline).toHaveBeenCalledExactlyOnceWith(true)
  })

  it('sleep: the wide lens tells the tele lens', () => {
    const { wide, teleSleep } = pair('mirror-sleep')
    call(wide, 'mirrorLensSleep', true)
    expect(teleSleep).toHaveBeenCalledExactlyOnceWith(true)
  })

  it('the tele lens never speaks for the box', () => {
    const { tele, teleOnline } = pair('mirror-quiet')
    call(tele, 'mirrorLensOnline', false)
    call(tele, 'mirrorLensSleep', true)
    expect(teleOnline).not.toHaveBeenCalled()
  })

  it('a committed sleep state is mirrored (commitSleepState → mirrorLensSleep)', () => {
    const mirror = vi.fn()
    const subject: Fake = {
      id: 7,
      isBattery: true,
      sleeping: false,
      sleepStateChangedAt: 0,
      lastVideoFlowAt: 0,
      isOnAdapterPower: () => false,
      ctx: { logger },
      state: { battery: { sleeping: false } },
      mirrorLensSleep: mirror,
    }
    const committed = proto['commitSleepState'].call(subject as never, true, 'sleep-poll')
    expect(committed).toBe(true)
    expect(mirror).toHaveBeenCalledExactlyOnceWith(true)
  })

  it('wide announces its session to the tele lens when it logs in', () => {
    const group = 'announce'
    const wide = lensCamera({ ...standalone(wideLens), lensGroup: group })
    const tele = lensCamera({ ...standalone(teleLens), lensGroup: group })
    const ready = vi.fn()
    call(wide, 'attachToLensGroup')
    call(tele, 'attachToLensGroup')
    const teleMember = tele['lensMember'] as LensMember
    reolinkLensGroups.attach(group, { ...teleMember, sessionReady: ready })
    call(wide, 'announceLensSession')
    expect(ready).toHaveBeenCalledOnce()
  })
})

describe('a detection goes to the one lens that owns motion', () => {
  const motion: ReolinkSimpleEvent = { type: 'motion', channel: 0, timestamp: 1 }

  it('handed on from a lens that does not own it, never fanned out', () => {
    const group = 'route'
    const wide = lensCamera({ ...standalone(wideLens), lensGroup: group })
    const tele = lensCamera({ ...standalone(teleLens), lensGroup: group })
    call(wide, 'attachToLensGroup')
    call(tele, 'attachToLensGroup')
    const wideHandle = vi.fn()
    reolinkLensGroups.attach(group, {
      ...(wide['lensMember'] as LensMember),
      handleSimpleEvent: wideHandle,
    })
    expect(call(tele, 'routeEventToMotionLens', motion)).toBe(true)
    expect(wideHandle).toHaveBeenCalledExactlyOnceWith(motion)
  })

  it('the owner keeps its own event', () => {
    const group = 'route-own'
    const wide = lensCamera({ ...standalone(wideLens), lensGroup: group })
    call(wide, 'attachToLensGroup')
    expect(call(wide, 'routeEventToMotionLens', motion)).toBe(false)
  })

  it('connectivity events stay with the lens that received them', () => {
    const group = 'route-state'
    const tele = lensCamera({ ...standalone(teleLens), lensGroup: group })
    call(tele, 'attachToLensGroup')
    expect(call(tele, 'routeEventToMotionLens', { ...motion, type: 'sleeping' })).toBe(false)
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
    const s = lensCamera(config, { hubChildHandle: { id: Number(config['channel']) } })
    proto['attachToHubSession'].call(s as never)
    return s
  }
  const lenses = hubLensPlan(3).lenses.map(lensConfigOf)

  it('the wide (motion) lens attaches, the tele lens does not', () => {
    attach(hubLens(lenses[0]!))
    expect(reolinkHubSessions.childrenOf('hub-1')).toHaveLength(1)
    attach(hubLens(lenses[1]!))
    expect(reolinkHubSessions.childrenOf('hub-1')).toHaveLength(1)
  })

  it('a motion owner that is the tele lens is the one attached', () => {
    const teleOwns = { ...lenses[1]!, functions: { ...lenses[1]!.functions, motion: true } }
    const wideOff = { ...lenses[0]!, functions: { ...lenses[0]!.functions, motion: false } }
    attach(hubLens(wideOff))
    expect(reolinkHubSessions.childrenOf('hub-1')).toHaveLength(0)
    attach(hubLens(teleOwns))
    expect(reolinkHubSessions.childrenOf('hub-1')).toHaveLength(1)
  })
})

describe('registration follows lens ownership', () => {
  const register = vi.fn()
  const shell = (lens: typeof wideLens) =>
    lensCamera(
      { lens, lensGroup: 'reg', host: 'h' },
      { ctx: { logger, registerNativeCap: register, api: {} }, ptzRegistered: false },
    )

  it('the tele lens registers no motion and no accessories', () => {
    const tele = shell(teleLens)
    proto['registerMotionCap'].call(tele as never)
    expect(register).not.toHaveBeenCalled()
    expect(proto.getAccessoryChildren.call(tele as never)).toEqual([])
  })

  it('a lens with no motion, intercom, ptz, zoom or presets registers no PTZ', () => {
    const none = lensConfigOf({
      key: 'wide',
      channel: 0,
      variant: 'default',
      motion: true,
      intercom: false,
      presets: false,
      zoom: false,
      ptz: false,
    })
    const s = shell(none)
    proto['registerPtzIfSupported'].call(s as never)
    expect(s['ptzRegistered']).toBe(false)
  })
})
