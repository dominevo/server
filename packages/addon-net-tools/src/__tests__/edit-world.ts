/**
 * The whole path of a file opened and saved in Net tools, over real HTTP: a browser's request, the byte
 * planes, the hub's files service, the reach port and a node's connector, on a real SFTP server and the SMB
 * worker double. Only the mesh call between hub and node is a direct function call; a write's answer goes through
 * the capability's schema on the way, which drops every field it does not know.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { AddonDataPlaneServeOptions, CapCaller, IScopedLogger } from '@dominevo/types'
import {
  CALLER_IS_ADMIN_HEADER,
  CALLER_USER_ID_HEADER,
  NetReachSaveResultSchema,
  NetReachStreamOfferResultSchema,
  NetReachWrittenResultSchema,
} from '@dominevo/types'
import { EDIT_PREFIX, serveFilePlanes } from '../hub/files-data-plane.js'
import { createReachProvider } from '../reach/reach-provider.js'
import { createSftpShareBackend, createShareBackendRegistry } from '../reach/share-backend.js'
import { createSmbShareBackend } from '../reach/smb.js'
import { createSmbWorker } from '../reach/smb-worker.js'
import { createReachPort, type NetReachClient, type ReachPort } from '../reach-port.js'
import { type FakeSmbOptions, fakeSmb } from './fake-smb-worker.js'
import { ALICE, hostInput, hubFixture, shareInput, silentLogger } from './hub-fixture.js'
import { nodeStreamsPair } from './node-streams-fixture.js'
import { loopbackPeerBytes } from './peer-bytes-fixture.js'
import type { RealNodeStreams } from './real-node-streams.js'
import { type FixtureNode, type SshFixtureOptions, startSshFixture } from './ssh-server-fixture.js'

export interface EditWorldOptions extends SshFixtureOptions {
  /** The node the machine is reached from: the hub itself, or another one. */
  readonly from?: 'hub' | 'node-02'
  /** What the SFTP server holds; `/share` is the start folder of the `sftp` share. */
  readonly files?: readonly FixtureNode[]
  /** What the SMB share holds, under `/share`. */
  readonly smbFiles?: Readonly<Record<string, string>>
  readonly smb?: FakeSmbOptions
  /** How long one SMB operation, and one SFTP save or listing, may take. */
  readonly smbTimeoutMs?: number
  readonly sftpDeadlineMs?: number
  /** Node streams over real sockets, in place of the in-memory pair. */
  readonly streams?: Pick<RealNodeStreams, 'node' | 'hub'>
}

/** A log line as a spec reads it. */
export interface WorldLine {
  readonly msg: string
  readonly context: unknown
}

export async function editWorld(options: EditWorldOptions = {}) {
  const from = options.from ?? 'hub'
  const ssh = await startSshFixture(
    [{ path: '/' }, { path: '/share' }, ...(options.files ?? [])],
    options,
  )
  const smb = fakeSmb(options.smbFiles, options.smb)
  const bytes = await loopbackPeerBytes()
  const streams = options.streams ?? nodeStreamsPair('node-02')
  const lines: WorldLine[] = []
  const record = (msg: string, context?: unknown): void => {
    lines.push({ msg, context })
  }
  const logger: IScopedLogger = {
    ...silentLogger(),
    debug: record,
    info: record,
    warn: record,
    error: record,
  }
  const node = createReachProvider({
    logger,
    nodeId: from,
    peerBytes: from === 'hub' ? bytes.peerBytes : undefined,
    nodeStreams: from === 'hub' ? undefined : streams.node,
    backends: createShareBackendRegistry([
      createSftpShareBackend(options.sftpDeadlineMs),
      createSmbShareBackend(
        createSmbWorker({
          pythonPath: 'p',
          scriptPath: 's',
          spawnWorker: smb.spawn,
          ...(options.smbTimeoutMs === undefined ? {} : { shortOpTimeoutMs: options.smbTimeoutMs }),
        }),
      ),
    ]),
  })
  const unused = {
    mutate: async (): Promise<never> => {
      throw new Error('unused')
    },
  }
  const client: NetReachClient = {
    capabilities: { getCapability: { query: async () => null } },
    netReach: {
      scanSshHostKey: { mutate: (i) => node.scanSshHostKey(i) },
      sshOfferShell: { mutate: (i) => node.sshOfferShell(i) },
      shareList: { mutate: (i) => node.shareList(i) },
      shareStat: { mutate: (i) => node.shareStat(i) },
      shareOfferRead: { mutate: (i) => node.shareOfferRead(i) },
      shareSaveFromTicket: {
        mutate: async (i) => NetReachSaveResultSchema.parse(await node.shareSaveFromTicket(i)),
      },
      shareOfferSaveStream: { mutate: (i) => node.shareOfferSaveStream(i) },
      shareOfferFile: { mutate: (i) => node.shareOfferFile(i) },
      shareMkdir: { mutate: (i) => node.shareMkdir(i) },
      shareRename: { mutate: (i) => node.shareRename(i) },
      shareRemove: unused,
      shareWriteFromTicket: {
        mutate: async (i) =>
          NetReachWrittenResultSchema.parse(
            await node.shareWriteFromTicket({ ...i, mode: i.mode ?? 'create' }),
          ),
      },
      shareProbe: { mutate: (i) => node.shareProbe(i) },
      shareOfferDownloadStream: { mutate: (i) => node.shareOfferDownloadStream(i) },
      shareOfferUploadStream: {
        mutate: async (i) =>
          NetReachStreamOfferResultSchema.parse(
            await node.shareOfferUploadStream({ ...i, mode: i.mode ?? 'create' }),
          ),
      },
      sftpList: { mutate: (i) => node.sftpList(i) },
      sftpRemove: { mutate: (i) => node.sftpRemove(i) },
      sftpOfferFile: { mutate: (i) => node.sftpOfferFile(i) },
      sftpRename: { mutate: (i) => node.sftpRename(i) },
      sftpWriteFromTicket: { mutate: (i) => node.sftpWriteFromTicket(i) },
      sftpOfferDownloadStream: { mutate: (i) => node.sftpOfferDownloadStream(i) },
      sftpOfferUploadStream: { mutate: (i) => node.sftpOfferUploadStream(i) },
      shareBackends: { query: () => node.shareBackends({}) },
      tcpProbe: { mutate: (i) => node.tcpProbe(i) },
    },
  }
  const offline = new Set<string>()
  const reach: ReachPort = {
    ...createReachPort(client, logger),
    nodeOffline: async (nodeId) => offline.has(nodeId),
  }
  const fx = hubFixture([], { reach, logger })
  const identity = await fx.hosts.saveIdentity({
    label: 'box',
    username: ssh.username,
    method: 'password',
    password: ssh.password,
  })
  const host = await fx.hosts.createHost(
    hostInput({
      label: 'Box',
      address: '127.0.0.1',
      reachNodeId: from,
      identityId: identity.id,
      terminal: { port: ssh.port },
    }),
  )
  const share = async (input: Parameters<typeof shareInput>[0]): Promise<string> => {
    const added = await fx.hosts.addShare({ hostId: host.id, share: shareInput(input) })
    if (added === null) throw new Error('share not added')
    return added.id
  }
  const shares = {
    sftp: await share({ protocol: 'sftp', name: 'files', startPath: '/share' }),
    sftpReadOnly: await share({
      protocol: 'sftp',
      name: 'archive',
      startPath: '/share',
      readOnly: true,
    }),
    smb: await share({ protocol: 'smb', name: 'media', startPath: '/share' }),
    smbReadOnly: await share({
      protocol: 'smb',
      name: 'shelf',
      startPath: '/share',
      readOnly: true,
    }),
    webdav: await share({ protocol: 'webdav', name: 'dav', startPath: '/' }),
  }
  const checked = await fx.hosts.checkHostKey({ hostId: host.id })
  if (checked.state !== 'unknown') throw new Error(`host key: ${checked.state}`)
  await fx.hosts.trustHostKey({ hostId: host.id, sha256: checked.presented.sha256 })

  const planes = new Map<string, AddonDataPlaneServeOptions>()
  await serveFilePlanes(
    {
      serve: async (plane) => {
        planes.set(plane.prefix, plane)
        return { prefix: plane.prefix, baseUrl: '', secret: '', dispose: async () => undefined }
      },
      proxy: async () => {
        throw new Error('unused')
      },
    },
    {
      files: fx.filesService,
      peerBytes: bytes.peerBytes,
      nodeStreams: streams.hub,
      ownNodeId: 'hub',
      logger,
    },
  )
  const person: { now: CapCaller | null } = { now: ALICE }
  const server: Server = createServer((req, res) => {
    const [, prefix = '', ...rest] = (req.url ?? '').split('/')
    if (person.now !== null) {
      req.headers[CALLER_USER_ID_HEADER] = person.now.userId
      req.headers[CALLER_IS_ADMIN_HEADER] = person.now.isAdmin ? '1' : '0'
    }
    req.url = `/${rest.join('/')}`
    void planes.get(prefix)?.handler(req, res)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address: AddressInfo | string | null = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  const base = `http://127.0.0.1:${address.port}`

  type ShareName = keyof typeof shares
  const urlOf = (
    prefix: string,
    share: ShareName,
    path: string,
    query: Readonly<Record<string, string>> = {},
  ): string => {
    const params = new URLSearchParams({ path, ...query })
    return `${base}/${prefix}/${host.id}/${shares[share]}?${params.toString()}`
  }
  return {
    ssh,
    smb,
    fx,
    host,
    shares,
    planes,
    lines,
    offline,
    person,
    urlOf,
    /** GET a file, whole or in part. */
    get: (
      share: ShareName,
      path: string,
      headers: Readonly<Record<string, string>> = {},
      query: Readonly<Record<string, string>> = {},
    ) => fetch(urlOf('download', share, path, query), { headers }),
    open: (share: ShareName, path: string) => fetch(urlOf(EDIT_PREFIX, share, path)),
    save: (
      share: ShareName,
      path: string,
      query: Readonly<Record<string, string>>,
      body: string | Uint8Array<ArrayBuffer>,
    ) =>
      fetch(urlOf(EDIT_PREFIX, share, path, query), {
        method: 'PUT',
        headers: { 'content-type': 'application/octet-stream' },
        body,
      }),
    info: (share: ShareName, path: string, checkWrite?: boolean) =>
      fx.filesService.info({
        caller: ALICE,
        hostId: host.id,
        shareId: shares[share],
        path,
        ...(checkWrite === undefined ? {} : { checkWrite }),
      }),
    close: async () => {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      await bytes.close()
      await ssh.close()
    },
  }
}

export type EditWorld = Awaited<ReturnType<typeof editWorld>>
