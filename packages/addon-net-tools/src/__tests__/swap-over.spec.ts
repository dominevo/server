import { describe, expect, it } from 'vitest'
import type { Stats } from 'ssh2'
import { renameOver, type SwapSftp } from '../reach/sftp.js'

const stats: Stats = {
  mode: 0o100644,
  uid: 0,
  gid: 0,
  size: 0,
  atime: 0,
  mtime: 0,
  isDirectory: () => false,
  isFile: () => true,
  isBlockDevice: () => false,
  isCharacterDevice: () => false,
  isSymbolicLink: () => false,
  isFIFO: () => false,
  isSocket: () => false,
}

interface FakeServer {
  readonly sftp: SwapSftp
  readonly files: Map<string, string>
  readonly log: string[]
}

/**
 * A server with a file tree. `posix` says whether it offers posix-rename (an overwriting rename);
 * `refuseRenameTo` makes the plain rename into that name fail, like a full disk or a lost permission.
 */
function fakeServer(options: {
  readonly posix: boolean
  readonly refuseRenameTo?: string
  readonly refuseRestore?: boolean
  readonly refuseUnlink?: boolean
}): FakeServer {
  const files = new Map<string, string>([
    ['/d/f', 'old'],
    ['/d/f.part', 'new'],
  ])
  const log: string[] = []
  const move = (from: string, to: string, overwrite: boolean): Error | undefined => {
    const bytes = files.get(from)
    if (bytes === undefined) return new Error('No such file')
    if (!overwrite && files.has(to)) return new Error('Failure')
    files.delete(from)
    files.set(to, bytes)
    return undefined
  }
  return {
    files,
    log,
    sftp: {
      ext_openssh_rename: (from, to, cb) => {
        if (!options.posix) throw new Error('Server does not support this extended request')
        log.push(`posix ${from} ${to}`)
        cb(move(from, to, true))
      },
      rename: (from, to, cb) => {
        log.push(`rename ${from} ${to}`)
        const restoring = from.includes('.bak-')
        const refused = restoring ? options.refuseRestore === true : to === options.refuseRenameTo
        if (refused) return cb(new Error('Failure'))
        cb(move(from, to, false))
      },
      lstat: (path, cb) =>
        files.has(path) ? cb(undefined, stats) : cb(new Error('No such file'), stats),
      unlink: (path, cb) => {
        log.push(`unlink ${path}`)
        if (options.refuseUnlink === true) return cb(new Error('Failure'))
        cb(files.delete(path) ? undefined : new Error('No such file'))
      },
    },
  }
}

describe('renameOver', () => {
  it('uses posix-rename when the server has it: one step, no aside copy', async () => {
    const server = fakeServer({ posix: true })
    const out = await renameOver(server.sftp, '/d/f.part', '/d/f')
    expect(out).toEqual({ result: { kind: 'done' }, bothCopiesKept: false })
    expect(server.files).toEqual(new Map([['/d/f', 'new']]))
    expect(server.log).toEqual(['posix /d/f.part /d/f'])
  })

  it('without posix-rename moves the original aside, swaps, then drops the aside copy', async () => {
    const server = fakeServer({ posix: false })
    const out = await renameOver(server.sftp, '/d/f.part', '/d/f')
    expect(out.result).toEqual({ kind: 'done' })
    expect([...server.files.entries()]).toEqual([['/d/f', 'new']])
  })

  it('puts the original back when the swap fails after it was moved, and keeps the .part', async () => {
    const server = fakeServer({ posix: false, refuseRenameTo: '/d/f' })
    // The swap is the rename INTO the target; the move aside goes to a .bak name and succeeds.
    const out = await renameOver(server.sftp, '/d/f.part', '/d/f')
    expect(out.result).toMatchObject({ kind: 'refused' })
    expect(out.bothCopiesKept).toBe(false)
    expect(server.files.get('/d/f')).toBe('old')
    expect(server.files.get('/d/f.part')).toBe('new')
    expect([...server.files.keys()].some((k) => k.includes('.bak-'))).toBe(false)
  })

  it('when the original cannot be put back either, keeps BOTH copies and says so', async () => {
    const server = fakeServer({
      posix: false,
      refuseRenameTo: '/d/f',
      refuseRestore: true,
    })
    const out = await renameOver(server.sftp, '/d/f.part', '/d/f')
    expect(out.bothCopiesKept).toBe(true)
    expect(out.result).toMatchObject({ kind: 'refused' })
    expect(JSON.stringify(out.result)).toContain('/d/f.part')
    expect(JSON.stringify(out.result)).toContain('/d/f.bak-')
    expect(server.files.get('/d/f.part')).toBe('new')
    expect([...server.files.entries()].some(([k, v]) => k.includes('.bak-') && v === 'old')).toBe(
      true,
    )
  })

  it('names the aside copy it could not remove after a good swap, and still reports done', async () => {
    const server = fakeServer({ posix: false, refuseUnlink: true })
    const out = await renameOver(server.sftp, '/d/f.part', '/d/f')
    expect(out.result).toEqual({ kind: 'done' })
    expect(out.leftover).toMatch(/^\/d\/f\.bak-/)
    expect(server.files.get('/d/f')).toBe('new')
  })
})
