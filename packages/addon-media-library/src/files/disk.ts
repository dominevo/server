/**
 * The one module that writes to the media disks. Just before each write the real path is resolved
 * again: it must be inside a configured library folder, be a regular file, and be the file the
 * library knows (size and modification time). The bin is a hidden folder at the root of the same
 * library folder and a move into it is a rename: a file of another disk mounted below the folder is
 * refused (`other-disk`). Nothing is unlinked outside a bin, except a copy a restore made itself and
 * could not verify, and the writes of a move to another folder (`relocation`, below): an original
 * whose file is already at its new place, and the copies that operation made itself.
 */
import type { Dirent } from 'node:fs'
import { createHash } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import {
  copyFile,
  link,
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  rename,
  rmdir,
  stat,
  statfs,
  unlink,
  utimes,
} from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { setImmediate } from 'node:timers/promises'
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

/**
 * The system calls a move to another folder depends on; a spec answers for a second disk, a full one
 * or a process that dies.
 */
export interface DiskIo {
  readonly link: (from: string, to: string) => Promise<void>
  readonly rename: (from: string, to: string) => Promise<void>
  readonly unlink: (path: string) => Promise<void>
  /** One chunk written to a copy. */
  readonly write: (handle: FileHandle, chunk: Buffer) => Promise<void>
  /** The disk of an existing path. */
  readonly deviceOf: (path: string) => Promise<number>
  /** Free bytes of the disk of an existing path; `null` when it cannot be measured. */
  readonly freeBytes: (path: string) => Promise<number | null>
  /** The entries of a folder. */
  readonly list: (folder: string) => Promise<Dirent[]>
}

const systemIo: DiskIo = {
  link,
  rename,
  unlink,
  write: async (handle, chunk) => {
    await handle.writeFile(chunk)
  },
  deviceOf: async (path) => (await stat(path)).dev,
  list: (folder) => readdir(folder, { withFileTypes: true }),
  freeBytes: async (path) => {
    try {
      const found = await statfs(path)
      return found.bavail * found.bsize
    } catch {
      return null
    }
  },
}

const CHUNK_BYTES = 1024 * 1024

/** Why a file could not be copied, placed or dropped. */
export type RelocationRefusal =
  | MediaFileRefusal
  | 'no-space'
  | 'copy-failed'
  | 'check-failed'
  | 'stopped'

export type Relocated<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly refusal: RelocationRefusal }

const failed = (refusal: RelocationRefusal): { ok: false; refusal: RelocationRefusal } => ({
  ok: false,
  refusal,
})

/** The hidden name a copy has until every file of the move is copied and checked. */
export const partPathOf = (to: string, moveId: string): string =>
  join(dirname(to), `.${basename(to)}.${moveId}.part`)

export interface CopyInput {
  readonly from: string
  readonly part: string
  /** The library folder the copy must land in. */
  readonly root: string
  readonly roots: readonly string[]
  readonly expected: KnownVersion
  readonly onBytes: (bytes: number) => void
  readonly stopped: () => boolean
}

export interface PlaceInput {
  readonly from: string
  readonly to: string
  readonly root: string
}

export interface DropInput {
  readonly original: string
  readonly placed: string
  readonly roots: readonly string[]
  readonly expected: KnownVersion
}

export interface RelocationDisk {
  readonly sameDisk: (from: string, to: string) => Promise<boolean>
  readonly list: DiskIo['list']
  /** The disk of an existing folder; `null` when it cannot be told. */
  readonly deviceOf: (path: string) => Promise<number | null>
  /** The size of the regular file at `path`; `null` when there is none that can be read. */
  readonly sizeOf: (path: string) => Promise<number | null>
  /** Size and time of the regular file at `path`; `null` when there is none that can be read. */
  readonly versionOf: (path: string) => Promise<KnownVersion | null>
  /** Whether the two files read the same; `false` when either cannot be read. */
  readonly sameContent: (a: string, b: string) => Promise<boolean>
  /** Free bytes of the disk `path` is, or would be, on. */
  readonly freeBytes: (path: string) => Promise<number | null>
  /** Makes the folder of `path` inside the library folder `root`, and answers whether it is there. */
  readonly makeFolderFor: (path: string, root: string) => Promise<boolean>
  readonly copy: (input: CopyInput) => Promise<Relocated<true>>
  /** Gives the file its name; `linked` keeps the old name too, `renamed` does not. */
  readonly place: (input: PlaceInput) => Promise<Relocated<'linked' | 'renamed'>>
  /** Whether the file is still the one of `expected`, inside a library folder. */
  readonly unchanged: (
    path: string,
    roots: readonly string[],
    expected: KnownVersion,
  ) => Promise<Checked<LibraryFile>>
  /** Unlinks an original whose file is at `placed`. */
  readonly dropOriginal: (input: DropInput) => Promise<Relocated<true>>
  /** Removes a copy this move made: the original must still be there, unchanged. */
  readonly dropCopy: (input: DropInput) => Promise<void>
  /** Removes a partial copy of this move, and nothing else. */
  readonly dropPart: (part: string, moveId: string, roots: readonly string[]) => Promise<void>
  /** Removes one folder if it holds nothing. */
  readonly removeEmpty: (folder: string) => Promise<void>
  /** Removes the folders left empty from `folder` upwards, never a library folder. */
  readonly prune: (folder: string, roots: readonly string[]) => Promise<void>
}

async function insideRoots(path: string, roots: readonly string[]): Promise<boolean> {
  try {
    const above = await existingAncestor(dirname(path))
    return (await realRoots(roots)).some((root) => above === root || isBelow(root, above))
  } catch {
    return false
  }
}

async function makeFolderFor(path: string, root: string): Promise<boolean> {
  const folder = dirname(path)
  try {
    const real = await realpath(root)
    const above = await existingAncestor(folder)
    if (above !== real && !isBelow(real, above)) return false
    await mkdir(folder, { recursive: true })
    const made = await realpath(folder)
    return made === real || isBelow(real, made)
  } catch {
    return false
  }
}

const refusalOfError = (error: unknown): RelocationRefusal => {
  const code = codeOf(error)
  if (code === 'ENOSPC' || code === 'EDQUOT') return 'no-space'
  return code === 'EEXIST' ? 'target-exists' : 'copy-failed'
}

/** Copy, flush, and read back what was written: its size and digest must be those of the source. */
async function copyFileTo(io: DiskIo, input: CopyInput): Promise<Relocated<true>> {
  const source = await checkLibraryFile(input.from, input.roots, input.expected)
  if (!source.ok) return failed(source.refusal)
  if (!(await makeFolderFor(input.part, input.root))) return failed('outside-library')
  const hash = createHash('sha256')
  let handle: FileHandle
  try {
    // Exclusive: what is at that name afterwards is this call's own.
    handle = await open(input.part, 'wx')
  } catch (error) {
    return failed(refusalOfError(error))
  }
  try {
    try {
      for await (const chunk of createReadStream(source.value.real, {
        highWaterMark: CHUNK_BYTES,
      })) {
        if (input.stopped()) return failed('stopped')
        if (!Buffer.isBuffer(chunk)) return failed('copy-failed')
        hash.update(chunk)
        await io.write(handle, chunk)
        input.onBytes(chunk.length)
        // One stream, a turn between chunks: playback and the rest of the hub go first.
        await setImmediate()
      }
      await handle.sync()
    } finally {
      await handle.close()
    }
    const written = await lstat(input.part)
    if (written.size !== input.expected.sizeBytes) return failed('check-failed')
    if ((await digestOf(input.part)) !== hash.digest('hex')) return failed('check-failed')
    const after = await statOf(input.from)
    if (!after.ok || !sameVersion(after.value, input.expected)) return failed('changed')
    // Half a millisecond in, so the time reads back as the same whole millisecond.
    const seconds = (input.expected.mtimeMs + 0.5) / 1000
    await utimes(input.part, seconds, seconds)
    return { ok: true, value: true }
  } catch (error) {
    return failed(refusalOfError(error))
  }
}

const sameFile = async (a: string, b: string): Promise<boolean> => {
  try {
    const [one, two] = await Promise.all([lstat(a), lstat(b)])
    return one.dev === two.dev && one.ino === two.ino
  } catch {
    return false
  }
}

/** Never over another file: a link takes only a free name; a disk without links is asked first. */
async function place(io: DiskIo, input: PlaceInput): Promise<Relocated<'linked' | 'renamed'>> {
  if (!(await makeFolderFor(input.to, input.root))) return failed('outside-library')
  try {
    await io.link(input.from, input.to)
    return { ok: true, value: 'linked' }
  } catch (error) {
    const code = codeOf(error)
    if (code === 'EEXIST') {
      return (await sameFile(input.from, input.to))
        ? { ok: true, value: 'linked' }
        : failed('target-exists')
    }
    if (code === 'EXDEV') return failed('other-disk')
    if (!NO_LINKS.has(code)) return failed('move-failed')
  }
  if ((await presenceOf(input.to)) !== 'no') return failed('target-exists')
  try {
    await io.rename(input.from, input.to)
    return { ok: true, value: 'renamed' }
  } catch {
    return failed('move-failed')
  }
}

/** The name a file was given must survive a power cut before its other name goes. */
async function syncFolder(path: string): Promise<void> {
  try {
    const handle = await open(dirname(path), 'r')
    try {
      await handle.sync()
    } finally {
      await handle.close()
    }
  } catch {
    // Not every system can flush a folder.
  }
}

async function dropOriginal(io: DiskIo, input: DropInput): Promise<Relocated<true>> {
  const placed = await statOf(input.placed)
  if (!placed.ok) return failed(placed.refusal)
  if (placed.value.sizeBytes !== input.expected.sizeBytes) return failed('check-failed')
  if ((await presenceOf(input.original)) === 'no') return { ok: true, value: true }
  const original = await checkLibraryFile(input.original, input.roots, input.expected)
  if (!original.ok) return failed(original.refusal)
  await syncFolder(input.placed)
  try {
    await io.unlink(original.value.real)
    return { ok: true, value: true }
  } catch {
    return failed('move-failed')
  }
}

async function dropCopy(io: DiskIo, input: DropInput): Promise<void> {
  // The copy goes only while the file it was copied from is there: never the last one.
  if ((await presenceOf(input.original)) !== 'yes') return
  // A second name of the original loses nothing; a copy goes only as this move wrote it.
  if (!(await sameFile(input.original, input.placed))) {
    const placed = await statOf(input.placed)
    if (!placed.ok || !sameVersion(placed.value, input.expected)) return
  }
  if (await insideRoots(input.placed, input.roots)) await io.unlink(input.placed)
}

async function dropPart(
  io: DiskIo,
  part: string,
  moveId: string,
  roots: readonly string[],
): Promise<void> {
  if (!basename(part).startsWith('.') || !part.endsWith(`.${moveId}.part`)) return
  const found = await statOf(part)
  if (found.ok && (await insideRoots(part, roots))) await io.unlink(part)
}

async function prune(folder: string, roots: readonly string[]): Promise<void> {
  const real = await realRoots(roots)
  let at: string
  try {
    at = await existingAncestor(folder)
  } catch {
    return
  }
  while (real.some((root) => isBelow(root, at)) && !real.includes(at)) {
    try {
      // `rmdir` refuses a folder that holds anything.
      if ((await readdir(at)).length > 0) return
      await rmdir(at)
    } catch {
      return
    }
    at = dirname(at)
  }
}

export function createRelocationDisk(overrides: Partial<DiskIo> = {}): RelocationDisk {
  const io: DiskIo = { ...systemIo, ...overrides }
  return {
    sameDisk: async (from, to) => {
      try {
        const [a, b] = await Promise.all([
          io.deviceOf(from),
          existingAncestor(dirname(to)).then(io.deviceOf),
        ])
        return a === b
      } catch {
        return false
      }
    },
    list: io.list,
    deviceOf: async (path) => {
      try {
        return await io.deviceOf(path)
      } catch {
        return null
      }
    },
    sizeOf: async (path) => {
      const found = await statOf(path)
      return found.ok ? found.value.sizeBytes : null
    },
    versionOf: async (path) => {
      const found = await statOf(path)
      if (!found.ok) return null
      const { sizeBytes, mtimeMs } = found.value
      return { sizeBytes, mtimeMs }
    },
    sameContent: async (a, b) => {
      try {
        return (await digestOf(a)) === (await digestOf(b))
      } catch {
        return false
      }
    },
    freeBytes: async (path) => {
      try {
        return await io.freeBytes(await existingAncestor(path))
      } catch {
        return null
      }
    },
    makeFolderFor,
    copy: (input) => copyFileTo(io, input),
    place: (input) => place(io, input),
    unchanged: checkLibraryFile,
    dropOriginal: (input) => dropOriginal(io, input),
    dropCopy: (input) => dropCopy(io, input),
    dropPart: (part, moveId, roots) => dropPart(io, part, moveId, roots),
    removeEmpty: async (folder) => {
      // `rmdir` refuses a folder that holds anything.
      await rmdir(folder).catch(() => {})
    },
    prune,
  }
}

export const relocationDisk: RelocationDisk = createRelocationDisk()

export interface BinDisk {
  readonly moveIn: (input: MoveInput) => Promise<Written>
  readonly putBack: (input: PutBackInput) => Promise<Written>
  readonly remove: (input: RemoveInput) => Promise<Removed>
}

export const binDisk: BinDisk = { moveIn, putBack, remove }
