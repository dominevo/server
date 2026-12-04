/** The ONVIF SOAP surface over real HTTP on an ephemeral port. */
import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { RecordingLogger } from '../../__tests__/fakes.js'
import { startOnvifServer } from '../server.js'
import type {
  OnvifCapabilities,
  OnvifDeps,
  OnvifServerHandle,
  OnvifServiceConfig,
} from '../types.js'

const USER = 'nvr'
const PASS = 'secret-pass'
const CAPS: OnvifCapabilities = {
  hasPtz: true,
  hasBackchannel: true,
  hasAudio: true,
  hasMotion: true,
  hasObjectDetection: true,
}

function configOf(capabilities: OnvifCapabilities): OnvifServiceConfig {
  return {
    deviceId: 11,
    deviceName: 'Garage',
    uuid: 'u-1',
    serial: 'SER1',
    mac: '02:00:00:00:00:01',
    manufacturer: 'Dominevo',
    model: 'Camera',
    firmwareVersion: '1.0',
    advertiseHost: '127.0.0.1',
    port: 0,
    bindHost: '127.0.0.1',
    username: USER,
    password: PASS,
    streams: [
      {
        name: 'profile_0',
        rtspUrl: 'rtsp://192.0.2.9:9100/profile_0',
        width: 1920,
        height: 1080,
        videoCodec: 'H264',
        fps: 25,
      },
    ],
    capabilities,
  }
}

const moves: string[] = []
const logger = new RecordingLogger()
const deps = (hasPtz: boolean): OnvifDeps => ({
  getSnapshot: async () => Buffer.from('jpeg'),
  ptz: hasPtz
    ? {
        continuousMove: async (m) => void moves.push(`${m.pan},${m.tilt},${m.zoom}`),
        stop: async () => void moves.push('stop'),
      }
    : null,
  logger,
})

const open: OnvifServerHandle[] = []
async function boot(capabilities: OnvifCapabilities = CAPS): Promise<OnvifServerHandle> {
  const handle = await startOnvifServer(configOf(capabilities), deps(capabilities.hasPtz))
  open.push(handle)
  return handle
}
afterEach(async () => {
  while (open.length > 0) await open.pop()?.close()
})

function wsse(password: string): string {
  const nonce = Buffer.from('0123456789abcdef')
  const created = new Date().toISOString()
  const digest = createHash('sha1').update(nonce).update(created).update(password).digest('base64')
  return `<s:Header><Security xmlns="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd"><UsernameToken><Username>${USER}</Username><Password>${digest}</Password><Nonce>${nonce.toString('base64')}</Nonce><Created xmlns="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd">${created}</Created></UsernameToken></Security></s:Header>`
}

async function call(
  handle: OnvifServerHandle,
  path: string,
  op: string,
  inner = '',
  header = '',
  headers: Record<string, string> = {},
): Promise<{ status: number; text: string }> {
  const xml = `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope">${header}<s:Body><${op}>${inner}</${op}></s:Body></s:Envelope>`
  const res = await fetch(`http://127.0.0.1:${handle.port}/onvif/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/soap+xml', ...headers },
    body: xml,
  })
  return { status: res.status, text: await res.text() }
}

describe('onvif server', () => {
  it('GetCapabilities advertises PTZ only when the camera has it', async () => {
    const withPtz = await boot(CAPS)
    const without = await boot({ ...CAPS, hasPtz: false })
    expect((await call(withPtz, 'device_service', 'GetCapabilities')).text).toContain('ptz_service')
    expect((await call(without, 'device_service', 'GetCapabilities')).text).not.toContain(
      'ptz_service',
    )
    expect((await call(without, 'device_service', 'GetServices')).text).not.toContain('ptz_service')
  })

  it('GetStreamUri returns the RTSP front URI', async () => {
    const handle = await boot()
    const res = await call(
      handle,
      'media_service',
      'GetStreamUri',
      '<ProfileToken>profile_0</ProfileToken>',
      wsse(PASS),
    )
    expect(res.status).toBe(200)
    expect(res.text).toContain('rtsp://192.0.2.9:9100/profile_0')
  })

  it('a bad WS-Security digest is a NotAuthorized fault and nothing is served', async () => {
    const handle = await boot()
    const res = await call(handle, 'media_service', 'GetProfiles', '', wsse('wrong'))
    expect(res.status).toBe(401)
    expect(res.text).toContain('ter:NotAuthorized')
    expect(res.text).not.toContain('profile_0')
  })

  it('no credentials is an HTTP 401 challenge; Basic with the password is served', async () => {
    const handle = await boot()
    expect((await call(handle, 'media_service', 'GetProfiles')).status).toBe(401)
    const basic = `Basic ${Buffer.from(`${USER}:${PASS}`).toString('base64')}`
    const ok = await call(handle, 'media_service', 'GetProfiles', '', '', { Authorization: basic })
    expect(ok.status).toBe(200)
    expect(ok.text).toContain('profile_0')
  })

  it('PTZ and backchannel configuration follow the camera capabilities', async () => {
    const bare = await boot({ ...CAPS, hasPtz: false, hasBackchannel: false })
    const profiles = (await call(bare, 'media_service', 'GetProfiles', '', wsse(PASS))).text
    expect(profiles).not.toContain('PTZConfiguration')
    expect(profiles).not.toContain('AudioOutputConfiguration')
    const full = await boot()
    const fullProfiles = (await call(full, 'media_service', 'GetProfiles', '', wsse(PASS))).text
    expect(fullProfiles).toContain('PTZConfiguration')
    expect(fullProfiles).toContain('AudioOutputConfiguration')
  })

  it('ContinuousMove and Stop reach the ptz actions', async () => {
    const handle = await boot()
    moves.length = 0
    await call(
      handle,
      'ptz_service',
      'ContinuousMove',
      '<Velocity><PanTilt x="0.5" y="-0.25"/><Zoom x="0"/></Velocity>',
      wsse(PASS),
    )
    await call(handle, 'ptz_service', 'Stop', '', wsse(PASS))
    expect(moves).toEqual(['0.5,-0.25,0', 'stop'])
  })

  it('PullMessages yields a motion topic after emit', async () => {
    const handle = await boot()
    await call(handle, 'event_service', 'CreatePullPointSubscription', '', wsse(PASS))
    handle.emit({ kind: 'motion', at: new Date(), active: true })
    const pulled = await call(handle, 'event_service', 'PullMessages', '', wsse(PASS))
    expect(pulled.text).toContain('tns1:VideoSource/MotionAlarm')
    expect(pulled.text).toContain('Value="true"')
    const again = await call(handle, 'event_service', 'PullMessages', '', wsse(PASS))
    expect(again.text).not.toContain('MotionAlarm')
  })

  it('the snapshot needs credentials', async () => {
    const handle = await boot()
    expect((await fetch(`http://127.0.0.1:${handle.port}/snapshot.jpg`)).status).toBe(401)
    const basic = `Basic ${Buffer.from(`${USER}:${PASS}`).toString('base64')}`
    const res = await fetch(`http://127.0.0.1:${handle.port}/snapshot.jpg`, {
      headers: { Authorization: basic },
    })
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('jpeg')
  })
})
