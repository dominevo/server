/** The proxy joins the hub's own macvlan network, is probed, and every failure is a named status. */
import { describe, expect, it } from 'vitest'
import { RecordingLogger } from '../../__tests__/fakes.js'
import {
  DockerSocketMissingError,
  type DockerReply,
  type DockerTransport,
} from '../docker-client.js'
import {
  MacvlanManager,
  PROXY_IMAGE_TAG,
  proxyContainerSpec,
  type MacvlanTarget,
} from '../macvlan-manager.js'

const TARGET: MacvlanTarget = {
  instanceId: 'onvif-a',
  deviceId: 11,
  network: 'br0',
  ip: '192.0.2.50',
  mac: '02:00:00:00:00:01',
  hubHost: '192.0.2.9',
  onvifTarget: { listen: 8000, port: 8100 },
  rtspTarget: { listen: 554, port: 9100 },
}

interface FakeDockerOptions {
  readonly hubNetworks?: Record<string, string>
  readonly drivers?: Record<string, string>
  readonly imagePresent?: boolean
  readonly pullStatus?: number
  readonly pullBody?: unknown
  readonly orphans?: readonly { Id: string; Labels: Record<string, string> }[]
}

function fakeDocker(calls: string[], options: FakeDockerOptions = {}): DockerTransport {
  const networks = options.hubNetworks ?? { br0: '192.0.2.9' }
  const drivers = options.drivers ?? { br0: 'macvlan', bridge: 'bridge' }
  return async (method, path): Promise<DockerReply> => {
    calls.push(`${method} ${path.split('?')[0]}`)
    if (path.startsWith('/containers/self-ref/json')) {
      return {
        status: 200,
        body: {
          NetworkSettings: {
            Networks: Object.fromEntries(
              Object.entries(networks).map(([n, ip]) => [n, { IPAddress: ip }]),
            ),
          },
        },
      }
    }
    if (path.startsWith('/networks/')) {
      const name = decodeURIComponent(path.slice('/networks/'.length))
      return drivers[name] === undefined
        ? { status: 404, body: null }
        : { status: 200, body: { Driver: drivers[name] } }
    }
    if (method === 'GET' && path.startsWith('/images/')) {
      return { status: options.imagePresent === false ? 404 : 200, body: null }
    }
    if (path.startsWith('/images/create'))
      return { status: options.pullStatus ?? 200, body: options.pullBody ?? null }
    if (path.startsWith('/containers/create')) return { status: 201, body: { Id: 'c1' } }
    if (method === 'GET' && path.startsWith('/containers/json'))
      return { status: 200, body: options.orphans ?? [] }
    return { status: 204, body: null }
  }
}

const reachableAll = async (): Promise<boolean> => true

function managerOf(
  docker: DockerTransport,
  probe = reachableAll,
  logger = new RecordingLogger(),
): MacvlanManager {
  return new MacvlanManager(docker, logger, {
    selfRefs: () => ['self-ref'],
    probe,
    probeBudgetMs: 300,
  })
}

describe('macvlan', () => {
  it('the container carries the fixed ip, mac, network and the pinned image', () => {
    const spec = JSON.stringify(proxyContainerSpec(TARGET))
    expect(spec).toContain('192.0.2.50')
    expect(spec).toContain(TARGET.mac)
    expect(spec).toContain('"NetworkMode":"br0"')
    expect(spec).toContain(`alpine/socat:${PROXY_IMAGE_TAG}`)
    expect(PROXY_IMAGE_TAG).not.toBe('latest')
    expect(spec).toContain('TCP:192.0.2.9:8100')
  })

  it('refuses a hub host that is not an IPv4 literal', () => {
    expect(() => proxyContainerSpec({ ...TARGET, hubHost: '1.2.3.4; reboot' })).toThrow()
  })

  it('resolves the macvlan network the hub is on and the hub address there', async () => {
    const found = await managerOf(
      fakeDocker([], { hubNetworks: { bridge: '172.17.0.2', br0: '192.0.2.9' } }),
    ).resolveNetwork(undefined)
    expect(found).toEqual({ ok: true, network: 'br0', hubIp: '192.0.2.9' })
  })

  it('a hub that is on no macvlan network is a named status', async () => {
    const calls: string[] = []
    const found = await managerOf(
      fakeDocker(calls, { hubNetworks: { bridge: '172.17.0.2' } }),
    ).resolveNetwork(undefined)
    expect(found).toMatchObject({ ok: false, status: 'hub-not-on-macvlan' })
    expect(calls.some((c) => c.startsWith('POST /containers/create'))).toBe(false)
  })

  it('an operator-picked network the hub is not on is refused', async () => {
    const found = await managerOf(fakeDocker([])).resolveNetwork('other')
    expect(found).toMatchObject({ ok: false, status: 'hub-not-on-macvlan' })
  })

  it('pulls the pinned image when absent, then creates, starts and probes the proxy', async () => {
    const calls: string[] = []
    const outcome = await managerOf(fakeDocker(calls, { imagePresent: false })).add(TARGET)
    expect(outcome).toEqual({ ok: true, containerId: 'c1' })
    const pull = calls.indexOf('POST /images/create')
    expect(pull).toBeGreaterThanOrEqual(0)
    expect(pull).toBeLessThan(calls.indexOf('POST /containers/create'))
    expect(calls).toContain('POST /containers/c1/start')
  })

  it('a failed pull is a named status and creates no container', async () => {
    const calls: string[] = []
    const outcome = await managerOf(
      fakeDocker(calls, { imagePresent: false, pullStatus: 500 }),
    ).add(TARGET)
    expect(outcome).toMatchObject({ ok: false, status: 'proxy-image-pull-failed' })
    expect(calls.some((c) => c.startsWith('POST /containers/create'))).toBe(false)
  })

  it('a pull that answers 200 but streams an error line is a failed pull', async () => {
    const calls: string[] = []
    const outcome = await managerOf(
      fakeDocker(calls, {
        imagePresent: false,
        pullBody: [
          { status: 'Pulling from alpine/socat' },
          { error: 'manifest unknown', errorDetail: { message: 'manifest unknown' } },
        ],
      }),
    ).add(TARGET)
    expect(outcome).toMatchObject({ ok: false, status: 'proxy-image-pull-failed' })
    expect(calls.some((c) => c.startsWith('POST /containers/create'))).toBe(false)
  })

  it('a proxy that does not answer from the hub is proxy-unreachable with the reason', async () => {
    const outcome = await managerOf(fakeDocker([]), async () => false).add(TARGET)
    expect(outcome).toMatchObject({ ok: false, status: 'proxy-unreachable' })
    expect(outcome.ok ? '' : outcome.detail).toContain('192.0.2.50')
  })

  it('a missing Docker socket is a named status and a tagged log line, never a throw', async () => {
    const logger = new RecordingLogger()
    const docker: DockerTransport = async () => {
      throw new DockerSocketMissingError('/var/run/docker.sock')
    }
    const outcome = await managerOf(docker, reachableAll, logger).add(TARGET)
    expect(outcome).toMatchObject({ ok: false, status: 'docker-socket-missing' })
    expect(logger.taggedWith(11).length).toBeGreaterThan(0)
  })

  it('sweeps proxy containers no endpoint claims and keeps the claimed one', async () => {
    const calls: string[] = []
    const orphans = [
      {
        Id: 'x1',
        Labels: {
          'dominevo.export-onvif.instance': 'onvif-a',
          'dominevo.export-onvif.device': '11',
        },
      },
      {
        Id: 'x2',
        Labels: {
          'dominevo.export-onvif.instance': 'onvif-gone',
          'dominevo.export-onvif.device': '12',
        },
      },
    ]
    const removed = await managerOf(fakeDocker(calls, { orphans })).sweep(new Set(['onvif-a:11']))
    expect(removed).toBe(1)
    expect(calls.filter((c) => c.startsWith('DELETE'))).toEqual([
      'DELETE /containers/dominevo-onvif-onvif-gone-12',
    ])
  })
})
