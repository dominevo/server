/** The mode given by path, for a server that cannot give it to an open file: only to OUR file, and only when it took. */
import type { Stats } from 'ssh2'
import { describe, expect, it } from 'vitest'
import { carryIdentity, type IdentityCalls } from '../reach/sftp-identity.js'

const WANT = { mode: 0o100640, uid: 1000, gid: 1000 }

const stats = (kind: 'file' | 'link', mode: number): Stats => ({
  mode,
  uid: 1000,
  gid: 1000,
  size: 3,
  atime: 0,
  mtime: 0,
  isFile: () => kind === 'file',
  isSymbolicLink: () => kind === 'link',
  isDirectory: () => false,
  isBlockDevice: () => false,
  isCharacterDevice: () => false,
  isFIFO: () => false,
  isSocket: () => false,
})

/** A server without the call on an open file. `reaches`: a chmod by path changes the file that is open. */
function server({ named, reaches }: { named: 'file' | 'link'; reaches: boolean }) {
  const chmods: string[] = []
  let mode = 0o600
  const calls: IdentityCalls = {
    fstat: (_handle, done) => done(undefined, stats('file', mode)),
    lstat: (_path, done) => done(undefined, stats(named, 0o777)),
    fchown: (_handle, _uid, _gid, done) => done?.(undefined),
    fchmod: (_handle, _mode, done) => done?.(new Error('unsupported')),
    chmod: (path, asked, done) => {
      chmods.push(path)
      if (reaches) mode = Number(asked)
      done?.(undefined)
    },
  }
  return { calls, chmods }
}

const carry = (calls: IdentityCalls) =>
  carryIdentity(calls, '/share/a.part', Buffer.from('handle'), WANT)

describe('a mode given by path', () => {
  it('is kept when the open file shows it afterwards', async () => {
    const { calls, chmods } = server({ named: 'file', reaches: true })
    expect(await carry(calls)).toMatchObject({ ownerKept: true, groupKept: true, lostAccess: null })
    expect(chmods).toEqual(['/share/a.part'])
  })

  it('is never asked for a path that is not a regular file', async () => {
    const { calls, chmods } = server({ named: 'link', reaches: true })
    expect(await carry(calls)).toMatchObject({ kind: 'refused', cause: 'mode-not-kept' })
    expect(chmods).toEqual([])
  })

  it('is a refusal when the server accepts it and the open file does not have it', async () => {
    const { calls, chmods } = server({ named: 'file', reaches: false })
    expect(await carry(calls)).toMatchObject({ kind: 'refused', cause: 'mode-not-kept' })
    expect(chmods).toHaveLength(1)
  })
})
