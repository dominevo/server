/**
 * net-chip — which colour and which label a protocol chip wears. Pure: the chip itself (`ProtocolChip.tsx`)
 * maps a tone to the kit's fill / on-fill tokens. SSH and the terminal are primary, SFTP (a file connection)
 * is info, SMB is success, any other protocol is muted, and a connection that failed is danger.
 */
import type { NetHostRow, NetShareProtocol } from './net-schemas.js'

export type ChipTone = 'primary' | 'info' | 'success' | 'muted' | 'danger'

export type ChipKind =
  | { readonly kind: 'terminal' }
  | { readonly kind: 'share'; readonly protocol: NetShareProtocol }
  | { readonly kind: 'none' }

export function chipTone(kind: ChipKind, failed = false): ChipTone {
  if (failed) return 'danger'
  if (kind.kind === 'terminal') return 'primary'
  if (kind.kind === 'none') return 'muted'
  if (kind.protocol === 'sftp') return 'info'
  if (kind.protocol === 'smb') return 'success'
  return 'muted'
}

/** The word on the chip; `null` for a host that offers nothing yet (the chip then draws a glyph). */
export function chipLabel(kind: ChipKind): string | null {
  if (kind.kind === 'terminal') return 'SSH'
  if (kind.kind === 'none') return null
  return kind.protocol.toUpperCase()
}

/** What a host row is marked with: its terminal when it has one, else its first share, else nothing. */
export function hostChipKind(host: NetHostRow): ChipKind {
  if (host.terminal.ssh) return { kind: 'terminal' }
  const first = host.shares[0]
  return first === undefined ? { kind: 'none' } : { kind: 'share', protocol: first.protocol }
}
