/**
 * The environment checks behind `design:setup` and `design:doctor`. Each probe
 * is injected, so the specs use no network and no real machine state. A check
 * only REPORTS: when something is missing it carries the exact command the
 * user must run; nothing here logs in, stores a credential or writes a file.
 */
import * as path from 'node:path'
import { DESIGN_REPO, type DesignConfig, SETUP_COMMAND } from './config.js'

export interface CommandResult {
  readonly ok: boolean
  readonly out: string
}

export interface Probes {
  run(cmd: string, args: readonly string[]): CommandResult
  exists(file: string): boolean
}

export interface CheckResult {
  readonly id: 'gh-auth' | 'design-access' | 'design-clone' | 'figma-mcp'
  readonly ok: boolean
  readonly detail: string
  /** The command to run when `ok` is false. */
  readonly fix?: string
}

export const FIGMA_MCP_ADD = 'claude mcp add --transport http figma https://mcp.figma.com/mcp'

function ghChecks(probes: Probes): CheckResult[] {
  const auth = probes.run('gh', ['auth', 'status'])
  if (!auth.ok) {
    return [
      { id: 'gh-auth', ok: false, detail: 'gh is not signed in', fix: 'gh auth login' },
      {
        id: 'design-access',
        ok: false,
        detail: `cannot check ${DESIGN_REPO} without gh`,
        fix: 'gh auth login',
      },
    ]
  }
  const repo = probes.run('gh', ['repo', 'view', DESIGN_REPO, '--json', 'name'])
  return [
    { id: 'gh-auth', ok: true, detail: 'gh is signed in' },
    repo.ok
      ? { id: 'design-access', ok: true, detail: `${DESIGN_REPO} is readable` }
      : {
          id: 'design-access',
          ok: false,
          detail: `no read access to ${DESIGN_REPO}`,
          fix: `ask an owner to add your GitHub account to ${DESIGN_REPO}, then: gh auth refresh -s repo`,
        },
  ]
}

function cloneCheck(config: DesignConfig, probes: Probes): CheckResult {
  if (config.designDir === undefined) {
    return { id: 'design-clone', ok: false, detail: 'designDir is not set', fix: SETUP_COMMAND }
  }
  const ok = probes.exists(path.join(config.designDir, '.git'))
  return ok
    ? { id: 'design-clone', ok, detail: `design clone at ${config.designDir}` }
    : {
        id: 'design-clone',
        ok,
        detail: `no git clone at ${config.designDir}`,
        fix: `git clone https://github.com/${DESIGN_REPO}.git ${config.designDir}`,
      }
}

function figmaCheck(probes: Probes): CheckResult {
  const list = probes.run('claude', ['mcp', 'list'])
  if (list.ok && /figma/i.test(list.out)) {
    return { id: 'figma-mcp', ok: true, detail: 'a Figma MCP server is configured in Claude Code' }
  }
  return {
    id: 'figma-mcp',
    ok: false,
    detail: list.ok ? 'no Figma server in `claude mcp list`' : '`claude mcp list` did not run',
    fix: `${FIGMA_MCP_ADD}  (then sign in to Figma from Claude Code: /mcp)`,
  }
}

export function runChecks(config: DesignConfig, probes: Probes): CheckResult[] {
  return [...ghChecks(probes), cloneCheck(config, probes), figmaCheck(probes)]
}

export function formatChecks(results: readonly CheckResult[]): string {
  return results
    .map(
      (r) =>
        `${r.ok ? 'ok     ' : 'MISSING'} ${r.id.padEnd(16)} ${r.detail}${r.ok || !r.fix ? '' : `\n         run: ${r.fix}`}`,
    )
    .join('\n')
}
