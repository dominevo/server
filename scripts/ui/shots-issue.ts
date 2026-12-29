#!/usr/bin/env tsx
/**
 * npm run ui:shots:issue -- <issue> --label <baseline|final|…> [--design-dir <dir>]
 *     [--commit] [--push] [--comment] [--replace] [ui:shots args]
 *
 * Runs `ui:shots` (desktop + phone, dark + light by default), copies the PNGs to
 * `<designDir>/design/<issue>/<label>/` and prints the issue comment. Every
 * further side effect is opt-in: --commit commits in the design clone, --push
 * pushes (and implies --commit), --comment posts. A label directory that holds
 * files this tool did not produce is refused unless --replace.
 * designDir comes from its flag, else `~/.dominevo/design.json` (`npm run design:setup`).
 * The pictures are of made-up data only: dominevo/design is read from outside. For the same reason --commit,
 * --push and --comment stop before anything is written when a name holds private data.
 */
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { DESIGN_REPO, designConfigPath, expandPath, loadDesignConfig } from '../design/config.js'
import {
  actionsFor,
  commentBody,
  foreignFiles,
  commitMessage,
  parseIssueArgs,
  parseShots,
  privateInShots,
  resolveDesignDir,
  scratchDir,
  shotsArgv,
  targetDir,
} from './lib/shots-issue.js'

const ROOT = path.resolve(import.meta.dirname, '..', '..')

function fail(message: string): never {
  process.stderr.write(`ui:shots:issue: ${message}\n`)
  process.exit(2)
}

function run(cmd: string, args: readonly string[], cwd: string, input?: string): boolean {
  const r = spawnSync(cmd, [...args], {
    cwd,
    stdio: input === undefined ? 'inherit' : ['pipe', 'inherit', 'inherit'],
    input,
    encoding: 'utf8',
  })
  return r.status === 0
}

function must(cmd: string, args: readonly string[], cwd: string, input?: string): void {
  if (!run(cmd, args, cwd, input)) fail(`${cmd} ${args[0] ?? ''} failed`)
}

function main(): void {
  const args = parseIssueArgs(process.argv.slice(2))
  if (typeof args === 'string') fail(args)
  const loaded = loadDesignConfig(designConfigPath())
  if (!loaded.ok) fail(loaded.error)
  const clone = resolveDesignDir(args, loaded.value)
  if (!clone.ok) fail(clone.error)
  const designDir = expandPath(clone.value)
  if (!fs.existsSync(path.join(designDir, '.git')))
    fail(`${designDir} is not a git clone of ${DESIGN_REPO}`)

  const dest = targetDir(designDir, args.issue, args.label)
  const foreign = fs.existsSync(dest) ? foreignFiles(fs.readdirSync(dest)) : []
  if (foreign.length > 0 && !args.replace) {
    fail(
      `${dest} holds files this tool did not produce (${foreign.slice(0, 3).join(', ')}); move them or pass --replace to wipe the directory`,
    )
  }

  const scratch = scratchDir(ROOT, args.issue, args.label)
  must('npx', ['tsx', 'scripts/ui/shots/cli.ts', ...shotsArgv(args, loaded.value, scratch)], ROOT)

  const files = parseShots(fs.readdirSync(scratch)).map((s) => s.file)
  const actions = actionsFor(args)
  const leaks = actions.commit || actions.comment ? privateInShots(args.label, files) : []
  if (leaks.length > 0)
    fail(
      `private data in the label or the file names, nothing written (${leaks.join(', ')}): change --label or --route`,
    )

  if (args.replace) fs.rmSync(dest, { recursive: true, force: true })
  fs.mkdirSync(dest, { recursive: true })
  for (const stale of fs.readdirSync(dest)) fs.rmSync(path.join(dest, stale))
  for (const f of files) fs.copyFileSync(path.join(scratch, f), path.join(dest, f))
  process.stdout.write(`wrote ${files.length} file(s) to ${dest}\n`)

  const rel = path.relative(designDir, dest)
  const message = commitMessage(args.issue, args.label)
  if (actions.commit) {
    must('git', ['add', '--', rel], designDir)
    must('git', ['commit', '-m', message, '--', rel], designDir)
  } else {
    process.stdout.write(
      `(not committed: pass --commit)\nwould run in ${designDir}: git add -- ${rel} && git commit -m "${message}" -- ${rel}\n`,
    )
  }
  if (actions.push && !run('git', ['push'], designDir)) {
    process.stderr.write(
      `ui:shots:issue: push failed; the commit is kept locally. Retry: git -C ${designDir} push\n`,
    )
    process.exitCode = 1
  }

  const body = commentBody(args.issue, args.label, files)
  process.stdout.write(`\n${body}`)
  if (actions.comment) {
    if (!actions.push) {
      process.stdout.write(
        '(note: the images are not pushed, so the links will not resolve until you push)\n',
      )
    }
    must(
      'gh',
      ['issue', 'comment', String(args.issue), '--repo', DESIGN_REPO, '--body-file', '-'],
      ROOT,
      body,
    )
  } else process.stdout.write('(not posted: pass --comment to post this on the issue)\n')
  if (!actions.push) process.stdout.write('(not pushed: pass --push)\n')
}

main()
