/**
 * net-model — everything the Net tools app decides, pure: which sections a person sees, what a host row
 * and a file row say, the host / identity drafts and the bodies they save, how a refusal reads, and which
 * screen a host-key check leads to. No React, no host module: the screens only draw what this returns.
 */
import {
  NET_HOST_SYSTEMS,
  type HostKey,
  type NetBrowsableHostRow,
  type NetFileEntryRow,
  type NetHostKeyCheckRow,
  type NetHostRow,
  type NetHostSystem,
  type NetIdentityRow,
  type NetKnownHostRow,
  type NetListResult,
  type NetMe,
  type NetNodeDirectory,
} from './net-schemas.js'

// ── Who is looking, and what they get ───────────────────────────────────────

export type NetSectionId = 'hosts' | 'keys'

export interface NetSection {
  readonly id: NetSectionId
  readonly labelKey: string
  /** A glyph of the viewer's icon catalog. */
  readonly icon: string
}

const HOSTS_SECTION: NetSection = { id: 'hosts', labelKey: 'net.sections.hosts', icon: 'network' }
const KEYS_SECTION: NetSection = { id: 'keys', labelKey: 'net.sections.keys', icon: 'lock' }

export function isAdmin(me: NetMe): boolean {
  return me.isAdmin === true
}

/**
 * The app bar: the general sections. Every person the hub lets into the app owns their hosts and keys
 * (D1170), so everyone sees the same two; what a host offers is listed on its own page.
 */
export function sectionsFor(): readonly NetSection[] {
  return [HOSTS_SECTION, KEYS_SECTION]
}

// ── Plain helpers ───────────────────────────────────────────────────────────

export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

const SIZE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const

/** A file size; `null` (a folder, or a size the host did not give) stays `null`, never `0`. */
export function formatSize(bytes: number | null): string | null {
  if (bytes === null) return null
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < SIZE_UNITS.length - 1) {
    value /= 1024
    unit += 1
  }
  const digits = unit === 0 || value >= 100 ? 0 : 1
  return `${value.toFixed(digits).replace(/\.0$/, '')} ${SIZE_UNITS[unit] ?? 'B'}`
}

export function formatWhen(ms: number | null, language: string): string | null {
  if (ms === null) return null
  return new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(ms)
}

/** Segments of a share-relative path, without empty parts. */
export function pathSegments(path: string): readonly string[] {
  return path.split('/').filter((part) => part.length > 0)
}
export function joinPath(dir: string, name: string): string {
  return [...pathSegments(dir), name].join('/')
}
export function parentOf(path: string): string {
  return pathSegments(path).slice(0, -1).join('/')
}
/** A file or folder name: no separator, not a dot entry. */
export function isEntryName(name: string): boolean {
  const trimmed = name.trim()
  return trimmed.length > 0 && !trimmed.includes('/') && trimmed !== '.' && trimmed !== '..'
}
/** `SHA256:abcdefgh…wxyz` — enough to compare at a glance; the full value is shown on confirm. */
export function shortFingerprint(sha256: string): string {
  return sha256.length <= 24 ? sha256 : `${sha256.slice(0, 15)}…${sha256.slice(-6)}`
}

export function parseSystem(value: string): NetHostSystem {
  return NET_HOST_SYSTEMS.find((system) => system === value) ?? 'other'
}

// ── Refusals ────────────────────────────────────────────────────────────────

/** Every refusal a cap method or the byte plane can name, and the catalog key of its sentence. */
const REFUSAL_KEYS: Readonly<Record<string, string>> = {
  'host-key-unknown': 'net.refusal.hostKeyUnknown',
  'host-key-changed': 'net.refusal.hostKeyChanged',
  'unknown-host': 'net.refusal.unknownHost',
  'unknown-share': 'net.refusal.unknownShare',
  'no-sign-in': 'net.refusal.noSignIn',
  'sign-in-unavailable': 'net.refusal.signInUnavailable',
  'kind-not-supported': 'net.refusal.kindNotSupported',
  unreachable: 'net.refusal.unreachable',
  'sign-in-failed': 'net.refusal.signInFailed',
  'not-found': 'net.refusal.notFound',
  'not-a-file': 'net.refusal.notAFile',
  denied: 'net.refusal.denied',
  'outcome-unknown': 'net.refusal.outcomeUnknown',
  exists: 'net.refusal.exists',
  'read-only': 'net.refusal.readOnly',
  'no-byte-transport': 'net.refusal.noByteTransport',
  'node-offline': 'net.refusal.nodeOffline',
  'node-unreachable': 'net.refusal.nodeUnreachable',
  'no-node-streams': 'net.refusal.nodeStreams',
  'node-streams-unavailable': 'net.refusal.nodeStreams',
  'dial-failed': 'net.refusal.nodeStreamFailed',
  'ticket-unknown': 'net.refusal.nodeStreamFailed',
  'ticket-used': 'net.refusal.nodeStreamFailed',
  'ticket-expired': 'net.refusal.nodeStreamFailed',
  'wrong-role': 'net.refusal.nodeStreamFailed',
  'proof-invalid': 'net.refusal.nodeStreamFailed',
  'proof-expired': 'net.refusal.nodeStreamFailed',
  'peer-never-dialled': 'net.refusal.nodeStreamFailed',
  'already-pinned': 'net.refusal.alreadyPinned',
  'not-presented': 'net.refusal.notPresented',
  'earlier-step-failed': 'net.refusal.earlierStepFailed',
  'not-applicable': 'net.refusal.notApplicable',
  'not-delivered': 'net.refusal.notDelivered',
}

/** The catalog key of a named refusal; an unnamed one is `net.refusal.other` (the caller passes the reason). */
export function refusalKey(reason: string): string {
  return REFUSAL_KEYS[reason] ?? 'net.refusal.other'
}

/** A refusal that means "confirm the host's key first" rather than "something broke". */
export function needsHostKey(reason: string): boolean {
  return reason === 'host-key-unknown' || reason === 'host-key-changed'
}

// ── Hosts ───────────────────────────────────────────────────────────────────

export type KeyState = 'pinned' | 'unconfirmed'

export interface HostRow {
  readonly key: string
  readonly host: NetHostRow
  readonly label: string
  readonly address: string
  readonly system: NetHostSystem
  readonly group: string
  readonly reachName: string
  readonly shareCount: number
  readonly offers: string
  readonly keyState: KeyState
}

/** The pin of a host at its SSH port, if the ledger has one. */
export function pinOf(host: NetHostRow, known: readonly NetKnownHostRow[]): NetKnownHostRow | null {
  return known.find((k) => k.hostId === host.id && k.port === host.terminal.port) ?? null
}

/** "ssh · sftp ×2" — what a host is set up to offer, in one line. */
export function offersLine(host: NetHostRow): string {
  const counts = new Map<string, number>()
  for (const share of host.shares) counts.set(share.protocol, (counts.get(share.protocol) ?? 0) + 1)
  const shares = [...counts.entries()].map(([kind, n]) => (n > 1 ? `${kind} ×${String(n)}` : kind))
  return [...(host.terminal.ssh ? ['ssh'] : []), ...shares].join(' · ')
}

/** The node's name; a stored id the directory does not list reads as the id itself, never dropped (D49). */
export function reachNodeName(nodeId: string, directory: NetNodeDirectory | undefined): string {
  return directory?.nodes.find((n) => n.id === nodeId)?.name ?? nodeId
}

export function buildHostRows(
  hosts: readonly NetHostRow[],
  known: readonly NetKnownHostRow[],
  directory: NetNodeDirectory | undefined,
): readonly HostRow[] {
  return hosts.map((host) => ({
    key: host.id,
    host,
    label: host.label,
    address: host.address,
    system: host.system,
    group: host.group ?? '',
    reachName: reachNodeName(host.reachNodeId, directory),
    shareCount: host.shares.length,
    offers: offersLine(host),
    keyState: pinOf(host, known) === null ? 'unconfirmed' : 'pinned',
  }))
}

/** One host's draft: text fields as typed; `toHostInput` turns it into the hub's body. */
export interface HostDraft {
  readonly label: string
  readonly address: string
  readonly system: NetHostSystem
  readonly group: string
  readonly tags: string
  readonly reachNodeId: string
  readonly identityId: string
  readonly ssh: boolean
  readonly port: string
}

export const NO_SIGN_IN = ''

export const NEW_HOST_DRAFT: HostDraft = {
  label: '',
  address: '',
  system: 'other',
  group: '',
  tags: '',
  reachNodeId: 'hub',
  identityId: NO_SIGN_IN,
  ssh: true,
  port: '22',
}

export function draftOf(host: NetHostRow): HostDraft {
  return {
    label: host.label,
    address: host.address,
    system: host.system,
    group: host.group ?? '',
    tags: host.tags.join(', '),
    reachNodeId: host.reachNodeId,
    identityId: host.identityId ?? NO_SIGN_IN,
    ssh: host.terminal.ssh,
    port: String(host.terminal.port),
  }
}

export function portOf(text: string): number | null {
  const value = Number(text)
  return text.trim() !== '' && Number.isInteger(value) && value >= 1 && value <= 65535
    ? value
    : null
}

export function isDraftDirty(draft: HostDraft, initial: HostDraft): boolean {
  return JSON.stringify(draft) !== JSON.stringify(initial)
}

export function isDraftValid(draft: HostDraft): boolean {
  return (
    draft.label.trim().length > 0 && draft.address.trim().length > 0 && portOf(draft.port) !== null
  )
}

/** Changing the address or the SSH port forgets the confirmed key: the next connection asks again. */
export function draftDropsKey(draft: HostDraft, host: NetHostRow, pinned: boolean): boolean {
  const port = portOf(draft.port)
  return (
    pinned &&
    (draft.address.trim() !== host.address || (port !== null && port !== host.terminal.port))
  )
}

function tagsOf(text: string): readonly string[] {
  return text
    .split(',')
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0)
}

/** The body of `updateHost`: the draft laid over the host it came from, so what the app does not edit is kept. */
export function toUpdateBody(
  host: NetHostRow,
  draft: HostDraft,
): Readonly<Record<string, unknown>> {
  const port = portOf(draft.port) ?? host.terminal.port
  return {
    hostId: host.id,
    host: {
      label: draft.label.trim(),
      address: draft.address.trim(),
      system: draft.system,
      group: draft.group.trim().length > 0 ? draft.group.trim() : null,
      tags: tagsOf(draft.tags),
      reachNodeId: draft.reachNodeId,
      macAddress: host.macAddress,
      identityId: draft.identityId === NO_SIGN_IN ? null : draft.identityId,
      managedIntegrationId: host.managedIntegrationId,
      terminal: { ...host.terminal, ssh: draft.ssh, port },
      favourite: host.favourite,
    },
  }
}

/** The body of `updateHost` that only sets or clears the favourite mark: the machine as it is, plus the mark. */
export function toFavouriteBody(
  host: NetHostRow,
  favourite: boolean,
): Readonly<Record<string, unknown>> {
  return toUpdateBody({ ...host, favourite }, draftOf(host))
}

/** The slice of a saved machine `favouriteKept` reads. */
export interface FavouriteAnswer {
  readonly favourite: boolean
}

/**
 * Whether the hub kept the mark the person just set. A hub that does not know favourites takes the edit,
 * drops the mark and answers the machine without it: that is told to the person, never left as a tap that
 * did nothing.
 */
export function favouriteKept(saved: FavouriteAnswer | null, wanted: boolean): boolean {
  return saved !== null && saved.favourite === wanted
}

/** The body of `createHost`. */
export function toCreateBody(draft: HostDraft): Readonly<Record<string, unknown>> {
  return {
    label: draft.label.trim(),
    address: draft.address.trim(),
    system: draft.system,
    reachNodeId: draft.reachNodeId,
    identityId: draft.identityId === NO_SIGN_IN ? null : draft.identityId,
    terminal: { ssh: draft.ssh, port: portOf(draft.port) ?? 22 },
  }
}

/** The options of a reach-node picker: every listed node, plus the host's stored node when the list lacks it. */
export function reachNodeOptions(
  directory: NetNodeDirectory | undefined,
  current: string,
): readonly { readonly value: string; readonly label: string }[] {
  const listed = (directory?.nodes ?? []).map((n) => ({ value: n.id, label: n.name }))
  const withHub = listed.some((o) => o.value === 'hub')
    ? listed
    : [{ value: 'hub', label: 'hub' }, ...listed]
  return withHub.some((o) => o.value === current)
    ? withHub
    : [...withHub, { value: current, label: current }]
}

export function identityLabel(identity: NetIdentityRow): string {
  return `${identity.label} (${identity.username})`
}

// ── Host key ────────────────────────────────────────────────────────────────

export type HostKeyScreen =
  | { readonly kind: 'confirm'; readonly presented: HostKey }
  | { readonly kind: 'changed'; readonly pinned: NetKnownHostRow; readonly presented: HostKey }
  | { readonly kind: 'pinned'; readonly pinned: NetKnownHostRow }
  | { readonly kind: 'unreachable'; readonly detail: string }

/**
 * Where a host-key check leads. `unknown` is the one moment the operator may trust a key; `changed` is a
 * hard stop whose only way on is forgetting the pin (which the screen offers, behind a confirm).
 */
export function hostKeyScreen(check: NetHostKeyCheckRow): HostKeyScreen {
  switch (check.state) {
    case 'unknown':
      return { kind: 'confirm', presented: check.presented }
    case 'changed':
      return { kind: 'changed', pinned: check.pinned, presented: check.presented }
    case 'pinned':
      return { kind: 'pinned', pinned: check.pinned }
    case 'unreachable':
      return { kind: 'unreachable', detail: check.detail }
  }
}

// ── Identities ──────────────────────────────────────────────────────────────

export interface IdentityDraft {
  readonly id: string | null
  readonly label: string
  readonly username: string
  readonly method: 'password' | 'key'
  readonly password: string
  readonly privateKey: string
  readonly passphrase: string
}

export const NEW_IDENTITY_DRAFT: IdentityDraft = {
  id: null,
  label: '',
  username: '',
  method: 'password',
  password: '',
  privateKey: '',
  passphrase: '',
}

export function identityDraftOf(identity: NetIdentityRow): IdentityDraft {
  return {
    ...NEW_IDENTITY_DRAFT,
    id: identity.id,
    label: identity.label,
    username: identity.username,
    method: identity.method,
  }
}

/** A new identity needs its secret; an edited one keeps the stored secret when the field is left empty. */
export function isIdentityValid(draft: IdentityDraft, existing: NetIdentityRow | null): boolean {
  if (draft.label.trim().length === 0 || draft.username.trim().length === 0) return false
  if (draft.method === 'password') {
    return (
      draft.password.length > 0 ||
      (existing?.hasPassword === true && existing.method === 'password')
    )
  }
  return (
    draft.privateKey.trim().length > 0 ||
    (existing?.hasPrivateKey === true && existing.method === 'key')
  )
}

/** The body of `saveIdentity`: a secret left empty is left OUT, which the vault reads as "keep". */
export function toIdentityBody(draft: IdentityDraft): Readonly<Record<string, unknown>> {
  return {
    ...(draft.id === null ? {} : { id: draft.id }),
    label: draft.label.trim(),
    username: draft.username.trim(),
    method: draft.method,
    ...(draft.method === 'password' && draft.password.length > 0
      ? { password: draft.password }
      : {}),
    ...(draft.method === 'key' && draft.privateKey.trim().length > 0
      ? { privateKey: draft.privateKey }
      : {}),
    ...(draft.method === 'key' && draft.passphrase.length > 0
      ? { passphrase: draft.passphrase }
      : {}),
  }
}

// ── Files ───────────────────────────────────────────────────────────────────

export interface ShareChoice {
  readonly hostId: string
  readonly hostLabel: string
  readonly shareId: string
  readonly shareLabel: string
  readonly protocol: string
  readonly readOnly: boolean
}

/** Every share of every host a person may browse, in the order the hub gave them; an unbrowsable kind is left out. */
export function shareChoices(hosts: readonly NetBrowsableHostRow[]): readonly ShareChoice[] {
  return hosts.flatMap((host) =>
    host.shares
      .filter((share) => share.browsable)
      .map((share) => ({
        hostId: host.hostId,
        hostLabel: host.label,
        shareId: share.id,
        shareLabel: share.label ?? share.name,
        protocol: share.protocol,
        readOnly: share.readOnly,
      })),
  )
}

export function shareKey(choice: Pick<ShareChoice, 'hostId' | 'shareId'>): string {
  return `${choice.hostId}/${choice.shareId}`
}

export interface FileRow {
  readonly key: string
  readonly name: string
  readonly kind: NetFileEntryRow['kind']
  readonly size: number | null
  readonly modifiedAt: number | null
  readonly permissions: string | null
  readonly isFolder: boolean
}

/** Folders first, then files, each by name (case-insensitive). */
export function buildFileRows(entries: readonly NetFileEntryRow[]): readonly FileRow[] {
  return entries
    .map((e) => ({
      key: e.name,
      name: e.name,
      kind: e.kind,
      size: e.size,
      modifiedAt: e.modifiedAt,
      permissions: e.permissions,
      isFolder: e.kind === 'folder',
    }))
    .toSorted((a, b) =>
      a.isFolder !== b.isFolder
        ? a.isFolder
          ? -1
          : 1
        : a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
    )
}

/** What a listing answers as screen state: the rows, or the refusal that explains the empty space. */
export type ListingState =
  | { readonly kind: 'listed'; readonly rows: readonly FileRow[] }
  | { readonly kind: 'refused'; readonly reason: string; readonly detail: string }

export function listingState(result: NetListResult): ListingState {
  if (result.kind === 'listed') return { kind: 'listed', rows: buildFileRows(result.entries) }
  return { kind: 'refused', reason: result.reason, detail: result.detail ?? '' }
}

/** The destination of a rename or move: a bare name stays in the folder, a path moves inside the share. */
export function renameTarget(dir: string, entryName: string, typed: string): string | null {
  const text = typed.trim()
  if (text.length === 0) return null
  if (text.includes('/')) {
    const segments = pathSegments(text)
    return segments.length === 0 || segments.some((s) => s === '.' || s === '..')
      ? null
      : segments.join('/')
  }
  if (!isEntryName(text) || text === entryName) return null
  return joinPath(dir, text)
}

/** What a share row may offer. Writes are the admin's, and a read-only share takes none. */
export interface FileCapabilities {
  readonly canWrite: boolean
  readonly canDownload: boolean
  readonly canUpload: boolean
}

export interface FileCapabilityInput {
  /** The host is the caller's own: every host the app lists is (D1170). */
  readonly owner: boolean
  readonly readOnly: boolean
  /** The viewer can hand a file to the person (the browser's download, or the phone's share sheet). */
  readonly download: boolean
  /** The viewer can pick a file and stream it (`useKitFileUpload`). */
  readonly upload: boolean
}

/** What the screen offers: a control the viewer cannot serve is not drawn at all rather than failing when tapped. */
export function fileCapabilities(input: FileCapabilityInput): FileCapabilities {
  const canWrite = input.owner && !input.readOnly
  return { canWrite, canDownload: input.download, canUpload: input.upload && canWrite }
}
