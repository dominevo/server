/**
 * Keeps the macOS portable Python runnable after its folder is moved.
 *
 * The arch-locking stub that replaces `bin/python3` used to embed the absolute
 * path of `python3.real`, and pip's console scripts embed the absolute path of
 * the interpreter that installed them. Move the data directory and every one of
 * them points at a path that no longer exists. The stub now finds the real
 * binary beside itself at run time, and {@link healPortablePython} rewrites the
 * leftovers of an install made before that.
 */
import { join } from 'node:path'
import {
  chmodSync,
  closeSync,
  existsSync,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import type { IScopedLogger } from '../interfaces/logging.js'
import { errMsg } from '../utils/err-msg.js'

/** The `arch` flag that locks the slice of a universal2 binary to the host. */
export type ArchFlag = '-arm64' | '-x86_64'

/** The `arch` flag for a Node `process.arch` value. */
export function archFlagFor(arch: string): ArchFlag {
  return arch === 'arm64' ? '-arm64' : '-x86_64'
}

/** Name of the renamed interpreter the stubs delegate to. */
export const REAL_PYTHON_NAME = 'python3.real'

/** Scripts bigger than this are never rewritten (a binary or a data file). */
const MAX_SCRIPT_BYTES = 1_048_576
/** How much of a file is read to tell a script from a binary. */
const PROBE_BYTES = 512

/**
 * The text of the arch stub. It resolves `python3.real` relative to its own
 * location (following a symlinked invocation), so it survives a move.
 */
export function renderArchStub(archFlag: ArchFlag): string {
  return [
    '#!/bin/sh',
    'p=$0',
    'while [ -L "$p" ]; do',
    '  l=$(readlink "$p")',
    '  case $l in /*) p=$l ;; *) p=$(dirname "$p")/$l ;; esac',
    'done',
    `exec /usr/bin/arch ${archFlag} "$(cd "$(dirname "$p")" && pwd)/${REAL_PYTHON_NAME}" "$@"`,
    '',
  ].join('\n')
}

/** A shebang naming an absolute portable interpreter: `#!<dir>/bin/python3`. */
const SHEBANG_PATH = /^(#!)(\/[^"'\n]+?)\/bin\/(python3\.real|python3|python)(?![\w.])/
/** The pip console-script re-exec line: `'''exec' "<dir>/bin/python3.real" "$0" "$@"`. */
const EXEC_LINE_PATH = /^('''exec' ")(\/[^"\n]+?)\/bin\/(python3\.real)(?![\w.])/

function relocateLine(line: string, pattern: RegExp, binDir: string): string {
  return line.replace(pattern, (whole, lead: string, dir: string, name: string) =>
    `${dir}/bin` === binDir || existsSync(`${dir}/bin/${name}`)
      ? whole
      : `${lead}${binDir}/${name}`,
  )
}

/**
 * Rewrites the absolute interpreter path of the shebang (line 1) and of pip's
 * `'''exec'` line (line 2) when it lies under a directory other than `binDir`.
 * Any other path in those lines (a comment) and any interpreter that still exists (a system shebang) is left alone.
 * Null when nothing needs to change.
 */
export function relocateInterpreterHeader(text: string, binDir: string): string | null {
  const lines = text.split('\n')
  const first = relocateLine(lines[0] ?? '', SHEBANG_PATH, binDir)
  const second = relocateLine(lines[1] ?? '', EXEC_LINE_PATH, binDir)
  if (first === lines[0] && second === (lines[1] ?? '')) return null
  return [first, ...(lines.length > 1 ? [second] : []), ...lines.slice(2)].join('\n')
}

function isRegularFile(path: string): boolean {
  try {
    return lstatSync(path).isFile()
  } catch {
    return false
  }
}

/**
 * Replaces `path` atomically (temp file beside it, same mode, rename): several
 * runners call `ensurePython` at once and none may exec a half-written file.
 */
function writeFileAtomic(path: string, content: string, mode: number): void {
  const tmp = `${path}.heal-${process.pid}-${Date.now()}`
  writeFileSync(tmp, content)
  chmodSync(tmp, mode)
  renameSync(tmp, path)
}

/** The first `PROBE_BYTES` bytes of a file, without reading the rest. */
function readProbe(path: string): Buffer {
  const fd = openSync(path, 'r')
  try {
    const buf = Buffer.alloc(PROBE_BYTES)
    const n = readSync(fd, buf, 0, PROBE_BYTES, 0)
    return buf.subarray(0, n)
  } finally {
    closeSync(fd)
  }
}

/**
 * Brings the install in `pythonDir` up to date: the arch stubs (macOS, `archFlag`
 * non-null) are the relative form, and no regular script in `bin/` names an interpreter under
 * another directory. Bounded to `bin/`, to the first two lines, to text files.
 * Never throws; returns how many files it rewrote.
 */
export function healPortablePython(
  pythonDir: string,
  archFlag: ArchFlag | null,
  logger: IScopedLogger,
): number {
  const binDir = join(pythonDir, 'bin')
  let healed = 0
  try {
    // The arch stubs exist on macOS only (`archFlag` null elsewhere); the
    // script headers are absolute on every unix, so they are always checked.
    const stub = archFlag === null ? null : renderArchStub(archFlag)
    const stubNames =
      stub !== null && existsSync(join(binDir, REAL_PYTHON_NAME)) ? ['python3', 'python'] : []
    for (const name of stubNames) {
      const path = join(binDir, name)
      if (!isRegularFile(path)) continue
      const text = readFileSync(path, 'utf8')
      if (stub === null || text === stub || !text.startsWith('#!/bin/sh\n')) continue
      if (!text.includes('/usr/bin/arch')) continue
      writeFileAtomic(path, stub, 0o755)
      healed += 1
    }
    for (const name of readdirSync(binDir)) {
      const path = join(binDir, name)
      try {
        if (!isRegularFile(path)) continue
        const stat = lstatSync(path)
        if (stat.size > MAX_SCRIPT_BYTES) continue
        const probe = readProbe(path)
        if (probe.subarray(0, 2).toString('latin1') !== '#!' || probe.includes(0)) continue
        const next = relocateInterpreterHeader(readFileSync(path, 'utf8'), binDir)
        if (next === null) continue
        writeFileAtomic(path, next, stat.mode & 0o777)
        healed += 1
      } catch (err) {
        logger.warn('Could not repair a portable Python script', {
          meta: { path, error: errMsg(err) },
        })
      }
    }
    if (healed > 0) {
      logger.info('Repaired portable Python after its folder moved', {
        meta: { healed, binDir },
      })
    }
  } catch (err) {
    logger.warn('Portable Python repair failed; continuing', {
      meta: { binDir, error: errMsg(err) },
    })
  }
  return healed
}
