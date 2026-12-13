#!/usr/bin/env tsx
/**
 * npm run ui:shots:issue -- <issue> --label <baseline|final|…> [--planning-dir <dir>]
 *     [--live | --hub <url>] [--push] [--comment] [ui:shots args]
 *
 * Runs `ui:shots` (desktop + phone, dark + light by default), copies the PNGs to
 * `<planningDir>/design/<issue>/<label>/`, commits them there, and prints the
 * issue comment. It pushes only with --push and posts only with --comment.
 * planningDir and the hub come from flags, else `~/.dominevo/design.json`
 * (`npm run design:setup`).
 */
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { designConfigPath, expandPath, loadDesignConfig, PLANNING_REPO } from '../design/config.js'
import {
  actionsFor,
  commentBody,
  commitMessage,
  parseIssueArgs,
  parseShots,
  resolveLiveHub,
  resolvePlanningDir,
  scratchDir,
  shotsArgv,
  targetDir,
} from './lib/shots-issue.js'

const ROOT = path.resolve(import.meta.dirname, '..', '..')

function fail(message: string): never {
  process.stderr.write(`ui:shots:issue: ${message}\n`)
  process.exit(2)
}

function run(cmd: string, args: readonly string[], cwd: string, input?: string): void {
  const r = spawnSync(cmd, [...args], {
    cwd,
    stdio: input === undefined ? 'inherit' : ['pipe', 'inherit', 'inherit'],
    input,
    encoding: 'utf8',
  })
  if (r.status !== 0) fail(`${cmd} ${args[0] ?? ''} failed`)
}

function main(): void {
  const args = parseIssueArgs(process.argv.slice(2))
  if (typeof args === 'string') fail(args)
  const loaded = loadDesignConfig(designConfigPath())
  if (!loaded.ok) fail(loaded.error)
  const planning = resolvePlanningDir(args, loaded.value)
  if (!planning.ok) fail(planning.error)
  const hub = resolveLiveHub(args, loaded.value)
  if (hub !== null && !hub.ok) fail(hub.error)
  const planningDir = expandPath(planning.value)
  if (!fs.existsSync(path.join(planningDir, '.git')))
    fail(`${planningDir} is not a git clone of ${PLANNING_REPO}`)

  const scratch = scratchDir(ROOT, args.issue, args.label)
  run('npx', ['tsx', 'scripts/ui/shots/cli.ts', ...shotsArgv(args, loaded.value, scratch)], ROOT)

  const dest = targetDir(planningDir, args.issue, args.label)
  fs.rmSync(dest, { recursive: true, force: true })
  fs.mkdirSync(dest, { recursive: true })
  const files = parseShots(fs.readdirSync(scratch)).map((s) => s.file)
  for (const f of files) fs.copyFileSync(path.join(scratch, f), path.join(dest, f))

  const actions = actionsFor(args)
  const rel = path.relative(planningDir, dest)
  run('git', ['add', '--', rel], planningDir)
  run('git', ['commit', '-m', commitMessage(args.issue, args.label), '--', rel], planningDir)
  if (actions.push) run('git', ['push'], planningDir)

  const body = commentBody(args.issue, args.label, files)
  process.stdout.write(`\n${body}`)
  if (actions.comment)
    run(
      'gh',
      ['issue', 'comment', String(args.issue), '--repo', PLANNING_REPO, '--body-file', '-'],
      ROOT,
      body,
    )
  else process.stdout.write('(not posted: pass --comment to post this on the issue)\n')
  if (!actions.push) process.stdout.write('(not pushed: pass --push)\n')
}

main()
