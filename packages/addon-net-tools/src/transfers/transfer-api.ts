/** What the files provider asks of the transfer engine: the six cap methods, owner first. */
import type {
  NetTransferDoneResult,
  NetTransferListResult,
  NetTransferOperation,
  NetTransferPolicy,
  NetTransferResolution,
  NetTransferRetryResult,
  NetTransferStartResult,
  NetTransferItemState,
} from '@dominevo/types'

export interface TransferAddress {
  readonly hostId: string
  readonly shareId: string
  readonly path: string
}

export interface StartTransferInput {
  readonly operation: NetTransferOperation
  readonly sources: readonly TransferAddress[]
  readonly destination: TransferAddress
  readonly conflictPolicy: NetTransferPolicy
}

export interface ListTransfersInput {
  readonly jobId?: string | undefined
  readonly itemStates?: readonly NetTransferItemState[] | undefined
  readonly cursor?: string | undefined
  readonly limit: number
}

export interface TransferApi {
  start(owner: string, input: StartTransferInput): Promise<NetTransferStartResult>
  list(owner: string, input: ListTransfersInput): Promise<NetTransferListResult>
  resolveConflict(
    owner: string,
    input: {
      readonly jobId: string
      readonly itemId?: string | undefined
      readonly resolution: NetTransferResolution
      readonly applyToRest: boolean
    },
  ): Promise<NetTransferDoneResult>
  cancel(owner: string, jobId: string): Promise<NetTransferDoneResult>
  retryFailed(
    owner: string,
    input: { readonly jobId: string; readonly itemIds?: readonly string[] | undefined },
  ): Promise<NetTransferRetryResult>
  dismiss(owner: string, jobId: string): Promise<NetTransferDoneResult>
}
