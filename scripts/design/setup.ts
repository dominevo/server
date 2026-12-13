#!/usr/bin/env tsx
/**
 * `npm run design:setup`: write `~/.dominevo/design.json`, then check the
 * credentials the design tools use. Every prompt has a flag, so it also runs
 * without a terminal: --planning-dir, --hub, --figma-file, --viewport (repeatable),
 * --yes (accept the current values, ask nothing).
 */
import * as readline from 'node:readline/promises'
import { formatChecks, runChecks } from './checks.js'
import {
  type DesignConfig,
  designConfigPath,
  expandPath,
  loadDesignConfig,
  saveDesignConfig,
  viewportProblem,
} from './config.js'
import { realProbes } from './probes.js'

interface SetupFlags {
  readonly planningDir?: string
  readonly hubUrl?: string
  readonly figmaFileUrl?: string
  readonly viewports: readonly string[]
  readonly yes: boolean
}

export function parseSetupFlags(argv: readonly string[]): SetupFlags | string {
  const viewports: string[] = []
  const values: Record<string, string> = {}
  let yes = false
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? ''
    if (arg === '--yes') {
      yes = true
      continue
    }
    const eq = arg.indexOf('=')
    const flag = eq === -1 ? arg : arg.slice(0, eq)
    const value = eq === -1 ? argv[++i] : arg.slice(eq + 1)
    if (value === undefined) return `${flag} needs a value`
    if (flag === '--viewport') viewports.push(value)
    else if (['--planning-dir', '--hub', '--figma-file'].includes(flag)) values[flag] = value
    else return `unknown flag ${flag}`
  }
  return {
    planningDir: values['--planning-dir'],
    hubUrl: values['--hub'],
    figmaFileUrl: values['--figma-file'],
    viewports,
    yes,
  }
}

async function ask(
  rl: readline.Interface,
  question: string,
  current: string | undefined,
): Promise<string | undefined> {
  const answer = (await rl.question(`${question}${current ? ` [${current}]` : ''}: `)).trim()
  return answer !== '' ? answer : current
}

async function main(): Promise<void> {
  const flags = parseSetupFlags(process.argv.slice(2))
  if (typeof flags === 'string') {
    process.stderr.write(`design:setup: ${flags}\n`)
    process.exit(2)
  }
  const file = designConfigPath()
  const loaded = loadDesignConfig(file)
  const current: DesignConfig = loaded.ok ? loaded.value : {}
  const interactive = !flags.yes && process.stdin.isTTY === true
  const rl = interactive
    ? readline.createInterface({ input: process.stdin, output: process.stdout })
    : null
  const pick = async (
    flag: string | undefined,
    question: string,
    cur: string | undefined,
  ): Promise<string | undefined> => flag ?? (rl ? await ask(rl, question, cur) : cur)
  const planningDir = await pick(
    flags.planningDir,
    'Path of your clone of dominevo/planning',
    current.planningDir,
  )
  const hubUrl = await pick(
    flags.hubUrl,
    'Hub URL for live shots (blank for fixture shots only)',
    current.hubUrl,
  )
  const figmaFileUrl = await pick(
    flags.figmaFileUrl,
    'Figma team library file URL',
    current.figmaFileUrl,
  )
  const viewportsRaw =
    flags.viewports.length > 0
      ? flags.viewports.join(',')
      : await pick(
          undefined,
          'Default viewports, comma separated (blank: 1440x900,390x844)',
          current.defaultViewports?.join(','),
        )
  rl?.close()
  const defaultViewports = viewportsRaw ? viewportsRaw.split(',').map((v) => v.trim()) : undefined
  const problem = viewportProblem(defaultViewports ?? [])
  if (problem !== null) {
    process.stderr.write(`design:setup: ${problem}\n`)
    process.exit(2)
  }
  const next: DesignConfig = {
    ...(planningDir ? { planningDir: expandPath(planningDir) } : {}),
    ...(hubUrl ? { hubUrl } : {}),
    ...(figmaFileUrl ? { figmaFileUrl } : {}),
    ...(defaultViewports ? { defaultViewports } : {}),
  }
  saveDesignConfig(file, next)
  process.stdout.write(
    `wrote ${file} (paths and URLs only, no credentials)\n${formatChecks(runChecks(next, realProbes()))}\n`,
  )
}

main().catch((err: unknown) => {
  process.stderr.write(`design:setup: ${err instanceof Error ? err.message : String(err)}\n`)
  process.exit(1)
})
