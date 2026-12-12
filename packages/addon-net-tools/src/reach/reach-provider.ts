import type {
  AddonNodeStreams,
  AddonPeerBytes,
  INetReachProvider,
  IScopedLogger,
  NetReachSignIn,
  NetReachSshTarget,
  PeerBytesHandler,
} from '@dominevo/types'
import { pipeline } from 'node:stream/promises'
import { offerDownloadStream, offerUploadStream } from './file-stream-offers.js'
import { type ShareBackend, shareBackends } from './share-backend.js'
import { offerShell } from './shell-offer.js'
import type { OpenLocalShell } from './ssh-shell.js'
import { scanSshHostKey } from './ssh-connect.js'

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
}

const FILE_OFFER_LABEL = 'net-tools sftp file'

/**
 * The body of one file offer: connect again (pinned), stream the file, and
 * write no chunk the socket has not taken (D447). Every exit is logged.
 */
function fileOfferHandler(
  deps: ReachProviderDeps,
  backend: ShareBackend,
  target: NetReachSshTarget,
  signIn: NetReachSignIn,
  path: string,
  size: number,
): PeerBytesHandler {
  return async (_req, res) => {
    const open = await backend.openRead({ target, signIn }, path)
    if (open.kind !== 'stream') {
      deps.logger.warn('net-reach: file offer taken but the read could not open', {
        meta: { address: target.address, reason: open.reason },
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
          address: target.address,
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

/** The node-side connector. Stateless: nothing a call carries outlives it. */
export function createReachProvider(deps: ReachProviderDeps): INetReachProvider {
  // The cap methods are the sftp ones; a later protocol gets its own methods and resolves its own backend.
  const backend = shareBackends.resolve('sftp')
  return {
    scanSshHostKey: ({ address, port }) => scanSshHostKey(address, port),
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
    sftpOfferDownloadStream: ({ hostId, target, signIn, path }) =>
      offerDownloadStream(
        { logger: deps.logger, nodeId: deps.nodeId ?? 'unknown', nodeStreams: deps.nodeStreams },
        { hostId, target, signIn, path },
      ),
    sftpOfferUploadStream: ({ hostId, target, signIn, path }) =>
      offerUploadStream(
        { logger: deps.logger, nodeId: deps.nodeId ?? 'unknown', nodeStreams: deps.nodeStreams },
        { hostId, target, signIn, path },
      ),
    sftpList: async ({ target, signIn, path }) => {
      const result = await backend.list({ target, signIn }, path)
      if (result.kind === 'refused')
        deps.logger.warn('net-reach: sftp list refused', {
          meta: { address: target.address, reason: result.reason },
        })
      return result
    },
    sftpOfferFile: async ({ target, signIn, path }) => {
      if (deps.peerBytes === undefined)
        return {
          kind: 'refused',
          reason: 'failed',
          detail: 'this node has no peer-bytes transport',
        }
      const stat = await backend.stat({ target, signIn }, path)
      if (stat.kind !== 'file') {
        deps.logger.warn('net-reach: sftp file offer refused', {
          meta: { address: target.address, reason: stat.reason },
        })
        return stat
      }
      const offer = await deps.peerBytes.offer({
        label: FILE_OFFER_LABEL,
        declaredBytes: stat.size,
        handler: fileOfferHandler(deps, backend, target, signIn, path, stat.size),
      })
      if (offer.kind !== 'ticket') {
        deps.logger.warn('net-reach: peer-bytes offer refused', {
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
    sftpRename: async ({ target, signIn, from, to }) => {
      const result = await backend.rename({ target, signIn }, from, to)
      deps.logger.info('net-reach: sftp rename', {
        meta: { address: target.address, outcome: result.kind === 'done' ? 'done' : result.reason },
      })
      return result
    },
    sftpRemove: async ({ target, signIn, path }) => {
      const result = await backend.remove({ target, signIn }, path)
      deps.logger.info('net-reach: sftp remove', {
        meta: { address: target.address, outcome: result.kind === 'done' ? 'done' : result.reason },
      })
      return result
    },
    sftpWriteFromTicket: async ({ target, signIn, path, ticket }) => {
      if (deps.peerBytes === undefined)
        return {
          kind: 'refused',
          reason: 'failed',
          detail: 'this node has no peer-bytes transport',
        }
      // The destination first: no byte is pulled for a write that cannot happen.
      const open = await backend.openWrite({ target, signIn }, path)
      if (open.kind !== 'stream') {
        deps.logger.warn('net-reach: sftp write refused', {
          meta: { address: target.address, reason: open.reason },
        })
        return open
      }
      const body = await deps.peerBytes.open(ticket)
      if (body.kind !== 'body') {
        open.stream.destroy()
        open.close()
        deps.logger.warn('net-reach: sftp write could not open its source', {
          meta: { address: target.address, code: body.code },
        })
        return { kind: 'refused', reason: 'failed', detail: `source refused: ${body.code}` }
      }
      let bytes = 0
      body.body.stream.on('data', (chunk: Buffer) => {
        bytes += chunk.length
      })
      try {
        // `pipeline` honours the write stream's backpressure and destroys both ends on error.
        await pipeline(body.body.stream, open.stream)
        deps.logger.info('net-reach: sftp write finished', {
          meta: { address: target.address, outcome: 'complete', bytes },
        })
        return { kind: 'written', bytes }
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err)
        deps.logger.warn('net-reach: sftp write failed part-way', {
          meta: { address: target.address, bytes, detail },
        })
        // A file this write created (`wx`) is ours and partial: left behind, every retry
        // would be refused `exists`. One it did not create is another writer's.
        open.stream.destroy()
        const leftover = await open.discard()
        if (leftover.kind === 'removed')
          deps.logger.info('net-reach: sftp partial file removed', {
            meta: { address: target.address, path, bytes },
          })
        else if (leftover.kind === 'not-created')
          deps.logger.info('net-reach: sftp write created no file, nothing to remove', {
            meta: { address: target.address, path },
          })
        else
          deps.logger.warn('net-reach: sftp partial file could not be removed', {
            meta: { address: target.address, path, bytes, detail: leftover.detail },
          })
        return { kind: 'refused', reason: 'failed', detail }
      } finally {
        open.close()
      }
    },
  }
}
