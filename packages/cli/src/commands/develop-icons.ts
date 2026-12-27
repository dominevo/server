/** `dominevo develop icon-kit | check-icon | preview-icons | install-icon` over `@dominevo/develop`. */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { parseArgs } from 'node:util'
import {
  checkIcon,
  iconKit,
  type IconLook,
  ICON_LOOKS,
  ICON_TARGETS,
  installIcon,
  isIconLook,
  isIconTarget,
  MAX_ICON_BYTES,
  previewIcons,
  type ValidationFinding,
} from '@dominevo/develop'

function printJson(value: unknown): void {
  console.log(JSON.stringify(value, null, 2))
}

function printFindings(findings: readonly ValidationFinding[]): void {
  for (const f of findings) {
    const mark = f.level === 'error' ? '✘' : f.level === 'warn' ? '!' : '·'
    console.log(`${mark} [${f.code}] ${f.message}`)
  }
}

function readSvg(file: string): string {
  const { size } = fs.statSync(file)
  if (size > MAX_ICON_BYTES) {
    throw new Error(`${file} is ${size} bytes; an icon is at most ${MAX_ICON_BYTES}`)
  }
  return fs.readFileSync(file, 'utf8')
}

function parseLook(value: string | undefined): IconLook {
  const look = value ?? 'family'
  if (!isIconLook(look)) throw new Error(`--look must be one of: ${ICON_LOOKS.join(', ')}`)
  return look
}

export function cmdIconKit(args: readonly string[]): void {
  const { values, positionals } = parseArgs({
    args: [...args],
    options: { 'several-parts': { type: 'boolean' } },
    allowPositionals: true,
    strict: true,
  })
  printJson(
    iconKit({
      severalParts: values['several-parts'] === true,
      ...(positionals.length > 0 ? { examples: positionals } : {}),
    }),
  )
}

export function cmdCheckIcon(args: readonly string[]): void {
  const { values, positionals } = parseArgs({
    args: [...args],
    options: { look: { type: 'string' }, json: { type: 'boolean' } },
    allowPositionals: true,
    strict: true,
  })
  const file = positionals[0]
  if (!file) throw new Error('Usage: dominevo develop check-icon <file.svg> [--look family|brand]')
  const result = checkIcon(readSvg(file), parseLook(values.look))
  if (values.json === true) {
    printJson(result)
  } else {
    printFindings(result.findings)
    console.log(result.ok ? '✔ icon ok' : '✘ icon refused')
  }
  if (!result.ok) process.exitCode = 1
}

/** A label from a file name: `my-icon_2.svg` → `my-icon 2`. */
function labelOf(file: string): string {
  return path
    .basename(file, '.svg')
    .replace(/[^\p{L}\p{N} .,'()-]+/gu, ' ')
    .trim()
    .slice(0, 60)
}

export async function cmdPreviewIcons(args: readonly string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: [...args],
    options: {
      look: { type: 'string' },
      out: { type: 'string' },
      'no-family': { type: 'boolean' },
      json: { type: 'boolean' },
    },
    allowPositionals: true,
    strict: true,
  })
  if (positionals.length === 0) {
    throw new Error('Usage: dominevo develop preview-icons <file.svg>... [--out <dir>]')
  }
  const result = await previewIcons({
    proposals: positionals.map((file) => ({ label: labelOf(file), svg: readSvg(file) })),
    look: parseLook(values.look),
    withFamily: values['no-family'] !== true,
    ...(values.out !== undefined ? { outDir: path.resolve(values.out) } : {}),
  })
  if (values.json === true) {
    printJson(result)
  } else {
    for (const proposal of result.proposals) {
      console.log(`${proposal.ok ? '✔' : '✘'} ${proposal.label}`)
      printFindings(proposal.findings)
    }
    if (result.pngFile !== null) console.log(`PNG   ${result.pngFile}`)
    if (result.htmlFile !== null) console.log(`HTML  ${result.htmlFile}`)
    if (result.renderer.status === 'not-available') {
      console.log(
        `No PNG: ${result.renderer.package} is not available. To add it: ${result.renderer.install}`,
      )
    }
  }
  if (!result.ok) process.exitCode = 1
}

export function cmdInstallIcon(args: readonly string[]): void {
  const { values, positionals } = parseArgs({
    args: [...args],
    options: {
      addon: { type: 'string' },
      target: { type: 'string' },
      look: { type: 'string' },
      asset: { type: 'string' },
      'addon-id': { type: 'string' },
      overwrite: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      json: { type: 'boolean' },
    },
    allowPositionals: true,
    strict: true,
  })
  const file = positionals[0]
  if (!file || values.addon === undefined || values.target === undefined) {
    throw new Error(
      'Usage: dominevo develop install-icon <file.svg> --addon <dir> --target app|addon',
    )
  }
  if (!isIconTarget(values.target)) {
    throw new Error(`--target must be one of: ${ICON_TARGETS.join(', ')}`)
  }
  const result = installIcon({
    addonDir: path.resolve(values.addon),
    svg: readSvg(file),
    target: values.target,
    look: parseLook(values.look),
    ...(values.asset !== undefined ? { asset: values.asset } : {}),
    ...(values['addon-id'] !== undefined ? { addonId: values['addon-id'] } : {}),
    overwrite: values.overwrite === true,
    dryRun: values['dry-run'] === true,
  })
  if (values.json === true) {
    printJson(result)
  } else {
    printFindings(result.findings)
    if (result.ok) {
      console.log(values['dry-run'] === true ? '[dry-run] would write' : 'Wrote')
      for (const written of result.filesWritten) console.log(`  + ${written}`)
      if (!result.connected) console.log('! the app does not use the icon yet: do the first step')
      console.log('\nNext:')
      for (const step of result.nextSteps) console.log(`  - ${step}`)
    } else {
      console.log('✘ nothing written')
    }
  }
  if (!result.ok) process.exitCode = 1
}
