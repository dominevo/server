/**
 * `npm run ui:shots:issue -- <issue> --label <name> [ui:shots args]`: the pure
 * parts. The shots themselves come from `ui:shots` (run by the CLI); this file
 * decides where they land in the planning clone, what the issue comment says,
 * and which side effects the flags allow (`--push`, `--comment`: never implied).
 */
import * as path from 'node:path'
import { type DesignConfig, resolveSetting, type Resolved } from '../../design/config.js'

export const BLOB_BASE = 'https://github.com/dominevo/planning/blob/main/design'

export interface IssueArgs {
  readonly issue: number
  readonly label: string
  readonly commit: boolean
  readonly push: boolean
  readonly comment: boolean
  readonly replace: boolean
  readonly live: boolean
  readonly planningDir?: string
  readonly hub?: string
  /** everything else, handed to ui:shots untouched */
  readonly passthrough: readonly string[]
}

const SWITCHES = new Set(['--commit', '--push', '--comment', '--live', '--replace'])

export function parseIssueArgs(argv: readonly string[]): IssueArgs | string {
  const [first, ...rest] = argv
  if (first === undefined || !/^[1-9]\d*$/.test(first))
    return 'the first argument must be the issue number'
  let label: string | undefined
  let planningDir: string | undefined
  let hub: string | undefined
  let commit = false
  let replace = false
  let push = false
  let comment = false
  let live = false
  const passthrough: string[] = []
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i] ?? ''
    if (SWITCHES.has(arg)) {
      if (arg === '--push') push = true
      else if (arg === '--commit') commit = true
      else if (arg === '--replace') replace = true
      else if (arg === '--comment') comment = true
      else live = true
      continue
    }
    const eq = arg.indexOf('=')
    const flag = eq === -1 ? arg : arg.slice(0, eq)
    if (flag === '--label' || flag === '--planning-dir' || flag === '--hub') {
      const value = eq === -1 ? rest[++i] : arg.slice(eq + 1)
      if (value === undefined) return `${flag} needs a value`
      if (flag === '--label') label = value
      else if (flag === '--planning-dir') planningDir = value
      else hub = value
      continue
    }
    if (flag === '--out')
      return '--out is chosen by this command; the PNGs go to the planning clone'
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
    live,
    planningDir,
    hub,
    passthrough,
  }
}

export function targetDir(planningDir: string, issue: number, label: string): string {
  return path.join(planningDir, 'design', String(issue), label)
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
  const hub = args.hub ?? (args.live ? config.hubUrl : undefined)
  if (hub !== undefined) argv.push('--hub', hub)
  return argv
}

export function resolvePlanningDir(args: IssueArgs, config: DesignConfig): Resolved<string> {
  return resolveSetting('planningDir', args.planningDir, config.planningDir)
}

export function resolveLiveHub(args: IssueArgs, config: DesignConfig): Resolved<string> | null {
  if (args.hub === undefined && !args.live) return null
  return resolveSetting('hubUrl', args.hub, config.hubUrl)
}

export interface Actions {
  readonly commit: boolean
  readonly push: boolean
  readonly comment: boolean
}

/**
 * Every side effect in the planning clone is opt-in: without `--commit` the PNGs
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
  for (const file of [...files].sort()) {
    const m = SHOT_NAME.exec(file)
    if (!m) continue
    out.push({ file, route: m[1], viewport: m[2], theme: m[3] === 'light' ? 'light' : 'dark' })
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
  lines.push(`Files: \`design/${issue}/${label}/\` in dominevo/planning.`)
  return `${lines.join('\n')}\n`
}

export function commitMessage(issue: number, label: string): string {
  return `design: ${label} snapshots for issue ${issue} (planning#${issue})`
}
