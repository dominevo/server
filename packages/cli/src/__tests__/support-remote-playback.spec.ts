import { webrtcConnectCauseSchema, type WebrtcConnectCause } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { AddressBookSchema } from '../mcp/network-addresses.js'
import {
  diagnoseRemotePlayback,
  remotePlaybackResult,
  type RemotePlaybackInputs,
} from '../mcp/support-remote-playback.js'
import { fakeHub, noSessionContext } from './ops-fake-hub.js'

const row = (over: Record<string, unknown>): Record<string, unknown> => ({
  label: 'LAN',
  baseUrl: 'https://192.168.1.9:4443',
  kind: 'lan-ipv4',
  interfaceKind: 'ethernet',
  plausible: true,
  detected: true,
  custom: false,
  flags: [],
  inUse: [],
  eligible: ['appConnections'],
  ...over,
})
const book = (rows: readonly Record<string, unknown>[], publicEndpoint: string | null) =>
  AddressBookSchema.parse({
    rows,
    roles: {
      appConnections: { flagged: [], resolved: [], source: 'auto' },
      notificationTaps: { flagged: null, resolved: null, source: 'none' },
      internal: { flagged: null, resolved: null, source: 'auto' },
      publicEndpoint: { flagged: null, resolved: publicEndpoint, source: 'auto' },
    },
    appLinkHub: null,
  })

const lanBook = book([row({})], null)
const bridgeBook = book(
  [row({ baseUrl: 'https://172.17.0.2:4443', interfaceKind: 'docker' })],
  null,
)

const failure = (cause: WebrtcConnectCause, position: 'lan' | 'remote' | 'unknown', deviceId = 7) =>
  ({ cause, position, deviceId, at: 1000 }) as const

function inputs(
  failures: RemotePlaybackInputs['failures'],
  turnUrls: readonly string[] | 'unreadable',
  addresses = lanBook,
): RemotePlaybackInputs {
  return {
    failures,
    turn:
      turnUrls === 'unreadable'
        ? { ok: false, reason: 'turnProvider.getTurnServers: boom' }
        : { ok: true, value: turnUrls.map((urls) => ({ urls })) },
    addresses: { ok: true, value: addresses },
  }
}

const remedyIds = (r: ReturnType<typeof remotePlaybackResult>): string[] =>
  r.causes.flatMap((c) => c.remedies.map((m) => m.id))

describe('support_diagnose_remote_playback verdicts', () => {
  it('remote-no-turn without a TURN provider: remote, missing TURN, remedies TURN then Tailscale', () => {
    const r = remotePlaybackResult(
      inputs({ ok: true, value: [failure('remote-no-turn', 'remote')] }, [
        'stun:stun.example.test',
      ]),
    )
    expect(r.scope).toBe('remote')
    expect(r.verdict).toMatch(/no TURN relay/)
    expect(r.setup.turnConfigured).toBe(false)
    expect(remedyIds(r)).toEqual(['turn', 'tailscale'])
    expect(r.causes[0]?.remedies[0]?.steps.join(' ')).toMatch(/configure_secret_request/)
  })

  it('remote-no-turn with TURN already configured: asks to test it instead of adding one', () => {
    const r = remotePlaybackResult(
      inputs({ ok: true, value: [failure('remote-no-turn', 'remote')] }, ['turn:203.0.113.1:3478']),
    )
    expect(r.setup.turnConfigured).toBe(true)
    expect(r.causes[0]?.remedies[0]?.title).toMatch(/Check the TURN provider/)
  })

  it('lan-udp-blocked: LAN scope, firewall remedy, no TURN remedy', () => {
    const r = remotePlaybackResult(
      inputs({ ok: true, value: [failure('lan-udp-blocked', 'lan')] }, []),
    )
    expect(r.scope).toBe('lan')
    expect(remedyIds(r)).toEqual(['firewall', 'diagnostics'])
    expect(r.causes[0]?.remedies[0]?.steps.join(' ')).toMatch(/does not help/)
  })

  it('udp-blocked on a bridge-only hub puts host networking first', () => {
    const r = remotePlaybackResult(
      inputs({ ok: true, value: [failure('udp-blocked', 'unknown')] }, [], bridgeBook),
    )
    expect(r.setup.bridgeOnly).toBe(true)
    expect(remedyIds(r)).toEqual(['host-network', 'turn', 'tailscale', 'firewall', 'diagnostics'])
  })

  it('no-client-candidates blames the viewer, not the hub', () => {
    const r = remotePlaybackResult(
      inputs({ ok: true, value: [failure('no-client-candidates', 'unknown')] }, []),
    )
    expect(remedyIds(r)).toEqual(['client', 'diagnostics'])
    expect(r.causes[0]?.meaning).toMatch(/hub is not the problem/)
  })

  it('return-path-blocked, dtls-handshake-failed and unknown each answer', () => {
    const r = remotePlaybackResult(
      inputs(
        {
          ok: true,
          value: [
            failure('return-path-blocked', 'remote', 1),
            failure('dtls-handshake-failed', 'unknown', 2),
            failure('unknown', 'unknown', 3),
          ],
        },
        [],
      ),
    )
    expect(r.causes.map((c) => c.cause).toSorted()).toEqual(
      ['dtls-handshake-failed', 'return-path-blocked', 'unknown'].toSorted(),
    )
    expect(r.causes.every((c) => c.remedies.length > 0 && c.meaning !== '')).toBe(true)
  })

  it('every cause of the closed list has a verdict and a remedy', () => {
    for (const cause of webrtcConnectCauseSchema.options) {
      const r = remotePlaybackResult(inputs({ ok: true, value: [failure(cause, 'unknown')] }, []))
      expect(r.causes[0]?.cause).toBe(cause)
      expect(r.causes[0]?.remedies.length).toBeGreaterThan(0)
    }
  })

  it('lan and remote failures together are mixed; counts and cameras are grouped', () => {
    const r = remotePlaybackResult(
      inputs(
        {
          ok: true,
          value: [
            failure('remote-no-turn', 'remote', 4),
            failure('remote-no-turn', 'remote', 2),
            failure('lan-udp-blocked', 'lan', 9),
          ],
        },
        [],
      ),
    )
    expect(r.scope).toBe('mixed')
    expect(r.causes[0]).toMatchObject({ cause: 'remote-no-turn', sessions: 2, cameras: [2, 4] })
  })

  it('no failures says so and how to re-check; an unreadable failures list is not "none"', () => {
    const none = remotePlaybackResult(inputs({ ok: true, value: [] }, []))
    expect(none.scope).toBe('no-failures')
    expect(none.recheck).toMatch(/support_diagnose_remote_playback/)
    const unread = remotePlaybackResult(
      inputs({ ok: false, reason: 'no such method' }, 'unreadable'),
    )
    expect(unread.scope).toBe('unknown')
    expect(unread.verdict).toMatch(/could not report/)
    expect(unread.setup.failuresRead).toBe('no such method')
    expect(unread.setup.turnConfigured).toBe('unknown')
  })

  it('reports the public endpoint and the media addresses, and that Diagnostics is not callable', () => {
    const r = remotePlaybackResult(
      inputs({ ok: true, value: [] }, [], book([row({})], 'https://hub.example.test')),
    )
    expect(r.setup.publicEndpoint).toBe('https://hub.example.test')
    expect(r.setup.mediaAddresses).toEqual(['https://192.168.1.9:4443'])
    expect(r.networkDiagnostics.callable).toBe(false)
  })
})

describe('diagnoseRemotePlayback through the hub', () => {
  it('reads the three queries and never lets a TURN credential into the answer', async () => {
    const { ctx, calls } = fakeHub({
      'streamBroker.listRecentWebrtcConnectFailures': [failure('remote-no-turn', 'remote')],
      'turnProvider.getTurnServers': [
        {
          urls: 'turn:t.example.test:3478',
          username: 'user-xyz',
          credential: 'cred-should-not-leak',
        },
      ],
      'localNetwork.getAddresses': lanBook,
    })
    const r = await diagnoseRemotePlayback(ctx)
    expect(calls.map((c) => c.method)).toEqual(['GET', 'GET', 'GET'])
    expect(JSON.stringify(r)).not.toMatch(/cred-should-not-leak|user-xyz/)
    if (r.status !== 'ok') throw new Error('expected a verdict')
    expect(r.setup.turnConfigured).toBe(true)
  })

  it('a hub without the new read still answers, with the failures marked unread', async () => {
    const { ctx } = fakeHub({
      'streamBroker.listRecentWebrtcConnectFailures': new Error('No procedure found'),
      'turnProvider.getTurnServers': [],
      'localNetwork.getAddresses': lanBook,
    })
    const r = await diagnoseRemotePlayback(ctx)
    if (r.status !== 'ok') throw new Error('expected a verdict')
    expect(r.scope).toBe('unknown')
    expect(r.setup.failuresRead).toMatch(/No procedure/)
    expect(r.setup.turnConfigured).toBe(false)
  })

  it('without a session it says so', async () => {
    const r = await diagnoseRemotePlayback(noSessionContext())
    expect(r.status).toBe('no-session')
  })
})
