/**
 * `support_diagnose_remote_playback`: "live view and clips do not play from
 * outside my network". Read-only. It joins what the hub already knows:
 *
 *  - why the most recent WebRTC sessions never connected (the closed cause the
 *    hub classified, `webrtcConnectCauseSchema`, with the client position);
 *  - whether a TURN provider is configured (only the url schemes are kept;
 *    the credentials in the answer are dropped by the schema, never read);
 *  - the public endpoint and the addresses the hub offers (`local-network`).
 *
 * and answers in plain words: LAN or remote, what is missing, the remedy that
 * fits this setup, and how to re-check. It proposes; it never changes the hub.
 * Network -> Diagnostics (a browser probe) cannot be called from here, so the
 * answer points at it for the failing device.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import {
  recentWebrtcConnectFailureSchema,
  type RecentWebrtcConnectFailure,
  type WebrtcConnectCause,
} from '@dominevo/types'
import { z } from 'zod'
import type { McpContext, ToolTextResult } from './context.js'
import { AddressBookSchema, NETWORK_DOCS_URL, bridgeOnly } from './network-addresses.js'
import { readQuery, withHub, type NoSessionResult, type Read } from './ops-hub.js'
import { text } from './tool-result.js'

export const REMOTE_PLAYBACK_TOOL = 'support_diagnose_remote_playback'
export const REMOTE_PLAYBACK_DOCS = 'https://dominevo.app/docs/troubleshooting/remote-playback'
export const TURN_DOCS = `${NETWORK_DOCS_URL}/turn`
export const TAILSCALE_DOCS = `${NETWORK_DOCS_URL}/tailscale`
const DIAGNOSTICS_PAGE = 'Administration -> Network -> Diagnostics'

/** Only the url survives: `z.object` drops the username and credential the hub returns. */
const TurnServersSchema = z.array(z.object({ urls: z.union([z.string(), z.array(z.string())]) }))
const FailuresSchema = z.array(recentWebrtcConnectFailureSchema)

export interface RemotePlaybackInputs {
  readonly failures: Read<readonly RecentWebrtcConnectFailure[]>
  readonly turn: Read<z.infer<typeof TurnServersSchema>>
  readonly addresses: Read<z.infer<typeof AddressBookSchema>>
}

export interface Remedy {
  readonly id:
    | 'turn'
    | 'tailscale'
    | 'host-network'
    | 'firewall'
    | 'client'
    | 'diagnostics'
    | 'report'
  readonly title: string
  readonly steps: readonly string[]
  readonly docs: string
}

export interface CauseFinding {
  readonly cause: WebrtcConnectCause
  readonly sessions: number
  readonly cameras: readonly number[]
  readonly meaning: string
  readonly remedies: readonly Remedy[]
}

export type PlaybackScope = 'remote' | 'lan' | 'mixed' | 'unknown' | 'no-failures'

export interface RemotePlaybackResult {
  readonly status: 'ok'
  readonly scope: PlaybackScope
  readonly verdict: string
  readonly causes: readonly CauseFinding[]
  readonly setup: {
    readonly turnConfigured: boolean | 'unknown'
    readonly publicEndpoint: string | null | 'unknown'
    readonly mediaAddresses: readonly string[] | 'unknown'
    readonly bridgeOnly: boolean | 'unknown'
    readonly failuresRead: string | null
  }
  readonly networkDiagnostics: {
    readonly callable: false
    readonly where: string
    readonly why: string
  }
  readonly recheck: string
  readonly docs: string
}

const REMEDY_TURN = (turnConfigured: boolean | 'unknown'): Remedy => ({
  id: 'turn',
  title: turnConfigured === true ? 'Check the TURN provider you have' : 'Add a TURN relay',
  steps:
    turnConfigured === true
      ? [
          'A TURN provider is configured: on Network -> TURN Servers open it and select Test; the combined list must show turn: entries.',
          'Add a turns: (TCP 443) URL if the failing network blocks UDP.',
        ]
      : [
          'Install a TURN provider: Cloudflare TURN (addon @dominevo/addon-cloudflare) or your own coturn (addon @dominevo/addon-static-turn), with configure_addon_install.',
          'Never paste the TURN key or password into this chat: call configure_secret_request, paste it into the local file it opens, then configure_secret_apply.',
          'Test it on Network -> TURN Servers, then play from outside again.',
        ],
  docs: TURN_DOCS,
})

const REMEDY_TAILSCALE: Remedy = {
  id: 'tailscale',
  title: 'Reach the hub over Tailscale instead',
  steps: [
    'Install Tailscale on the hub machine (Host daemon) and on the phone or laptop, and put both on the same tailnet.',
    'Live video then goes directly over Tailscale; no relay and no port forward is needed.',
  ],
  docs: TAILSCALE_DOCS,
}

const REMEDY_HOST_NETWORK: Remedy = {
  id: 'host-network',
  title: 'Take the hub off the container bridge',
  steps: [
    'Run support_network_doctor: it proposes the compose change (network_mode: host) as a diff for you to apply.',
    'After `docker compose up -d`, re-read the addresses with configure_network.',
  ],
  docs: `${NETWORK_DOCS_URL}#when-the-hub-cannot-see-its-own-address`,
}

const REMEDY_FIREWALL: Remedy = {
  id: 'firewall',
  title: 'Let the hub receive UDP from your own network',
  steps: [
    'Allow incoming UDP to the hub machine from your LAN (host firewall, Unraid / Proxmox firewall).',
    'Turn off client or AP isolation on the Wi-Fi the phone uses, and check it is not a guest network or a VLAN that cannot reach the hub.',
    'A port forward on the router does not help: each live session opens its own random UDP port.',
  ],
  docs: `${NETWORK_DOCS_URL}/troubleshooting`,
}

const REMEDY_CLIENT: Remedy = {
  id: 'client',
  title: 'Fix the viewer, not the hub',
  steps: [
    'The viewer sent no ICE candidate at all: a browser privacy setting or extension that blocks WebRTC, a VPN that hides local addresses, or a very old web view.',
    'Try the Dominevo app or another browser, and turn off the WebRTC-blocking extension.',
  ],
  docs: REMOTE_PLAYBACK_DOCS,
}

const REMEDY_DIAGNOSTICS: Remedy = {
  id: 'diagnostics',
  title: 'Run the hub session test on the failing device',
  steps: [
    `Open ${DIAGNOSTICS_PAGE} on the device that has the problem and run the Hub session test: it names the first layer that fails.`,
  ],
  docs: `${NETWORK_DOCS_URL}/troubleshooting`,
}

const REMEDY_REPORT: Remedy = {
  id: 'report',
  title: 'Report it',
  steps: [
    'ICE connected but the encrypted handshake did not finish, which is not a reachability problem. Retry once from another network; if it repeats, use report_issue.',
  ],
  docs: REMOTE_PLAYBACK_DOCS,
}

interface CauseGuide {
  readonly meaning: string
  readonly remedies: (setup: SetupFacts) => readonly Remedy[]
}

interface SetupFacts {
  readonly turn: boolean | 'unknown'
  readonly bridge: boolean | 'unknown'
}

const withBridge = (setup: SetupFacts, rest: readonly Remedy[]): readonly Remedy[] =>
  setup.bridge === true ? [REMEDY_HOST_NETWORK, ...rest] : rest

/** One guide per cause of the closed list; adding a cause to the type fails this record at compile time. */
const GUIDES: Readonly<Record<WebrtcConnectCause, CauseGuide>> = {
  'no-client-candidates': {
    meaning:
      'The viewer offered a connection but never produced a network address to try. The hub is not the problem: something on the viewer blocks WebRTC.',
    remedies: () => [REMEDY_CLIENT, REMEDY_DIAGNOSTICS],
  },
  'remote-no-turn': {
    meaning:
      'The viewer is outside your network and the hub offered no TURN relay, so nothing could carry the video between them. This is the usual cause of "works at home, black away from home".',
    remedies: (s) => [REMEDY_TURN(s.turn), REMEDY_TAILSCALE],
  },
  'lan-udp-blocked': {
    meaning:
      'The viewer is on your own network and both sides offered addresses, but no connection check ever reached the hub: UDP is being dropped between them. A TURN relay does not fix a viewer on the LAN.',
    remedies: (s) => withBridge(s, [REMEDY_FIREWALL, REMEDY_DIAGNOSTICS]),
  },
  'udp-blocked': {
    meaning:
      'Both sides offered addresses but no connection check reached the hub, and the hub could not tell whether the viewer is on your network or outside. UDP is being dropped on the way.',
    remedies: (s) =>
      withBridge(s, [REMEDY_TURN(s.turn), REMEDY_TAILSCALE, REMEDY_FIREWALL, REMEDY_DIAGNOSTICS]),
  },
  'return-path-blocked': {
    meaning:
      'The viewer reached the hub but the hub could not get an answer back, so the connection never completed. Typical of a hub behind a container bridge or advertising an address the viewer cannot reach.',
    remedies: (s) => withBridge(s, [REMEDY_TURN(s.turn), REMEDY_TAILSCALE, REMEDY_DIAGNOSTICS]),
  },
  'dtls-handshake-failed': {
    meaning:
      'The network path worked (ICE connected) but the encrypted handshake did not finish. This is not a reachability problem.',
    remedies: () => [REMEDY_REPORT, REMEDY_DIAGNOSTICS],
  },
  unknown: {
    meaning:
      'The facts the hub saw do not separate the causes. Do not guess: run the hub session test from the failing device.',
    remedies: (s) => [REMEDY_DIAGNOSTICS, ...(s.turn === false ? [REMEDY_TURN(s.turn)] : [])],
  },
}

function turnConfigured(turn: RemotePlaybackInputs['turn']): boolean | 'unknown' {
  if (!turn.ok) return 'unknown'
  return turn.value.some((server) =>
    (Array.isArray(server.urls) ? server.urls : [server.urls]).some((url) =>
      /^turns?:/i.test(url.trim()),
    ),
  )
}

function scopeOf(failures: readonly RecentWebrtcConnectFailure[]): PlaybackScope {
  if (failures.length === 0) return 'no-failures'
  const remote = failures.some((f) => f.position === 'remote' || f.cause === 'remote-no-turn')
  const lan = failures.some((f) => f.position === 'lan' || f.cause === 'lan-udp-blocked')
  if (remote && lan) return 'mixed'
  if (remote) return 'remote'
  if (lan) return 'lan'
  return 'unknown'
}

function verdictText(scope: PlaybackScope, setup: SetupFacts, read: boolean): string {
  switch (scope) {
    case 'remote':
      return setup.turn === false
        ? 'Live view fails for viewers outside your network, and the hub has no TURN relay: that is what is missing.'
        : 'Live view fails for viewers outside your network. A TURN relay is configured, so check that it works and that the failing network allows it.'
    case 'lan':
      return 'Live view fails for viewers on your own network: UDP is being blocked between the viewer and the hub. A TURN relay does not apply here.'
    case 'mixed':
      return 'Live view fails both on your network and outside it. Fix the local UDP path first, then the remote one.'
    case 'unknown':
      if (!read)
        return 'The hub could not report recent failures (see setup.failuresRead), so nothing can be said about them yet. Play a camera from outside, then run this check again.'
      return 'Sessions are failing but the hub could not tell where the viewer is; see the causes below.'
    case 'no-failures':
      return 'No WebRTC session has failed to connect in the last few minutes. Play a camera from outside your network, wait for it to fail, then run this check again.'
  }
}

/** Pure: the verdict from what was read. A failed read is `unknown`, never absent (D315). */
export function remotePlaybackResult(input: RemotePlaybackInputs): RemotePlaybackResult {
  const failures = input.failures.ok ? input.failures.value : []
  const setup: SetupFacts = {
    turn: turnConfigured(input.turn),
    bridge: input.addresses.ok ? bridgeOnly(input.addresses.value) : 'unknown',
  }
  // A failed read is `unknown`, never `no-failures`: not-read must not look like all-clear (D315).
  const scope: PlaybackScope = input.failures.ok ? scopeOf(failures) : 'unknown'
  const byCause = new Map<WebrtcConnectCause, RecentWebrtcConnectFailure[]>()
  for (const failure of failures)
    byCause.set(failure.cause, [...(byCause.get(failure.cause) ?? []), failure])
  const causes: CauseFinding[] = [...byCause]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([cause, rows]) => ({
      cause,
      sessions: rows.length,
      cameras: [...new Set(rows.flatMap((r) => (r.deviceId === null ? [] : [r.deviceId])))].sort(
        (a, b) => a - b,
      ),
      meaning: GUIDES[cause].meaning,
      remedies: GUIDES[cause].remedies(setup),
    }))
  const roles = input.addresses.ok ? input.addresses.value.roles : null
  return {
    status: 'ok',
    scope,
    verdict: verdictText(scope, setup, input.failures.ok),
    causes,
    setup: {
      turnConfigured: setup.turn,
      publicEndpoint: roles === null ? 'unknown' : roles.publicEndpoint.resolved,
      mediaAddresses: input.addresses.ok
        ? input.addresses.value.rows.filter((r) => r.detected && r.plausible).map((r) => r.baseUrl)
        : 'unknown',
      bridgeOnly: setup.bridge,
      failuresRead: input.failures.ok ? null : input.failures.reason,
    },
    networkDiagnostics: {
      callable: false,
      where: DIAGNOSTICS_PAGE,
      why: 'it is a probe run by the browser on the device that has the problem; the hub cannot run it for you',
    },
    recheck: `After a fix, play a camera from the outside network again and call ${REMOTE_PLAYBACK_TOOL} once more: failures are kept for about five minutes, so an empty list after a successful play means the fix worked.`,
    docs: REMOTE_PLAYBACK_DOCS,
  }
}

export async function diagnoseRemotePlayback(
  ctx: McpContext,
): Promise<RemotePlaybackResult | NoSessionResult> {
  return withHub(ctx, async ({ client }) => {
    const [failures, turn, addresses] = await Promise.all([
      readQuery(client, 'streamBroker.listRecentWebrtcConnectFailures', {}, FailuresSchema),
      readQuery(client, 'turnProvider.getTurnServers', {}, TurnServersSchema),
      readQuery(client, 'localNetwork.getAddresses', {}, AddressBookSchema),
    ])
    return remotePlaybackResult({ failures, turn, addresses })
  })
}

export function registerRemotePlayback(server: McpServer, ctx: McpContext): void {
  server.tool(
    REMOTE_PLAYBACK_TOOL,
    `Read-only. Use when live view or clips do not play from outside the home network. Reads why the latest WebRTC sessions failed to connect (the hub's closed cause list), whether a TURN provider is configured (never its credentials), the public endpoint and the addresses the hub offers, then says in plain words whether the problem is LAN or remote, what is missing, and the fix that fits (TURN relay, Tailscale, host networking, firewall). It never changes the hub; a TURN secret goes through configure_secret_request, never the chat. Re-run it after the fix. Based on ${REMOTE_PLAYBACK_DOCS}; read that page with docs_read before advising.`,
    {},
    async (): Promise<ToolTextResult> => text(await diagnoseRemotePlayback(ctx)),
  )
}
