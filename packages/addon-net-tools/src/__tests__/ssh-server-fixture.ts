import { randomBytes } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { Client, Server, utils } from 'ssh2'

/** One entry of the fixture's flat tree: a folder (no bytes), a file or a symbolic link. */
export interface FixtureNode {
  readonly path: string
  readonly bytes?: Buffer
  /** Where a symbolic link points, absolute or relative to its folder. */
  readonly link?: string
  /** Permission bits; 0644 when absent. They are only stored: `denies` is what refuses. */
  readonly mode?: number
  readonly uid?: number
  readonly gid?: number
  /** Seconds, as SFTP counts them. */
  readonly mtime?: number
  /** What the signed-in account may not do: read a file or list a folder, write a file or create in a folder. */
  readonly denies?: readonly ('read' | 'write')[]
}

export interface SshFixtureOptions {
  /** Who the signed-in account is: new files are its own, and only `uid: 0` may give a file away. */
  readonly account?: { readonly uid: number; readonly gid: number }
  /** The server refuses to change a mode: always, or only through the handle of an open file. */
  readonly refuseChmod?: boolean | 'by-handle'
  /** How long the server takes to answer the closing of a file that was read. */
  readonly slowCloseMs?: number
  /** The server has the rename that replaces, as OpenSSH does (`offerPosixRename` tells the client). */
  readonly posixRename?: boolean
}

/**
 * How a server treats one request: `stall` never answers it, `cut` does it and ends the connection, `deny`
 * refuses it, `pass` serves it as always (to reach a later one of the same kind).
 */
export interface FixtureStop {
  readonly at: 'WRITE' | 'RENAME' | 'READDIR' | 'REMOVE'
  readonly how: 'stall' | 'cut' | 'deny' | 'pass'
}

export interface SshFixture {
  readonly port: number
  readonly username: string
  /** Generated per run; never a real credential. */
  readonly password: string
  /** How many sign-in attempts reached the server (a `none` probe included). */
  authAttempts(): number
  /** User names the server was told, in order. */
  usernamesSeen(): readonly string[]
  /** Every path the server holds now, sorted. */
  paths(): readonly string[]
  bytesAt(path: string): Buffer | undefined
  nodeAt(path: string): FixtureNode | undefined
  /** Another program changes the tree: `node` replaces whatever has its path. */
  put(node: FixtureNode): void
  remove(path: string): void
  /** Runs once, right after the next written file is closed: between a staged copy and what follows it. */
  afterNextWrite(run: () => void): void
  /** Another writer wins the race: `bytes` appear at the path of the NEXT write open, just before it. */
  raceNextWriteOpen(bytes: Buffer): void
  /** Another writer wins the race for the FINAL name: `bytes` appear at the target of the NEXT rename, just before it. */
  raceNextRename(bytes: Buffer): void
  /** What happens to the next requests of those kinds, in order; after them the server answers as always. */
  stopNext(...stops: readonly FixtureStop[]): void
  /** How often a file was put over another in one step. */
  replacedInOneStep(): number
  close(): Promise<void>
}

const S_IFDIR = 0o040000
const S_IFREG = 0o100000
const S_IFLNK = 0o120000
const { STATUS_CODE } = utils.sftp
const POSIX_RENAME = 'posix-rename@openssh.com'

/**
 * Test-only ed25519 host key, fixed. It is NOT generated per run: ssh2's parser strips leading
 * zero bytes of the public key, so a freshly generated key whose public key starts with 0x00
 * (1 in 256) is rejected with "Malformed OpenSSH private key". This one parses
 * (`ssh-server-fixture.spec.ts`). It protects nothing; it only identifies the fixture server.
 */
const FIXTURE_HOST_KEY = [
  '-----BEGIN OPENSSH PRIVATE KEY-----',
  'b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtz',
  'c2gtZWQyNTUxOQAAACB/0FrM6qGTKYQwxHqHcjmFSJLZrc/83ptvsjPYIYkizQAA',
  'AIgnKDT0Jyg09AAAAAtzc2gtZWQyNTUxOQAAACB/0FrM6qGTKYQwxHqHcjmFSJLZ',
  'rc/83ptvsjPYIYkizQAAAECmXVOIaDsvAJO2tY1MTcA41QRI3z2Y/AqiI+jCj/Db',
  '+X/QWszqoZMphDDEeodyOYVIktmtz/zem2+yM9ghiSLNAAAAAAECAwQF',
  '-----END OPENSSH PRIVATE KEY-----',
]

export function fixtureHostKeyPem(): string {
  return `${FIXTURE_HOST_KEY.join('\n')}\n`
}

/**
 * Make every client see the rename that replaces: the server library cannot announce it, so the client is told
 * as its version exchange would. Answers how to undo it.
 */
export function offerPosixRename(): () => void {
  const open = Client.prototype.sftp
  Client.prototype.sftp = function sftp(this: Client, ...args) {
    const last = args.at(-1)
    const done: SftpCallback = (err, channel) => {
      const known: unknown = channel === undefined ? null : Reflect.get(channel, '_extensions')
      if (typeof known === 'object' && known !== null) Reflect.set(known, POSIX_RENAME, '1')
      if (typeof last === 'function') last(err, channel)
    }
    return open.call(this, done)
  }
  return () => {
    Client.prototype.sftp = open
  }
}
type SftpCallback = Parameters<Client['sftp']>[0]

/**
 * A real SSH server on loopback with a fixed test-only ed25519 host key and a
 * SFTP subsystem over an in-memory tree (the fixture's own copy). Real key exchange, real
 * host-key verification, real SFTP packets.
 */
export async function startSshFixture(
  initial: readonly FixtureNode[],
  options: SshFixtureOptions = {},
): Promise<SshFixture> {
  const account = options.account ?? { uid: 0, gid: 0 }
  let tree: readonly FixtureNode[] = [...initial]
  const username = 'fixture-user'
  const password = randomBytes(18).toString('base64url')
  let attempts = 0
  let racing: Buffer | null = null
  let racingRename: Buffer | null = null
  let afterWrite: (() => void) | null = null
  let stops: readonly FixtureStop[] = []
  let oneStep = 0
  const usernames: string[] = []

  const find = (path: string): FixtureNode | undefined => tree.find((n) => n.path === path)
  const attrsOf = (node: FixtureNode) => ({
    mode:
      (node.link !== undefined ? S_IFLNK : node.bytes === undefined ? S_IFDIR : S_IFREG) |
      (node.mode ?? 0o644),
    uid: node.uid ?? 0,
    gid: node.gid ?? 0,
    size: node.bytes?.length ?? 0,
    atime: 1_700_000_000,
    mtime: node.mtime ?? 1_700_000_000,
  })
  const change = (path: string, patch: Partial<FixtureNode>): void => {
    tree = tree.map((n) => (n.path === path ? { ...n, ...patch } : n))
  }
  /** `path` with every link on the way followed, and the last one too when `last`; `..` as a kernel takes it. */
  const resolvePath = (path: string, last: boolean, hops = 0): string => {
    const parts = path.split('/').filter((p) => p !== '' && p !== '.')
    let at = ''
    for (const [i, part] of parts.entries()) {
      if (part === '..') {
        at = at.slice(0, Math.max(0, at.lastIndexOf('/')))
        continue
      }
      const link = find(`${at}/${part}`)?.link
      const isLast = i === parts.length - 1
      if (link === undefined || (isLast && !last) || hops > 10) at = `${at}/${part}`
      else at = resolvePath(link.startsWith('/') ? link : `${at}/${link}`, true, hops + 1)
      if (at === '/') at = ''
    }
    return at === '' ? '/' : at
  }
  const denied = (path: string, what: 'read' | 'write'): boolean =>
    find(path)?.denies?.includes(what) === true
  const folderOf = (path: string): string => path.slice(0, path.lastIndexOf('/')) || '/'
  const childrenOf = (dir: string): readonly FixtureNode[] => {
    const prefix = dir === '/' ? '/' : `${dir}/`
    return tree.filter(
      (n) =>
        n.path !== dir && n.path.startsWith(prefix) && !n.path.slice(prefix.length).includes('/'),
    )
  }

  const server = new Server({ hostKeys: [fixtureHostKeyPem()] }, (client) => {
    client.on('error', () => {})
    client.on('authentication', (auth) => {
      attempts += 1
      usernames.push(auth.username)
      if (auth.method === 'password' && auth.username === username && auth.password === password)
        return auth.accept()
      auth.reject(['password'])
    })
    client.on('ready', () => {
      client.on('session', (acceptSession) => {
        acceptSession().on('sftp', (acceptSftp) => {
          const sftp = acceptSftp()
          const handles = new Map<number, { node: FixtureNode; listed: boolean }>()
          const writing = new Map<number, { path: string; chunks: Buffer[] }>()
          let nextHandle = 0
          /** `true` when the request was stopped; `act` is what a cut connection had already asked for. */
          const stopped = (at: FixtureStop['at'], reqid: number, act: () => void): boolean => {
            const [stop, ...later] = stops
            if (stop?.at !== at) return false
            const { how } = stop
            stops = later
            if (how === 'pass') return false
            if (how === 'deny') sftp.status(reqid, STATUS_CODE.PERMISSION_DENIED)
            if (how === 'cut') {
              act()
              client.end()
            }
            return true
          }
          const open = (reqid: number, asked: string, wantDir: boolean): void => {
            const path = resolvePath(asked, true)
            const node = find(path)
            if (node === undefined) return sftp.status(reqid, STATUS_CODE.NO_SUCH_FILE)
            if ((node.bytes === undefined) !== wantDir)
              return sftp.status(reqid, STATUS_CODE.FAILURE)
            if (denied(path, 'read')) return sftp.status(reqid, STATUS_CODE.PERMISSION_DENIED)
            const id = nextHandle++
            handles.set(id, { node, listed: false })
            const handle = Buffer.alloc(4)
            handle.writeUInt32BE(id, 0)
            sftp.handle(reqid, handle)
          }
          const stat = (reqid: number, path: string, follow: boolean): void => {
            const node = find(resolvePath(path, follow))
            if (node === undefined) return sftp.status(reqid, STATUS_CODE.NO_SUCH_FILE)
            sftp.attrs(reqid, attrsOf(node))
          }
          sftp.on('OPENDIR', (reqid, path) => open(reqid, path, true))
          sftp.on('OPEN', (reqid, asked, flags, attrs) => {
            const path = resolvePath(asked, (flags & utils.sftp.OPEN_MODE.EXCL) === 0)
            if ((flags & utils.sftp.OPEN_MODE.WRITE) === 0) return open(reqid, path, false)
            if ((flags & utils.sftp.OPEN_MODE.CREAT) === 0) {
              // Opened for writing as it is: nothing is created or cut.
              return denied(path, 'write')
                ? sftp.status(reqid, STATUS_CODE.PERMISSION_DENIED)
                : open(reqid, path, false)
            }
            if (denied(folderOf(path), 'write'))
              return sftp.status(reqid, STATUS_CODE.PERMISSION_DENIED)
            if (racing !== null) {
              tree = [...tree, { path, bytes: racing }]
              racing = null
            }
            if (find(path) !== undefined) return sftp.status(reqid, STATUS_CODE.FAILURE)
            const id = nextHandle++
            writing.set(id, { path, chunks: [] })
            // Like a real server: the file exists from OPEN and grows with every WRITE, so a
            // write that never reaches CLOSE leaves a partial file behind.
            const mode = (attrs.mode ?? 0o666) & 0o755
            tree = [...tree, { path, bytes: Buffer.alloc(0), mode, ...account }]
            const handle = Buffer.alloc(4)
            handle.writeUInt32BE(id, 0)
            sftp.handle(reqid, handle)
          })
          sftp.on('WRITE', (reqid, handle, _offset, data) => {
            if (stopped('WRITE', reqid, () => undefined)) return
            const entry = writing.get(handle.readUInt32BE(0))
            if (entry === undefined) return sftp.status(reqid, STATUS_CODE.FAILURE)
            entry.chunks.push(Buffer.from(data))
            const grown = Buffer.concat(entry.chunks)
            change(entry.path, { bytes: grown })
            sftp.status(reqid, STATUS_CODE.OK)
          })
          sftp.on('MKDIR', (reqid, path) => {
            if (find(path) !== undefined) return sftp.status(reqid, STATUS_CODE.FAILURE)
            tree = [...tree, { path }]
            sftp.status(reqid, STATUS_CODE.OK)
          })
          sftp.on('RENAME', (reqid, askedFrom, askedTo) => {
            const [from, to] = [resolvePath(askedFrom, false), resolvePath(askedTo, false)]
            const move = (): void => {
              tree = tree.map((n) =>
                n.path === from || n.path.startsWith(`${from}/`)
                  ? { ...n, path: `${to}${n.path.slice(from.length)}` }
                  : n,
              )
            }
            if (stopped('RENAME', reqid, move)) return
            if (racingRename !== null) {
              tree = [...tree, { path: to, bytes: racingRename }]
              racingRename = null
            }
            if (find(from) === undefined) return sftp.status(reqid, STATUS_CODE.NO_SUCH_FILE)
            // Plain SFTP rename never overwrites.
            if (find(to) !== undefined) return sftp.status(reqid, STATUS_CODE.FAILURE)
            move()
            sftp.status(reqid, STATUS_CODE.OK)
          })
          sftp.on('EXTENDED', (reqid, name, data) => {
            if (options.posixRename !== true || name !== POSIX_RENAME)
              return sftp.status(reqid, STATUS_CODE.OP_UNSUPPORTED)
            const length = data.readUInt32BE(0)
            const from = data.subarray(4, 4 + length).toString()
            const to = data.subarray(8 + length).toString()
            const node = find(from)
            if (node === undefined) return sftp.status(reqid, STATUS_CODE.NO_SUCH_FILE)
            tree = [...tree.filter((n) => n.path !== from && n.path !== to), { ...node, path: to }]
            oneStep += 1
            sftp.status(reqid, STATUS_CODE.OK)
          })
          sftp.on('REMOVE', (reqid, asked) => {
            if (stopped('REMOVE', reqid, () => undefined)) return
            const path = resolvePath(asked, false)
            const node = find(path)
            if (node?.bytes === undefined && node?.link === undefined)
              return sftp.status(reqid, STATUS_CODE.NO_SUCH_FILE)
            tree = tree.filter((n) => n.path !== path)
            sftp.status(reqid, STATUS_CODE.OK)
          })
          sftp.on('RMDIR', (reqid, path) => {
            if (find(path) === undefined) return sftp.status(reqid, STATUS_CODE.NO_SUCH_FILE)
            if (childrenOf(path).length > 0) return sftp.status(reqid, STATUS_CODE.FAILURE)
            tree = tree.filter((n) => n.path !== path)
            sftp.status(reqid, STATUS_CODE.OK)
          })
          sftp.on('STAT', (reqid, path) => stat(reqid, path, true))
          sftp.on('LSTAT', (reqid, path) => stat(reqid, path, false))
          sftp.on('READLINK', (reqid, path) => {
            const link = find(resolvePath(path, false))?.link
            if (link === undefined) return sftp.status(reqid, STATUS_CODE.NO_SUCH_FILE)
            sftp.name(reqid, [{ filename: link, longname: link, attrs: attrsOf({ path }) }])
          })
          sftp.on('SETSTAT', (reqid, asked, { mode }) => {
            const path = resolvePath(asked, true)
            if (find(path) === undefined) return sftp.status(reqid, STATUS_CODE.NO_SUCH_FILE)
            if (mode === undefined || options.refuseChmod === true)
              return sftp.status(reqid, STATUS_CODE.PERMISSION_DENIED)
            change(path, { mode: mode & 0o7777 })
            sftp.status(reqid, STATUS_CODE.OK)
          })
          sftp.on('FSETSTAT', (reqid, handle, attrs) => {
            const path = writing.get(handle.readUInt32BE(0))?.path
            const node = path === undefined ? undefined : find(path)
            if (node === undefined) return sftp.status(reqid, STATUS_CODE.FAILURE)
            const { uid, gid, mode } = attrs
            const givesAway = uid !== undefined && uid !== (node.uid ?? 0)
            const foreignGroup = gid !== undefined && gid !== account.gid
            if (account.uid !== 0 && (givesAway || foreignGroup))
              return sftp.status(reqid, STATUS_CODE.PERMISSION_DENIED)
            if (mode !== undefined && (options.refuseChmod ?? false) !== false)
              return sftp.status(reqid, STATUS_CODE.PERMISSION_DENIED)
            change(node.path, {
              ...(uid === undefined ? {} : { uid }),
              ...(gid === undefined ? {} : { gid }),
              ...(mode === undefined ? {} : { mode: mode & 0o7777 }),
            })
            sftp.status(reqid, STATUS_CODE.OK)
          })
          sftp.on('FSTAT', (reqid, handle) => {
            const id = handle.readUInt32BE(0)
            const node = handles.get(id)?.node ?? find(writing.get(id)?.path ?? '')
            if (node === undefined) return sftp.status(reqid, STATUS_CODE.FAILURE)
            sftp.attrs(reqid, attrsOf(node))
          })
          sftp.on('READDIR', (reqid, handle) => {
            if (stopped('READDIR', reqid, () => undefined)) return
            const entry = handles.get(handle.readUInt32BE(0))
            if (entry === undefined) return sftp.status(reqid, STATUS_CODE.FAILURE)
            if (entry.listed) return sftp.status(reqid, STATUS_CODE.EOF)
            entry.listed = true
            sftp.name(
              reqid,
              childrenOf(entry.node.path).map((child) => {
                const filename = child.path.slice(child.path.lastIndexOf('/') + 1)
                return { filename, longname: filename, attrs: attrsOf(child) }
              }),
            )
          })
          sftp.on('READ', (reqid, handle, offset, length) => {
            const bytes = handles.get(handle.readUInt32BE(0))?.node.bytes
            if (bytes === undefined) return sftp.status(reqid, STATUS_CODE.FAILURE)
            if (offset >= bytes.length) return sftp.status(reqid, STATUS_CODE.EOF)
            sftp.data(reqid, bytes.subarray(offset, offset + length))
          })
          sftp.on('CLOSE', (reqid, handle) => {
            const id = handle.readUInt32BE(0)
            const written = writing.get(id)
            if (written !== undefined) {
              writing.delete(id)
              const run = afterWrite
              afterWrite = null
              run?.()
            }
            const wasRead = handles.get(id)?.node.bytes !== undefined
            handles.delete(id)
            if (wasRead && options.slowCloseMs !== undefined) {
              setTimeout(() => sftp.status(reqid, STATUS_CODE.OK), options.slowCloseMs)
              return
            }
            sftp.status(reqid, STATUS_CODE.OK)
          })
        })
      })
    })
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address: AddressInfo | string | null = server.address()
  if (address === null || typeof address === 'string') throw new Error('fixture did not bind')
  return {
    port: address.port,
    username,
    password,
    authAttempts: () => attempts,
    usernamesSeen: () => usernames,
    paths: () => tree.map((n) => n.path).toSorted(),
    bytesAt: (path) => find(path)?.bytes,
    nodeAt: find,
    put: (node) => {
      tree = [...tree.filter((n) => n.path !== node.path), node]
    },
    remove: (path) => {
      tree = tree.filter((n) => n.path !== path)
    },
    afterNextWrite: (run) => {
      afterWrite = run
    },
    raceNextWriteOpen: (bytes) => {
      racing = bytes
    },
    raceNextRename: (bytes) => {
      racingRename = bytes
    },
    stopNext: (...next) => {
      stops = next
    },
    replacedInOneStep: () => oneStep,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}
