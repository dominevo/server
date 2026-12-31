/**
 * The one module that writes to the media disks. Just before each write the real path is resolved
 * again: it must be inside a configured library folder, be a regular file, and be the file the
 * library knows (size and modification time). The bin is a hidden folder at the root of the same
 * library folder and a move into it is a rename: a file of another disk mounted below the folder is
 * refused (`other-disk`). Nothing is unlinked outside a bin, except a copy a restore made itself and
 * could not verify.
 */
import { createHash } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import {
  copyFile,
  link,
  lstat,
  mkdir,
  realpath,
  rename,
  rmdir,
  unlink,
  utimes,
} from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import type { MediaFileRefusal } from '@dominevo/types'

export const BIN_DIR = '.dominevo-bin'

/** A file as the index knows it. */
export interface KnownVersion {
  readonly sizeBytes: number
  readonly mtimeMs: number
}

export interface LibraryFile extends KnownVersion {
  /** The real path, every link of its folders resolved. */
  readonly real: string
  /** The real path of the innermost library folder that holds it. */
  readonly root: string
}

export type Checked<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly refusal: MediaFileRefusal }

export type Written = Checked<true>

const no = (refusal: MediaFileRefusal): { ok: false; refusal: MediaFileRefusal } => ({
  ok: false,
  refusal,
})
const DONE: Written = { ok: true, value: true }

function codeOf(error: unknown): string {
  return error instanceof Error && 'code' in error && typeof error.code === 'string'
    ? error.code
    : ''
}

/** Whether `path` lies strictly below `base`. */
function isBelow(base: string, path: string): boolean {
  const rel = relative(base, path)
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

async function realRoots(roots: readonly string[]): Promise<string[]> {
  const out: string[] = []
  for (const root of roots) {
    try {
      out.push(await realpath(root))
    } catch {
      // A folder that is not there holds nothing that may be touched.
    }
  }
  // Innermost first, so a file of a nested folder goes to that folder's bin.
  return out.toSorted((a, b) => b.length - a.length)
}

async function statOf(
  path: string,
): Promise<Checked<KnownVersion & { readonly dev: number; readonly ino: number }>> {
  try {
    const found = await lstat(path)
    if (!found.isFile()) return no('not-a-file')
    const { size, mtimeMs, dev, ino } = found
    return { ok: true, value: { sizeBytes: size, mtimeMs: Math.floor(mtimeMs), dev, ino } }
  } catch (error) {
    return no(codeOf(error) === 'ENOENT' ? 'missing' : 'unreadable')
  }
}

const sameVersion = (a: KnownVersion, b: KnownVersion): boolean =>
  a.sizeBytes === b.sizeBytes && a.mtimeMs === b.mtimeMs

/** Whether something, anything, is at `path`; `unknown` when the disk does not say. */
export async function presenceOf(path: string): Promise<'yes' | 'no' | 'unknown'> {
  try {
    await lstat(path)
    return 'yes'
  } catch (error) {
    return codeOf(error) === 'ENOENT' ? 'no' : 'unknown'
  }
}

/** Whether `binPath` is in the bin of one of these folders, as configured or resolved. */
export async function isInBinOf(binPath: string, roots: readonly string[]): Promise<boolean> {
  return [...roots, ...(await realRoots(roots))].some((root) =>
    isBelow(join(root, BIN_DIR), binPath),
  )
}

/** A file of the library that may be moved; `expected` is what the index says of it. */
export async function checkLibraryFile(
  path: string,
  roots: readonly string[],
  expected: KnownVersion,
): Promise<Checked<LibraryFile>> {
  const found = await statOf(path)
  if (!found.ok) return found
  let real: string
  try {
    real = join(await realpath(dirname(path)), basename(path))
  } catch {
    return no('unreadable')
  }
  const root = (await realRoots(roots)).find((candidate) => isBelow(candidate, real))
  if (root === undefined || relative(root, real).split(sep).includes(BIN_DIR)) {
    return no('outside-library')
  }
  if (!sameVersion(found.value, expected)) return no('changed')
  const { sizeBytes, mtimeMs } = found.value
  return { ok: true, value: { real, root, sizeBytes, mtimeMs } }
}

/** Where a library file goes in the bin of its folder, under the entry that takes it. */
export function binPathOf(file: LibraryFile, entryId: string): string {
  return join(file.root, BIN_DIR, entryId, relative(file.root, file.real))
}

/** The library folder whose bin holds `binPath`, when the bin and every folder below it is real. */
async function binRootOf(binPath: string, roots: readonly string[]): Promise<Checked<string>> {
  const root = (await realRoots(roots)).find((candidate) =>
    isBelow(join(candidate, BIN_DIR), binPath),
  )
  if (root === undefined) return no('outside-library')
  try {
    if (!(await lstat(join(root, BIN_DIR))).isDirectory()) return no('bin-unusable')
    if ((await realpath(dirname(binPath))) !== dirname(binPath)) return no('outside-library')
  } catch (error) {
    return no(codeOf(error) === 'ENOENT' ? 'missing' : 'unreadable')
  }
  return { ok: true, value: root }
}

async function makeBinFolder(root: string, folder: string): Promise<Written> {
  const bin = join(root, BIN_DIR)
  try {
    await mkdir(bin).catch((error: unknown) => {
      if (codeOf(error) !== 'EEXIST') throw error
    })
    if (!(await lstat(bin)).isDirectory()) return no('bin-unusable')
    await mkdir(folder, { recursive: true })
    return (await realpath(folder)) === folder ? DONE : no('bin-unusable')
  } catch {
    return no('bin-unusable')
  }
}

export interface MoveInput {
  readonly path: string
  readonly roots: readonly string[]
  readonly expected: KnownVersion
  readonly binPath: string
}

/** Rename a library file into the bin. A rename that fails leaves it where it was. */
async function moveIn(input: MoveInput): Promise<Written> {
  const checked = await checkLibraryFile(input.path, input.roots, input.expected)
  if (!checked.ok) return checked
  const { root, real } = checked.value
  if (!isBelow(join(root, BIN_DIR), input.binPath)) return no('outside-library')
  const folder = await makeBinFolder(root, dirname(input.binPath))
  if (!folder.ok) return folder
  if ((await presenceOf(input.binPath)) !== 'no') return no('target-exists')
  try {
    await rename(real, input.binPath)
    return DONE
  } catch (error) {
    return no(codeOf(error) === 'EXDEV' ? 'other-disk' : 'move-failed')
  }
}

export interface PutBackInput {
  readonly binPath: string
  readonly toPath: string
  readonly roots: readonly string[]
  readonly expected: KnownVersion
}

/** The nearest folder above `path` that exists, resolved. */
async function existingAncestor(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch (error) {
    const parent = dirname(path)
    if (parent === path || codeOf(error) !== 'ENOENT') throw error
    return existingAncestor(parent)
  }
}

/** Hard links are how a file takes a place only if the place is free; some disks have none. */
const NO_LINKS: ReadonlySet<string> = new Set(['ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'ENOSYS'])

/**
 * Drop the name a file has in the bin, once the disk shows that the file at `to` IS that file and has
 * a second name. Anything else keeps the bin copy.
 */
async function dropBinName(from: string, to: string, expected: KnownVersion): Promise<Written> {
  try {
    const [kept, placed] = await Promise.all([lstat(from), lstat(to)])
    const same = kept.dev === placed.dev && kept.ino === placed.ino
    if (!same || placed.size !== expected.sizeBytes || placed.nlink < 2) return no('move-failed')
    await unlink(from)
    return DONE
  } catch {
    return no('move-failed')
  }
}

async function digestOf(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

/** For a disk without hard links: a copy that cannot overwrite, read back before the bin's goes. */
async function copyWithoutOverwriting(
  from: string,
  to: string,
  expected: KnownVersion,
): Promise<Written> {
  try {
    await copyFile(from, to, constants.COPYFILE_EXCL)
  } catch (error) {
    return no(codeOf(error) === 'EEXIST' ? 'target-exists' : 'move-failed')
  }
  try {
    const copied = await lstat(to)
    if (copied.size !== expected.sizeBytes || (await digestOf(to)) !== (await digestOf(from))) {
      // The copy is this call's own: the exclusive create proves nothing was there before it.
      await unlink(to)
      return no('move-failed')
    }
    await utimes(to, expected.mtimeMs / 1000, expected.mtimeMs / 1000)
    await unlink(from)
    return DONE
  } catch {
    return no('move-failed')
  }
}

async function placeWithoutOverwriting(
  from: string,
  to: string,
  expected: KnownVersion,
): Promise<Written> {
  try {
    await link(from, to)
  } catch (error) {
    const code = codeOf(error)
    if (code === 'EEXIST') return no('target-exists')
    if (code === 'EXDEV') return no('other-disk')
    return NO_LINKS.has(code) ? copyWithoutOverwriting(from, to, expected) : no('move-failed')
  }
  return dropBinName(from, to, expected)
}

/** Put a file of the bin back at its old path. Whatever is there now stays: it is never overwritten. */
async function putBack(input: PutBackInput): Promise<Written> {
  const bin = await binRootOf(input.binPath, input.roots)
  if (!bin.ok) return bin
  const found = await statOf(input.binPath)
  if (!found.ok) return found
  if (!sameVersion(found.value, input.expected)) return no('changed')
  if (!isBelow(bin.value, input.toPath)) return no('outside-library')
  const folder = dirname(input.toPath)
  try {
    const above = await existingAncestor(folder)
    if (above !== bin.value && !isBelow(bin.value, above)) return no('outside-library')
    await mkdir(folder, { recursive: true })
    if ((await realpath(folder)) !== folder) return no('outside-library')
  } catch {
    return no('unreadable')
  }
  const there = await statOf(input.toPath)
  if (there.ok && there.value.dev === found.value.dev && there.value.ino === found.value.ino) {
    // An interrupted restore: the file is already in its place, under both names.
    return dropBinName(input.binPath, input.toPath, input.expected)
  }
  return placeWithoutOverwriting(input.binPath, input.toPath, input.expected)
}

export interface RemoveInput {
  readonly binPath: string
  readonly roots: readonly string[]
  readonly expected: KnownVersion
}

/** `gone`: the bin is there and the file is not. */
export type Removed = Checked<'removed' | 'gone'>

/** Delete one file for good. Only ever inside a bin. */
async function remove(input: RemoveInput): Promise<Removed> {
  const bin = await binRootOf(input.binPath, input.roots)
  if (!bin.ok) {
    return bin.refusal === 'missing' ? goneIfBinThere(input) : bin
  }
  const found = await statOf(input.binPath)
  if (!found.ok) return found.refusal === 'missing' ? { ok: true, value: 'gone' } : found
  if (!sameVersion(found.value, input.expected)) return no('changed')
  try {
    await unlink(input.binPath)
  } catch {
    return no('move-failed')
  }
  const top = join(bin.value, BIN_DIR)
  for (let dir = dirname(input.binPath); isBelow(top, dir); dir = dirname(dir)) {
    try {
      await rmdir(dir)
    } catch {
      break
    }
  }
  return { ok: true, value: 'removed' }
}

/** A file whose folder in the bin is gone: forgotten only when the bin itself can be read. */
async function goneIfBinThere(input: RemoveInput): Promise<Removed> {
  for (const root of await realRoots(input.roots)) {
    const top = join(root, BIN_DIR)
    if (isBelow(top, input.binPath) && (await presenceOf(top)) === 'yes') {
      return { ok: true, value: 'gone' }
    }
  }
  return no('unreadable')
}

export interface BinDisk {
  readonly moveIn: (input: MoveInput) => Promise<Written>
  readonly putBack: (input: PutBackInput) => Promise<Written>
  readonly remove: (input: RemoveInput) => Promise<Removed>
}

export const binDisk: BinDisk = { moveIn, putBack, remove }
