/**
 * The rules behind `check-service-source-one-reader.ts`: which source files read the
 * `service-source` capability, and which one may (D1286).
 */
import * as fs from 'node:fs'
import * as path from 'node:path'

const ROOT = path.resolve(import.meta.dirname ?? __dirname, '..')

/** The door: the one reader. */
export const DOOR = 'packages/system/src/builtins/services/'
/** Where the capability itself is written. */
const DECLARATION = 'packages/types/src/capabilities/service-source.cap.ts'

export interface GuardedFile {
  readonly path: string
  readonly code: string
}

/** The registry's way (`'service-source'`) and the client's (`api.serviceSource.read`). */
const READS: readonly RegExp[] = [/['"`]service-source['"`]/, /\.\s*serviceSource\s*[.?!]/]

/** A docblock that mentions the capability reads nothing. */
function withoutComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1')
}

/** Waiting for a source to come up asks it nothing. Only the name given to the subscription itself. */
const SUBSCRIPTION = /\bonCapabilityStateChange\(\s*['"`]service-source['"`]/g

/** The list of what no addon and no other node may call: naming it there keeps readers away. */
const REFUSED = /\bDOOR_ONLY_CAPABILITIES\b[^=\n]*=\s*\[[^\]]*\]/g

export function readsServiceSource(code: string): boolean {
  const bare = withoutComments(code).replace(SUBSCRIPTION, ' ').replace(REFUSED, ' ')
  return READS.some((pattern) => pattern.test(bare))
}

/** Every file that reads the capability and is not the door; and the door itself, if it is gone. */
export function serviceSourceFailures(files: readonly GuardedFile[]): readonly string[] {
  const readers = files.filter(
    ({ path: file, code }) => file !== DECLARATION && readsServiceSource(code),
  )
  const strays = readers.filter(({ path: file }) => !file.startsWith(DOOR))
  return [
    ...strays.map(
      ({ path: file }) =>
        `${file} reads \`service-source\` itself. Ask \`services\` instead: it decides who may see what.`,
    ),
    ...(readers.length === strays.length
      ? [
          `nothing under ${DOOR} reads \`service-source\` any more: if the door moved, say where here`,
        ]
      : []),
  ]
}

const SKIPPED: ReadonlySet<string> = new Set(['node_modules', 'dist', 'generated', '__tests__'])

function sourceFiles(dir: string): readonly string[] {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return SKIPPED.has(entry.name) ? [] : sourceFiles(full)
    const isSource =
      /\.tsx?$/.test(entry.name) &&
      !/\.(spec|test|d)\.tsx?$/.test(entry.name) &&
      !entry.name.startsWith('generated-')
    return isSource ? [full] : []
  })
}

export function collectSourceFiles(): readonly GuardedFile[] {
  const packages = fs
    .readdirSync(path.join(ROOT, 'packages'))
    .map((name) => path.join(ROOT, 'packages', name, 'src'))
  return [...packages, path.join(ROOT, 'server/backend/src')].flatMap((dir) =>
    sourceFiles(dir).map((file) => ({
      path: path.relative(ROOT, file).split(path.sep).join('/'),
      code: fs.readFileSync(file, 'utf8'),
    })),
  )
}
