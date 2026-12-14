/**
 * net-share — the pure rules of the Share sheet (one sheet for adding and editing a file connection): which
 * protocol a host's system suggests, which fields a protocol takes, the draft and its request body. No screen
 * code: a spec drives every rule.
 */
import {
  NET_SHARE_PROTOCOLS,
  type NetHostRow,
  type NetHostSystem,
  type NetShareProtocol,
  type NetShareRow,
  type NetSmbEncryption,
  type NetSmbMinDialect,
  type NetSmbSigning,
} from './net-schemas.js'
import { NO_SIGN_IN, portOf } from './net-model.js'

/** The protocol a machine of this system is most likely to share over. */
export function suggestedProtocol(system: NetHostSystem): NetShareProtocol {
  return system === 'windows' || system === 'mac' || system === 'nas' ? 'smb' : 'sftp'
}

/**
 * The protocol the sheet opens on: the system's suggestion when a backend serves it, else the first served
 * protocol in the selector's order, else the suggestion (nothing is served: the sheet says so and cannot save).
 * `served` is `undefined` until the hub answered.
 */
export function initialProtocol(
  system: NetHostSystem,
  served: readonly NetShareProtocol[] | undefined,
): NetShareProtocol {
  const suggestion = suggestedProtocol(system)
  if (served === undefined || served.includes(suggestion)) return suggestion
  return NET_SHARE_PROTOCOLS.find((p) => served.includes(p)) ?? suggestion
}

/** What a protocol asks the operator for, beyond its name. */
export interface ProtocolFields {
  readonly port: boolean
  readonly signIn: boolean
  /** The port the protocol uses when none is given; `null` = the host's SSH port. */
  readonly defaultPort: number | null
}

const FIELDS: Readonly<Record<NetShareProtocol, ProtocolFields>> = {
  smb: { port: true, signIn: true, defaultPort: 445 },
  sftp: { port: true, signIn: true, defaultPort: null },
  webdav: { port: true, signIn: true, defaultPort: 443 },
  nfs: { port: false, signIn: false, defaultPort: null },
  ftp: { port: true, signIn: true, defaultPort: 21 },
  ftps: { port: true, signIn: true, defaultPort: 990 },
}

export function fieldsOf(protocol: NetShareProtocol): ProtocolFields {
  return FIELDS[protocol]
}

export interface ShareDraft {
  readonly protocol: NetShareProtocol
  readonly name: string
  readonly label: string
  readonly startPath: string
  readonly port: string
  /** `NO_SIGN_IN` = the host's own ("Same as host"). */
  readonly identityId: string
  readonly readOnly: boolean
  /** SMB only: the connection settings the "Advanced (SMB)" section shows. */
  readonly smbSigning: NetSmbSigning
  readonly smbEncryption: NetSmbEncryption
  readonly smbMinDialect: NetSmbMinDialect
}

export const SMB_SIGNING_VALUES: readonly NetSmbSigning[] = ['required', 'if-offered']
export const SMB_ENCRYPTION_VALUES: readonly NetSmbEncryption[] = ['required', 'if-offered', 'off']
export const SMB_DIALECT_VALUES: readonly NetSmbMinDialect[] = ['SMB2', 'SMB3']

export function newShareDraft(
  host: NetHostRow,
  served: readonly NetShareProtocol[] | undefined,
): ShareDraft {
  return {
    protocol: initialProtocol(host.system, served),
    name: '',
    label: '',
    startPath: '',
    port: '',
    identityId: NO_SIGN_IN,
    readOnly: false,
    smbSigning: 'required',
    smbEncryption: 'if-offered',
    smbMinDialect: 'SMB2',
  }
}

export function shareDraftOf(share: NetShareRow): ShareDraft {
  return {
    protocol: share.protocol,
    name: share.name,
    label: share.label ?? '',
    startPath: share.startPath,
    port: share.port === null ? '' : String(share.port),
    identityId: share.identityId ?? NO_SIGN_IN,
    readOnly: share.readOnly,
    smbSigning: share.smbSigning,
    smbEncryption: share.smbEncryption,
    smbMinDialect: share.smbMinDialect,
  }
}

export function isShareDraftDirty(draft: ShareDraft, initial: ShareDraft): boolean {
  return JSON.stringify(draft) !== JSON.stringify(initial)
}

/** A port left empty is the protocol's default; one that is typed must be a real port. */
export function isSharePortBad(draft: ShareDraft): boolean {
  return fieldsOf(draft.protocol).port && draft.port.trim() !== '' && portOf(draft.port) === null
}

export function isShareDraftValid(draft: ShareDraft): boolean {
  return draft.name.trim() !== '' && !isSharePortBad(draft)
}

/** The `share` of `addShare` / `updateShare`. A field the protocol does not take is sent empty, never kept. */
export function toShareBody(draft: ShareDraft): Readonly<Record<string, unknown>> {
  const fields = fieldsOf(draft.protocol)
  const label = draft.label.trim()
  return {
    protocol: draft.protocol,
    name: draft.name.trim(),
    label: label === '' ? null : label,
    startPath: draft.startPath.trim(),
    port: fields.port ? portOf(draft.port) : null,
    identityId: fields.signIn && draft.identityId !== NO_SIGN_IN ? draft.identityId : null,
    readOnly: draft.readOnly,
    // The connection settings travel only for the protocol that has them.
    ...(draft.protocol === 'smb'
      ? {
          smbSigning: draft.smbSigning,
          smbEncryption: draft.smbEncryption,
          smbMinDialect: draft.smbMinDialect,
        }
      : {}),
  }
}

/** The sign-in a share is signed in with: its own, else its host's. */
export function shareSignInId(host: NetHostRow, draft: ShareDraft): string | null {
  if (!fieldsOf(draft.protocol).signIn) return null
  return draft.identityId === NO_SIGN_IN ? host.identityId : draft.identityId
}

/** The glyph name (a catalog icon) of each protocol; our own choice, no product mark. */
export const PROTOCOL_ICON: Readonly<Record<NetShareProtocol, string>> = {
  smb: 'server',
  sftp: 'shield-check',
  webdav: 'globe',
  nfs: 'hard-drive',
  ftp: 'arrow-left-right',
  ftps: 'lock',
}
