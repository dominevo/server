/**
 * The judgement of a socket that serves many cameras (planning#1368, D1292). It names no camera in its
 * address, so no `deviceGate` can stand in front of it: the hub stamps what the person may watch, the
 * plane judges every request for a camera against that stamp, and the hub reviews what is open. Each
 * link of that chain is one line of code, and each is wanted here.
 *
 * This reads text: it says that a line is there and that its answer is used, not that it is reached or
 * right. That is what the specs named in D1292 prove.
 */

/** One line of the chain: the file it is in, how it is written, and what is lost without it. */
export interface ChainLink {
  readonly file: string
  readonly wants: RegExp
  readonly lost: string
}

const SESSION = 'packages/addon-pipeline/src/stream-broker/media-session/media-session.ts'
const SOCKET = 'packages/addon-pipeline/src/stream-broker/media-socket'
const UPGRADE = 'server/backend/src/api/data-plane/addon-ws-upgrade.ts'
const CHANNEL = 'server/backend/src/api/data-plane/media-channel-door.ts'
const ADMISSION = 'server/backend/src/auth/open-media-connections.ts'
const CHANNEL_PLANE = 'packages/addon-pipeline/src/stream-broker/media-channel/channel-door.ts'
const MAIN = 'server/backend/src/main.ts'

export const MANY_CAMERA_CHAIN: readonly ChainLink[] = [
  {
    file: `${SOCKET}/serve-media-socket.ts`,
    wants: /\bmediaReach: \{\s*end:/,
    lost: 'the plane does not declare mediaReach, so the hub neither stamps nor reviews it',
  },
  {
    file: `${SOCKET}/media-connections.ts`,
    wants: /\bgate: createReachGate\(caller\.reach,/,
    lost: 'a connection is not judged by the reach the hub wrote on it',
  },
  {
    file: SESSION,
    wants:
      /this\.deps\.gate\.enter\(request\)\s+if \(!entry\.ok\) return[\s\S]*?!isLive\(request\)/,
    lost: 'an open is not judged before what it starts in',
  },
  {
    file: SESSION,
    wants:
      /!this\.deps\.gate\.mayPlay\(open\.deviceId, asks\)\) \{(?:(?!\n {4}\}\n)[\s\S])*?return refuse\('not-found'\)/,
    lost: 'a command that takes a stream elsewhere is not judged, or not refused',
  },
  {
    file: SESSION,
    wants:
      /const showing = open\.media\?\.showing \?\? open\.showing\s+const \{ asks, shows \} = reachOfCommand\(command, showing\)[\s\S]*?showing: shows/,
    lost: 'a command is not judged by what the stream shows now',
  },
  {
    file: UPGRADE,
    wants:
      /endpoint\.mediaReach === true[\s\S]*?mediaConnections\.admit\(auth\.principal\)\s+if \(!admission\.ok\) \{\s+refuse\([^\n]*\n\s+return\n/,
    lost: 'the upgrade does not compute the reach, or lets in who is not admitted',
  },
  {
    file: UPGRADE,
    wants:
      /\bconnections\.follow\(\{[\s\S]*?= followMediaConnection\([^)]*\)\s+if \(drop === null\) \{\s+refuse\([^\n]*\n\s+return\n/,
    lost: 'a connection is let in that is not followed, so nothing reviews it',
  },
  // The same plane over a data channel (D1310): the same admission, behind a question of its own.
  {
    file: CHANNEL,
    wants:
      /if \(!isHomeOrMeshCaller\(request\.request, deps\.network\)\) \{\s+return refuse\([\s\S]*?tickets\.redeem\(/,
    lost: 'a data channel is not refused to a caller who is not known to be at home, before the ticket is read',
  },
  {
    file: CHANNEL,
    wants:
      /if \(!redeemed\.ok\) return refuse\([^\n]*\n\s+if \(!isSamePerson\(redeemed\.principal, principal\)\) return refuse\([\s\S]*?\n\s+if \(!\(await mayPass\(request, endpoint\)\)\) return refuse\(/,
    lost: 'a data channel opens without a ticket of the caller, or past the access of the route',
  },
  {
    file: CHANNEL,
    wants:
      /connections\.admit\(principal\)\s+if \(!admission\.ok\) return refuse\([\s\S]*?\.\.\.connectionHeadersOf\(admission\)[\s\S]*?connections\.follow\(\{[\s\S]*?if \(drop === null\) \{[\s\S]*?return refuse\([\s\S]*?upstream\.send\(/,
    lost: 'a data channel is opened that is not admitted, stamped or followed',
  },
  {
    file: ADMISSION,
    wants:
      /export (?:const|function) connectionHeadersOf\b[\s\S]{0,400}?\[MEDIA_REACH_HEADER\]: [\w.]*stamp\b[\s\S]{0,200}?\[CONNECTION_PLACE_HEADER\]: /,
    lost: 'a connection does not carry the reach the hub computed, or whose place it takes',
  },
  {
    file: CHANNEL_PLANE,
    wants:
      /const caller = callerOf\(req\)\s+if \(caller === null\) return refuse\([\s\S]*?connections\.reserve\(caller\)/,
    lost: 'the plane answers an offer that the hub did not stamp',
  },
  {
    file: MAIN,
    wants: /createAddonWsUpgradeHandler\(\{[\s\S]*?\bmediaConnections,/,
    lost: 'the upgrade handler is not given the open connections',
  },
  {
    file: MAIN,
    wants:
      /setInterval\(\(\) => \{(?:(?!\n {4}\}, )[\s\S])*?\bmediaConnections\.review\(\)(?:(?!\n {4}\}, )[\s\S])*?\n {4}\}, OPEN_MEDIA_REVIEW_MS\)/,
    lost: 'open connections are not reviewed at the interval',
  },
]

/** The links that are missing, over the sources with their comments blanked. */
export function manyCameraWiring(
  read: (file: string) => string,
  chain: readonly ChainLink[] = MANY_CAMERA_CHAIN,
): string[] {
  return chain.flatMap(({ file, wants, lost }) =>
    wants.test(read(file)) ? [] : [`${file}: ${lost}`],
  )
}
