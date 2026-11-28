#!/usr/bin/env tsx
/**
 * No `camstack` (any casing) in a tracked file or file name: the product is
 * Dominevo, and every persisted or on-the-wire name follows it — `dominevo.db`,
 * `x-dominevo-*` headers, `dominevo_*` cookies, `dominevo://`, the `dominevo`
 * manifest key. There is no fallback to the old names; a running node moves its
 * data through the migration tool, not through code that reads both.
 *
 * Textual, over the tracked files. Two kinds of exception:
 *
 * - paths that keep the old name on purpose (history, the rename tooling,
 *   operator tooling renamed separately, the viewer submodule, the bundled
 *   viewer assets, and the few guards that NAME the retired names to refuse them);
 * - tokens that are not the product: the viewer submodule path (`camstack/src/…`,
 *   `submodule update --init camstack`) and the external notification-app
 *   domain `camstack.zentik.app`, which DNS outside this repo still serves.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export const ALLOWED_PATHS: readonly RegExp[] = [
  /^scripts\/rename\//,
  /^docs\/decisions\//,
  /^docs\/design\//,
  /(^|\/)CHANGELOG[^/]*$/,
  /(^|\/)package-lock\.json$/,
  /^packages\/addon-pipeline-orchestrator\/assets\/viewer\//,
  /^camstack$/,
  /^\.gitmodules$/,
  /^\.claude\//,
  /^\.cursor\//,
  /^\.mcp\.json$/,
  // Guards that name the retired names in order to refuse them (and the page generated from their headers).
  /^docs\/reference\/guards\.md$/,
  /^scripts\/check-no-camstack\.ts$/,
  /^scripts\/__tests__\/check-no-camstack\.spec\.ts$/,
  /^scripts\/check-no-legacy-product-env\.ts$/,
  /^scripts\/__tests__\/check-no-legacy-product-env\.spec\.ts$/,
  /^scripts\/check-npm-orphan-packages\.ts$/,
  /^scripts\/check-viewer-pin-resolves\.ts$/,
]

/** Tokens that contain the word without being the product. */
const ALLOWED_TOKENS: readonly RegExp[] = [
  /camstack\.zentik\.app/gi,
  /adr-\d{4}-[a-z0-9-]*camstack[a-z0-9-]*\.md/g, //                                   a link to an ADR whose file name carries the old name
  // Derivation inputs frozen on purpose: HomeKit accessory uuids and MACs are
  // hashes of these strings, and the retired MQTT ciphertext is keyed by this
  // salt. Renaming one re-pairs every bridge / loses the old secrets, and no
  // file rename can migrate a hash.
  /camstack:(?:hap|camera|device|bridge|test)\b/g,
  /camstack-mqtt-broker:v1/g,
  /check-no-camstack/g, //                                                 this guard, named where it is wired
  // The viewer submodule path.
  /(?<![A-Za-z0-9_@.-])(?<!viewer\/)(?<!api\/)camstack\/(?![A-Za-z0-9_${-])(?!(?:server|addon-x|addon-examples|docs|viewer|unraid-templates|proxmox|camstack-server)\b)/g,
  /(?<![A-Za-z0-9_@.-])(?<!viewer\/)(?<!api\/)camstack\/(?=(?:src|srcV2|embed|node_modules|README\.md|scripts|package\.json|locales|app)(?![A-Za-z0-9_-]))/g,
  /\bcd camstack(?![A-Za-z0-9_/-])/g,
  /--init camstack(?![A-Za-z0-9_/-])/g,
  /`camstack` submodule/g,
  /\bjoin\((?:ROOT|root), 'camstack'\)/g,
  /\['ls-tree', ref, 'camstack'\]/g,
  /\[\s*'add',\s*'camstack',/g,
  /\^camstack\$/g,
  /(?<='coverage',\n {2})'camstack',/g,
]

export interface CamstackFinding {
  readonly file: string
  readonly line: number
  readonly text: string
}

export function findCamstack(
  files: readonly { readonly rel: string; readonly content: string }[],
): CamstackFinding[] {
  const findings: CamstackFinding[] = []
  for (const { rel, content } of files) {
    if (ALLOWED_PATHS.some((re) => re.test(rel))) continue
    if (/camstack/i.test(rel)) findings.push({ file: rel, line: 0, text: '(file name)' })
    let scrubbed = content
    for (const token of ALLOWED_TOKENS) {
      scrubbed = scrubbed.replace(token, (m) => '_'.repeat(m.length))
    }
    const original = content.split('\n')
    for (const [i, text] of scrubbed.split('\n').entries()) {
      if (/camstack/i.test(text)) {
        findings.push({ file: rel, line: i + 1, text: (original[i] ?? '').trim().slice(0, 140) })
      }
    }
  }
  return findings
}

function trackedFiles(): string[] {
  const out = execFileSync('git', ['ls-files', '-z'], {
    cwd: ROOT,
    encoding: 'utf-8',
    maxBuffer: 256 * 1024 * 1024,
  })
  return out.split('\0').filter((f) => f !== '')
}

function main(): void {
  const files: { rel: string; content: string }[] = []
  for (const rel of trackedFiles()) {
    let buf: Buffer
    try {
      buf = readFileSync(path.join(ROOT, rel))
    } catch {
      files.push({ rel, content: '' })
      continue
    }
    files.push({ rel, content: buf.subarray(0, 4096).includes(0) ? '' : buf.toString('utf-8') })
  }
  const findings = findCamstack(files)
  if (findings.length === 0) {
    console.log(`check-no-camstack: ${files.length} tracked files, no camstack name`)
    return
  }
  console.error(
    'check-no-camstack: the product is Dominevo — rename these (no fallback to the old name):',
  )
  for (const f of findings.slice(0, 200)) console.error(`  ${f.file}:${f.line}  ${f.text}`)
  if (findings.length > 200) console.error(`  … and ${findings.length - 200} more`)
  process.exit(1)
}

if (
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  main()
}
