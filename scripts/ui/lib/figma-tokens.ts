/**
 * The design tokens of BOTH UI libraries as W3C Design Tokens (`$value`,
 * `$type`), the shape Tokens Studio and Figma Variables import.
 *
 *   web     `packages/ui-library/src/tailwind/dominevo-theme.css`: `@theme` is the
 *           dark/default value, `.light` overrides the colours. A token keeps its
 *           CSS name split at the first dash (`--color-primary` is
 *           `web.color.primary`), so a Figma variable maps 1:1 to a utility.
 *   mobile  `viewer/src/theme/tokens.ts` (the viewer submodule, read-only):
 *           `ColorTokens` dark/light, RADIUS, SPACING, CONTROL, ICON, TYPOGRAPHY.
 *   shared  an alias layer where the web ↔ viewer map (dominevo-ui §4) says a web
 *           token and a viewer token are the same thing: the colour whose
 *           camelCase name is a viewer key, and the radii that exist on both.
 *
 * Modes live in `$extensions.mode` (`dark`, `light`); `$value` is the dark one.
 */
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { blockAfter, camelKey, declarationsIn, THEME_CSS } from './ui-catalogue.js'

export const FIGMA_TOKENS_PATH = 'docs/design/figma-tokens.json'
export const VIEWER_TOKENS_PATH = 'viewer/src/theme/tokens.ts'

export type TokenType = 'color' | 'dimension' | 'fontFamily' | 'fontWeight' | 'shadow'

export interface TokenModes {
  readonly dark: string
  readonly light: string
}

export interface TokenExtensions {
  readonly mode: TokenModes
  /** shared tokens: the viewer token this one is the same thing as */
  readonly twin?: string
}

export interface TokenNode {
  readonly $value: string
  readonly $type: TokenType
  readonly $extensions: TokenExtensions
}

export type TokenGroups = Record<string, Record<string, TokenNode>>

export interface TokenDoc {
  readonly web: TokenGroups
  readonly mobile: TokenGroups
  readonly shared: TokenGroups
}

const GROUP_TYPES: Readonly<Record<string, TokenType>> = {
  color: 'color',
  radius: 'dimension',
  spacing: 'dimension',
  text: 'dimension',
  font: 'fontFamily',
  shadow: 'shadow',
}

const VAR_REF = /^var\(--([a-z0-9-]+)\)$/

function node(value: string, type: TokenType, light: string = value): TokenNode {
  return { $value: value, $type: type, $extensions: { mode: { dark: value, light } } }
}

function put(groups: TokenGroups, group: string, name: string, token: TokenNode): void {
  const members = groups[group] ?? {}
  members[name] = token
  groups[group] = members
}

/** `var(--color-x)` becomes the alias `{web.color.x}`; anything else is kept. */
function toValue(raw: string): string {
  const m = VAR_REF.exec(raw)
  if (!m) return raw
  const dash = m[1].indexOf('-')
  return dash < 0 ? raw : `{web.${m[1].slice(0, dash)}.${m[1].slice(dash + 1)}}`
}

export function buildWebTokens(css: string): TokenGroups {
  const theme = declarationsIn(blockAfter(css, /@theme\s*\{/))
  const light = declarationsIn(blockAfter(css, /^\.light\s*\{/m))
  const groups: TokenGroups = {}
  for (const [key, raw] of theme) {
    const dash = key.indexOf('-')
    if (dash < 0) continue
    const type = GROUP_TYPES[key.slice(0, dash)]
    if (!type) continue
    put(
      groups,
      key.slice(0, dash),
      key.slice(dash + 1),
      node(toValue(raw), type, toValue(light.get(key) ?? raw)),
    )
  }
  return groups
}

function objectLiteral(src: string, name: string): Map<string, string> {
  const m = new RegExp(`const ${name}\\s*=\\s*\\{([^}]*)\\}`).exec(src)
  const out = new Map<string, string>()
  if (!m) return out
  for (const kv of m[1].matchAll(/['"]?([\w]+)['"]?:\s*['"]?([\w.#]+)['"]?/g)) out.set(kv[1], kv[2])
  return out
}

function colorBlock(src: string, label: string): Map<string, string> {
  const m = new RegExp(`const ${label}: ColorTokens = \\{([\\s\\S]*?)\\n\\}`).exec(src)
  const out = new Map<string, string>()
  if (!m) return out
  for (const kv of m[1].matchAll(/(\w+):\s*'([^']+)'/g)) out.set(kv[1], kv[2])
  return out
}

export function buildMobileTokens(src: string): TokenGroups {
  const groups: TokenGroups = {}
  const dark = colorBlock(src, 'dark')
  const light = colorBlock(src, 'light')
  for (const [key, value] of dark)
    put(groups, 'color', key, node(value, 'color', light.get(key) ?? value))
  const dimensions: ReadonlyArray<readonly [string, string]> = [
    ['RADIUS', 'radius'],
    ['SPACING', 'spacing'],
    ['CONTROL', 'control'],
    ['ICON', 'icon'],
  ]
  for (const [constant, group] of dimensions) {
    for (const [name, value] of objectLiteral(src, constant))
      put(groups, group, name, node(`${value}px`, 'dimension'))
  }
  const typo = /const TYPOGRAPHY\s*=\s*\{\s*size:\s*\{([^}]*)\}\s*,\s*weight:\s*\{([^}]*)\}/.exec(
    src,
  )
  if (typo) {
    for (const kv of typo[1].matchAll(/(\w+):\s*(\d+)/g))
      put(groups, 'text', kv[1], node(`${kv[2]}px`, 'dimension'))
    for (const kv of typo[2].matchAll(/(\w+):\s*'(\d+)'/g))
      put(groups, 'font-weight', kv[1], node(kv[2], 'fontWeight'))
  }
  return groups
}

/** The alias layer: same role on both sides, one variable a designer can bind to. */
export function buildSharedTokens(web: TokenGroups, mobile: TokenGroups): TokenGroups {
  const shared: TokenGroups = {}
  const mobileColors = mobile['color'] ?? {}
  for (const name of Object.keys(web['color'] ?? {})) {
    const key = camelKey(name)
    if (!(key in mobileColors)) continue
    const alias = `{web.color.${name}}`
    const token = node(alias, 'color')
    put(shared, 'color', name, {
      ...token,
      $extensions: { ...token.$extensions, twin: `{mobile.color.${key}}` },
    })
  }
  const mobileRadius = mobile['radius'] ?? {}
  for (const name of Object.keys(web['radius'] ?? {})) {
    if (!(name in mobileRadius)) continue
    const token = node(`{web.radius.${name}}`, 'dimension')
    put(shared, 'radius', name, {
      ...token,
      $extensions: { ...token.$extensions, twin: `{mobile.radius.${name}}` },
    })
  }
  return shared
}

export const MOBILE_GROUPS = [
  'color',
  'radius',
  'spacing',
  'control',
  'icon',
  'text',
  'font-weight',
] as const

/**
 * A viewer that WAS read must yield every group, and no fewer tokens than the
 * committed section had: a regex miss must never shrink `mobile` silently.
 */
export function assertMobileComplete(
  mobile: TokenGroups,
  carried: TokenGroups | null,
  label: string,
): void {
  for (const group of MOBILE_GROUPS) {
    const found = Object.keys(mobile[group] ?? {}).length
    const before = Object.keys(carried?.[group] ?? {}).length
    if (found === 0) {
      throw new Error(
        `${label}: the "${group}" group parsed to zero tokens; the parser no longer matches the file`,
      )
    }
    if (found < before) {
      throw new Error(
        `${label}: the "${group}" group parsed to ${found} tokens, the committed section has ${before}; refusing to shrink it`,
      )
    }
  }
}

export interface ViewerSource {
  readonly src: string
  /** where it was read, named in a failure: `viewer@<sha>:src/theme/tokens.ts` */
  readonly label: string
}

/**
 * `viewer` is null when the pinned viewer commit cannot be read; the committed
 * `carried.mobile` is then kept verbatim. A viewer that was read is parsed
 * strictly (`assertMobileComplete`) and never falls back.
 */
export function buildFigmaTokens(
  css: string,
  viewerSrc: string | null,
  carried: TokenDoc | null,
  label = 'viewer tokens.ts',
): TokenDoc {
  const web = buildWebTokens(css)
  let mobile: TokenGroups = carried?.mobile ?? {}
  if (viewerSrc !== null) {
    mobile = buildMobileTokens(viewerSrc)
    assertMobileComplete(mobile, carried?.mobile ?? null, label)
  }
  return { web, mobile, shared: buildSharedTokens(web, mobile) }
}

export function serialiseFigmaTokens(doc: TokenDoc): string {
  return `${JSON.stringify(doc, null, 2)}\n`
}

export const VIEWER_TOKENS_IN_REPO = 'src/theme/tokens.ts'

export type GitRunner = (cwd: string, args: readonly string[]) => string | null

export const realGit: GitRunner = (cwd, args) => {
  try {
    return execFileSync('git', [...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
  } catch {
    return null
  }
}

/**
 * The viewer commit this server pins: the gitlink in HEAD, or, with `staged`
 * (pre-commit), the one in the index. The working tree is never consulted.
 */
export function pinnedViewerSha(
  root: string,
  staged: boolean,
  git: GitRunner = realGit,
): string | null {
  const out = staged
    ? git(root, ['ls-files', '-s', '--', 'viewer'])
    : git(root, ['ls-tree', 'HEAD', '--', 'viewer'])
  const m = staged
    ? /^160000 ([0-9a-f]{40}) /.exec(out ?? '')
    : /^160000 commit ([0-9a-f]{40})\t/.exec(out ?? '')
  return m ? m[1] : null
}

/** The repos that may hold the viewer objects: this checkout's, then the main checkout's. */
export function viewerRepos(root: string, git: GitRunner = realGit): string[] {
  const repos = [path.join(root, 'viewer')]
  const common = git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir'])?.trim()
  if (common) repos.push(path.join(path.dirname(common), 'viewer'))
  return repos.filter((r) => fs.existsSync(r))
}

/** `src/theme/tokens.ts` AT `sha`, from the first repo that has that object. */
export function readViewerAtPin(
  sha: string,
  repos: readonly string[],
  git: GitRunner = realGit,
): ViewerSource | null {
  for (const repo of repos) {
    const src = git(repo, ['show', `${sha}:${VIEWER_TOKENS_IN_REPO}`])
    if (src !== null && src !== '') {
      return { src, label: `viewer@${sha.slice(0, 10)}:${VIEWER_TOKENS_IN_REPO}` }
    }
  }
  return null
}

function parseCarried(text: string | null): TokenDoc | null {
  if (text === null) return null
  try {
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed !== 'object' || parsed === null || !('mobile' in parsed)) return null
    return isTokenDoc(parsed) ? parsed : null
  } catch {
    return null
  }
}

function isTokenDoc(v: object): v is TokenDoc {
  return 'web' in v && 'mobile' in v && 'shared' in v
}

export interface FigmaTokensState {
  readonly text: string
  readonly current: string | null
  readonly viewerSource: 'read' | 'carried'
  readonly viewerNote: string
}

export function regenerateFigmaTokens(root: string, staged = false): FigmaTokensState {
  const css = fs.readFileSync(path.join(root, THEME_CSS), 'utf8')
  const file = path.join(root, FIGMA_TOKENS_PATH)
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
  const sha = pinnedViewerSha(root, staged)
  const viewer = sha !== null ? readViewerAtPin(sha, viewerRepos(root)) : null
  const note =
    viewer !== null
      ? `read ${viewer.label}`
      : sha !== null
        ? `carried: the pinned viewer commit ${sha.slice(0, 10)} is not available locally`
        : 'carried: no viewer is pinned here'
  return {
    text: serialiseFigmaTokens(
      buildFigmaTokens(css, viewer?.src ?? null, parseCarried(current), viewer?.label),
    ),
    current,
    viewerSource: viewer !== null ? 'read' : 'carried',
    viewerNote: note,
  }
}
