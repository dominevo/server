/**
 * net-actions — the writers of the app, bound to one cap client. Pure over the client (no host module is
 * imported at run time), so a spec drives them with a fake. Every answer is parsed by `net-schemas`; each
 * action is one explicit call the screen makes from a press, never from a change handler.
 */
import type { KitCapClient } from '@dominevo/viewer-kit'
import { z } from 'zod'
import {
  DoneResultSchema,
  ConnectionTestSchema,
  ForgetResultSchema,
  HostKeyCheckSchema,
  HostOrNullSchema,
  HostSchema,
  IdentitySchema,
  InfoResultSchema,
  ListResultSchema,
  RemoveIdentityResultSchema,
  RemovedSchema,
  TransferDoneSchema,
  TransferRetrySchema,
  TransferStartSchema,
  TrustResultSchema,
  type NetConnectionTestRow,
  type NetDoneResult,
  type NetHostKeyCheckRow,
  type NetHostRow,
  type NetIdentityRow,
  type NetInfoResult,
  type NetListResult,
  type NetRemoveIdentityResult,
  type NetTransferDone,
  type NetTransferRetry,
  type NetTransferStart,
  type NetTrustResultRow,
} from './net-schemas.js'

/** The two caps the writers call; the kit takes any cap name, the app narrows it here. */
type NetWriteCap = 'netHosts' | 'netFiles'

/** The writers, bound to one client. Each is one explicit action; none runs from a change handler. */
export interface NetActions {
  readonly createHost: (body: Readonly<Record<string, unknown>>) => Promise<NetHostRow>
  readonly updateHost: (body: Readonly<Record<string, unknown>>) => Promise<NetHostRow | null>
  readonly removeHost: (hostId: string) => Promise<boolean>
  /** `share` is `toShareBody(draft)`: every field the sheet holds, the start folder included. */
  readonly addShare: (hostId: string, share: Readonly<Record<string, unknown>>) => Promise<void>
  /** Replaces one share's fields; the hub keeps its id. */
  readonly updateShare: (
    hostId: string,
    shareId: string,
    share: Readonly<Record<string, unknown>>,
  ) => Promise<void>
  readonly removeShare: (hostId: string, shareId: string) => Promise<boolean>
  readonly saveIdentity: (body: Readonly<Record<string, unknown>>) => Promise<NetIdentityRow>
  readonly removeIdentity: (identityId: string) => Promise<NetRemoveIdentityResult>
  /** Reach, host key, sign-in from the host's node; the hub resolves the sign-in, nothing secret returns. */
  readonly testConnection: (
    body: Readonly<Record<string, unknown>>,
  ) => Promise<NetConnectionTestRow>
  readonly checkHostKey: (hostId: string, port: number) => Promise<NetHostKeyCheckRow>
  readonly trustHostKey: (
    hostId: string,
    port: number,
    sha256: string,
  ) => Promise<NetTrustResultRow>
  readonly forgetHostKey: (hostId: string, port: number) => Promise<boolean>
  readonly listFolder: (hostId: string, shareId: string, path: string) => Promise<NetListResult>
  /** Size and time of one file. It does not ask whether it can be written: the editor does that when it opens. */
  readonly fileInfo: (hostId: string, shareId: string, path: string) => Promise<NetInfoResult>
  readonly renameEntry: (
    hostId: string,
    shareId: string,
    path: string,
    toPath: string,
  ) => Promise<NetDoneResult>
  readonly removeEntry: (hostId: string, shareId: string, path: string) => Promise<NetDoneResult>
  /** Creates one folder; a taken name is refused `exists`. */
  readonly makeFolder: (hostId: string, shareId: string, path: string) => Promise<NetDoneResult>
  /** Copy or move between two of the caller's hosts through the hub; `conflictPolicy` is `ask` for a paste. */
  readonly startTransfer: (body: Readonly<Record<string, unknown>>) => Promise<NetTransferStart>
  readonly cancelTransfer: (jobId: string) => Promise<NetTransferDone>
  readonly retryFailed: (jobId: string) => Promise<NetTransferRetry>
  readonly dismissTransfer: (jobId: string) => Promise<NetTransferDone>
  /** Answers every conflict a waiting transfer has parked, the same way. */
  readonly resolveConflicts: (
    jobId: string,
    resolution: 'keep-both' | 'skip' | 'replace',
  ) => Promise<NetTransferDone>
}

export function makeNetActions(client: KitCapClient): NetActions {
  const call =
    (cap: NetWriteCap) =>
    <S extends z.ZodType>(method: string, input: Readonly<Record<string, unknown>>, schema: S) =>
      client.mutate(cap, method, input).then((raw): z.infer<S> => schema.parse(raw))
  const hosts = call('netHosts')
  const files = call('netFiles')
  return {
    createHost: (body) => hosts('createHost', body, HostSchema),
    updateHost: (body) => hosts('updateHost', body, HostOrNullSchema),
    removeHost: (hostId) => hosts('removeHost', { hostId }, RemovedSchema).then((r) => r.removed),
    addShare: async (hostId, share) => {
      await hosts('addShare', { hostId, share }, z.unknown())
    },
    updateShare: async (hostId, shareId, share) => {
      await hosts('updateShare', { hostId, shareId, share }, z.unknown())
    },
    removeShare: (hostId, shareId) =>
      hosts('removeShare', { hostId, shareId }, RemovedSchema).then((r) => r.removed),
    saveIdentity: (body) => hosts('saveIdentity', body, IdentitySchema),
    removeIdentity: (identityId) =>
      hosts('removeIdentity', { identityId }, RemoveIdentityResultSchema),
    testConnection: (body) => hosts('testConnection', body, ConnectionTestSchema),
    checkHostKey: (hostId, port) => hosts('checkHostKey', { hostId, port }, HostKeyCheckSchema),
    trustHostKey: (hostId, port, sha256) =>
      hosts('trustHostKey', { hostId, port, sha256 }, TrustResultSchema),
    forgetHostKey: (hostId, port) =>
      hosts('forgetHostKey', { hostId, port }, ForgetResultSchema).then((r) => r.forgotten),
    listFolder: (hostId, shareId, path) =>
      files('list', { hostId, shareId, path }, ListResultSchema),
    fileInfo: (hostId, shareId, path) => files('info', { hostId, shareId, path }, InfoResultSchema),
    renameEntry: (hostId, shareId, path, toPath) =>
      files('rename', { hostId, shareId, path, toPath }, DoneResultSchema),
    removeEntry: (hostId, shareId, path) =>
      files('remove', { hostId, shareId, path }, DoneResultSchema),
    makeFolder: (hostId, shareId, path) =>
      files('mkdir', { hostId, shareId, path }, DoneResultSchema),
    startTransfer: (body) => files('startTransfer', body, TransferStartSchema),
    cancelTransfer: (jobId) => files('cancelTransfer', { jobId }, TransferDoneSchema),
    retryFailed: (jobId) => files('retryFailed', { jobId }, TransferRetrySchema),
    dismissTransfer: (jobId) => files('dismissTransfer', { jobId }, TransferDoneSchema),
    resolveConflicts: (jobId, resolution) =>
      files('resolveConflict', { jobId, resolution, applyToRest: true }, TransferDoneSchema),
  }
}
