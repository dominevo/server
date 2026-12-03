/**
 * The pure half of Network → Egress routes: how a route and its runtime read in the table, and how
 * the editor's draft becomes the `upsertRoute` input.
 *
 * A route whose node did not answer has `runtime: null`. That is NOT a failure and NOT an absence:
 * it reads as "unknown" (D315, D393).
 */
import type {
  EgressRouteKind,
  RouteInput,
  RouteState,
  RouteVerdict,
  RouteView,
} from '@dominevo/types'

/** The state to draw: an unanswered node is `unknown`, never `failed`. */
export function stateOf(view: RouteView): RouteState {
  return view.runtime === null ? 'unknown' : view.runtime.state
}

/** The leak verdict to draw: `unknown` when the node did not answer. */
export function verdictOf(view: RouteView): RouteVerdict {
  return view.runtime === null ? 'unknown' : view.runtime.verdict
}

export function exitIpOf(view: RouteView): string | null {
  return view.runtime?.exitIp ?? null
}

export interface RouteDraft {
  readonly id: string | null
  readonly name: string
  readonly nodeId: string
  readonly kind: EgressRouteKind
  readonly note: string
  readonly proxyScheme: 'socks5' | 'http'
  readonly proxyHost: string
  readonly proxyPort: string
  readonly proxyUsername: string
  readonly proxyPassword: string
  readonly wgAddress: string
  readonly wgEndpoint: string
  readonly wgPublicKey: string
  readonly wgDns: string
  readonly wgMtu: string
  readonly wgPrivateKey: string
  readonly nordCountry: string
  readonly nordServer: string
}

export const EMPTY_DRAFT: RouteDraft = {
  id: null,
  name: '',
  nodeId: '',
  kind: 'proxy',
  note: '',
  proxyScheme: 'socks5',
  proxyHost: '',
  proxyPort: '',
  proxyUsername: '',
  proxyPassword: '',
  wgAddress: '',
  wgEndpoint: '',
  wgPublicKey: '',
  wgDns: '',
  wgMtu: '1420',
  wgPrivateKey: '',
  nordCountry: '',
  nordServer: '',
}

/** The draft of an existing route. Secrets are never read back: their fields start empty. */
export function draftOf(view: RouteView): RouteDraft {
  const base: RouteDraft = {
    ...EMPTY_DRAFT,
    id: view.id,
    name: view.name,
    nodeId: view.nodeId,
    kind: view.kind,
    note: view.purposesNote ?? '',
  }
  if (view.kind === 'proxy') {
    return {
      ...base,
      proxyScheme: view.config.scheme,
      proxyHost: view.config.host,
      proxyPort: String(view.config.port),
      proxyUsername: view.config.username ?? '',
    }
  }
  if (view.kind === 'vpn-wireguard') {
    return {
      ...base,
      wgAddress: view.config.address,
      wgEndpoint: view.config.endpoint,
      wgPublicKey: view.config.publicKey,
      wgDns: view.config.dns,
      wgMtu: String(view.config.mtu),
      nordCountry: view.config.nord?.country ?? '',
      nordServer: view.config.nord?.server ?? '',
    }
  }
  return base
}

export type DraftProblem = 'name' | 'node' | 'host' | 'port' | 'wireguard'

export type DraftResult =
  | { readonly ok: true; readonly input: RouteInput }
  | { readonly ok: false; readonly problem: DraftProblem }

function parsePositiveInt(text: string): number | null {
  const trimmed = text.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const n = Number(trimmed)
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

/** A typed secret goes out; an empty field sends nothing, so a stored secret is kept. */
function typed(text: string): string | undefined {
  return text.length > 0 ? text : undefined
}

export function inputOfDraft(draft: RouteDraft): DraftResult {
  const name = draft.name.trim()
  if (name === '') return { ok: false, problem: 'name' }
  if (draft.nodeId === '') return { ok: false, problem: 'node' }
  const note = draft.note.trim()
  const identity = {
    ...(draft.id === null ? {} : { id: draft.id }),
    name,
    nodeId: draft.nodeId,
    ...(note === '' ? {} : { purposesNote: note }),
  }
  if (draft.kind === 'proxy') {
    const host = draft.proxyHost.trim()
    if (host === '') return { ok: false, problem: 'host' }
    const port = parsePositiveInt(draft.proxyPort)
    if (port === null || port > 65535) return { ok: false, problem: 'port' }
    const username = draft.proxyUsername.trim()
    const password = typed(draft.proxyPassword)
    return {
      ok: true,
      input: {
        ...identity,
        kind: 'proxy',
        config: {
          scheme: draft.proxyScheme,
          host,
          port,
          ...(username === '' ? {} : { username }),
        },
        ...(password === undefined ? {} : { secrets: { password } }),
      },
    }
  }
  if (draft.kind === 'vpn-wireguard') {
    const mtu = parsePositiveInt(draft.wgMtu)
    if (
      mtu === null ||
      draft.wgAddress.trim() === '' ||
      draft.wgEndpoint.trim() === '' ||
      draft.wgPublicKey.trim() === ''
    ) {
      return { ok: false, problem: 'wireguard' }
    }
    const country = draft.nordCountry.trim()
    const server = draft.nordServer.trim()
    const privateKey = typed(draft.wgPrivateKey)
    return {
      ok: true,
      input: {
        ...identity,
        kind: 'vpn-wireguard',
        config: {
          address: draft.wgAddress.trim(),
          endpoint: draft.wgEndpoint.trim(),
          publicKey: draft.wgPublicKey.trim(),
          dns: draft.wgDns.trim(),
          mtu,
          ...(country === '' && server === ''
            ? {}
            : {
                nord: {
                  ...(country === '' ? {} : { country }),
                  ...(server === '' ? {} : { server }),
                },
              }),
        },
        ...(privateKey === undefined ? {} : { secrets: { privateKey } }),
      },
    }
  }
  return { ok: true, input: { ...identity, kind: draft.kind, config: {} } }
}

/** The WireGuard fields a pasted `wg-quick` config carries. */
export interface ParsedWireguardConf {
  readonly address: string
  readonly dns: string
  readonly mtu: string
  readonly privateKey: string
  readonly publicKey: string
  readonly endpoint: string
}

/** Read a `wg-quick` config. `null` when it has neither an `[Interface]` nor a `[Peer]` section. */
export function parseWireguardConf(text: string): ParsedWireguardConf | null {
  const found = new Map<string, string>()
  let section = ''
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/[#;].*$/, '').trim()
    if (line === '') continue
    const header = /^\[(\w+)\]$/.exec(line)
    if (header !== null) {
      section = (header[1] ?? '').toLowerCase()
      continue
    }
    const eq = line.indexOf('=')
    if (eq < 0) continue
    found.set(`${section}.${line.slice(0, eq).trim().toLowerCase()}`, line.slice(eq + 1).trim())
  }
  if (![...found.keys()].some((k) => k.startsWith('interface.') || k.startsWith('peer.'))) {
    return null
  }
  const get = (key: string): string => found.get(key) ?? ''
  return {
    address: get('interface.address'),
    dns: get('interface.dns'),
    mtu: get('interface.mtu'),
    privateKey: get('interface.privatekey'),
    publicKey: get('peer.publickey'),
    endpoint: get('peer.endpoint'),
  }
}

/** Fold a parsed config into a draft; a field the config lacks keeps the draft's value. */
export function applyWireguardConf(draft: RouteDraft, conf: ParsedWireguardConf): RouteDraft {
  return {
    ...draft,
    wgAddress: conf.address || draft.wgAddress,
    wgDns: conf.dns || draft.wgDns,
    wgMtu: conf.mtu || draft.wgMtu,
    wgPrivateKey: conf.privateKey || draft.wgPrivateKey,
    wgPublicKey: conf.publicKey || draft.wgPublicKey,
    wgEndpoint: conf.endpoint || draft.wgEndpoint,
  }
}
