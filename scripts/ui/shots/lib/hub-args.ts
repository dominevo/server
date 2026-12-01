/**
 * `npm run ui:shots -- --hub <url> --route </addon/<id>/<page>>` arguments.
 *
 *   --hub <url>       the dev hub to shoot, e.g. https://192.168.1.50:4443 (explicit, never inferred)
 *   --route <path>    page to shoot (repeatable); must start with /addon/ unless --any-route
 *   --any-route       allow a route outside /addon/
 *   --label <name>    run name (default: current)
 *   --out <dir>       output directory (default: scratchpad/ui-shots/<label>)
 *   --compare <dir>   an earlier run's directory
 *   --theme light|dark, --wait <ms>
 *   --audit           add 360 and 320 wide phone viewports
 */
import * as path from 'node:path'
import { DEFAULT_OUT_ROOT, DEFAULT_VIEWPORTS, type Theme, type Viewport } from './args.js'

export interface HubShotsArgs {
  readonly hub: URL
  /** `<host>_<port>`: the stem of the files under `~/.dominevo/`. */
  readonly hubKey: string
  readonly routes: readonly string[]
  readonly label: string
  readonly out: string
  readonly compare: string | null
  readonly themes: readonly Theme[]
  readonly viewports: readonly Viewport[]
  readonly wait: number
  readonly audit: boolean
}

export const AUDIT_VIEWPORTS: readonly Viewport[] = [
  { name: 'phone-360', width: 360, height: 780 },
  { name: 'phone-320', width: 320, height: 640 },
]
const DEFAULT_WAIT_MS = 4500
const ADDON_PREFIX = '/addon/'
const VALUE_FLAGS = new Set(['hub', 'route', 'label', 'out', 'compare', 'theme', 'wait'])
const SWITCH_FLAGS = new Set(['audit', 'any-route'])

export const HUB_USAGE =
  'usage: npm run ui:shots -- --hub https://192.168.1.50:4443 --route /addon/<id>/<page> [--label <name>] [--audit] [--any-route] [--theme light|dark] [--compare <dir>]'

/** True when the argv asks for the live-hub mode. */
export function isHubMode(argv: readonly string[]): boolean {
  return argv.some((a) => a === '--hub' || a.startsWith('--hub='))
}

type Pair = { flag: string; value: string | null }

function pairs(argv: readonly string[]): Pair[] | string {
  const out: Pair[] = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? ''
    if (!arg.startsWith('--')) return `unexpected argument "${arg}"`
    const eq = arg.indexOf('=')
    const flag = eq === -1 ? arg.slice(2) : arg.slice(2, eq)
    if (SWITCH_FLAGS.has(flag)) {
      out.push({ flag, value: null })
      continue
    }
    if (!VALUE_FLAGS.has(flag)) return `unknown flag --${flag} (in --hub mode)`
    const value = eq === -1 ? argv[++i] : arg.slice(eq + 1)
    if (value === undefined || value === '') return `--${flag} needs a value`
    out.push({ flag, value })
  }
  return out
}

export function parseHubArgs(
  argv: readonly string[],
  root: string,
): HubShotsArgs | { error: string } {
  const parsed = pairs(argv)
  if (typeof parsed === 'string') return { error: parsed }
  const all = (flag: string): string[] =>
    parsed.flatMap((p) => (p.flag === flag && p.value !== null ? [p.value] : []))
  const has = (flag: string): boolean => parsed.some((p) => p.flag === flag)
  const last = (flag: string): string | undefined => all(flag).at(-1)

  const hubArg = last('hub')
  if (hubArg === undefined) return { error: '--hub needs a value' }
  let hub: URL
  try {
    hub = new URL(hubArg)
  } catch {
    return {
      error: `--hub must be a URL like https://192.168.1.50:4443: ${hubArg}`,
    }
  }
  if (hub.protocol === 'http:') {
    return {
      error: `--hub must be https: the login would cross the network in clear text over ${hubArg}`,
    }
  }
  if (hub.protocol !== 'https:') return { error: `--hub must be an https URL: ${hubArg}` }

  const routes = all('route')
  if (routes.length === 0) return { error: '--hub needs at least one --route' }
  const anyRoute = has('any-route')
  for (const r of routes) {
    if (!r.startsWith('/')) return { error: `--route must start with "/": ${r}` }
    if (!anyRoute && !r.startsWith(ADDON_PREFIX)) {
      return {
        error: `--route must start with ${ADDON_PREFIX} (use --any-route to override): ${r}`,
      }
    }
  }

  const label = last('label') ?? 'current'
  if (!/^[\w.-]+$/.test(label) || label.startsWith('.')) {
    return {
      error: `--label must be a plain name (letters, digits, . _ -): ${label}`,
    }
  }
  const themes: Theme[] = []
  for (const t of all('theme')) {
    if (t !== 'light' && t !== 'dark') return { error: `--theme must be light or dark: ${t}` }
    if (!themes.includes(t)) themes.push(t)
  }
  const wait = Number(last('wait') ?? DEFAULT_WAIT_MS)
  if (!Number.isFinite(wait) || wait < 0) return { error: '--wait must be a number of ms' }

  const audit = has('audit')
  const outArg = last('out')
  const compareArg = last('compare')
  const port = hub.port !== '' ? hub.port : hub.protocol === 'https:' ? '443' : '80'
  return {
    hub,
    hubKey: `${hub.hostname}_${port}`,
    routes,
    label,
    out: path.resolve(root, outArg ?? path.join(DEFAULT_OUT_ROOT, label)),
    compare: compareArg === undefined ? null : path.resolve(root, compareArg),
    themes: themes.length > 0 ? themes : ['light', 'dark'],
    viewports: audit ? [...DEFAULT_VIEWPORTS, ...AUDIT_VIEWPORTS] : DEFAULT_VIEWPORTS,
    wait,
    audit,
  }
}
