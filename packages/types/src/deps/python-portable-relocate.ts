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
import { chmodSync, existsSync, lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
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
/** Only this many leading lines of a script are inspected for an interpreter path. */
const HEADER_LINES = 2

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

/** Matches an absolute interpreter path inside a script header. */
const INTERPRETER_PATH = /(\/[^"'\n]+?)\/bin\/(python3\.real|python3|python)(?![\w.])/g

/**
 * Rewrites an absolute interpreter path in the first lines of `text` that lies
 * under a directory other than `binDir`. Null when nothing needs to change.
 */
export function relocateInterpreterHeader(text: string, binDir: string): string | null {
  const lines = text.split('\n')
  const head = lines.slice(0, HEADER_LINES).join('\n')
  const rest = lines.slice(HEADER_LINES).join('\n')
  const rewritten = head.replace(INTERPRETER_PATH, (whole, dir: string, name: string) =>
    `${dir}/bin` === binDir ? whole : `${binDir}/${name}`,
  )
  if (rewritten === head) return null
  return lines.length > HEADER_LINES ? `${rewritten}\n${rest}` : rewritten
}

function isRegularFile(path: string): boolean {
  try {
    return lstatSync(path).isFile()
  } catch {
    return false
  }
}

/** Writes `content` to `path` and keeps it executable. */
function writeExecutable(path: string, content: string): void {
  writeFileSync(path, content)
  chmodSync(path, 0o755)
}

/**
 * Brings the install in `pythonDir` up to date: the arch stubs are the
 * relative form, and no regular script in `bin/` names an interpreter under
 * another directory. Bounded to `bin/`, to the first two lines, to text files.
 * Never throws; returns how many files it rewrote.
 */
export function healPortablePython(
  pythonDir: string,
  archFlag: ArchFlag,
  logger: IScopedLogger,
): number {
  const binDir = join(pythonDir, 'bin')
  let healed = 0
  try {
    if (!existsSync(join(binDir, REAL_PYTHON_NAME))) return 0
    const stub = renderArchStub(archFlag)
    for (const name of ['python3', 'python']) {
      const path = join(binDir, name)
      if (!isRegularFile(path)) continue
      const text = readFileSync(path, 'utf8')
      if (text === stub || !text.startsWith('#!/bin/sh\n')) continue
      if (!text.includes('/usr/bin/arch')) continue
      writeExecutable(path, stub)
      healed += 1
    }
    for (const name of readdirSync(binDir)) {
      const path = join(binDir, name)
      try {
        if (!isRegularFile(path) || lstatSync(path).size > MAX_SCRIPT_BYTES) continue
        const buf = readFileSync(path)
        if (buf.subarray(0, 2).toString('latin1') !== '#!') continue
        if (buf.subarray(0, 512).includes(0)) continue
        const next = relocateInterpreterHeader(buf.toString('utf8'), binDir)
        if (next === null) continue
        writeFileSync(path, next)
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
