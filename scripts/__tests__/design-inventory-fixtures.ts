/** A few source files in memory, read like the admin UI: the entries by id. */
import ts from 'typescript'
import type { ApiCall } from '../design/inventory/api.js'
import { assemble, unknownEntries } from '../design/inventory/assemble.js'
import type { InventoryEntry } from '../design/inventory/model.js'
import { type PackageEntries, SourceProject } from '../design/inventory/project.js'
import { newSurface, placeOf } from '../design/inventory/surfaces.js'
import { Walker } from '../design/inventory/walker.js'
import { lookupIn, Words } from '../design/inventory/words.js'

const ACCESS: Readonly<Record<string, string>> = {
  'things.list': 'view',
  'things.remove': 'delete',
  'things.save': 'write',
  'things.settingsSchema': 'view',
}

export type Files = Readonly<Record<string, string>>

export const projectOf = (files: Files, packages: PackageEntries = {}): SourceProject =>
  new SourceProject({ read: (file) => files[file] ?? null }, packages)

export interface ReadOptions {
  readonly texts?: unknown
  readonly packages?: PackageEntries
  readonly aliases?: ReadonlyMap<string, ApiCall>
}

/** Reads `Page` of the first file as the page `/things`. */
export function readPage(
  files: Files,
  { texts = {}, packages = {}, aliases = new Map() }: ReadOptions = {},
): ReadonlyMap<string, InventoryEntry> {
  const project = projectOf(files, packages)
  const accessOf = (method: string): string | null => ACCESS[method] ?? null
  const words = new Words(project, (key) => lookupIn(texts, key))
  const walker = new Walker({ project, words, accessOf, aliases, isClosed: () => false })
  const start = project.lookup(Object.keys(files)[0] ?? '', 'Page')
  if (start === null) throw new Error('The first file of a fixture has a Page')
  const page = newSurface({
    kind: 'page',
    key: '/things',
    owner: 'Page',
    name: 'Things',
    where: placeOf(start.node),
  })
  walker.read(start.node, page)
  const entries = [
    ...assemble({ surfaces: walker.surfaces, accessOf, describe: () => null }),
    ...unknownEntries(walker.unknowns.values()),
  ]
  return new Map(entries.map((entry) => [entry.id, entry]))
}

export const sourceOf = (text: string): ts.SourceFile =>
  ts.createSourceFile('a.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
