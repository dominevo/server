#!/usr/bin/env tsx
/**
 * A capability the hub serves itself is never read from the capability registry (planning#1669).
 *
 * No addon registers a provider for the names in `HUB_SERVICE_CAP_NAMES`, so
 * `registry.getSingleton('nodes')` compiles and answers `null` for ever: the reader looks wired and
 * reports nothing. Such a port takes the provider the hub builds (`buildNodesProvider`, ...).
 *
 * Read from the syntax tree of every source in `server/backend/src` and `packages/system/src`: a
 * call of a provider read of the registry whose first argument is one of those names as a literal.
 * A name that arrives in a variable is not seen. The generated mounts are exempt: they carry the
 * same line for every capability and the server's own providers are mounted before it is reached.
 *
 * Usage: npx tsx scripts/check-no-registry-read-of-hub-served-caps.ts
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { HUB_SERVICE_CAP_NAMES } from '../server/backend/src/api/trpc/server-provided-caps.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SOURCES: readonly string[] = ['server/backend/src', 'packages/system/src']
const GENERATED_MOUNTS = 'generated-cap-mounts.ts'

/** The `CapabilityRegistry` methods that answer who provides a capability, or the provider. */
export const PROVIDER_READS: ReadonlySet<string> = new Set([
  'getAllProviders',
  'getCollection',
  'getCollectionEntries',
  'getNativeProvider',
  'getProvider',
  'getProviderAddonIds',
  'getProviderByAddon',
  'getProviderByAddonId',
  'getProviderForDevice',
  'getProvidersByNode',
  'getSingleton',
  'getSingletonAddonId',
  'getSingletonForNode',
  'hasProvider',
  'resolveCollectionForDevice',
  'resolveForDevice',
  'resolveSingletonAddonIdForNode',
  'waitForProvider',
])
const HUB_SERVED: ReadonlySet<string> = new Set(HUB_SERVICE_CAP_NAMES)

export interface Violation {
  readonly file: string
  readonly line: number
  readonly method: string
  readonly capName: string
}

export function findRegistryReadsOfHubServedCaps(file: string, text: string): readonly Violation[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const readOf = (node: ts.Node): readonly Violation[] => {
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return []
    const method = node.expression.name.text
    const name = node.arguments[0]
    if (!PROVIDER_READS.has(method) || name === undefined) return []
    if (!ts.isStringLiteralLike(name) || !HUB_SERVED.has(name.text)) return []
    const line = source.getLineAndCharacterOfPosition(node.expression.name.getStart()).line + 1
    return [{ file, line, method, capName: name.text }]
  }
  const walk = (node: ts.Node): readonly Violation[] => [
    ...readOf(node),
    ...node.getChildren(source).flatMap(walk),
  ]
  return walk(source)
}

/** The sources the guard reads: no specs, no generated mounts. */
export function scannedFiles(): readonly string[] {
  return SOURCES.flatMap((dir) =>
    readdirSync(path.join(ROOT, dir), { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file) && !/\.(spec|test|d)\.tsx?$/.test(file))
      .filter((file) => !file.split(path.sep).includes('__tests__'))
      .filter((file) => path.basename(file) !== GENERATED_MOUNTS)
      .map((file) => path.join(dir, file)),
  )
}

function main(): void {
  const files = scannedFiles()
  const violations = files.flatMap((file) =>
    findRegistryReadsOfHubServedCaps(file, readFileSync(path.join(ROOT, file), 'utf8')),
  )
  if (violations.length === 0) {
    console.log(`check-no-registry-read-of-hub-served-caps: ok (${files.length} files)`)
    return
  }
  for (const { file, line, method, capName } of violations) {
    console.error(
      `${file}:${line}: ${method}('${capName}') always answers nothing: the hub serves '${capName}' itself, no addon registers it. Pass the provider the hub builds.`,
    )
  }
  process.exit(1)
}

if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main()
}
