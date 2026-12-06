import type { IncomingHttpHeaders } from "node:http";
import { delimiter } from "node:path";

/**
 * Where the hub serves the ESPHome Device Builder: `/addon/<addonId>/<data-plane prefix>`.
 * The builder renders its SPA `<base href>` from this, so it has to be what the browser used.
 */
export const BUILDER_DATA_PLANE_PREFIX = "builder";
export const BUILDER_MOUNT_PREFIX = `/addon/provider-esphome/${BUILDER_DATA_PLANE_PREFIX}`;

export interface BuilderArgsInput {
  readonly configDir: string;
  readonly socketPath: string;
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
  return [input.configDir, "--socket", input.socketPath, "--log-level", "info"];
}

/** The host the builder sees: it listens on a socket, so this is a name it accepts, not a route. */
const UPSTREAM_HOST = "localhost";

/**
 * Dropped before the request reaches the builder. `origin`: upstream 1.29.0 refuses a browser
 * request whose Origin is not its own Host (`helpers/auth.py` `reject_untrusted_browser_request`,
 * lines 449-456, reached by `api/ws.py` `websocket_handler`), and the hub's data plane has already
 * dropped the browser's Host, so a forwarded Origin could never match. The hub checked the Origin
 * itself (D707) and authenticated the caller; an Origin-less request passes upstream's check
 * (line 450).
 */
const DROPPED_EXACT = new Set([
  "host",
  "origin",
  "cookie",
  "authorization",
  "proxy-authorization",
  "forwarded",
  "x-real-ip",
  "x-forwarded-prefix",
  "x-ingress-path",
  "x-forwarded-host",
  "x-forwarded-for",
  "x-forwarded-proto",
  "x-forwarded-port",
]);

/**
 * The headers sent to the builder. The hub session (cookie, authorization) and the listener secret
 * and principal headers (`x-dominevo-*`) stay on the hub side of the socket: the builder is a
 * third-party process. A client can never choose the base href (`x-ingress-path` is dropped).
 */
export function buildUpstreamHeaders(
  incoming: IncomingHttpHeaders,
): Readonly<Record<string, string | string[]>> {
  const out: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(incoming)) {
    if (value === undefined) continue;
    const lower = name.toLowerCase();
    if (DROPPED_EXACT.has(lower) || lower.startsWith("x-dominevo-")) continue;
    out[lower] = value;
  }
  out["host"] = UPSTREAM_HOST;
  out["x-forwarded-prefix"] = BUILDER_MOUNT_PREFIX;
  return out;
}

const ENV_ALLOWED = new Set([
  "PATH",
  "HOME",
  "USER",
  "LANG",
  "TZ",
  "TMPDIR",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "REQUESTS_CA_BUNDLE",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "SYSTEMROOT",
  "WINDIR",
]);

export interface BuilderEnvInput {
  /** The venv `bin` directory: the child's tools (`esphome`, `python`) are found first. */
  readonly binDir: string;
  readonly platformioDir: string;
}

/**
 * The child's environment: what a toolchain needs to run and nothing else, so no hub variable
 * reaches the builder or the firmware tools it runs.
 */
export function buildBuilderEnv(
  parent: NodeJS.ProcessEnv,
  input: BuilderEnvInput,
): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(parent)) {
    if (value === undefined) continue;
    if (ENV_ALLOWED.has(name) || name.startsWith("LC_")) out[name] = value;
  }
  out["PATH"] = [input.binDir, parent["PATH"]]
    .filter((p) => p !== undefined && p !== "")
    .join(delimiter);
  out["PLATFORMIO_CORE_DIR"] = input.platformioDir;
  out["PYTHONUNBUFFERED"] = "1";
  return out;
}
