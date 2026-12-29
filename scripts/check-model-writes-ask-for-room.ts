#!/usr/bin/env tsx
/**
 * Every download into the models folder asks for room first (D1322).
 *
 * The limit of the models folder refuses a download, and only the caller can say which model it is
 * for and whether it is in use. A call that names no room is not refused by anything: it fills the
 * disk the recordings and the database are on, and nobody notices in review.
 *
 * So each call in {@link WRITERS} passes the argument that carries the room: the `room` of
 * `ensureModel`, the `roomOf` of `ModelDownloadService`, a `beforeWrite` in the options of
 * `downloadFile`.
 *
 * Scope: runtime source of the packages and of the server, without the downloader itself. A file
 * written another way (an upload, an archive) is not seen: its own spec holds it.
 *
 * Usage: npx tsx scripts/check-model-writes-ask-for-room.ts
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** The downloader: it passes on the room it was given. */
const DOWNLOADER = 'packages/system/src/download/'

/** Which argument carries the room; `named` = it is an option of that name. */
const WRITERS: Readonly<Record<string, { readonly argument: number; readonly named?: string }>> = {
  ensureModel: { argument: 4 },
  ModelDownloadService: { argument: 3 },
  downloadFile: { argument: 2, named: 'beforeWrite' },
}

const SKIP_DIRS = new Set(['dist', 'node_modules', 'generated', '__tests__', '__mocks__'])
const SOURCE_RE = /(?<!\.(?:spec|test|d))\.tsx?$/

export interface SourceFile {
  readonly rel: string
  readonly content: string
}

export interface RoomlessWrite {
  readonly file: string
  readonly line: number
  readonly call: string
}

function namesOption(argument: ts.Expression, name: string): boolean {
  return (
    ts.isObjectLiteralExpression(argument) &&
    argument.properties.some(
      (property) =>
        property.name !== undefined &&
        ts.isIdentifier(property.name) &&
        property.name.text === name,
    )
  )
}

function asksForRoom(name: string, args: readonly ts.Expression[]): boolean {
  const writer = WRITERS[name]
  if (writer === undefined) return true
  const argument = args[writer.argument]
  if (argument === undefined) return false
  return writer.named === undefined || namesOption(argument, writer.named)
}

export function findRoomlessWrites(files: readonly SourceFile[]): RoomlessWrite[] {
  const names = Object.keys(WRITERS)
  return files
    .filter(({ rel, content }) => {
      return !rel.startsWith(DOWNLOADER) && names.some((name) => content.includes(name))
    })
    .flatMap(({ rel, content }) => {
      const source = ts.createSourceFile(rel, content, ts.ScriptTarget.Latest, true)
      const found: RoomlessWrite[] = []
      const visit = (node: ts.Node): void => {
        if (
          (ts.isCallExpression(node) || ts.isNewExpression(node)) &&
          ts.isIdentifier(node.expression) &&
          !asksForRoom(node.expression.text, node.arguments ?? [])
        ) {
          const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
          found.push({ file: rel, line: line + 1, call: node.expression.text })
        }
        ts.forEachChild(node, visit)
      }
      visit(source)
      return found
    })
}

function sourcesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return SKIP_DIRS.has(entry.name) ? [] : sourcesUnder(full)
    return SOURCE_RE.test(entry.name) ? [full] : []
  })
}

function main(): void {
  const roots = [
    path.join(ROOT, 'server/backend/src'),
    ...readdirSync(path.join(ROOT, 'packages')).map((pkg) =>
      path.join(ROOT, 'packages', pkg, 'src'),
    ),
  ]
  const files = roots
    .flatMap((root) => {
      try {
        return sourcesUnder(root)
      } catch {
        return [] // a package without `src`
      }
    })
    .map((full) => ({
      rel: path.relative(ROOT, full).split(path.sep).join('/'),
      content: readFileSync(full, 'utf-8'),
    }))
  const found = findRoomlessWrites(files)
  if (found.length === 0) {
    console.log(`check-model-writes-ask-for-room: ${files.length} files, every model write asks`)
    return
  }
  console.error(
    'check-model-writes-ask-for-room: a model download that names no room is never refused. ' +
      'Take one from `modelRoomsFor(ctx, modelsDir).of(use, model)` (@dominevo/types/node, D1322):',
  )
  for (const { file, line, call } of found) console.error(`  ${file}:${line}  ${call}`)
  process.exit(1)
}

if (
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  main()
}
