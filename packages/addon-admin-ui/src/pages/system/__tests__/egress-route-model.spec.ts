import type { RouteView } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  EMPTY_DRAFT,
  applyWireguardConf,
  draftOf,
  exitIpOf,
  inputOfDraft,
  parseWireguardConf,
  stateOf,
  verdictOf,
} from '../egress-route-model'

const PROXY_VIEW: RouteView = {
  id: 'r1',
  name: 'Office proxy',
  nodeId: 'hub',
  createdAt: 1,
  updatedAt: 1,
  secretsSet: { privateKey: false, password: true },
  usedBy: [],
  kind: 'proxy',
  config: {
    scheme: 'http',
    host: 'proxy.example.com',
    port: 3128,
    username: 'svc',
  },
  runtime: null,
}

describe('egress route model', () => {
  it('reads an unanswered node as unknown, never failed', () => {
    expect(stateOf(PROXY_VIEW)).toBe('unknown')
    expect(verdictOf(PROXY_VIEW)).toBe('unknown')
    expect(exitIpOf(PROXY_VIEW)).toBeNull()
  })

  it('reads a runtime as it is', () => {
    const view: RouteView = {
      ...PROXY_VIEW,
      runtime: {
        state: 'failed',
        verdict: 'leak',
        exitIp: '203.0.113.7',
        directIp: null,
        reason: null,
        since: 1,
        lastCheckedAt: 1,
        frontPort: null,
        epoch: 1,
      },
    }
    expect(stateOf(view)).toBe('failed')
    expect(verdictOf(view)).toBe('leak')
    expect(exitIpOf(view)).toBe('203.0.113.7')
  })

  it('never sends a secret the operator did not type', () => {
    const result = inputOfDraft(draftOf(PROXY_VIEW))
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.input).not.toHaveProperty('secrets')
    const typedResult = inputOfDraft({
      ...draftOf(PROXY_VIEW),
      proxyPassword: 'hunter2',
    })
    expect(typedResult.ok && typedResult.input.secrets).toEqual({
      password: 'hunter2',
    })
  })

  it('refuses a draft without a name, a node, a host or a valid port', () => {
    const ok = draftOf(PROXY_VIEW)
    expect(inputOfDraft({ ...ok, name: ' ' })).toEqual({
      ok: false,
      problem: 'name',
    })
    expect(inputOfDraft({ ...ok, nodeId: '' })).toEqual({
      ok: false,
      problem: 'node',
    })
    expect(inputOfDraft({ ...ok, proxyHost: '' })).toEqual({
      ok: false,
      problem: 'host',
    })
    expect(inputOfDraft({ ...ok, proxyPort: '70000' })).toEqual({
      ok: false,
      problem: 'port',
    })
  })

  it('parses a wg-quick config and folds it into a draft', () => {
    const conf = parseWireguardConf(
      [
        '[Interface]',
        'PrivateKey = KEY= # secret',
        'Address = 10.5.0.2/32',
        'DNS = 192.0.2.1',
        '[Peer]',
        'PublicKey = PUB=',
        'Endpoint = vpn.example.com:51820',
      ].join('\n'),
    )
    expect(conf).toMatchObject({
      address: '10.5.0.2/32',
      privateKey: 'KEY=',
      publicKey: 'PUB=',
      endpoint: 'vpn.example.com:51820',
    })
    if (conf === null) throw new Error('config did not parse')
    const draft = applyWireguardConf(
      { ...EMPTY_DRAFT, name: 'wg', nodeId: 'hub', kind: 'vpn-wireguard' },
      conf,
    )
    expect(draft.wgMtu).toBe('1420')
    expect(inputOfDraft(draft).ok).toBe(true)
    expect(parseWireguardConf('not a config')).toBeNull()
  })

  it('omits an empty WireGuard private key from secrets', () => {
    const view: RouteView = {
      ...PROXY_VIEW,
      kind: 'vpn-wireguard',
      config: {
        address: '10.5.0.2/32',
        publicKey: 'PUB=',
        endpoint: 'vpn.example.com:51820',
        dns: '192.0.2.1',
        mtu: 1420,
      },
      secretsSet: { privateKey: true, password: false },
    }
    const kept = inputOfDraft(draftOf(view))
    expect(kept.ok && 'secrets' in kept.input).toBe(false)
    const replaced = inputOfDraft({ ...draftOf(view), wgPrivateKey: 'NEW=' })
    expect(replaced.ok && replaced.input.secrets).toEqual({ privateKey: 'NEW=' })
  })

  it('gives direct and home routes no secrets and an empty config', () => {
    for (const kind of ['direct', 'home'] as const) {
      const result = inputOfDraft({
        ...EMPTY_DRAFT,
        name: 'line',
        nodeId: 'hub',
        kind,
        proxyHost: 'ignored.example.com',
        proxyPassword: 'ignored',
        wgPrivateKey: 'ignored',
      })
      expect(result.ok && result.input).toEqual({ name: 'line', nodeId: 'hub', kind, config: {} })
    }
  })

  it('round-trips the Nord target', () => {
    const view: RouteView = {
      ...PROXY_VIEW,
      kind: 'vpn-wireguard',
      config: {
        address: '10.5.0.2/32',
        publicKey: 'PUB=',
        endpoint: 'vpn.example.com:51820',
        dns: '192.0.2.1',
        mtu: 1420,
        nord: { country: 'Italy', server: 'it1.example.com' },
      },
    }
    const draft = draftOf(view)
    expect(draft.nordCountry).toBe('Italy')
    const result = inputOfDraft(draft)
    expect(result.ok && result.input.kind === 'vpn-wireguard' && result.input.config.nord).toEqual({
      country: 'Italy',
      server: 'it1.example.com',
    })
    const cleared = inputOfDraft({ ...draft, nordCountry: '', nordServer: '' })
    expect(
      cleared.ok && cleared.input.kind === 'vpn-wireguard' && cleared.input.config.nord,
    ).toBeUndefined()
  })
})
