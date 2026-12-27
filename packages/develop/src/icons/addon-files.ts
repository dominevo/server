/**
 * File access for `install_icon`: everything stays inside the addon directory,
 * and no step of the way there may be a symbolic link.
 */
import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'

const ASSET_PATH = /^assets\/(?:[A-Za-z0-9][\w-]*\/){0,4}[A-Za-z0-9][\w.-]*\.svg$/

/** `assets/…/<name>.svg`, forward slashes, no dot segments. */
export function isIconAssetPath(asset: string): boolean {
  return asset.length <= 200 && ASSET_PATH.test(asset)
}

/**
 * The absolute path of `relative` under `root`. Throws when a part that already
 * exists is a symbolic link, or is a file where a directory is needed.
 */
export function resolveInside(root: string, relative: string): string {
  const parts = relative.split('/')
  let current = root
  for (const [index, part] of parts.entries()) {
    if (part === '' || part === '.' || part === '..') {
      throw new Error(`not a path inside the addon: ${relative}`)
    }
    current = path.join(current, part)
    const stat = fs.lstatSync(current, { throwIfNoEntry: false })
    if (!stat) continue
    if (stat.isSymbolicLink()) {
      throw new Error(`${parts.slice(0, index + 1).join('/')} is a symbolic link: refused`)
    }
    const last = index === parts.length - 1
    if (last ? !stat.isFile() : !stat.isDirectory()) {
      throw new Error(
        `${parts.slice(0, index + 1).join('/')} is not a ${last ? 'file' : 'directory'}`,
      )
    }
  }
  return current
}

export interface FileEdit {
  /** Relative to the addon, forward slashes. */
  readonly path: string
  readonly content: string
}

/** Writes through a new file and a rename, so a link put there meanwhile is replaced, not followed. */
function writeInside(root: string, relative: string, content: string | Buffer): void {
  const target = resolveInside(root, relative)
  const directory = path.dirname(target)
  fs.mkdirSync(directory, { recursive: true })
  if (fs.realpathSync(directory) !== directory) {
    throw new Error(`${path.dirname(relative)} leads outside the addon: refused`)
  }
  const temporary = path.join(directory, `.${path.basename(target)}.${randomUUID()}.tmp`)
  const mode = fs.lstatSync(target, { throwIfNoEntry: false })?.mode
  try {
    fs.writeFileSync(temporary, content, { flag: 'wx' })
    if (mode !== undefined) fs.chmodSync(temporary, mode & 0o777)
    fs.renameSync(temporary, target)
  } finally {
    fs.rmSync(temporary, { force: true })
  }
}

/** The directories on the way to `relative` that do not exist yet, outermost first. */
function missingDirectories(root: string, relative: string): readonly string[] {
  const parts = relative.split('/').slice(0, -1)
  return parts
    .map((_part, index) => path.join(root, ...parts.slice(0, index + 1)))
    .filter((directory) => !fs.existsSync(directory))
}

/**
 * Writes every edit or none: when one fails, the files already written get their
 * bytes back, new files and directories go away, and the failure is thrown.
 */
export function writeAllInside(root: string, edits: readonly FileEdit[]): void {
  for (const edit of edits) resolveInside(root, edit.path)
  const undo: (() => void)[] = []
  try {
    for (const edit of edits) {
      const target = resolveInside(root, edit.path)
      const before = fs.existsSync(target) ? fs.readFileSync(target) : null
      for (const directory of missingDirectories(root, edit.path)) {
        undo.push(() => {
          if (fs.existsSync(directory)) fs.rmdirSync(directory)
        })
      }
      writeInside(root, edit.path, edit.content)
      undo.push(() => {
        if (before === null) fs.rmSync(target, { force: true })
        else writeInside(root, edit.path, before)
      })
    }
  } catch (cause) {
    const failures: unknown[] = []
    for (const step of undo.toReversed()) {
      try {
        step()
      } catch (failure) {
        failures.push(failure)
      }
    }
    if (failures.length === 0) throw cause
    const paths = edits.map((edit) => edit.path).join(', ')
    throw new AggregateError(
      [cause, ...failures],
      `the install failed and could not be undone completely: look at ${paths} in ${root}`,
      { cause },
    )
  }
}

const SKIPPED_DIRECTORIES: ReadonlySet<string> = new Set(['node_modules', 'dist', '__tests__'])

/** The TypeScript sources under `src`, relative to `root`; links are not followed. */
export function listSources(root: string, directory = 'src'): readonly string[] {
  const absolute = path.join(root, directory)
  if (!fs.lstatSync(absolute, { throwIfNoEntry: false })?.isDirectory()) return []
  return fs.readdirSync(absolute, { withFileTypes: true }).flatMap((entry) => {
    const relative = `${directory}/${entry.name}`
    if (entry.isDirectory()) {
      return SKIPPED_DIRECTORIES.has(entry.name) ? [] : listSources(root, relative)
    }
    const source = entry.name.endsWith('.ts') && !/\.(?:d|spec|test)\.ts$/.test(entry.name)
    return entry.isFile() && source ? [relative] : []
  })
}
