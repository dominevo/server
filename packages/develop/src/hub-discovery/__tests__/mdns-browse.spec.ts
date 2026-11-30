/** mDNS browse parsing and socket handling (D838), shared by the CLI and the agent backend. */
import { describe, expect, it } from 'vitest'
import {
  browseHubsMdns,
  hubsFromResponses,
  type MdnsResponse,
  type MdnsSocket,
} from '../mdns-browse.js'

describe('mDNS browse', () => {
  const instance = 'dominevo-hub._dominevo._tcp.local'
  const response = (txt: string[], from = '192.0.2.10'): MdnsResponse => ({
    from,
    records: [
      { kind: 'ptr', name: '_dominevo._tcp.local', target: instance },
      { kind: 'srv', name: instance, port: 4443, target: 'dominevo-hub.local' },
      { kind: 'txt', name: instance, entries: txt },
      { kind: 'a', name: 'dominevo-hub.local', address: '192.0.2.10' },
    ],
  })

  it('prefers the advertised url, and falls back to the A record and port', () => {
    const withUrl = hubsFromResponses([
      response(['nodeId=hub', 'role=hub', 'url=https://dominevo.lan:4443', 'version=1.2.3']),
    ])
    expect(withUrl).toEqual([{ url: 'https://dominevo.lan:4443', nodeId: 'hub', version: '1.2.3' }])
    const without = hubsFromResponses([response(['role=hub'])])
    expect(without[0]?.url).toBe('https://192.0.2.10:4443')
  })

  it('reads the hub id a hub announces, and ignores one that is not a hub id (#494)', () => {
    const [announced] = hubsFromResponses([
      response(['nodeId=hub', 'role=hub', 'hubId=hub-0123456789abcdef']),
    ])
    expect(announced?.hubId).toBe('hub-0123456789abcdef')
    const [forged] = hubsFromResponses([response(['nodeId=hub', 'role=hub', 'hubId=hub'])])
    expect(forged).not.toHaveProperty('hubId')
  })

  it('reads the LAN http twin and the public endpoints, and skips what is not a URL', () => {
    const [h] = hubsFromResponses([
      response([
        'role=hub',
        'url=https://192.0.2.10:4443',
        'httpUrl=http://192.0.2.10:4480',
        'publicUrl=https://hub.example-tunnel.test',
        'publicUrls=https://alt.example.test,https://hub.example-tunnel.test,not a url',
      ]),
    ])
    expect(h?.httpUrl).toBe('http://192.0.2.10:4480')
    expect(h?.publicUrls).toEqual(['https://hub.example-tunnel.test', 'https://alt.example.test'])
    const [bare] = hubsFromResponses([response(['role=hub', 'httpUrl=https://x.test'])])
    expect(bare).not.toHaveProperty('httpUrl')
    expect(bare).not.toHaveProperty('publicUrls')
  })

  it('lists only hubs: a service whose role is not hub is skipped', () => {
    expect(hubsFromResponses([response(['role=agent'])])).toEqual([])
  })

  it('collects responses from a socket, re-asks, destroys it, and survives a socket error', async () => {
    const asked: string[] = []
    let destroyed = false
    const problems: string[] = []
    const socket: MdnsSocket = {
      onResponse: (listener) => {
        setTimeout(() => listener(response(['role=hub', 'nodeId=hub'])), 5)
      },
      onError: (listener) => {
        setTimeout(() => listener(new Error('addMembership failed')), 1)
      },
      query: (name) => void asked.push(name),
      destroy: () => {
        destroyed = true
      },
    }
    const hubs = await browseHubsMdns({
      timeoutMs: 40,
      requeryMs: 10,
      createSocket: () => socket,
      onProblem: (m) => void problems.push(m),
    })
    expect(hubs).toHaveLength(1)
    expect(asked[0]).toBe('_dominevo._tcp.local')
    expect(asked.length).toBeGreaterThan(1)
    expect(destroyed).toBe(true)
    expect(problems).toEqual(['addMembership failed'])
  })

  it('reports a socket that cannot be created and returns no hubs', async () => {
    const problems: string[] = []
    const hubs = await browseHubsMdns({
      timeoutMs: 5,
      createSocket: () => {
        throw new Error('EPERM')
      },
      onProblem: (m) => void problems.push(m),
    })
    expect(hubs).toEqual([])
    expect(problems).toEqual(['EPERM'])
  })
})
