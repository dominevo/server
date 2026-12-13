/**
 * The environment checks behind `design:setup` and `design:doctor`. Each probe
 * is injected, so the specs use no network and no real machine state. A check
 * only REPORTS: when something is missing it carries the exact command the
 * user must run; nothing here logs in, stores a credential or writes a file.
 */
import * as path from 'node:path'
import { type DesignConfig, PLANNING_REPO, SETUP_COMMAND } from './config.js'

export interface CommandResult {
  readonly ok: boolean
  readonly out: string
}

export interface Probes {
  run(cmd: string, args: readonly string[]): CommandResult
  exists(file: string): boolean
  /** True when `dominevo login <host>` has left a session for this hub. */
  hubSession(hubUrl: string): boolean
}

export interface CheckResult {
  readonly id: 'gh-auth' | 'planning-access' | 'planning-clone' | 'hub-session' | 'figma-mcp'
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
        id: 'planning-access',
        ok: false,
        detail: `cannot check ${PLANNING_REPO} without gh`,
        fix: 'gh auth login',
      },
    ]
  }
  const repo = probes.run('gh', ['repo', 'view', PLANNING_REPO, '--json', 'name'])
  return [
    { id: 'gh-auth', ok: true, detail: 'gh is signed in' },
    repo.ok
      ? { id: 'planning-access', ok: true, detail: `${PLANNING_REPO} is readable` }
      : {
          id: 'planning-access',
          ok: false,
          detail: `no read access to ${PLANNING_REPO}`,
          fix: `ask an owner to add your GitHub account to ${PLANNING_REPO}, then: gh auth refresh -s repo`,
        },
  ]
}

function cloneCheck(config: DesignConfig, probes: Probes): CheckResult {
  if (config.planningDir === undefined) {
    return { id: 'planning-clone', ok: false, detail: 'planningDir is not set', fix: SETUP_COMMAND }
  }
  const ok = probes.exists(path.join(config.planningDir, '.git'))
  return ok
    ? { id: 'planning-clone', ok, detail: `planning clone at ${config.planningDir}` }
    : {
        id: 'planning-clone',
        ok,
        detail: `no git clone at ${config.planningDir}`,
        fix: `git clone https://github.com/${PLANNING_REPO}.git ${config.planningDir}`,
      }
}

function hubCheck(config: DesignConfig, probes: Probes): CheckResult {
  if (config.hubUrl === undefined) {
    return { id: 'hub-session', ok: true, detail: 'no hub configured (fixture shots only)' }
  }
  const ok = probes.hubSession(config.hubUrl)
  return ok
    ? { id: 'hub-session', ok, detail: `a session exists for ${config.hubUrl}` }
    : {
        id: 'hub-session',
        ok,
        detail: `no session for ${config.hubUrl}`,
        fix: `dominevo login ${config.hubUrl}`,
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
  return [
    ...ghChecks(probes),
    cloneCheck(config, probes),
    hubCheck(config, probes),
    figmaCheck(probes),
  ]
}

export function formatChecks(results: readonly CheckResult[]): string {
  return results
    .map(
      (r) =>
        `${r.ok ? 'ok     ' : 'MISSING'} ${r.id.padEnd(16)} ${r.detail}${r.ok || !r.fix ? '' : `\n         run: ${r.fix}`}`,
    )
    .join('\n')
}
