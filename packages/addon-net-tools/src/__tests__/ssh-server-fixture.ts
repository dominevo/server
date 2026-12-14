import { randomBytes } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { Server, utils } from 'ssh2'

/** One entry of the fixture's flat tree: a folder (no bytes) or a file. */
export interface FixtureNode {
  readonly path: string
  readonly bytes?: Buffer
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
  /** Another writer wins the race: `bytes` appear at the path of the NEXT write open, just before it. */
  raceNextWriteOpen(bytes: Buffer): void
  /** Another writer wins the race for the FINAL name: `bytes` appear at the target of the NEXT rename, just before it. */
  raceNextRename(bytes: Buffer): void
  close(): Promise<void>
}

const S_IFDIR = 0o040000
const S_IFREG = 0o100000
const { STATUS_CODE } = utils.sftp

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
 * A real SSH server on loopback with a fixed test-only ed25519 host key and a
 * SFTP subsystem over an in-memory tree (the fixture's own copy). Real key exchange, real
 * host-key verification, real SFTP packets.
 */
export async function startSshFixture(initial: readonly FixtureNode[]): Promise<SshFixture> {
  let tree: readonly FixtureNode[] = [...initial]
  const username = 'fixture-user'
  const password = randomBytes(18).toString('base64url')
  let attempts = 0
  let racing: Buffer | null = null
  let racingRename: Buffer | null = null
  const usernames: string[] = []

  const find = (path: string): FixtureNode | undefined => tree.find((n) => n.path === path)
  const attrsOf = (node: FixtureNode) => ({
    mode: (node.bytes === undefined ? S_IFDIR : S_IFREG) | 0o644,
    uid: 0,
    gid: 0,
    size: node.bytes?.length ?? 0,
    atime: 1_700_000_000,
    mtime: 1_700_000_000,
  })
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
          const open = (reqid: number, path: string, wantDir: boolean): void => {
            const node = find(path)
            if (node === undefined) return sftp.status(reqid, STATUS_CODE.NO_SUCH_FILE)
            if ((node.bytes === undefined) !== wantDir)
              return sftp.status(reqid, STATUS_CODE.FAILURE)
            const id = nextHandle++
            handles.set(id, { node, listed: false })
            const handle = Buffer.alloc(4)
            handle.writeUInt32BE(id, 0)
            sftp.handle(reqid, handle)
          }
          const stat = (reqid: number, path: string): void => {
            const node = find(path)
            if (node === undefined) return sftp.status(reqid, STATUS_CODE.NO_SUCH_FILE)
            sftp.attrs(reqid, attrsOf(node))
          }
          sftp.on('OPENDIR', (reqid, path) => open(reqid, path, true))
          sftp.on('OPEN', (reqid, path, flags) => {
            if ((flags & utils.sftp.OPEN_MODE.WRITE) === 0) return open(reqid, path, false)
            if (racing !== null) {
              tree = [...tree, { path, bytes: racing }]
              racing = null
            }
            if (find(path) !== undefined) return sftp.status(reqid, STATUS_CODE.FAILURE)
            const id = nextHandle++
            writing.set(id, { path, chunks: [] })
            // Like a real server: the file exists from OPEN and grows with every WRITE, so a
            // write that never reaches CLOSE leaves a partial file behind.
            tree = [...tree, { path, bytes: Buffer.alloc(0) }]
            const handle = Buffer.alloc(4)
            handle.writeUInt32BE(id, 0)
            sftp.handle(reqid, handle)
          })
          sftp.on('WRITE', (reqid, handle, _offset, data) => {
            const entry = writing.get(handle.readUInt32BE(0))
            if (entry === undefined) return sftp.status(reqid, STATUS_CODE.FAILURE)
            entry.chunks.push(Buffer.from(data))
            const grown = Buffer.concat(entry.chunks)
            tree = tree.map((n) => (n.path === entry.path ? { path: n.path, bytes: grown } : n))
            sftp.status(reqid, STATUS_CODE.OK)
          })
          sftp.on('MKDIR', (reqid, path) => {
            if (find(path) !== undefined) return sftp.status(reqid, STATUS_CODE.FAILURE)
            tree = [...tree, { path }]
            sftp.status(reqid, STATUS_CODE.OK)
          })
          sftp.on('RENAME', (reqid, from, to) => {
            if (racingRename !== null) {
              tree = [...tree, { path: to, bytes: racingRename }]
              racingRename = null
            }
            if (find(from) === undefined) return sftp.status(reqid, STATUS_CODE.NO_SUCH_FILE)
            // Plain SFTP rename never overwrites (no posix-rename extension is offered here).
            if (find(to) !== undefined) return sftp.status(reqid, STATUS_CODE.FAILURE)
            tree = tree.map((n) =>
              n.path === from || n.path.startsWith(`${from}/`)
                ? { ...n, path: `${to}${n.path.slice(from.length)}` }
                : n,
            )
            sftp.status(reqid, STATUS_CODE.OK)
          })
          sftp.on('REMOVE', (reqid, path) => {
            if (find(path)?.bytes === undefined) return sftp.status(reqid, STATUS_CODE.NO_SUCH_FILE)
            tree = tree.filter((n) => n.path !== path)
            sftp.status(reqid, STATUS_CODE.OK)
          })
          sftp.on('RMDIR', (reqid, path) => {
            if (find(path) === undefined) return sftp.status(reqid, STATUS_CODE.NO_SUCH_FILE)
            if (childrenOf(path).length > 0) return sftp.status(reqid, STATUS_CODE.FAILURE)
            tree = tree.filter((n) => n.path !== path)
            sftp.status(reqid, STATUS_CODE.OK)
          })
          sftp.on('STAT', stat)
          sftp.on('LSTAT', stat)
          sftp.on('FSTAT', (reqid, handle) => {
            const entry = handles.get(handle.readUInt32BE(0))
            if (entry === undefined) return sftp.status(reqid, STATUS_CODE.FAILURE)
            sftp.attrs(reqid, attrsOf(entry.node))
          })
          sftp.on('READDIR', (reqid, handle) => {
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
            if (written !== undefined) writing.delete(id)
            handles.delete(id)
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
    raceNextWriteOpen: (bytes) => {
      racing = bytes
    },
    raceNextRename: (bytes) => {
      racingRename = bytes
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}
