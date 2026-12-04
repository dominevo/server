/** WS-Discovery over real UDP on loopback, an ephemeral port and no multicast. */
import { createSocket } from 'node:dgram'
import { afterEach, describe, expect, it } from 'vitest'
import { RecordingLogger } from '../../__tests__/fakes.js'
import { Discovery, type DiscoveredDevice } from '../discovery.js'

const PROBE = (types: string): string =>
  `<e:Envelope xmlns:e="http://www.w3.org/2003/05/soap-envelope" xmlns:w="http://schemas.xmlsoap.org/ws/2004/08/addressing" xmlns:d="http://schemas.xmlsoap.org/ws/2005/04/discovery" xmlns:dn="http://www.onvif.org/ver10/network/wsdl"><e:Header><w:MessageID>urn:uuid:probe-1</w:MessageID></e:Header><e:Body><d:Probe><d:Types>${types}</d:Types></d:Probe></e:Body></e:Envelope>`

const cam = (deviceId: number, port: number): DiscoveredDevice => ({
  deviceId,
  uuid: `uuid-${deviceId}`,
  xaddr: `http://192.0.2.9:${port}/onvif/device_service`,
  scopes: ['onvif://www.onvif.org/type/NetworkVideoTransmitter'],
})

const running: Discovery[] = []
afterEach(async () => {
  while (running.length > 0) await running.pop()?.stop()
})

async function boot(): Promise<Discovery> {
  const discovery = new Discovery({
    logger: new RecordingLogger(),
    port: 0,
    group: null,
    bindAddress: '127.0.0.1',
  })
  await discovery.start()
  running.push(discovery)
  return discovery
}

async function probe(port: number, types: string, wait: number): Promise<string[]> {
  const client = createSocket('udp4')
  const answers: string[] = []
  client.on('message', (msg) => answers.push(msg.toString('utf8')))
  await new Promise<void>((resolve) => client.bind(0, '127.0.0.1', () => resolve()))
  client.send(PROBE(types), port, '127.0.0.1')
  await new Promise((resolve) => setTimeout(resolve, wait))
  await new Promise<void>((resolve) => client.close(() => resolve()))
  return answers
}

describe('WS-Discovery', () => {
  it('a Probe for NetworkVideoTransmitter returns one ProbeMatch per exposed device', async () => {
    const discovery = await boot()
    discovery.add(cam(11, 8100))
    discovery.add(cam(12, 8101))
    const answers = await probe(discovery.port, 'dn:NetworkVideoTransmitter', 150)
    expect(answers).toHaveLength(2)
    expect(answers.join('')).toContain('http://192.0.2.9:8100/onvif/device_service')
    expect(answers.join('')).toContain('http://192.0.2.9:8101/onvif/device_service')
    expect(answers[0]).toContain('urn:uuid:probe-1')
  })

  it('an unexposed device is no longer matched', async () => {
    const discovery = await boot()
    discovery.add(cam(11, 8100))
    discovery.add(cam(12, 8101))
    discovery.remove('uuid-11')
    const answers = await probe(discovery.port, 'dn:NetworkVideoTransmitter', 150)
    expect(answers).toHaveLength(1)
    expect(answers[0]).toContain('8101')
  })

  it('a Probe for another type is not answered', async () => {
    const discovery = await boot()
    discovery.add(cam(11, 8100))
    expect(await probe(discovery.port, 'dn:NetworkVideoDisplay', 100)).toHaveLength(0)
  })
})
