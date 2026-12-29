#!/usr/bin/env tsx
/**
 * The addons that bundle `resyncThroughAdoption` are named here (D1323).
 *
 * The helper is compiled into each addon, so a change to it reaches a device only when that addon
 * is published again: an older copy drops the confirmation of a change of form. This guard keeps the
 * list of who must be published equal to the real imports, and asks the addons that offer forms for
 * a server that knows the contract.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PackageRequiresSchema } from '../packages/types/src/addon/package-requires.ts'

const ROOT = path.resolve(import.meta.dirname, '..')

/** Give each of these a changelog line when the helper changes, so all of them are published. */
export const RESYNC_BUNDLERS: readonly string[] = [
  'addon-matter-broker',
  'addon-provider-dreame',
  'addon-provider-dreo',
  'addon-provider-ecowitt',
  'addon-provider-esphome',
  'addon-provider-homeassistant',
  'addon-provider-homematic',
  'addon-provider-kia',
  'addon-provider-unifi',
  'addon-provider-unraid',
]

/** The first server whose change of form asks for the stamp of the confirmed preview. */
export const FORMS_SERVER = '0.1.253'

export interface AddonFacts {
  readonly name: string
  readonly bundles: boolean
  /** It declares a fold or a list of forms, so its devices can change form. */
  readonly offersForms: boolean
  /** The lowest server it accepts; `null` when it declares none that can be read. */
  readonly server: string | null
}

function atLeast(version: string, floor: string): boolean {
  const have = version.split('.').map(Number)
  const want = floor.split('.').map(Number)
  for (const [i, part] of want.entries()) {
    const mine = have[i] ?? 0
    if (mine !== part) return mine > part
  }
  return true
}

export function bundlerProblems(
  addons: readonly AddonFacts[],
  named: readonly string[] = RESYNC_BUNDLERS,
): readonly string[] {
  const bundling = addons.filter((addon) => addon.bundles)
  const names = new Set(bundling.map((addon) => addon.name))
  return [
    ...bundling
      .filter((addon) => !named.includes(addon.name))
      .map((addon) => `${addon.name} bundles resyncThroughAdoption and is not in RESYNC_BUNDLERS`),
    ...named
      .filter((name) => !names.has(name))
      .map((name) => `${name} is in RESYNC_BUNDLERS and does not bundle resyncThroughAdoption`),
    ...bundling
      .filter((addon) => addon.offersForms)
      .filter((addon) => addon.server === null || !atLeast(addon.server, FORMS_SERVER))
      .map(
        (addon) =>
          `${addon.name} offers forms and needs dominevo.requires.server >=${FORMS_SERVER}`,
      ),
  ]
}

function sourcesOf(dir: string): readonly string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true, encoding: 'utf-8' })
    .filter((file) => /\.tsx?$/.test(file) && !file.includes('__tests__'))
    .map((file) => readFileSync(path.join(dir, file), 'utf-8'))
}

function serverOf(manifest: string): string | null {
  const raw: { dominevo?: { requires?: unknown } } = JSON.parse(readFileSync(manifest, 'utf-8'))
  const parsed = PackageRequiresSchema.safeParse(raw.dominevo?.requires)
  return /^>=(\d+\.\d+\.\d+)/.exec((parsed.success && parsed.data.server) || '')?.[1] ?? null
}

function readAddons(): readonly AddonFacts[] {
  return readdirSync(path.join(ROOT, 'packages'))
    .filter((name) => name.startsWith('addon-'))
    .filter((name) => existsSync(path.join(ROOT, 'packages', name, 'package.json')))
    .map((name) => {
      const dir = path.join(ROOT, 'packages', name)
      const sources = sourcesOf(path.join(dir, 'src'))
      return {
        name,
        bundles: sources.some((source) => source.includes('resyncThroughAdoption')),
        offersForms: sources.some((source) => /getContainer(Fold|Forms)\b/.test(source)),
        server: serverOf(path.join(dir, 'package.json')),
      }
    })
}

function main(): void {
  const problems = bundlerProblems(readAddons())
  if (problems.length === 0) {
    console.log(
      `check-resync-bundlers: ${RESYNC_BUNDLERS.length} addons bundle the helper, all named`,
    )
    return
  }
  console.error('check-resync-bundlers: FAILED (D1323)')
  for (const problem of problems) console.error(`  ${problem}`)
  process.exit(1)
}

if (
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  main()
}
