/** One camera gets a stable MAC and its own proxy container; a missing socket is a status, not a throw. */
import { describe, expect, it } from 'vitest'
import { RecordingLogger } from '../../__tests__/fakes.js'
import { DockerSocketMissingError, type DockerTransport } from '../docker-client.js'
import {
  MACVLAN_NETWORK,
  MacvlanManager,
  macFromUuid,
  proxyContainerSpec,
  type MacvlanTarget,
} from '../macvlan-manager.js'

const NETWORK = { parent: 'eth0', subnet: '192.0.2.0/24', gateway: '192.0.2.1' }
const TARGET: MacvlanTarget = {
  deviceId: 11,
  ip: '192.0.2.50',
  mac: macFromUuid('abc'),
  hubHost: '192.0.2.9',
  onvifTarget: { listen: 8000, port: 8100 },
  rtspTarget: { listen: 554, port: 9100 },
}

describe('macvlan', () => {
  it('derives the same locally-administered MAC from the same uuid', () => {
    expect(macFromUuid('abc')).toBe(macFromUuid('abc'))
    expect(macFromUuid('abc')).not.toBe(macFromUuid('abd'))
    expect(macFromUuid('abc')).toMatch(/^02(:[0-9a-f]{2}){5}$/)
  })

  it('the container carries the fixed ip, mac and network', () => {
    const spec = JSON.stringify(proxyContainerSpec(TARGET))
    expect(spec).toContain('192.0.2.50')
    expect(spec).toContain(TARGET.mac)
    expect(spec).toContain(MACVLAN_NETWORK)
    expect(spec).toContain('TCP:192.0.2.9:8100')
    expect(spec).toContain('TCP:192.0.2.9:9100')
  })

  it('refuses a hub host that is not an IPv4 literal', () => {
    expect(() => proxyContainerSpec({ ...TARGET, hubHost: '1.2.3.4; reboot' })).toThrow()
  })

  it('creates the network once, then a container per camera', async () => {
    const calls: string[] = []
    const docker: DockerTransport = async (method, path) => {
      calls.push(`${method} ${path.split('?')[0]}`)
      if (path.startsWith('/networks/') && method === 'GET') return { status: 404, body: null }
      if (path.startsWith('/containers/create')) return { status: 201, body: { Id: 'c1' } }
      return { status: 204, body: null }
    }
    const manager = new MacvlanManager(docker, NETWORK, new RecordingLogger())
    const outcome = await manager.add(TARGET)
    await manager.add({ ...TARGET, deviceId: 12 })
    expect(outcome).toEqual({ ok: true, containerId: 'c1' })
    expect(calls.filter((c) => c === 'POST /networks/create')).toHaveLength(1)
    expect(calls).toContain('POST /containers/c1/start')
  })

  it('a missing Docker socket is a named status and a tagged log line, never a throw', async () => {
    const logger = new RecordingLogger()
    const docker: DockerTransport = async () => {
      throw new DockerSocketMissingError('/var/run/docker.sock')
    }
    const outcome = await new MacvlanManager(docker, NETWORK, logger).add(TARGET)
    expect(outcome).toMatchObject({ ok: false, status: 'docker-socket-missing' })
    expect(logger.taggedWith(11).length).toBeGreaterThan(0)
  })
})
