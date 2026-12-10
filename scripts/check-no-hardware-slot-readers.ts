#!/usr/bin/env tsx
/**
 * No code reads the legacy `gpu` / `gpus` / `npu` / `coral` / `nvidia` slots of
 * a hardware report outside the compat boundary (D1137, planning#1002).
 *
 * A node's compute is ONE inventory of openable units. The single slots on
 * `HardwareInfo` are what an older node still reports; the only code that may
 * READ them is the adapter that turns them into units
 * (`available-devices.ts`), the probe that produces them from an inventory
 * (`compute-inventory.ts`, `platform-scorer.ts`, the Windows / compute probes)
 * and the schema that carries them. Everything else asks the units
 * (`unitsOfSlots`, `hasUnit`, `findUnit`, `integratedGpuOfUnits`).
 *
 * Textual, like the other guards: a read is a receiver named `hardware`,
 * `hardwareInfo`, `probed`, `slots`, `inference` or a short name
 * (`h`, `hw`, `hi`), optionally `.value` / `?.`, followed by one of the slot names;
 * or a destructure of one of those slots from such a receiver or a parameter
 * typed as a hardware report. A longer, differently named receiver is not seen;
 * code review owns that. Specs are not scanned. Comment-only lines
 * are skipped.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const SLOTS = '(?:gpu|gpus|npu|coral|nvidia)'
/** A receiver that holds a hardware report: a long name or a short one (`h`, `hw`, `hi`). */
const RECEIVER = '(?:hardware|hardwareInfo|hwInfo|probed|slots|inference|h|hw|hi)'
const REPORT_TYPE = '(?:HardwareInfo|KernelInferenceHardware|ProbedHardware|HardwareSlots)'

const SLOT_READ = new RegExp(
  [
    // `hw.gpu`, `h?.nvidia`, `hardware.value.coral`
    `\\b${RECEIVER}(?:\\.value)?\\??\\.${SLOTS}\\b`,
    // `const { gpu, npu } = hw`
    `\\{[^}]*\\b${SLOTS}\\b[^}]*\\}\\s*=\\s*${RECEIVER}\\b`,
    // `({ gpu }: HardwareInfo)`
    `\\{[^}]*\\b${SLOTS}\\b[^}]*\\}\\s*:\\s*${REPORT_TYPE}\\b`,
  ].join('|'),
)

/** The compat boundary, the producers of the slots, and the schema that carries them. */
export const ALLOWED = new Set([
  'packages/types/src/inference/available-devices.ts',
  'packages/types/src/inference/compute-inventory.ts',
  'packages/types/src/capabilities/platform-probe.cap.ts',
  'packages/system/src/builtins/platform-probe/platform-scorer.ts',
  'packages/system/src/builtins/platform-probe/compute-inventory-probe.ts',
  'packages/system/src/builtins/platform-probe/windows-hardware.ts',
])

const SKIP_DIRS = new Set([
  'dist',
  'node_modules',
  '.git',
  'coverage',
  'generated',
  '__tests__',
  '__mocks__',
])
const SOURCE_RE = /\.(?:ts|tsx|mts|cts)$/
const NON_RUNTIME_RE = /\.(?:spec|test|d)\.(?:ts|tsx|mts|cts)$/

function walk(dir: string, out: string[]): void {
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return
  }
  for (const name of entries) {
    if (SKIP_DIRS.has(name)) continue
    const full = path.join(dir, name)
    const stat = statSync(full)
    if (stat.isDirectory()) walk(full, out)
    else if (SOURCE_RE.test(name) && !NON_RUNTIME_RE.test(name)) out.push(full)
  }
}

function runtimeRoots(): string[] {
  const roots = [path.join(ROOT, 'server/backend/src')]
  for (const pkg of readdirSync(path.join(ROOT, 'packages'))) {
    roots.push(path.join(ROOT, 'packages', pkg, 'src'))
  }
  return roots
}

function isCommentLine(text: string): boolean {
  const t = text.trimStart()
  return t.startsWith('*') || t.startsWith('//') || t.startsWith('/*')
}

export interface SlotReaderFinding {
  readonly file: string
  readonly line: number
  readonly text: string
}

export function findSlotReaders(
  files: readonly { readonly rel: string; readonly content: string }[],
  allowed: ReadonlySet<string> = ALLOWED,
): SlotReaderFinding[] {
  const findings: SlotReaderFinding[] = []
  for (const { rel, content } of files) {
    if (allowed.has(rel)) continue
    for (const [i, text] of content.split('\n').entries()) {
      if (isCommentLine(text)) continue
      if (SLOT_READ.test(text)) findings.push({ file: rel, line: i + 1, text: text.trim() })
    }
  }
  return findings
}

function main(): void {
  const paths: string[] = []
  for (const root of runtimeRoots()) walk(root, paths)
  const files = paths.map((p) => ({
    rel: path.relative(ROOT, p).split(path.sep).join('/'),
    content: readFileSync(p, 'utf-8'),
  }))
  const findings = findSlotReaders(files)
  if (findings.length === 0) {
    console.log(
      `check-no-hardware-slot-readers: ${files.length} runtime files, no slot read outside the compat boundary`,
    )
    return
  }
  console.error(
    'check-no-hardware-slot-readers: a node compute is one inventory of units (D1137). Ask the units ' +
      '(unitsOfSlots / hasUnit / findUnit / integratedGpuOfUnits), never the gpu/npu/coral/nvidia slots:',
  )
  for (const f of findings) console.error(`  ${f.file}:${f.line}  ${f.text}`)
  process.exit(1)
}

if (
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  main()
}
