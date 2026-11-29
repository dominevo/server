import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IScopedLogger } from '../../interfaces/logging.js'
import { healPortablePython, renderArchStub } from '../python-portable-relocate.js'

function makeLogger(): IScopedLogger {
  const logger: IScopedLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

const OLD = '/Users/x/Library/Application Support/@old-vendor/desktop/deps/python'
const OLD_NOSPACE = '/old/home/deps/python'

describe('healPortablePython', () => {
  let root: string
  let pythonDir: string
  let binDir: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'pyheal-'))
    pythonDir = join(root, 'deps', 'python')
    binDir = join(pythonDir, 'bin')
    mkdirSync(binDir, { recursive: true })
    writeFileSync(join(binDir, 'python3.real'), 'BINARY')
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('a fresh stub finds the real interpreter relative to itself', () => {
    const stub = renderArchStub('-arm64')
    expect(stub).toContain('/usr/bin/arch -arm64')
    expect(stub).toContain('python3.real')
    expect(stub).not.toContain(root)
    expect(stub.startsWith('#!/bin/sh\n')).toBe(true)
  })

  it('rewrites a legacy absolute stub that points to a missing directory', () => {
    const legacy = `#!/bin/sh\nexec /usr/bin/arch -arm64 "${OLD}/bin/python3.real" "$@"\n`
    writeFileSync(join(binDir, 'python3'), legacy)
    writeFileSync(join(binDir, 'python'), legacy)
    const n = healPortablePython(pythonDir, '-arm64', makeLogger())
    expect(n).toBe(2)
    expect(readFileSync(join(binDir, 'python3'), 'utf8')).toBe(renderArchStub('-arm64'))
    expect(readFileSync(join(binDir, 'python'), 'utf8')).toBe(renderArchStub('-arm64'))
    expect(statSync(join(binDir, 'python3')).mode & 0o111).not.toBe(0)
  })

  it('rewrites a pip console script that carries a foreign absolute path', () => {
    const body = '\nimport sys\nprint(1)\n'
    writeFileSync(
      join(binDir, 'tqdm'),
      `#!/bin/sh\n'''exec' "${OLD}/bin/python3.real" "$0" "$@"\n' '''${body}`,
    )
    writeFileSync(
      join(binDir, 'f2py'),
      `#!${OLD_NOSPACE}/bin/python3\n# -*- coding: utf-8 -*-\nx\n`,
    )
    const n = healPortablePython(pythonDir, '-arm64', makeLogger())
    expect(n).toBe(2)
    const tqdm = readFileSync(join(binDir, 'tqdm'), 'utf8')
    expect(tqdm).toContain(`"${binDir}/python3.real" "$0"`)
    expect(tqdm).not.toContain(OLD)
    expect(tqdm.endsWith(body)).toBe(true)
    expect(readFileSync(join(binDir, 'f2py'), 'utf8').split('\n')[0]).toBe(`#!${binDir}/python3`)
  })

  it('repairs pip scripts of a Linux install that has no python3.real (moved data dir)', () => {
    rmSync(join(binDir, 'python3.real'))
    writeFileSync(join(binDir, 'python3'), 'BINARY')
    writeFileSync(join(binDir, 'pip3'), `#!/opt/old-root/deps/python/bin/python3\nimport sys\n`)
    const logger = makeLogger()
    expect(healPortablePython(pythonDir, null, logger)).toBe(1)
    expect(readFileSync(join(binDir, 'pip3'), 'utf8').split('\n')[0]).toBe(`#!${binDir}/python3`)
    expect(readFileSync(join(binDir, 'python3'), 'utf8')).toBe('BINARY')
    expect(logger.info).toHaveBeenCalled()
  })

  it('leaves a correct install untouched (no write)', () => {
    writeFileSync(join(binDir, 'python3'), renderArchStub('-arm64'))
    writeFileSync(
      join(binDir, 'tqdm'),
      `#!/bin/sh\n'''exec' "${binDir}/python3.real" "$0" "$@"\n' '''\n`,
    )
    const past = new Date('2020-01-01T00:00:00Z')
    for (const f of ['python3', 'tqdm']) utimesSync(join(binDir, f), past, past)
    expect(healPortablePython(pythonDir, '-arm64', makeLogger())).toBe(0)
    expect(statSync(join(binDir, 'python3')).mtime).toEqual(past)
    expect(statSync(join(binDir, 'tqdm')).mtime).toEqual(past)
  })

  it('never throws when bin/ is missing', () => {
    expect(healPortablePython(join(root, 'nope'), '-arm64', makeLogger())).toBe(0)
  })

  it('leaves a system shebang and a path in a comment untouched', () => {
    const system = '#!/usr/bin/python3\nprint(1)\n'
    const comment = `#!/bin/sh\n# see ${OLD_NOSPACE}/bin/python3\nexit 0\n`
    writeFileSync(join(binDir, 'sys-script'), system)
    writeFileSync(join(binDir, 'commented'), comment)
    expect(healPortablePython(pythonDir, '-arm64', makeLogger())).toBe(0)
    expect(readFileSync(join(binDir, 'sys-script'), 'utf8')).toBe(system)
    expect(readFileSync(join(binDir, 'commented'), 'utf8')).toBe(comment)
  })

  it('keeps the mode of a rewritten script and leaves no temp file behind', () => {
    const path = join(binDir, 'f2py')
    writeFileSync(path, `#!${OLD_NOSPACE}/bin/python3\nx\n`, { mode: 0o750 })
    chmodSync(path, 0o750)
    expect(healPortablePython(pythonDir, '-arm64', makeLogger())).toBe(1)
    expect(statSync(path).mode & 0o777).toBe(0o750)
    expect(readdirSync(binDir).toSorted()).toEqual(['f2py', 'python3.real'])
  })
})

// The stub execs macOS `arch -arm64|-x86_64`; Linux has a `/usr/bin/arch` too
// (coreutils) that rejects those flags, so the executed check is macOS-only.
describe.skipIf(process.platform !== 'darwin' || !existsSync('/usr/bin/arch'))(
  'renderArchStub, executed',
  () => {
    it('runs the real interpreter beside it: directly, through a symlink, in a path with a space', () => {
      const root = mkdtempSync(join(tmpdir(), 'pystub-'))
      try {
        const bin = join(root, 'with space', 'bin')
        mkdirSync(bin, { recursive: true })
        writeFileSync(join(bin, 'python3.real'), '#!/bin/sh\necho REAL-OK\n', {
          mode: 0o755,
        })
        writeFileSync(join(bin, 'python3'), renderArchStub('-arm64'), {
          mode: 0o755,
        })
        symlinkSync(join(bin, 'python3'), join(root, 'link'))
        const run = (cmd: string) => execFileSync(cmd, [], { encoding: 'utf8' }).trim()
        expect(run(join(bin, 'python3'))).toBe('REAL-OK')
        expect(run(join(root, 'link'))).toBe('REAL-OK')
      } finally {
        rmSync(root, { recursive: true, force: true })
      }
    })
  },
)
