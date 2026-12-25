import { pipeline } from 'node:stream/promises'
import type {
  AddonNodeStreams,
  AddonPeerBytes,
  INetReachProvider,
  IScopedLogger,
  NetReachDoneResult,
  NetReachOfferResult,
  NetReachRefusal,
  NetReachWrittenResult,
  NetShareBackend,
  NetShareRoute,
  NetShareWriteMode,
  PeerBytesHandler,
  PeerBytesTicket,
} from '@dominevo/types'
import { writtenAnswer } from '../shared/upload-answer.js'
import { offerDownloadStream, offerUploadStream } from './file-stream-offers.js'
import { offerRead, type ReadOfferInput } from './read-offers.js'
import { offerSaveStream, type SaveInput, saveFromTicket } from './save-offers.js'
import { leftoverMarkOf, withoutLeftoverPaths } from './save-part.js'
import { createTextSaver } from './save-text.js'
import {
  backendOrRefusal,
  connectionOf,
  refusalLogMeta,
  type ShareBackend,
  type ShareBackendRegistry,
  type ShareConnection,
  shareBackends,
  type UnservedProtocolRefusal,
  unservedOnNodeDetail,
} from './share-backend.js'
import { offerShell } from './shell-offer.js'
import { scanSshHostKey } from './ssh-connect.js'
import type { OpenLocalShell } from './ssh-shell.js'
import { tcpProbe } from './tcp-probe.js'

export interface ReachProviderDeps {
  readonly logger: IScopedLogger
  /** Absent on a host without the peer-bytes transport: a file offer is then refused by name. */
  readonly peerBytes: AddonPeerBytes | undefined
  /** This process's node id (the host part), for the log tags. */
  readonly nodeId?: string
  /** Absent on a process without the node-streams facility: a stream offer is then refused by name. */
  readonly nodeStreams?: AddonNodeStreams | undefined
  /** Replaceable so a spec can supply a shell without a network. */
  readonly openShell?: OpenLocalShell
  /** The share backends this node serves; defaults to the built-in set. */
  readonly backends?: ShareBackendRegistry
  /** What each share client is right now (ready, being prepared, or why not); absent: sftp only. */
  readonly backendStates?: () => readonly NetShareBackend[]
  /** Starts preparing a client that is `unavailable` again; answers the states afterwards. */
  readonly retryBackend?: (protocol: NetShareBackend['protocol']) => Promise<void>
}

const SFTP_ADVERT: NetShareBackend = {
  protocol: 'sftp',
  client: 'builtin',
  state: 'ready',
  detail: '',
}

/**
 * The body of one file offer: connect again (pinned), stream the file, and
 * write no chunk the socket has not taken (D447). Every exit is logged.
 */
function fileOfferHandler(
  deps: ReachProviderDeps,
  backend: ShareBackend,
  conn: ShareConnection,
  path: string,
  size: number,
): PeerBytesHandler {
  return async (_req, res) => {
    const open = await backend.openRead(conn, path)
    if (open.kind !== 'stream') {
      deps.logger.warn('net-reach: file offer taken but the read could not open', {
        meta: { address: conn.target.address, reason: open.reason },
      })
      res.writeHead(502).end()
      return
    }
    const { stream, close } = open
    let sent = 0
    let done = false
    const finish = (outcome: string): void => {
      if (done) return
      done = true
      stream.destroy()
      close()
      deps.logger.info('net-reach: file offer finished', {
        meta: {
          address: conn.target.address,
          outcome,
          sentBytes: sent,
          declaredBytes: size,
        },
      })
    }
    res.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-length': String(size),
    })
    stream.on('data', (chunk: Buffer) => {
      sent += chunk.length
      if (res.write(chunk)) return
      stream.pause()
      res.once('drain', () => stream.resume())
    })
    stream.once('end', () => {
      res.end()
      finish('complete')
    })
    stream.once('error', (err: Error) => {
      res.destroy(err)
      finish('read-error')
    })
    res.once('close', () => finish('peer-closed'))
  }
}

/** The share operations, one body each, reached by the neutral `share*` methods and the `sftp*` ones. */
function shareOperations(deps: ReachProviderDeps) {
  const logger = deps.logger
  const nodeId = deps.nodeId ?? 'unknown'
  const offerDeps = (backend: ShareBackend) => ({
    logger,
    nodeId,
    nodeStreams: deps.nodeStreams,
    backend,
  })
  const byteDeps = (backend: ShareBackend) => ({
    ...offerDeps(backend),
    peerBytes: deps.peerBytes,
  })
  const save = createTextSaver()
  const outcome = (result: { readonly kind: string; readonly reason?: string }): string =>
    result.kind === 'refused' ? (result.reason ?? 'refused') : result.kind

  return {
    list: async (backend: ShareBackend, conn: ShareConnection, path: string) => {
      const result = await backend.list(conn, path)
      if (result.kind === 'refused')
        logger.warn(`net-reach: ${backend.protocol} list refused`, {
          meta: { address: conn.target.address, ...refusalLogMeta(result) },
        })
      return result
    },
    stat: async (
      backend: ShareBackend,
      conn: ShareConnection,
      path: string,
      checkWrite: boolean,
    ) => {
      const result = await backend.stat(conn, path, { write: checkWrite })
      if (result.kind === 'refused')
        logger.warn(`net-reach: ${backend.protocol} stat refused`, {
          meta: { address: conn.target.address, ...refusalLogMeta(result) },
        })
      return result
    },
    offerRead: (backend: ShareBackend, input: ReadOfferInput) =>
      offerRead(byteDeps(backend), input),
    saveFromTicket: (backend: ShareBackend, input: SaveInput, ticket: PeerBytesTicket) =>
      saveFromTicket({ ...byteDeps(backend), save }, input, ticket),
    offerSave: async (backend: ShareBackend, input: SaveInput) =>
      offerSaveStream({ ...byteDeps(backend), save }, input),
    mkdir: async (backend: ShareBackend, conn: ShareConnection, path: string) => {
      const result = await backend.mkdir(conn, path)
      logger.info(`net-reach: ${backend.protocol} mkdir`, {
        meta: { address: conn.target.address, outcome: outcome(result) },
      })
      return result
    },
    rename: async (backend: ShareBackend, conn: ShareConnection, from: string, to: string) => {
      const result = await backend.rename(conn, from, to)
      logger.info(`net-reach: ${backend.protocol} rename`, {
        meta: { address: conn.target.address, outcome: outcome(result) },
      })
      return result
    },
    remove: async (
      backend: ShareBackend,
      conn: ShareConnection,
      path: string,
      recursive: boolean,
    ) => {
      const result = await backend.remove(conn, path, { recursive })
      logger.info(`net-reach: ${backend.protocol} remove`, {
        meta: {
          address: conn.target.address,
          recursive,
          outcome: outcome(result),
        },
      })
      return result
    },
    probe: async (backend: ShareBackend, conn: ShareConnection) => {
      const result = await backend.probe(conn)
      const log = result.kind === 'refused' ? logger.warn : logger.info
      log.call(logger, `net-reach: ${backend.protocol} probe`, {
        meta: {
          address: conn.target.address,
          outcome: outcome(result),
          ...(result.kind === 'refused' ? refusalLogMeta(result) : {}),
        },
      })
      return result
    },
    offerFile: async (
      backend: ShareBackend,
      conn: ShareConnection,
      path: string,
    ): Promise<NetReachOfferResult> => {
      if (deps.peerBytes === undefined)
        return {
          kind: 'refused',
          reason: 'failed',
          detail: 'this node has no peer-bytes transport',
        }
      const stat = await backend.stat(conn, path)
      if (stat.kind !== 'file') {
        logger.warn(`net-reach: ${backend.protocol} file offer refused`, {
          meta: { address: conn.target.address, reason: stat.reason },
        })
        return stat
      }
      const offer = await deps.peerBytes.offer({
        label: `net-tools ${backend.protocol} file`,
        declaredBytes: stat.size,
        handler: fileOfferHandler(deps, backend, conn, path, stat.size),
      })
      if (offer.kind !== 'ticket') {
        logger.warn('net-reach: peer-bytes offer refused', {
          meta: { code: offer.code },
        })
        return {
          kind: 'refused',
          reason: 'failed',
          detail: `offer refused: ${offer.code}`,
        }
      }
      return {
        kind: 'offered',
        name: stat.name,
        size: stat.size,
        ticket: offer.ticket,
      }
    },
    offerDownload: (backend: ShareBackend, hostId: string, conn: ShareConnection, path: string) =>
      offerDownloadStream(offerDeps(backend), {
        hostId,
        connection: conn,
        path,
      }),
    offerUpload: (
      backend: ShareBackend,
      hostId: string,
      conn: ShareConnection,
      path: string,
      mode: NetShareWriteMode,
    ) =>
      offerUploadStream(offerDeps(backend), {
        hostId,
        connection: conn,
        path,
        mode,
      }),
    writeFromTicket: async (
      backend: ShareBackend,
      conn: ShareConnection,
      path: string,
      ticket: PeerBytesTicket,
      mode: NetShareWriteMode,
    ): Promise<NetReachWrittenResult> => {
      const address = conn.target.address
      if (deps.peerBytes === undefined)
        return {
          kind: 'refused',
          reason: 'failed',
          detail: 'this node has no peer-bytes transport',
        }
      // The destination first: no byte is pulled for a write that cannot happen.
      const open = await backend.openWrite(conn, path, mode, (left) =>
        logger.warn(`net-reach: ${backend.protocol} replace left a temporary copy behind`, {
          meta: { address, leftover: leftoverMarkOf(left) },
        }),
      )
      if (open.kind !== 'stream') {
        logger.warn(`net-reach: ${backend.protocol} write refused`, {
          meta: { address, reason: open.reason },
        })
        return open
      }
      const body = await deps.peerBytes.open(ticket)
      if (body.kind !== 'body') {
        open.stream.destroy()
        // Nothing arrived: a `.part` this open created goes, the original is never touched.
        await open.discard()
        open.close()
        logger.warn(`net-reach: ${backend.protocol} write could not open its source`, {
          meta: { address, code: body.code },
        })
        return {
          kind: 'refused',
          reason: 'failed',
          detail: `source refused: ${body.code}`,
        }
      }
      let bytes = 0
      body.body.stream.on('data', (chunk: Buffer) => {
        bytes += chunk.length
      })
      try {
        // `pipeline` honours the write stream's backpressure and destroys both ends on error.
        await pipeline(body.body.stream, open.stream)
        const committed: NetReachDoneResult = await open.commit()
        if (committed.kind !== 'done') {
          logger.warn(`net-reach: ${backend.protocol} write could not be put in place`, {
            meta: { address, bytes, reason: committed.reason },
          })
          await open.discard()
          return committed
        }
        logger.info(`net-reach: ${backend.protocol} write finished`, {
          meta: { address, outcome: 'complete', mode, bytes, lostAccess: open.lostAccess },
        })
        return writtenAnswer(bytes, open.lostAccess)
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err)
        logger.warn(`net-reach: ${backend.protocol} write failed part-way`, {
          meta: { address, bytes, detail },
        })
        // A file this write created (`wx`) is ours and partial: left behind, every retry
        // would be refused `exists`. One it did not create is another writer's.
        open.stream.destroy()
        const leftover = await open.discard()
        if (leftover.kind === 'removed')
          logger.info(`net-reach: ${backend.protocol} partial file removed`, {
            meta: { address, path, bytes },
          })
        else if (leftover.kind === 'not-created')
          logger.info(`net-reach: ${backend.protocol} write created no file, nothing to remove`, {
            meta: { address, path },
          })
        else
          logger.warn(`net-reach: ${backend.protocol} partial file could not be removed`, {
            meta: { address, bytes, detail: withoutLeftoverPaths(leftover.detail) },
          })
        return { kind: 'refused', reason: 'failed', detail }
      } finally {
        open.close()
      }
    },
  }
}

const isBackend = (value: ShareBackend | UnservedProtocolRefusal): value is ShareBackend =>
  'protocol' in value

/** The node-side connector. Stateless: nothing a call carries outlives it. */
export function createReachProvider(deps: ReachProviderDeps): INetReachProvider {
  const backends = deps.backends ?? shareBackends
  const ops = shareOperations(deps)
  const states = (): readonly NetShareBackend[] => deps.backendStates?.() ?? [SFTP_ADVERT]
  /** Runs `run` on the backend `route.protocol` names, or answers the refusal that names it. */
  const via = async <T>(
    route: NetShareRoute,
    run: (backend: ShareBackend, conn: ShareConnection) => Promise<T>,
  ): Promise<T | NetReachRefusal> => {
    const backend = backendOrRefusal(backends, route.protocol)
    if (!isBackend(backend)) {
      const advert = states().find((a) => a.protocol === route.protocol)
      deps.logger.warn('net-reach: a share protocol nothing here serves was asked for', {
        meta: { protocol: route.protocol, state: advert?.state ?? 'absent' },
      })
      // The refusal names the protocol, this node and the cause, so the operator can act on it.
      return advert === undefined || advert.state === 'ready'
        ? backend
        : {
            ...backend,
            detail: unservedOnNodeDetail(route.protocol, deps.nodeId ?? 'unknown', advert.detail),
          }
    }
    return run(backend, connectionOf(route))
  }
  /** The legacy `sftp*` methods: the sftp arm of the neutral ones. */
  const asSftp = (
    target: Extract<NetShareRoute, { protocol: 'sftp' }>['connection']['target'],
    signIn: Extract<NetShareRoute, { protocol: 'sftp' }>['connection']['signIn'],
  ): NetShareRoute => ({ protocol: 'sftp', connection: { target, signIn } })

  return {
    scanSshHostKey: ({ address, port }) => scanSshHostKey(address, port),
    shareBackends: async () => states(),
    retryShareBackend: async ({ protocol }) => {
      await deps.retryBackend?.(protocol)
      return states()
    },
    tcpProbe: ({ address, port }) => tcpProbe(address, port),
    sshOfferShell: ({ hostId, target, signIn, cols, rows }) =>
      offerShell(
        {
          logger: deps.logger,
          nodeId: deps.nodeId ?? 'unknown',
          nodeStreams: deps.nodeStreams,
          ...(deps.openShell !== undefined ? { openShell: deps.openShell } : {}),
        },
        { hostId, target, signIn, cols, rows },
      ),
    shareList: ({ route, path }) => via(route, (b, c) => ops.list(b, c, path)),
    shareStat: ({ route, path, checkWrite }) =>
      via(route, (b, c) => ops.stat(b, c, path, checkWrite === true)),
    shareOfferRead: ({ route, ...input }) =>
      via(route, (b, conn) => ops.offerRead(b, { ...input, conn })),
    shareSaveFromTicket: ({ route, ticket, ...input }) =>
      via(route, (b, conn) => ops.saveFromTicket(b, { ...input, conn }, ticket)),
    shareOfferSaveStream: ({ route, ...input }) =>
      via(route, (b, conn) => ops.offerSave(b, { ...input, conn })),
    shareMkdir: ({ route, path }) => via(route, (b, c) => ops.mkdir(b, c, path)),
    shareRename: ({ route, from, to }) => via(route, (b, c) => ops.rename(b, c, from, to)),
    shareRemove: ({ route, path, recursive }) =>
      via(route, (b, c) => ops.remove(b, c, path, recursive === true)),
    shareOfferFile: ({ route, path }) => via(route, (b, c) => ops.offerFile(b, c, path)),
    shareOfferDownloadStream: ({ hostId, route, path }) =>
      via(route, (b, c) => ops.offerDownload(b, hostId, c, path)),
    shareOfferUploadStream: ({ hostId, route, path, mode }) =>
      via(route, (b, c) => ops.offerUpload(b, hostId, c, path, mode ?? 'create')),
    shareWriteFromTicket: ({ route, path, ticket, mode }) =>
      via(route, (b, c) => ops.writeFromTicket(b, c, path, ticket, mode ?? 'create')),
    shareProbe: ({ route }) => via(route, (b, c) => ops.probe(b, c)),
    sftpOfferDownloadStream: ({ hostId, target, signIn, path }) =>
      via(asSftp(target, signIn), (b, c) => ops.offerDownload(b, hostId, c, path)),
    sftpOfferUploadStream: ({ hostId, target, signIn, path }) =>
      via(asSftp(target, signIn), (b, c) => ops.offerUpload(b, hostId, c, path, 'create')),
    sftpList: ({ target, signIn, path }) =>
      via(asSftp(target, signIn), (b, c) => ops.list(b, c, path)),
    sftpOfferFile: ({ target, signIn, path }) =>
      via(asSftp(target, signIn), (b, c) => ops.offerFile(b, c, path)),
    sftpRename: ({ target, signIn, from, to }) =>
      via(asSftp(target, signIn), (b, c) => ops.rename(b, c, from, to)),
    // The legacy method never recursed: a folder with content stays refused.
    sftpRemove: ({ target, signIn, path }) =>
      via(asSftp(target, signIn), (b, c) => ops.remove(b, c, path, false)),
    sftpWriteFromTicket: ({ target, signIn, path, ticket }) =>
      via(asSftp(target, signIn), (b, c) => ops.writeFromTicket(b, c, path, ticket, 'create')),
  }
}
