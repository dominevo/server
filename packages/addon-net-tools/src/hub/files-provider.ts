import { posix } from 'node:path'
import type {
  INetFilesProvider,
  IScopedLogger,
  NetBrowsableHost,
  NetFilesDoneResult,
  NetFilesRefusal,
  NetReachListResult,
  NetReachSignIn,
  NetReachSshTarget,
  NetReachWrittenResult,
  NetShareRoute,
  NodeStreamOffer,
  PeerBytesTicket,
} from '@dominevo/types'
import { type HostRegistry, shareIdentityId } from '../hosts/host-registry.js'
import type { IdentityVault } from '../hosts/identity-vault.js'
import { resolveRouteCredentials } from '../hosts/route-credentials.js'
import { resolveSharePath } from '../hosts/share-path.js'
import type { TrustLedger } from '../hosts/trust-ledger.js'
import type { ReachPort } from '../reach-port.js'
import type { TransferApi } from '../transfers/transfer-api.js'
import { UnknownShareProtocolError, shareBackends } from '../reach/share-backend.js'

export interface FilesProviderDeps {
  readonly registry: HostRegistry
  readonly vault: IdentityVault
  readonly ledger: TrustLedger
  readonly reach: ReachPort
  readonly logger: IScopedLogger
  /** The route resolver the transfer engine shares; built from the registry when absent. */
  readonly router?: RouteResolver
  readonly transfers: TransferApi
}

export interface ShareRoute {
  readonly kind: 'route'
  readonly reachNodeId: string
  /** Protocol and connection together: the one thing every `share*` call carries. */
  readonly route: NetShareRoute
  readonly startPath: string
  readonly path: string
}

export type RouteIntent = 'read' | 'write'

export type NetFilesUploadResult = NetReachWrittenResult | NetFilesRefusal

/** A node stream the hub opens for a file, or why none was minted. Nothing was transferred by a refusal. */
export type NetFilesStreamOfferResult =
  | {
      readonly kind: 'offer'
      readonly offer: NodeStreamOffer
      readonly name: string
      readonly size: number | null
      readonly reachNodeId: string
    }
  | NetFilesRefusal
  | NetFilesNodeRefusal

/** The reach node itself could not be asked: gone, or it did not answer. */
export type NetFilesNodeRefusal = {
  readonly kind: 'refused'
  readonly reason: 'node-offline' | 'node-unreachable'
  readonly detail: string
}

export type NetFilesCheckResult = { readonly kind: 'file' } | NetFilesRefusal | NetFilesNodeRefusal

/** The cap provider plus the one write the cap does not carry: an upload's bytes come by ticket. */
export interface FilesService extends INetFilesProvider {
  /** Write a NEW file from a peer-bytes ticket minted on the reach node's host. `owner` is the host's owner. */
  upload(input: {
    readonly owner: string
    readonly hostId: string
    readonly shareId: string
    readonly path: string
    readonly ticket: PeerBytesTicket
  }): Promise<NetFilesUploadResult>
  /**
   * Whether `path` would download: the same route (key, sign-in, share) as an offer and a
   * look at the folder that holds it. Mints NO peer-bytes offer, so asking is free.
   */
  checkFile(input: {
    readonly owner: string
    readonly hostId: string
    readonly shareId: string
    readonly path: string
  }): Promise<NetFilesCheckResult>
  /**
   * The file as a node stream, for a share reached from ANOTHER node. The node checks the file is
   * readable first and refuses with no stream minted; a node that is offline is refused before
   * any keychain read.
   */
  offerDownloadStream(input: {
    readonly owner: string
    readonly hostId: string
    readonly shareId: string
    readonly path: string
  }): Promise<NetFilesStreamOfferResult>
  /** The same for a NEW file written from the stream: the node checks it can be created first. */
  offerUploadStream(input: {
    readonly owner: string
    readonly hostId: string
    readonly shareId: string
    readonly path: string
  }): Promise<NetFilesStreamOfferResult>
  /** The node a share is reached from, or `null` for a host that is not the owner's. */
  reachNodeOf(owner: string, hostId: string): Promise<string | null>
}

const refuse = (
  reason: Exclude<NetFilesRefusal['reason'], 'host-key-unknown' | 'host-key-changed'>,
  detail: string,
): NetFilesRefusal => ({ kind: 'refused', reason, detail })

function shareRouteOf(
  protocol: string,
  target: NetReachSshTarget,
  signIn: NetReachSignIn,
): NetShareRoute | null {
  switch (protocol) {
    case 'sftp':
      return { protocol: 'sftp', connection: { target, signIn } }
    default:
      return null
  }
}

export type RouteResolver = (
  owner: string,
  hostId: string,
  shareId: string,
  path: string,
  intent: RouteIntent,
) => Promise<ShareRoute | NetFilesRefusal>

/** Everything a connection needs, or why there will be none. No socket is opened here. */
export function createRouteResolver(
  deps: Pick<FilesProviderDeps, 'registry' | 'vault' | 'ledger'>,
): RouteResolver {
  const { registry, vault, ledger } = deps
  return async (owner, hostId, shareId, path, intent) => {
    const host = await registry.get(owner, hostId)
    if (host === null) return refuse('unknown-host', 'no such host')
    const share = host.shares.find((s) => s.id === shareId)
    if (share === undefined) return refuse('unknown-share', 'no such share on this host')
    // A protocol nothing serves is refused by name.
    try {
      shareBackends.resolveForShare(share)
    } catch (err) {
      if (err instanceof UnknownShareProtocolError) return refuse('kind-not-supported', err.message)
      throw err
    }
    if (intent === 'write' && share.readOnly) return refuse('read-only', 'this share is read only')
    const port = share.port ?? host.terminal.port
    const credentials = await resolveRouteCredentials(
      { vault, ledger },
      owner,
      host.id,
      host.address,
      port,
      shareIdentityId(host, share),
    )
    if (credentials.kind !== 'credentials') return credentials
    // One arm per served protocol; a protocol with no arm is refused by name, like an unserved one.
    const shareRoute = shareRouteOf(share.protocol, credentials.target, credentials.signIn)
    if (shareRoute === null)
      return refuse(
        'kind-not-supported',
        `no share backend serves the protocol "${share.protocol}"`,
      )
    return {
      kind: 'route',
      reachNodeId: host.reachNodeId,
      route: shareRoute,
      startPath: share.startPath,
      path: resolveSharePath(share.startPath, path),
    }
  }
}

/** The `net-files` provider. SFTP only for now; another share kind is refused by name. */
export function createFilesProvider(deps: FilesProviderDeps): FilesService {
  const { registry, reach, logger } = deps
  const route = deps.router ?? createRouteResolver(deps)

  const logOutcome = (
    op: string,
    hostId: string,
    result: { readonly kind: string; readonly reason?: string },
  ): void => {
    if (result.kind !== 'refused') {
      if (op !== 'list')
        logger.info(`net-files: ${op}`, {
          meta: { hostId, outcome: result.kind },
        })
      return
    }
    const log = result.reason === 'host-key-changed' ? logger.error : logger.warn
    log.call(logger, `net-files: ${op} refused`, {
      meta: { hostId, reason: result.reason },
    })
  }

  /** A write that would act on the share's own start folder is refused: it is not an entry. */
  const isShareRoot = (r: ShareRoute, path: string): boolean =>
    path === resolveSharePath(r.startPath, '')

  /** Offline is asked BEFORE the route, so no keychain entry is read for a node that is not there. */
  const streamOffer = async (
    op: 'offerDownloadStream' | 'offerUploadStream',
    input: { owner: string; hostId: string; shareId: string; path: string },
  ): Promise<NetFilesStreamOfferResult> => {
    const { owner, hostId, shareId, path } = input
    const host = await registry.get(owner, hostId)
    if (host === null) {
      const refusal = refuse('unknown-host', 'no such host')
      logOutcome(op, hostId, refusal)
      return refusal
    }
    if (await reach.nodeOffline(host.reachNodeId)) {
      logger.warn(`net-files: ${op} refused, the reach node is offline`, {
        tags: { hostId, nodeId: host.reachNodeId },
      })
      return { kind: 'refused', reason: 'node-offline', detail: host.reachNodeId }
    }
    const r = await route(
      owner,
      hostId,
      shareId,
      path,
      op === 'offerUploadStream' ? 'write' : 'read',
    )
    if (r.kind !== 'route') {
      logOutcome(op, hostId, r)
      return r
    }
    if (op === 'offerUploadStream' && isShareRoot(r, r.path)) {
      const refusal = refuse('failed', 'an upload needs a file name')
      logOutcome(op, hostId, refusal)
      return refusal
    }
    try {
      const result =
        op === 'offerDownloadStream'
          ? await reach.shareOfferDownloadStream(r.reachNodeId, hostId, r.route, r.path)
          : await reach.shareOfferUploadStream(r.reachNodeId, hostId, r.route, r.path, 'create')
      logOutcome(op, hostId, result)
      return result.kind === 'refused' ? result : { ...result, reachNodeId: r.reachNodeId }
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err)
      logger.warn(`net-files: ${op} failed, the reach node did not answer`, {
        tags: { hostId, nodeId: r.reachNodeId },
        meta: { detail },
      })
      return { kind: 'refused', reason: 'node-unreachable', detail }
    }
  }

  return {
    offerDownloadStream: (input) => streamOffer('offerDownloadStream', input),
    offerUploadStream: (input) => streamOffer('offerUploadStream', input),
    listProtocols: async () => shareBackends.protocols(),
    listBrowsable: async ({ caller }) =>
      (await registry.list(caller.userId)).map(
        (host): NetBrowsableHost => ({
          hostId: host.id,
          label: host.label,
          system: host.system,
          group: host.group,
          shares: host.shares.map((share) => ({
            id: share.id,
            protocol: share.protocol,
            name: share.name,
            label: share.label,
            readOnly: share.readOnly,
            browsable: shareBackends.protocols().includes(share.protocol),
          })),
        }),
      ),
    list: async ({ caller, hostId, shareId, path }) => {
      const r = await route(caller.userId, hostId, shareId, path, 'read')
      const result = r.kind === 'route' ? await reach.shareList(r.reachNodeId, r.route, r.path) : r
      logOutcome('list', hostId, result)
      return result
    },
    offerFile: async ({ caller, hostId, shareId, path }) => {
      const r = await route(caller.userId, hostId, shareId, path, 'read')
      if (r.kind !== 'route') {
        logOutcome('offerFile', hostId, r)
        return r
      }
      const result = await reach.shareOfferFile(r.reachNodeId, r.route, r.path)
      logOutcome('offerFile', hostId, result)
      return result.kind === 'refused' ? result : { ...result, reachNodeId: r.reachNodeId }
    },
    checkFile: async ({ owner, hostId, shareId, path }) => {
      const r = await route(owner, hostId, shareId, path, 'read')
      if (r.kind !== 'route') {
        logOutcome('checkFile', hostId, r)
        return r
      }
      if (await reach.nodeOffline(r.reachNodeId)) {
        logger.warn('net-files: checkFile refused, the reach node is offline', {
          tags: { hostId, nodeId: r.reachNodeId },
        })
        return { kind: 'refused', reason: 'node-offline', detail: r.reachNodeId }
      }
      let listed: NetReachListResult
      try {
        listed = await reach.shareList(r.reachNodeId, r.route, posix.dirname(r.path))
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err)
        logger.warn('net-files: checkFile failed, the reach node did not answer', {
          tags: { hostId, nodeId: r.reachNodeId },
          meta: { detail },
        })
        return { kind: 'refused', reason: 'node-unreachable', detail }
      }
      const entry =
        listed.kind === 'listed'
          ? listed.entries.find((candidate) => candidate.name === posix.basename(r.path))
          : undefined
      const result: NetFilesCheckResult =
        listed.kind !== 'listed'
          ? listed
          : entry === undefined
            ? refuse('not-found', 'no such file')
            : entry.kind !== 'file'
              ? refuse('not-a-file', 'only a file can be downloaded')
              : { kind: 'file' }
      logOutcome('checkFile', hostId, result)
      return result
    },
    rename: async ({ caller, hostId, shareId, path, toPath }) => {
      const r = await route(caller.userId, hostId, shareId, path, 'write')
      const result: NetFilesDoneResult =
        r.kind !== 'route'
          ? r
          : isShareRoot(r, r.path) || isShareRoot(r, resolveSharePath(r.startPath, toPath))
            ? refuse('failed', 'the share folder itself cannot be renamed or replaced')
            : await reach.shareRename(
                r.reachNodeId,
                r.route,
                r.path,
                // Resolved against the SAME start folder: a move never leaves the share.
                resolveSharePath(r.startPath, toPath),
              )
      logOutcome('rename', hostId, result)
      return result
    },
    remove: async ({ caller, hostId, shareId, path }) => {
      const r = await route(caller.userId, hostId, shareId, path, 'write')
      const result: NetFilesDoneResult =
        r.kind !== 'route'
          ? r
          : isShareRoot(r, r.path)
            ? refuse('failed', 'the share folder itself cannot be deleted')
            : await reach.shareRemove(r.reachNodeId, r.route, r.path, false)
      logOutcome('remove', hostId, result)
      return result
    },
    mkdir: async ({ caller, hostId, shareId, path }) => {
      const r = await route(caller.userId, hostId, shareId, path, 'write')
      const result: NetFilesDoneResult =
        r.kind !== 'route'
          ? r
          : isShareRoot(r, r.path)
            ? refuse('exists', 'the share folder already exists')
            : await reach.shareMkdir(r.reachNodeId, r.route, r.path)
      logOutcome('mkdir', hostId, result)
      return result
    },
    upload: async ({ owner, hostId, shareId, path, ticket }) => {
      const r = await route(owner, hostId, shareId, path, 'write')
      const result: NetFilesUploadResult =
        r.kind !== 'route'
          ? r
          : isShareRoot(r, r.path)
            ? refuse('failed', 'an upload needs a file name')
            : await reach.shareWriteFromTicket(r.reachNodeId, r.route, r.path, ticket, 'create')
      logOutcome('upload', hostId, result)
      return result
    },
    startTransfer: ({ caller, ...input }) => deps.transfers.start(caller.userId, input),
    listTransfers: ({ caller, ...input }) => deps.transfers.list(caller.userId, input),
    resolveConflict: ({ caller, ...input }) => deps.transfers.resolveConflict(caller.userId, input),
    cancelTransfer: ({ caller, jobId }) => deps.transfers.cancel(caller.userId, jobId),
    retryFailed: ({ caller, ...input }) => deps.transfers.retryFailed(caller.userId, input),
    dismissTransfer: ({ caller, jobId }) => deps.transfers.dismiss(caller.userId, jobId),
    reachNodeOf: async (owner, hostId) => (await registry.get(owner, hostId))?.reachNodeId ?? null,
  }
}
