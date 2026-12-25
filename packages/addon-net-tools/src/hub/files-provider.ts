import { posix } from 'node:path'
import type {
  INetFilesProvider,
  IScopedLogger,
  NetBrowsableHost,
  NetFilesDoneResult,
  NetFilesInfoResult,
  NetFilesRefusal,
  NetHost,
  NetReachListResult,
  NetReachReadOfferResult,
  NetReachSaveResult,
  NetReachWrittenResult,
  NetReadRange,
  NetReadTransport,
  NetSaveContent,
  NetSaveGuard,
  NetShare,
  NetShareBackend,
  NetShareProtocol,
  NetShareRoute,
  NodeStreamOffer,
  PeerBytesTicket,
} from '@dominevo/types'
import { NET_SHARE_PROTOCOLS, NetRoutableProtocolSchema } from '@dominevo/types'
import { type HostRegistry, shareIdentityId } from '../hosts/host-registry.js'
import type { IdentityVault } from '../hosts/identity-vault.js'
import { resolveRouteCredentials, resolveSignIn } from '../hosts/route-credentials.js'
import { resolveSharePath } from '../hosts/share-path.js'
import type { TrustLedger } from '../hosts/trust-ledger.js'
import { refusalLogMeta, shareBackends, unservedOnNodeDetail } from '../reach/share-backend.js'
import type { ReachPort } from '../reach-port.js'
import { fileStamp } from '../shared/file-stamp.js'
import type { TransferApi } from '../transfers/transfer-api.js'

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

/** One file of one owner's host. */
interface OwnedFile {
  readonly owner: string
  readonly hostId: string
  readonly shareId: string
  readonly path: string
}

export interface OfferReadInput extends OwnedFile {
  /** `null`: the whole file. */
  readonly range: NetReadRange | null
  /** The range counts only while the file still has this stamp. */
  readonly onlyIfStamp: string | null
  readonly transport: NetReadTransport
}

export interface SaveInput extends OwnedFile {
  readonly guard: NetSaveGuard
  readonly content: NetSaveContent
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

type ReadOffered = Extract<NetReachReadOfferResult, { kind: 'offered' }>
export type FileReadOffer =
  | (ReadOffered & { readonly reachNodeId: string })
  | Extract<NetReachReadOfferResult, { kind: 'unsatisfiable' }>
  | NetFilesRefusal
  | NetFilesNodeRefusal

export type NetFilesSaveResult = NetReachSaveResult | NetFilesRefusal | NetFilesNodeRefusal

export type NetFilesCheckResult = { readonly kind: 'file' } | NetFilesRefusal | NetFilesNodeRefusal

/** The cap provider plus the one write the cap does not carry: an upload's bytes come by ticket. */
export interface FilesService extends INetFilesProvider {
  /**
   * Write a file from a peer-bytes ticket minted on the reach node's host. `owner` is the host's owner.
   * A NEW file unless `replace` is set: a name that is taken is refused `exists`, and only the person's
   * explicit answer to that refusal replaces it.
   */
  upload(input: {
    readonly owner: string
    readonly hostId: string
    readonly shareId: string
    readonly path: string
    readonly ticket: PeerBytesTicket
    readonly replace?: boolean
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
   * A file or one range of it, over the transport the hub can take from the host's node. The node checks
   * the file is readable first, and a refusal mints nothing.
   */
  offerRead(input: OfferReadInput): Promise<FileReadOffer>
  /** Save a text from a peer-bytes ticket minted on the reach node's host. */
  saveFromTicket(
    input: SaveInput & { readonly ticket: PeerBytesTicket },
  ): Promise<NetFilesSaveResult>
  /** The same as a node stream, for a share reached from ANOTHER node. */
  offerSaveStream(input: SaveInput): Promise<NetFilesStreamOfferResult>
  /**
   * A file written from a node stream: a NEW one unless `replace` is set, and the node checks it can be
   * created first.
   */
  offerUploadStream(
    input: OwnedFile & { readonly replace?: boolean },
  ): Promise<NetFilesStreamOfferResult>
  /** The node a share is reached from, or `null` for a host that is not the owner's. */
  reachNodeOf(owner: string, hostId: string): Promise<string | null>
}

const refuse = (
  reason: Exclude<NetFilesRefusal['reason'], 'host-key-unknown' | 'host-key-changed'>,
  detail: string,
): NetFilesRefusal => ({ kind: 'refused', reason, detail })

/** The port a share protocol listens on when the share names none. */
const DEFAULT_SMB_PORT = 445

/** What `listBrowsable` and the form need to know about a share protocol on the node that serves it. */
const isRoutable = (protocol: NetShareProtocol): boolean =>
  NetRoutableProtocolSchema.safeParse(protocol).success

export type RouteResolver = (
  owner: string,
  hostId: string,
  shareId: string,
  path: string,
  intent: RouteIntent,
) => Promise<ShareRoute | NetFilesRefusal>

/**
 * The route arm of one share: SFTP is pinned to a host key; SMB has none (no host key) and
 * needs only the sign-in, a share name and its signing/encryption/dialect settings.
 */
const routeArmOf = async (
  deps: Pick<FilesProviderDeps, 'vault' | 'ledger'>,
  owner: string,
  host: NetHost,
  share: NetShare,
): Promise<{ readonly kind: 'route-arm'; readonly route: NetShareRoute } | NetFilesRefusal> => {
  const { vault, ledger } = deps
  const identityId = shareIdentityId(host, share)
  if (share.protocol === 'smb') {
    const resolved = await resolveSignIn({ vault, ledger }, owner, identityId)
    if (resolved.kind !== 'sign-in') return resolved
    return {
      kind: 'route-arm',
      route: {
        protocol: 'smb',
        connection: {
          target: {
            address: host.address,
            port: share.port ?? DEFAULT_SMB_PORT,
            share: share.name,
          },
          signIn: resolved.signIn,
          signing: share.smbSigning,
          encryption: share.smbEncryption,
          minDialect: share.smbMinDialect,
        },
      },
    }
  }
  const credentials = await resolveRouteCredentials(
    { vault, ledger },
    owner,
    host.id,
    host.address,
    share.port ?? host.terminal.port,
    identityId,
  )
  if (credentials.kind !== 'credentials') return credentials
  return {
    kind: 'route-arm',
    route: {
      protocol: 'sftp',
      connection: { target: credentials.target, signIn: credentials.signIn },
    },
  }
}

/** Everything a connection needs, or why there will be none. No socket is opened here. */
export function createRouteResolver(
  deps: Pick<FilesProviderDeps, 'registry' | 'vault' | 'ledger'>,
): RouteResolver {
  const { registry } = deps
  return async (owner, hostId, shareId, path, intent) => {
    const host = await registry.get(owner, hostId)
    if (host === null) return refuse('unknown-host', 'no such host')
    const share = host.shares.find((s) => s.id === shareId)
    if (share === undefined) return refuse('unknown-share', 'no such share on this host')
    // A protocol with no route arm is refused by name; one with an arm is judged by the NODE it
    // is reached from (its own backends), never by this process.
    if (!isRoutable(share.protocol))
      return refuse(
        'kind-not-supported',
        `no share backend serves the protocol "${share.protocol}"`,
      )
    if (intent === 'write' && share.readOnly) return refuse('read-only', 'this share is read only')
    const shareRoute = await routeArmOf(deps, owner, host, share)
    if (shareRoute.kind !== 'route-arm') return shareRoute
    return {
      kind: 'route',
      reachNodeId: host.reachNodeId,
      route: shareRoute.route,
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
    result: {
      readonly kind: string
      readonly reason?: string
      readonly detail?: string
    },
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
      meta: { hostId, ...refusalLogMeta(result) },
    })
  }

  /** What a node serves, or `null` when it could not be asked: not knowing is not absent (D315). */
  const backendsOf = async (nodeId: string): Promise<readonly NetShareBackend[] | null> => {
    try {
      return await reach.shareBackends(nodeId)
    } catch (err) {
      logger.warn('net-files: the reach node could not say what share protocols it serves', {
        tags: { nodeId },
        meta: { detail: err instanceof Error ? err.message : String(err) },
      })
      return null
    }
  }

  /** Why a share cannot be browsed from its node, or `null` when it can (or the node did not answer). */
  const unbrowsableReason = (
    protocol: NetShareProtocol,
    nodeId: string,
    adverts: readonly NetShareBackend[] | null,
  ): string | null => {
    if (!isRoutable(protocol)) return `no share backend serves the protocol "${protocol}"`
    if (adverts === null) return null
    const advert = adverts.find((a) => a.protocol === protocol)
    if (advert === undefined)
      return unservedOnNodeDetail(protocol, nodeId, 'the node does not serve it')
    return advert.state === 'ready' ? null : unservedOnNodeDetail(protocol, nodeId, advert.detail)
  }

  /** A write that would act on the share's own start folder is refused: it is not an entry. */
  const isShareRoot = (r: ShareRoute, path: string): boolean =>
    path === resolveSharePath(r.startPath, '')

  /**
   * Run `call` on the node a file's host is reached from. Every way it does not happen is a typed, logged
   * refusal: a node that is away (asked BEFORE the route, so no keychain entry is read for it), a route
   * there is not, a write to the share folder itself, a node that does not answer.
   */
  const onReachNode = async <T extends { readonly kind: string }>(
    op: string,
    { owner, hostId, shareId, path }: OwnedFile,
    intent: RouteIntent,
    call: (r: ShareRoute) => Promise<T>,
  ): Promise<T | NetFilesRefusal | NetFilesNodeRefusal> => {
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
    const r = await route(owner, hostId, shareId, path, intent)
    if (r.kind !== 'route') {
      logOutcome(op, hostId, r)
      return r
    }
    if (intent === 'write' && isShareRoot(r, r.path)) {
      const refusal = refuse('failed', 'a file name is needed')
      logOutcome(op, hostId, refusal)
      return refusal
    }
    try {
      const result = await call(r)
      logOutcome(op, hostId, result)
      return result
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err)
      logger.warn(`net-files: ${op} failed, the reach node did not answer`, {
        tags: { hostId, nodeId: r.reachNodeId },
        meta: { detail },
      })
      return { kind: 'refused', reason: 'node-unreachable', detail }
    }
  }

  const requestOf = (hostId: string, r: ShareRoute) => ({ hostId, route: r.route, path: r.path })

  return {
    offerRead: ({ range, onlyIfStamp, transport, ...file }) =>
      onReachNode('offerRead', file, 'read', async (r) => {
        const offer = await reach.shareOfferRead(r.reachNodeId, {
          ...requestOf(file.hostId, r),
          range,
          onlyIfStamp,
          transport,
        })
        return offer.kind === 'offered' ? { ...offer, reachNodeId: r.reachNodeId } : offer
      }),
    saveFromTicket: ({ guard, content, ticket, ...file }) =>
      onReachNode('saveText', file, 'write', (r) =>
        reach.shareSaveFromTicket(
          r.reachNodeId,
          { ...requestOf(file.hostId, r), guard, content },
          ticket,
        ),
      ),
    offerSaveStream: ({ guard, content, ...file }) =>
      onReachNode('offerSaveStream', file, 'write', async (r) => {
        const offer = await reach.shareOfferSaveStream(r.reachNodeId, {
          ...requestOf(file.hostId, r),
          guard,
          content,
        })
        return offer.kind === 'refused' ? offer : { ...offer, reachNodeId: r.reachNodeId }
      }),
    offerUploadStream: ({ replace, ...file }) =>
      onReachNode('offerUploadStream', file, 'write', async (r) => {
        const offer = await reach.shareOfferUploadStream(
          r.reachNodeId,
          file.hostId,
          r.route,
          r.path,
          replace === true ? 'replace' : 'create',
        )
        return offer.kind === 'refused' ? offer : { ...offer, reachNodeId: r.reachNodeId }
      }),
    info: async ({ caller, checkWrite, ...file }): Promise<NetFilesInfoResult> => {
      const owner = caller.userId
      const share = (await registry.get(owner, file.hostId))?.shares.find(
        (s) => s.id === file.shareId,
      )
      const readOnly = share?.readOnly === true
      const stat = await onReachNode('info', { ...file, owner }, 'read', (r) =>
        // A share marked read only is never opened for writing, not even to ask.
        reach.shareStat(r.reachNodeId, r.route, r.path, checkWrite === true && !readOnly),
      )
      if (stat.kind === 'refused') return stat
      const modifiedAt = stat.modifiedAt ?? null
      return {
        kind: 'info',
        name: stat.name,
        size: stat.size,
        modifiedAt,
        stamp: fileStamp(stat.size, modifiedAt),
        write: readOnly ? 'read-only' : (stat.writable ?? 'unknown'),
      }
    },
    listProtocols: async ({ reachNodeId }) => {
      if (reachNodeId === undefined) return { known: true, protocols: shareBackends.protocols() }
      const adverts = await backendsOf(reachNodeId)
      // A silent node is unknown, as `listReachNodes` says: never a list that reads as present.
      if (adverts === null) return { known: false, protocols: [] }
      return {
        known: true,
        protocols: NET_SHARE_PROTOCOLS.filter((p) =>
          adverts.some((a) => a.protocol === p && a.state === 'ready'),
        ),
      }
    },
    listBrowsable: async ({ caller }) => {
      const hosts = await registry.list(caller.userId)
      // Each share is judged by the node it is reached from, asked once per node.
      const adverts = new Map<string, readonly NetShareBackend[] | null>()
      for (const nodeId of new Set(hosts.map((h) => h.reachNodeId)))
        adverts.set(nodeId, await backendsOf(nodeId))
      return hosts.map(
        (host): NetBrowsableHost => ({
          hostId: host.id,
          label: host.label,
          system: host.system,
          group: host.group,
          shares: host.shares.map((share) => {
            const why = unbrowsableReason(
              share.protocol,
              host.reachNodeId,
              adverts.get(host.reachNodeId) ?? null,
            )
            return {
              id: share.id,
              protocol: share.protocol,
              name: share.name,
              label: share.label,
              readOnly: share.readOnly,
              browsable: why === null,
              unbrowsableReason: why,
            }
          }),
        }),
      )
    },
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
        return {
          kind: 'refused',
          reason: 'node-offline',
          detail: r.reachNodeId,
        }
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
    upload: async ({ owner, hostId, shareId, path, ticket, replace }) => {
      const r = await route(owner, hostId, shareId, path, 'write')
      const result: NetFilesUploadResult =
        r.kind !== 'route'
          ? r
          : isShareRoot(r, r.path)
            ? refuse('failed', 'an upload needs a file name')
            : await reach.shareWriteFromTicket(
                r.reachNodeId,
                r.route,
                r.path,
                ticket,
                replace === true ? 'replace' : 'create',
              )
      logOutcome('upload', hostId, result)
      if (result.kind === 'written' && result.lostAccess !== undefined)
        logger.warn('net-files: a replace took a file away from someone who could read it', {
          tags: { hostId },
          meta: { lostAccess: result.lostAccess },
        })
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
