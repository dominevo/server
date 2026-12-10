import type { NetSshHostKey } from '@dominevo/types'
import { CopyButton } from '@dominevo/ui-library'
import type { JSX } from 'react'

export interface FingerprintProps {
  readonly caption: string
  readonly hostKey: NetSshHostKey
  /** The key that must NOT be trusted: the presented half of a changed key. */
  readonly danger?: boolean
}

/** One SSH host key, whole: the operator compares it character by character. */
export function Fingerprint({ caption, hostKey, danger = false }: FingerprintProps): JSX.Element {
  return (
    <div className="space-y-1">
      <div className="text-xs text-foreground-muted">{caption}</div>
      <div
        className={
          danger
            ? 'flex items-start gap-2 rounded-md border border-danger/40 bg-danger/10 p-3'
            : 'flex items-start gap-2 rounded-md border border-border bg-surface p-3'
        }
      >
        <div className="min-w-0 flex-1 font-mono text-xs">
          <div className={danger ? 'font-semibold text-danger' : 'font-semibold text-foreground'}>
            {hostKey.keyType}
          </div>
          <div className={danger ? 'break-all text-danger' : 'break-all text-foreground-muted'}>
            {hostKey.sha256}
          </div>
        </div>
        <CopyButton value={hostKey.sha256} srLabel={caption} />
      </div>
    </div>
  )
}
