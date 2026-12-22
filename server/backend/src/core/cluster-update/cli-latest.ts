/**
 * The latest published version of the public CLI package, read from the npm registry by the hub
 * (planning#1392). The request carries the package name and nothing else about this installation;
 * it is bounded by a timeout, and a successful answer is cached for a short time so a tool that is
 * called in a loop does not turn into registry traffic. A failure is never cached.
 */
import type { CliLatestRead } from './cluster-ops.js'

export const CLI_PACKAGE_NAME = 'dominevo'
export const CLI_LATEST_TIMEOUT_MS = 5_000
export const CLI_LATEST_TTL_MS = 10 * 60_000
const REGISTRY = 'https://registry.npmjs.org'

export interface CliLatestDeps {
  readonly fetch: typeof fetch
  readonly now: () => number
}

export type CliLatestReader = () => Promise<CliLatestRead>

export function createCliLatestReader(deps: CliLatestDeps): CliLatestReader {
  let cached: { readonly read: CliLatestRead; readonly at: number } | null = null
  return async () => {
    const now = deps.now()
    if (cached !== null && now - cached.at < CLI_LATEST_TTL_MS) return cached.read
    const response = await deps.fetch(`${REGISTRY}/${CLI_PACKAGE_NAME}/latest`, {
      signal: AbortSignal.timeout(CLI_LATEST_TIMEOUT_MS),
      headers: { accept: 'application/json' },
    })
    if (!response.ok) throw new Error(`registry answered ${response.status}`)
    const body: unknown = await response.json()
    const version =
      typeof body === 'object' && body !== null && 'version' in body ? body.version : undefined
    if (typeof version !== 'string' || version.length === 0) {
      throw new Error('registry answer has no version')
    }
    const read: CliLatestRead = {
      package: CLI_PACKAGE_NAME,
      latest: version,
      checkedAt: new Date(now).toISOString(),
    }
    cached = { read, at: now }
    return read
  }
}
