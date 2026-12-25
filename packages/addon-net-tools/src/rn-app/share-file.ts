/**
 * share-file — what the app decides about sharing a file through the system panel: whether to offer it here, what
 * the card says while the copy comes, and what each end of a share means.
 */
import type { KitShareTemporaryResult } from '@dominevo/viewer-kit'
import { BROWSER_SHARE_MAX_BYTES } from './file-limits.js'
import { formatSize } from './net-model.js'
import type { ShareFileAddress } from './net-transfer.js'

export interface ShareOffer {
  /** The kit can share without leaving a copy, and this device or browser has a panel for such a file. */
  readonly available: boolean
  /** A browser holds the whole file in memory. */
  readonly browser: boolean
  readonly size: number | null
}

export function canOfferShare({ available, browser, size }: ShareOffer): boolean {
  return available && !(browser && size !== null && size > BROWSER_SHARE_MAX_BYTES)
}

/** The share in progress: one at a time. */
export interface FileShare {
  readonly address: ShareFileAddress
  readonly name: string
  readonly receivedBytes: number
  /** `null` while nobody said it. */
  readonly totalBytes: number | null
  /** The browser wants a new tap before it opens its panel. */
  readonly ready: boolean
}

export function startShare(
  address: ShareFileAddress,
  name: string,
  size: number | null,
): FileShare {
  return { address, name, receivedBytes: 0, totalBytes: size, ready: false }
}

/** 0..1, or `null` when the size is not known. */
export function shareFraction(share: FileShare): number | null {
  const { receivedBytes, totalBytes } = share
  return totalBytes === null || totalBytes <= 0 ? null : Math.min(1, receivedBytes / totalBytes)
}

/** "64 MB" and "182 MB"; the second is `null` when the size is not known. */
export function shareSizes(share: FileShare): {
  readonly received: string
  readonly total: string | null
} {
  return { received: formatSize(share.receivedBytes) ?? '', total: formatSize(share.totalBytes) }
}

/** What follows a share: nothing to say, a tap to ask for, or a problem with its reason. */
export type ShareEnd =
  | { readonly kind: 'over' }
  | { readonly kind: 'tap' }
  | { readonly kind: 'problem'; readonly reason: string }

export function shareEnd(result: KitShareTemporaryResult): ShareEnd {
  switch (result) {
    case 'shared':
    case 'cancelled':
      return { kind: 'over' }
    case 'needs-tap':
      return { kind: 'tap' }
    case 'unavailable':
      return { kind: 'problem', reason: 'share-unavailable' }
    case 'failed':
      return { kind: 'problem', reason: 'not-delivered' }
  }
}

/** Whether a share is of this very file. */
export function isShareOf(share: FileShare | null, address: ShareFileAddress): boolean {
  return (
    share !== null &&
    share.address.hostId === address.hostId &&
    share.address.shareId === address.shareId &&
    share.address.path === address.path
  )
}
