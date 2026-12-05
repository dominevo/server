/** The ONVIF SOAP surface over real HTTP on an ephemeral port. */
import { createHash, randomBytes } from 'node:crypto'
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
        relativeMove: async (m) => void moves.push(`rel:${m.pan},${m.tilt},${m.zoom}`),
        goHome: async () => void moves.push('home'),
        presets: async () => [{ token: '1', name: 'Door' }],
        gotoPreset: async (token) => void moves.push(`goto:${token}`),
        savePreset: async (token, name) => {
          moves.push(`save:${token}:${name}`)
          return token
        },
        removePreset: async (token) => void moves.push(`remove:${token}`),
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
  const nonce = randomBytes(16)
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

  it('an empty POST is answered with the Digest challenge, not a 400', async () => {
    const handle = await boot()
    const res = await fetch(`http://127.0.0.1:${handle.port}/onvif/device_service`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/soap+xml' },
      body: '',
    })
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toContain('Digest')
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

  it('RelativeMove, GotoHome and the preset operations reach the ptz actions', async () => {
    const handle = await boot()
    moves.length = 0
    await call(
      handle,
      'ptz_service',
      'RelativeMove',
      '<Translation><PanTilt x="0.1" y="0.2"/><Zoom x="0"/></Translation>',
      wsse(PASS),
    )
    await call(handle, 'ptz_service', 'GotoHomePosition', '', wsse(PASS))
    const presets = await call(handle, 'ptz_service', 'GetPresets', '', wsse(PASS))
    expect(presets.text).toContain('token="1"')
    expect(presets.text).toContain('Door')
    await call(handle, 'ptz_service', 'GotoPreset', '<PresetToken>1</PresetToken>', wsse(PASS))
    const saved = await call(
      handle,
      'ptz_service',
      'SetPreset',
      '<PresetName>Gate</PresetName>',
      wsse(PASS),
    )
    expect(saved.text).toContain('<tptz:PresetToken>2</tptz:PresetToken>')
    await call(handle, 'ptz_service', 'RemovePreset', '<PresetToken>1</PresetToken>', wsse(PASS))
    expect(moves).toEqual(['rel:0.1,0.2,0', 'home', 'goto:1', 'save:2:Gate', 'remove:1'])
  })

  it('AbsoluteMove is refused: the ptz capability has no absolute move', async () => {
    const handle = await boot()
    const res = await call(handle, 'ptz_service', 'AbsoluteMove', '', wsse(PASS))
    expect(res.text).toContain('ActionNotSupported')
  })

  it('a motion event also lands on the rule-engine topic, and a sound event on DetectedSound', async () => {
    const handle = await boot()
    await call(handle, 'event_service', 'CreatePullPointSubscription', '', wsse(PASS))
    handle.emit({ kind: 'motion', at: new Date(), active: true })
    handle.emit({ kind: 'sound', at: new Date(), active: true })
    const pulled = await call(handle, 'event_service', 'PullMessages', '', wsse(PASS))
    expect(pulled.text).toContain('tns1:RuleEngine/CellMotionDetector/Motion')
    expect(pulled.text).toContain('tns1:AudioAnalytics/Audio/DetectedSound')
    expect(pulled.text).toContain('Name="IsSound" Value="true"')
    const props = await call(handle, 'event_service', 'GetEventProperties', '', wsse(PASS))
    expect(props.text).toContain('DetectedSound')
    const quiet = await boot({ ...CAPS, hasAudio: false })
    const quietProps = await call(quiet, 'event_service', 'GetEventProperties', '', wsse(PASS))
    expect(quietProps.text).not.toContain('DetectedSound')
  })
})
