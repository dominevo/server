/**
 * The addon manifests this repository ships, in the order the hub loads them: the framework's own
 * first. Specs that decide by placement read the real ones, so a changed manifest is seen here.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { AddonDeclaration } from '@dominevo/types'

const PACKAGES = fileURLToPath(new URL('../../../../../packages/', import.meta.url))

interface AddonPackage {
  readonly dominevo?: { readonly addons?: readonly AddonDeclaration[] }
}

export function shippedManifests(): readonly AddonDeclaration[] {
  const addonPackages = readdirSync(PACKAGES)
    .filter((name) => name.startsWith('addon-'))
    // A retired package can leave a folder of build output behind in a clone: it ships nothing.
    .filter((name) => existsSync(join(PACKAGES, name, 'package.json')))
    .toSorted()
  return ['system', ...addonPackages].flatMap((name) => {
    const manifest: AddonPackage = JSON.parse(
      readFileSync(join(PACKAGES, name, 'package.json'), 'utf8'),
    )
    return manifest.dominevo?.addons ?? []
  })
}

/** What the hub itself loads: it never installs the agent's dashboard. */
export function manifestsOnTheHub(): readonly AddonDeclaration[] {
  return shippedManifests().filter(({ id }) => id !== 'agent-ui')
}
