import * as fs from 'node:fs'
import * as path from 'node:path'
import type { ValidationFinding } from '../types.js'
import { asRecord, readJsonFile } from '../workspace.js'
import { isIconAssetPath, listSources, resolveInside, writeInside } from './addon-files.js'
import { checkParsedIcon } from './check.js'
import { parseIcon } from './parse.js'
import { printIcon } from './print.js'
import type { IconLook } from './types.js'

/** `app`: the icon of an app in the shell. `addon`: the addon's own icon in its manifest. */
export const ICON_TARGETS = ['app', 'addon'] as const
export type IconTarget = (typeof ICON_TARGETS)[number]

export function isIconTarget(value: string): value is IconTarget {
  return ICON_TARGETS.some((target) => target === value)
}

const DEFAULT_ASSET: Readonly<Record<IconTarget, string>> = {
  app: 'assets/app-icon.svg',
  addon: 'assets/icon.svg',
}

export interface InstallIconOptions {
  /** The addon's own directory, the one with its package.json. Nothing outside it is written. */
  readonly addonDir: string
  readonly svg: string
  readonly target: IconTarget
  readonly look?: IconLook
  /** Default `assets/app-icon.svg` or `assets/icon.svg`. */
  readonly asset?: string
  /** `addon` target: which manifest entry, when the package has several. */
  readonly addonId?: string
  /** Replace an icon that is already there. */
  readonly overwrite?: boolean
  readonly dryRun?: boolean
}

export interface InstallIconResult {
  readonly ok: boolean
  readonly asset: string
  /** The check of the SVG, and the reason when nothing was written. */
  readonly findings: readonly ValidationFinding[]
  /** Paths relative to the addon; on a dry run, the ones that would be written. */
  readonly filesWritten: readonly string[]
  readonly nextSteps: readonly string[]
}

interface FileEdit {
  readonly path: string
  readonly content: string
}

/** A change to the addon, or why it cannot be made without `overwrite`. */
type Plan =
  | {
      readonly kind: 'edits'
      readonly edits: readonly FileEdit[]
      readonly steps: readonly string[]
    }
  | { readonly kind: 'refused'; readonly code: string; readonly message: string }

const APP_ICON_LITERAL = /\bicon:\s*\{\s*kind:\s*'(glyph|image)'[^{}]*\}/g
const APP_SOURCE_MARK = /\bAppDeclaration\b|app-source/

function printJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`
}

/** npm drops the asset unless `files` covers it; no `files` list ships everything. */
function withAssetShipped(
  manifest: Readonly<Record<string, unknown>>,
  asset: string,
): Readonly<Record<string, unknown>> {
  const files = manifest['files']
  if (!Array.isArray(files)) return manifest
  const covered = files.some((entry) => {
    const clean = String(entry)
      .replace(/^\.\//, '')
      .replace(/\/(?:\*\*?(?:\/\*)?)?$/, '')
    return asset === clean || asset.startsWith(`${clean}/`)
  })
  return covered ? manifest : { ...manifest, files: [...files, 'assets'] }
}

function planAddonIcon(
  manifest: Readonly<Record<string, unknown>>,
  asset: string,
  options: InstallIconOptions,
): Plan {
  const dominevo = asRecord(manifest['dominevo']) ?? {}
  const addons: readonly unknown[] = Array.isArray(dominevo['addons']) ? dominevo['addons'] : []
  const ids = addons.map((entry) => String(asRecord(entry)?.['id'] ?? ''))
  const id = options.addonId ?? (ids.length === 1 ? ids[0] : undefined)
  if (id === undefined || !ids.includes(id)) {
    throw new Error(`addonId must be one of: ${ids.join(', ')}`)
  }
  const current = asRecord(addons[ids.indexOf(id)])?.['icon']
  if (current !== undefined && current !== asset && options.overwrite !== true) {
    return {
      kind: 'refused',
      code: 'icon-exists',
      message: `${id} already has the icon ${JSON.stringify(current)}: pass overwrite to replace it`,
    }
  }
  const next = addons.map((entry) => {
    const record = asRecord(entry)
    return record?.['id'] === id ? { ...record, icon: asset } : entry
  })
  const edited = withAssetShipped({ ...manifest, dominevo: { ...dominevo, addons: next } }, asset)
  return { kind: 'edits', edits: [{ path: 'package.json', content: printJson(edited) }], steps: [] }
}

function planAppIcon(
  root: string,
  manifest: Readonly<Record<string, unknown>>,
  asset: string,
  options: InstallIconOptions,
): Plan {
  const shipped = withAssetShipped(manifest, asset)
  const manifestEdits =
    shipped === manifest ? [] : [{ path: 'package.json', content: printJson(shipped) }]
  const literal = `icon: { kind: 'image', asset: '${asset}' }`

  const found = listSources(root).flatMap((file) => {
    const text = fs.readFileSync(path.join(root, file), 'utf8')
    if (!APP_SOURCE_MARK.test(text)) return []
    return [...text.matchAll(APP_ICON_LITERAL)].map((match) => ({ file, text, match }))
  })
  const only = found.length === 1 ? found[0] : undefined
  if (!only) {
    const where =
      found.length === 0
        ? 'no app icon literal was found under src'
        : `several app icons were found (${[...new Set(found.map((f) => f.file))].join(', ')})`
    return { kind: 'edits', edits: manifestEdits, steps: [`${where}: set ${literal} by hand`] }
  }

  const [written, kind] = only.match
  if (written.includes(`'${asset}'`)) return { kind: 'edits', edits: manifestEdits, steps: [] }
  if (kind === 'image' && options.overwrite !== true) {
    return {
      kind: 'refused',
      code: 'icon-exists',
      message: `${only.file} already has an image icon: pass overwrite to replace it`,
    }
  }
  const start = only.match.index
  const content = only.text.slice(0, start) + literal + only.text.slice(start + written.length)
  return { kind: 'edits', edits: [...manifestEdits, { path: only.file, content }], steps: [] }
}

function openAddon(addonDir: string): {
  readonly root: string
  readonly manifest: Readonly<Record<string, unknown>>
} {
  if (!path.isAbsolute(addonDir)) throw new Error('addonDir must be an absolute path')
  if (!fs.statSync(addonDir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`not a directory: ${addonDir}`)
  }
  const root = fs.realpathSync(addonDir)
  const manifest = readJsonFile(resolveInside(root, 'package.json'))
  const addons = asRecord(manifest?.['dominevo'])?.['addons']
  if (!manifest || !Array.isArray(addons) || addons.length === 0) {
    throw new Error(`${addonDir} is not an addon: its package.json has no dominevo.addons[]`)
  }
  return { root, manifest }
}

/**
 * Checks the SVG, writes it into the addon and points the addon at it. Nothing
 * is written unless every part can be, and an existing icon stays without `overwrite`.
 */
export function installIcon(options: InstallIconOptions): InstallIconResult {
  const asset = options.asset ?? DEFAULT_ASSET[options.target]
  if (!isIconAssetPath(asset)) throw new Error('asset must look like assets/<name>.svg')
  const { root, manifest } = openAddon(options.addonDir)

  const refused = (findings: readonly ValidationFinding[]): InstallIconResult => ({
    ok: false,
    asset,
    findings,
    filesWritten: [],
    nextSteps: [],
  })
  const parsed = parseIcon(options.svg)
  if (!parsed.ok) return refused(parsed.findings)
  const check = checkParsedIcon(parsed.icon, options.look ?? 'family')
  if (!check.ok) return refused(check.findings)

  const assetFile = resolveInside(root, asset)
  const content = printIcon(parsed.icon)
  if (
    options.overwrite !== true &&
    fs.existsSync(assetFile) &&
    fs.readFileSync(assetFile, 'utf8') !== content
  ) {
    const message = `${asset} already exists: pass overwrite to replace it`
    return refused([{ level: 'error', code: 'icon-exists', message }])
  }

  const plan =
    options.target === 'addon'
      ? planAddonIcon(manifest, asset, options)
      : planAppIcon(root, manifest, asset, options)
  if (plan.kind === 'refused') {
    return refused([{ level: 'error', code: plan.code, message: plan.message }])
  }

  const edits = [{ path: asset, content }, ...plan.edits]
  // Every path is vetted before the first write, so a refusal leaves the addon as it was.
  for (const edit of edits) resolveInside(root, edit.path)
  if (options.dryRun !== true) for (const edit of edits) writeInside(root, edit.path, edit.content)
  return {
    ok: true,
    asset,
    findings: check.findings,
    filesWritten: edits.map((edit) => edit.path),
    nextSteps: [
      ...plan.steps,
      'Run the formatter of the repository, then build and deploy the addon',
      'Look at the icon in the app list, in the light and the dark theme',
    ],
  }
}
