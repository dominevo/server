import type { IncomingHttpHeaders } from 'node:http'

/**
 * Where the hub serves the ESPHome Device Builder: `/addon/<addonId>/<data-plane prefix>`.
 * The builder renders its SPA `<base href>` from this, so it has to be what the browser used.
 */
export const BUILDER_DATA_PLANE_PREFIX = 'builder'
export const BUILDER_MOUNT_PREFIX = `/addon/provider-esphome/${BUILDER_DATA_PLANE_PREFIX}`

export interface BuilderArgsInput {
  readonly configDir: string
  readonly socketPath: string
}

/**
 * The builder's command line (D1134). It listens on a unix socket, so no TCP port exists to be
 * reached from the LAN: the hub's data plane is the only way in, and the socket's directory is
 * the access control. The subpath is NOT a flag: upstream (1.29) takes it from the
 * `X-Forwarded-Prefix` request header, which {@link buildUpstreamHeaders} sets. No credential and
 * no `--trusted-domains` here: upstream's host check applies only with password auth, which the
 * hub's own session replaces.
 */
export function buildBuilderArgs(input: BuilderArgsInput): readonly string[] {
  return [input.configDir, '--socket', input.socketPath, '--log-level', 'info']
}

/** The host the builder sees: it listens on a socket, so this is a name it accepts, not a route. */
const UPSTREAM_HOST = 'localhost'

const DROPPED_EXACT = new Set([
  'host',
  'cookie',
  'authorization',
  'x-forwarded-prefix',
  'x-ingress-path',
  'x-forwarded-host',
  'x-forwarded-for',
  'x-forwarded-proto',
])

/**
 * The headers sent to the builder. The hub session (cookie, authorization) and the listener secret
 * and principal headers (`x-dominevo-*`) stay on the hub side of the socket: the builder is a
 * third-party process. A client can never choose the base href (`x-ingress-path` is dropped).
 */
export function buildUpstreamHeaders(
  incoming: IncomingHttpHeaders,
): Readonly<Record<string, string | string[]>> {
  const out: Record<string, string | string[]> = {}
  for (const [name, value] of Object.entries(incoming)) {
    if (value === undefined) continue
    const lower = name.toLowerCase()
    if (DROPPED_EXACT.has(lower) || lower.startsWith('x-dominevo-')) continue
    out[lower] = value
  }
  out['host'] = UPSTREAM_HOST
  out['x-forwarded-prefix'] = BUILDER_MOUNT_PREFIX
  return out
}
