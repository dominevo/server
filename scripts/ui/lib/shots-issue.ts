/**
 * `npm run ui:shots:issue -- <issue> --label <name> [ui:shots args]`: the pure
 * parts. The shots themselves come from `ui:shots` (run by the CLI); this file
 * decides where they land in the design clone, what the issue comment says,
 * and which side effects the flags allow (`--push`, `--comment`: never implied).
 */
import * as path from 'node:path'
import { findPrivateData } from '../../check-public-docs-private-data.js'
import { findTreePrivateData, type TreeScanOptions } from '../../check-tree-private-data.js'
import { type DesignConfig, resolveSetting, type Resolved } from '../../design/config.js'

export const BLOB_BASE = 'https://github.com/dominevo/design/blob/main/design'

export interface IssueArgs {
  readonly issue: number
  readonly label: string
  readonly commit: boolean
  readonly push: boolean
  readonly comment: boolean
  readonly replace: boolean
  readonly designDir?: string
  /** everything else, handed to ui:shots untouched */
  readonly passthrough: readonly string[]
}

const SWITCHES = new Set(['--commit', '--push', '--comment', '--replace'])

export function parseIssueArgs(argv: readonly string[]): IssueArgs | string {
  const [first, ...rest] = argv
  if (first === undefined || !/^[1-9]\d*$/.test(first))
    return 'the first argument must be the issue number'
  let label: string | undefined
  let designDir: string | undefined
  let commit = false
  let replace = false
  let push = false
  let comment = false
  const passthrough: string[] = []
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i] ?? ''
    if (SWITCHES.has(arg)) {
      if (arg === '--push') push = true
      else if (arg === '--commit') commit = true
      else if (arg === '--replace') replace = true
      else comment = true
      continue
    }
    const eq = arg.indexOf('=')
    const flag = eq === -1 ? arg : arg.slice(0, eq)
    if (flag === '--label' || flag === '--design-dir') {
      const value = eq === -1 ? rest[++i] : arg.slice(eq + 1)
      if (value === undefined) return `${flag} needs a value`
      if (flag === '--label') label = value
      else designDir = value
      continue
    }
    // A real hub shows a real home, and dominevo/design is read from outside.
    if (flag === '--live' || flag === '--hub')
      return `${flag} is refused: only pictures of made-up data go to dominevo/design`
    if (flag === '--out') return '--out is chosen by this command; the PNGs go to the design clone'
    passthrough.push(arg)
  }
  if (label === undefined) return '--label is required (baseline | final | …)'
  if (!/^[\w.-]+$/.test(label) || label.startsWith('.'))
    return `--label must be a plain name: ${label}`
  return {
    issue: Number(first),
    label,
    commit,
    replace,
    push,
    comment,
    designDir,
    passthrough,
  }
}

export function targetDir(designDir: string, issue: number, label: string): string {
  return path.join(designDir, 'design', String(issue), label)
}

export function scratchDir(root: string, issue: number, label: string): string {
  return path.join(root, 'scratchpad', 'ui-shots', `issue-${issue}-${label}`)
}

/** The ui:shots argv for this run: config defaults first, explicit flags after them. */
export function shotsArgv(args: IssueArgs, config: DesignConfig, out: string): string[] {
  const argv = [...args.passthrough, '--label', args.label, '--out', out]
  const hasViewport = args.passthrough.some(
    (a) => a === '--viewport' || a.startsWith('--viewport='),
  )
  if (!hasViewport) for (const v of config.defaultViewports ?? []) argv.push('--viewport', v)
  return argv
}

export function resolveDesignDir(args: IssueArgs, config: DesignConfig): Resolved<string> {
  return resolveSetting('designDir', args.designDir, config.designDir)
}

export interface Actions {
  readonly commit: boolean
  readonly push: boolean
  readonly comment: boolean
}

/**
 * Every side effect in the design clone is opt-in: without `--commit` the PNGs
 * are only written; `--push` needs a commit to push, so it implies `--commit`.
 */
export function actionsFor(args: IssueArgs): Actions {
  return { commit: args.commit || args.push, push: args.push, comment: args.comment }
}

/** Files in a label directory that this tool did not produce. */
export function foreignFiles(entries: readonly string[]): string[] {
  return entries.filter((e) => !SHOT_NAME.test(e))
}

export interface ShotFile {
  readonly file: string
  readonly route: string
  readonly viewport: string
  readonly theme: 'dark' | 'light'
}

const SHOT_NAME = /^(.+)--(.+)-(dark|light)\.png$/

export function parseShots(files: readonly string[]): ShotFile[] {
  const out: ShotFile[] = []
  for (const file of files.toSorted()) {
    const [, route, viewport, theme] = SHOT_NAME.exec(file) ?? []
    if (route === undefined || viewport === undefined) continue
    out.push({ file, route, viewport, theme: theme === 'light' ? 'light' : 'dark' })
  }
  return out
}

export function blobUrl(issue: number, label: string, file: string): string {
  return `${BLOB_BASE}/${issue}/${label}/${encodeURIComponent(file)}?raw=true`
}

function viewportOrder(shots: readonly ShotFile[]): string[] {
  const seen = [...new Set(shots.map((s) => s.viewport))]
  const first = ['desktop', 'phone'].filter((v) => seen.includes(v))
  return [...first, ...seen.filter((v) => !first.includes(v))]
}

/** A table per route and theme, one column per viewport, the images by blob URL. */
export function commentBody(issue: number, label: string, files: readonly string[]): string {
  const shots = parseShots(files)
  const viewports = viewportOrder(shots)
  const lines = [`### Design snapshots: ${label}`, '']
  const routes = [...new Set(shots.map((s) => s.route))]
  for (const route of routes) {
    lines.push(`#### \`${route}\``, '')
    for (const theme of ['dark', 'light'] as const) {
      const row = viewports.map((v) =>
        shots.find((s) => s.route === route && s.viewport === v && s.theme === theme),
      )
      if (row.every((s) => s === undefined)) continue
      lines.push(
        `**${theme}**`,
        '',
        `| ${viewports.join(' | ')} |`,
        `| ${viewports.map(() => '---').join(' | ')} |`,
      )
      lines.push(
        `| ${row.map((s) => (s ? `![${route} ${s.viewport} ${theme}](${blobUrl(issue, label, s.file)})` : '')).join(' | ')} |`,
        '',
      )
    }
  }
  if (routes.length === 0) lines.push('_No snapshots were produced._', '')
  lines.push(`Files: \`design/${issue}/${label}/\` in dominevo/design.`)
  return `${lines.join('\n')}\n`
}

export function commitMessage(issue: number, label: string): string {
  return `design: ${label} snapshots for issue ${issue} (#${issue})`
}

/**
 * Private data in what a run would publish: the commit message, the comment and the file names, given to the
 * two scans the repository has. People outside read dominevo/design. The names are scanned with their dashes
 * as spaces too, because the scans look at whole words. The issue number is left out: it is GitHub's, and
 * would be taken for the id of a camera.
 */
export function privateInShots(
  label: string,
  files: readonly string[],
  tree: TreeScanOptions = {},
): readonly string[] {
  const names = [label, ...files]
  const text = [
    commitMessage(0, label),
    commentBody(0, label, files),
    ...names,
    ...names.map((name) => name.replaceAll(/[-_]+/g, ' ')),
  ].join('\n')
  const found = [...findPrivateData(text, 'comment'), ...findTreePrivateData(text, 'comment', tree)]
  return [...new Set(found.map(({ category, match }) => `${category}: ${match}`))]
}
