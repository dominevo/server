/**
 * Which addon sources call a hub-core path through `ctx.api`, read from the code of this repository.
 * A path refused to the agents must have no caller among the addons an agent may run, and a new
 * caller has to be seen by a spec, not by an operator.
 */
import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { AddonDeclaration } from '@dominevo/types'

const PACKAGES = fileURLToPath(new URL('../../../../../packages/', import.meta.url))

export interface CoreCaller {
  readonly file: string
  readonly path: string
  /** `null`: shared code, any addon may run it. */
  readonly addonId: string | null
  /** The fields of the input when it is written as an object in place, else `null`. */
  readonly inputKeys: readonly string[] | null
}

/** Tests and generated clients call nothing; a page runs in a browser, as the person signed in. */
const NOT_AN_ADDON =
  /(__tests__|\.spec\.|\/generated\/|\.tsx$|\/(ui|page|rn-app)\/|^addon-admin-ui\/)/

/** The addon whose entry is built from the folder `file` is in. */
function addonOf(file: string): string | null {
  const [packageDir = ''] = file.split('/')
  const manifest: { readonly dominevo?: { readonly addons?: readonly AddonDeclaration[] } } =
    JSON.parse(readFileSync(join(PACKAGES, packageDir, 'package.json'), 'utf8'))
  const addons = manifest.dominevo?.addons ?? []
  const inFolder = addons.find(({ entry }) => {
    const folder = /^\.\/dist\/(.+)\/[^/]+$/.exec(entry ?? '')?.[1]
    return folder !== undefined && file.startsWith(`${packageDir}/src/${folder}/`)
  })
  return inFolder?.id ?? (addons.length === 1 ? (addons[0]?.id ?? null) : null)
}

/** The fields of the first flat object literal a call passes: shorthand, or `name: value`. */
function inputKeysOf(source: string, call: RegExp): readonly string[] | null {
  const from = call.exec(source)
  if (from === null) return null
  const input = /^\(\{([^{}]*)\}\)/.exec(source.slice(from.index + from[0].length))?.[1]
  return input === undefined
    ? null
    : input
        .split(',')
        .map((field) => field.split(':')[0]?.trim() ?? '')
        .filter((field) => field !== '')
}

export function coreCallersInSource(paths: readonly string[]): readonly CoreCaller[] {
  const calls = paths.map((path) => {
    const [namespace, method] = path.split('.')
    return {
      path,
      call: new RegExp(`\\b${namespace}\\s*\\??\\.\\s*${method}\\s*\\??\\.\\s*(query|mutate)\\b`),
    }
  })
  return globSync('{addon-*,system,types}/src/**/*.{ts,tsx}', { cwd: PACKAGES })
    .filter((file) => !NOT_AN_ADDON.test(file))
    .flatMap((file) => {
      const source = readFileSync(join(PACKAGES, file), 'utf8')
      return calls
        .filter(({ call }) => call.test(source))
        .map(({ path, call }) => ({
          file,
          path,
          addonId: addonOf(file),
          inputKeys: inputKeysOf(source, call),
        }))
    })
}
