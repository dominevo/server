import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { resolveRunnerId } from '@dominevo/types'
import { z } from 'zod'
import { readSupersededPackages } from '../../../kernel/superseded-package.js'

/**
 * The runner an addon runs in, for a process that has no kernel resolver.
 *
 * `ctx.kernel.runnerIdForAddon` exists only in hub in-process contexts. The
 * engine's own runner (`sqlite-settings`, `execution.isolate`) is forked: its
 * kernel has no resolver, yet a grouped owner (`homeassistant-export`, group
 * `integrations`) reaches it stamped with its RUNNER id. The answer is the one
 * the hub gives — `resolveRunnerId` over the addon's installed manifest — read
 * from the addons directory every node already has. An addon that is not
 * installed resolves to itself, so a stamp is never accepted for a stranger.
 */
const ManifestSchema = z.object({
  dominevo: z
    .object({
      addons: z.array(
        z.object({
          id: z.string(),
          execution: z.object({ group: z.string().optional() }).passthrough().optional(),
        }),
      ),
    })
    .partial()
    .optional(),
})

type Declaration = Parameters<typeof resolveRunnerId>[0]

/**
 * Every installed package directory, without a package another one supersedes (D1342): that one
 * is not loaded, so its manifest says nothing about the runner an addon id lives in.
 */
function packageDirs(addonsDir: string): readonly string[] {
  const superseded = new Set(readSupersededPackages(addonsDir).map((pkg) => path.resolve(pkg.dir)))
  return scannedDirs(addonsDir).filter((dir) => !superseded.has(path.resolve(dir)))
}

function scannedDirs(addonsDir: string): readonly string[] {
  const dirs: string[] = []
  try {
    for (const entry of readdirSync(addonsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const entryDir = path.join(addonsDir, entry.name)
      if (!entry.name.startsWith('@')) {
        dirs.push(entryDir)
        continue
      }
      for (const scoped of readdirSync(entryDir, { withFileTypes: true })) {
        if (scoped.isDirectory()) dirs.push(path.join(entryDir, scoped.name))
      }
    }
  } catch {
    return dirs
  }
  return dirs
}

function declarationsIn(dir: string): readonly { id: string; decl: Declaration }[] {
  try {
    const parsed = ManifestSchema.safeParse(
      JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf-8')),
    )
    if (!parsed.success) return []
    return (parsed.data.dominevo?.addons ?? []).map((addon) => ({
      id: addon.id,
      decl: addon.execution === undefined ? {} : { execution: addon.execution },
    }))
  } catch {
    return []
  }
}

/**
 * Whether two addons are declared by the same installed package. Sibling addons
 * of one package are one trust unit: they ship together, are versioned together
 * and one reads the rows the other's package wrote. An addon that is not
 * installed (a builtin, a stranger) is a sibling of nobody.
 */
export function installedSiblingResolver(addonsDir: string): (a: string, b: string) => boolean {
  return (a, b) => {
    if (a === b) return true
    for (const dir of packageDirs(addonsDir)) {
      const ids = declarationsIn(dir).map((entry) => entry.id)
      if (ids.includes(a) && ids.includes(b)) return true
    }
    return false
  }
}

export function installedRunnerResolver(addonsDir: string): (addonId: string) => string {
  return (addonId) => {
    for (const dir of packageDirs(addonsDir)) {
      for (const { id, decl } of declarationsIn(dir)) {
        if (id === addonId) return resolveRunnerId(decl, addonId)
      }
    }
    return addonId
  }
}

/** The kernel's resolver where the context has one (hub in-process), else the installed manifests. */
export function runnerResolverFor(
  kernelResolver: ((addonId: string) => string) | undefined,
  addonsDir: string,
): (addonId: string) => string {
  return kernelResolver ?? installedRunnerResolver(addonsDir)
}

/**
 * The addons each GROUPED runner hosts, from the installed manifests: runner id (the group) to the
 * ids of its member addons, sorted. A solo addon (its runner is its own id) is not a group. A group
 * id that is itself an installed addon id is left out: such an owner is an addon, not an orphan.
 */
export function installedGroupMembers(addonsDir: string): ReadonlyMap<string, readonly string[]> {
  const declared: { id: string; runner: string }[] = []
  for (const dir of packageDirs(addonsDir)) {
    for (const { id, decl } of declarationsIn(dir)) {
      declared.push({ id, runner: resolveRunnerId(decl, id) })
    }
  }
  const addonIds = new Set(declared.map((entry) => entry.id))
  const members = new Map<string, string[]>()
  for (const { id, runner } of declared) {
    if (runner === id || addonIds.has(runner)) continue
    members.set(runner, [...(members.get(runner) ?? []), id])
  }
  return new Map([...members].map(([runner, ids]) => [runner, ids.toSorted()]))
}
