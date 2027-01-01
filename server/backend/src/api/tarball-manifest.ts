/**
 * npm-pack tarball manifest inspection — shared by the addon upload route
 * (`/api/addons/upload`) and the dev server-deploy upload route
 * (`/api/server-upload`).
 */
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { type PackageRequires, PackageRequiresSchema } from '@dominevo/types'
import { declaresAddons } from '../core/addon/addon-package-admission.js'

export interface TarballManifest {
  readonly name: string
  readonly version: string
  /** The package declares a non-empty `dominevo.addons[]`. */
  readonly addonsDeclared: boolean
  /** The ids of `dominevo.addons[]`, in order; empty when it declares none. */
  readonly addonIds: readonly string[]
  /** `dominevo.requires` of the package (D989); `undefined` when it declares none or it is malformed. */
  readonly requires?: PackageRequires
}

const TARBALL_EXTENSIONS = ['.tgz', '.tar.gz']

/** The ids of a manifest's `dominevo.addons[]`; an entry without a string id is left out. */
function declaredAddonIds(dominevo: unknown): readonly string[] {
  if (typeof dominevo !== 'object' || dominevo === null) return []
  const addons: unknown = Reflect.get(dominevo, 'addons')
  if (!Array.isArray(addons)) return []
  const ids: string[] = []
  for (const entry of addons) {
    const id: unknown = typeof entry === 'object' && entry !== null ? Reflect.get(entry, 'id') : null
    if (typeof id === 'string') ids.push(id)
  }
  return ids
}

export function isTarballFilename(filename: string): boolean {
  return TARBALL_EXTENSIONS.some((ext) => filename.endsWith(ext))
}

/**
 * Validate an uploaded tarball by extracting its `package.json` and
 * checking it declares `name` + `version`. Runs BEFORE any install branch
 * so broken archives are rejected at the gateway instead of failing
 * mid-extraction downstream (which has no clean rollback).
 *
 * The routine writes the buffer to a scratch path and invokes `tar` with
 * `-xzO` to stream-extract just `package/package.json` to stdout. No full
 * unpack is needed — npm-pack layout always puts the manifest at that
 * fixed inner path. Returns null (not throw) on malformed archives so
 * the caller can surface a precise 400 response.
 */
export function readTarballManifest(buffer: Buffer, filename: string): TarballManifest | null {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dominevo-tarball-check-'))
  const tgzPath = path.join(tmpDir, path.basename(filename))
  try {
    fs.writeFileSync(tgzPath, buffer)
    const output = execFileSync('tar', ['-xzO', '-f', tgzPath, 'package/package.json'], {
      timeout: 5_000,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const parsed: unknown = JSON.parse(output.toString('utf8'))
    if (!parsed || typeof parsed !== 'object') return null
    const pkg = parsed as Record<string, unknown>
    if (typeof pkg['name'] !== 'string' || typeof pkg['version'] !== 'string') return null
    const dominevo: unknown = pkg['dominevo']
    const requires =
      typeof dominevo === 'object' && dominevo !== null
        ? PackageRequiresSchema.safeParse(Reflect.get(dominevo, 'requires'))
        : undefined
    return {
      name: pkg['name'],
      version: pkg['version'],
      addonsDeclared: declaresAddons(pkg),
      addonIds: declaredAddonIds(dominevo),
      ...(requires?.success ? { requires: requires.data } : {}),
    }
  } catch {
    return null
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
}
