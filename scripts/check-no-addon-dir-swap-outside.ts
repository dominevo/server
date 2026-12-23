#!/usr/bin/env tsx
/**
 * An installed addon folder is replaced only through `swapAddonDir`
 * (`packages/system/src/kernel/addon-dir-swap.ts`, D1219, planning#1449).
 *
 * A runner that starts while its folder is missing dies on `No package.json`.
 * The swap builds the new tree beside the folder, then moves it with two
 * renames under a journal, so the gap is as short as the filesystem allows and
 * a kill inside it is repaired at the next boot. A `rename` or `rm` of the live
 * folder anywhere else reopens the long gap.
 *
 * The rule: no `rename*` / `rm*` call takes an installed-addon-folder
 * identifier (`addonDir`, `legacyDir`, `liveDir`, `targetDir`, `packageDir`,
 * `installedDir`) or a bare `path.join(addonsDir, …)` as an argument, outside
 * `addon-dir-swap.ts`. Named exemptions below, each with its reason.
 * Textual: a path assembled under another name passes, which review catches.
 *
 * Usage: tsx scripts/check-no-addon-dir-swap-outside.ts
 */
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { walkSources } from './lib/walk-sources.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SCAN_ROOTS: readonly string[] = ['packages', 'server']

/** The one place that moves an installed addon folder. */
export const SWAP_FILE = 'packages/system/src/kernel/addon-dir-swap.ts'

/** A named exemption: one file, and why it may remove or move an addon folder. */
export interface AddonDirAllowance {
  readonly file: string
  readonly reason: string
}

export const ADDON_DIR_ALLOWLIST: readonly AddonDirAllowance[] = [
  {
    file: 'packages/system/src/kernel/addon-installer.ts',
    reason:
      'uninstall: the operator removed the package, so the folder goes away with its manifest entry (an in-flight update refuses it); the graveyard, backup pruning and `.staging` sweeps remove copies that are not the live folder',
  },
  {
    file: 'server/backend/src/agent/agent-undeploy.ts',
    reason: 'undeploy: the agent drops a package folder the hub no longer wants on it',
  },
  {
    file: 'packages/system/src/kernel/addon-residue.ts',
    reason:
      'residue quarantine: a half-written folder left by a kill is moved aside at boot, before any runner starts',
  },
]

export interface AddonDirViolation {
  readonly file: string
  readonly line: number
  readonly excerpt: string
}

const FS_CALL =
  /(?:(?<![\w$.])|\b(?:fs|fsp|promises|fsPromises)\.)(renameSync|rename|rmSync|rm|rmdirSync|rmdir|cpSync|cp)\s*\(/g

/** An argument that IS an installed addon folder: a known identifier, or `path.join(addonsDir, <name>)`. */
const ADDON_DIR_ARG =
  /^(?:addonDir|legacyDir|liveDir|targetDir|packageDir|installedDir|(?:this\.)?addonsDir|path\.join\(\s*(?:this\.)?addonsDir\s*,[^()]*\))$/

/** The top-level arguments of a call, trimmed. */
function splitArgs(args: string): string[] {
  const out: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < args.length; i++) {
    const ch = args[i]
    if (ch === '(' || ch === '{' || ch === '[') depth++
    else if (ch === ')' || ch === '}' || ch === ']') depth--
    else if (ch === ',' && depth === 0) {
      out.push(args.slice(start, i).trim())
      start = i + 1
    }
  }
  out.push(args.slice(start).trim())
  return out
}

function argumentsFrom(code: string, open: number): string {
  let depth = 0
  for (let i = open; i < code.length; i++) {
    const ch = code[i]
    if (ch === '(') depth++
    else if (ch === ')') {
      depth--
      if (depth === 0) return code.slice(open + 1, i)
    }
  }
  return code.slice(open + 1)
}

function lineOf(code: string, index: number): number {
  let line = 1
  for (let i = 0; i < index; i++) if (code[i] === '\n') line++
  return line
}

/** Every violation in one file's comment-stripped code. */
export function findAddonDirViolations(
  code: string,
  rel: string,
  allowlist: readonly AddonDirAllowance[] = ADDON_DIR_ALLOWLIST,
): AddonDirViolation[] {
  if (rel === SWAP_FILE || allowlist.some((a) => a.file === rel)) return []
  const out: AddonDirViolation[] = []
  for (const m of code.matchAll(FS_CALL)) {
    const at = m.index ?? 0
    const args = argumentsFrom(code, at + m[0].length - 1)
    // Only the first two arguments are paths (rename takes two).
    if (
      !splitArgs(args)
        .slice(0, 2)
        .some((a) => ADDON_DIR_ARG.test(a))
    )
      continue
    const start = code.lastIndexOf('\n', at) + 1
    const end = code.indexOf('\n', at)
    out.push({
      file: rel,
      line: lineOf(code, at),
      excerpt: code.slice(start, end === -1 ? undefined : end).trim(),
    })
  }
  return out
}

function main(): void {
  const files = walkSources(ROOT, SCAN_ROOTS)
  const violations = files.flatMap((f) => findAddonDirViolations(f.code, f.rel))
  if (violations.length === 0) {
    // eslint-disable-next-line no-console
    console.log(
      `check-no-addon-dir-swap-outside: OK — ${files.length} source files; no addon folder moved or removed outside addon-dir-swap.ts`,
    )
    return
  }
  // eslint-disable-next-line no-console
  console.error('check-no-addon-dir-swap-outside: FAILED\n')
  for (const v of violations) {
    // eslint-disable-next-line no-console
    console.error(`  - ${v.file}:${v.line} ${v.excerpt}`)
  }
  // eslint-disable-next-line no-console
  console.error(
    `\nAn installed addon folder is replaced only through swapAddonDir (${SWAP_FILE}, D1219): build the new tree beside it, then swap.\nA file that must remove or move one for another reason goes in ADDON_DIR_ALLOWLIST, with its reason.\n`,
  )
  process.exit(1)
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) main()
