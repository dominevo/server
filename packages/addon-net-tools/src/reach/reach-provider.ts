import type {
  AddonPeerBytes,
  INetReachProvider,
  IScopedLogger,
  NetReachSignIn,
  NetReachSshTarget,
  PeerBytesHandler,
} from '@dominevo/types'
import { probePorts } from './port-probe.js'
import { sftpList, sftpOpenRead, sftpStatFile } from './sftp.js'
import { scanSshHostKey } from './ssh-connect.js'

export interface ReachProviderDeps {
  readonly logger: IScopedLogger
  /** Absent on a host without the peer-bytes transport: a file offer is then refused by name. */
  readonly peerBytes: AddonPeerBytes | undefined
}

const FILE_OFFER_LABEL = 'net-tools sftp file'

/**
 * The body of one file offer: connect again (pinned), stream the file, and
 * write no chunk the socket has not taken (D447). Every exit is logged.
 */
function fileOfferHandler(
  deps: ReachProviderDeps,
  target: NetReachSshTarget,
  signIn: NetReachSignIn,
  path: string,
  size: number,
): PeerBytesHandler {
  return async (_req, res) => {
    const open = await sftpOpenRead(target, signIn, path)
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
  return {
    probePorts: async ({ address, ports, timeoutMs }) => ({
      results: await probePorts(address, ports, timeoutMs),
    }),
    scanSshHostKey: ({ address, port }) => scanSshHostKey(address, port),
    sftpList: async ({ target, signIn, path }) => {
      const result = await sftpList(target, signIn, path)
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
      const stat = await sftpStatFile(target, signIn, path)
      if (stat.kind !== 'file') {
        deps.logger.warn('net-reach: sftp file offer refused', {
          meta: { address: target.address, reason: stat.reason },
        })
        return stat
      }
      const offer = await deps.peerBytes.offer({
        label: FILE_OFFER_LABEL,
        declaredBytes: stat.size,
        handler: fileOfferHandler(deps, target, signIn, path, stat.size),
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
  }
}
