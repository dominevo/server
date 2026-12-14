/**
 * detail-schemas — the hub answers the device detail reads beyond the list row, and their parsers, pure.
 * Each parser keeps only what the screen shows. A field the hub may omit is `null`: absence is "not
 * known", never `false`, `0` or an empty string. A parser answers `null` for a malformed answer.
 */
import { bool, isRecord, num, str, strings, type Parser } from '../../shared/parse.js'

/** One identifier the hub holds for a device, and whether it was derived rather than reported. */
export interface DeviceIdentifier {
  readonly kind: string
  readonly value: string
  readonly derived: boolean
}

/** `deviceManager.getDevice`: what the slim list row does not carry. */
export interface DeviceRecord {
  readonly id: number
  readonly addonId: string
  readonly type: string
  readonly features: readonly string[]
  readonly role: string | null
  readonly lastSeenAt: number | null
  readonly ownerUserId: string | null
  /** The operator's icon override: an icon-catalog key. */
  readonly displayIcon: string | null
  /** Printable metadata only: a nested value is not a fact a row can show. */
  readonly metadata: Readonly<Record<string, string>>
  readonly identifiers: readonly DeviceIdentifier[]
}

function printable(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() === '' ? null : value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'boolean') return String(value)
  return null
}

function parseMetadata(raw: unknown): Readonly<Record<string, string>> {
  if (!isRecord(raw)) return {}
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw)) {
    const text = printable(value)
    if (text !== null) out[key] = text
  }
  return out
}

function parseIdentifierValue(kind: string, raw: unknown): DeviceIdentifier | null {
  if (!isRecord(raw)) return null
  const value = str(raw.value)
  if (value === null || value === '') return null
  return { kind, value, derived: raw.origin === 'derived' }
}

function parseIdentifiers(raw: unknown): readonly DeviceIdentifier[] {
  if (!isRecord(raw)) return []
  const out: DeviceIdentifier[] = []
  for (const [kind, value] of Object.entries(raw)) {
    const items: readonly unknown[] = Array.isArray(value) ? value : [value]
    for (const item of items) {
      const parsed = parseIdentifierValue(kind, item)
      if (parsed !== null) out.push(parsed)
    }
  }
  return out
}

export const parseDeviceRecord: Parser<DeviceRecord> = (raw) => {
  if (!isRecord(raw)) return null
  const id = num(raw.id)
  const addonId = str(raw.addonId)
  const type = str(raw.type)
  if (id === null || addonId === null || type === null) return null
  const owner = str(raw.ownerUserId)
  const display = isRecord(raw.display) ? raw.display : null
  const icon = display === null ? null : str(display.icon)
  return {
    id,
    addonId,
    type,
    features: strings(raw.features),
    role: str(raw.role),
    lastSeenAt: num(raw.lastSeenAt),
    ownerUserId: owner === null || owner === '' ? null : owner,
    displayIcon: icon === null || icon === '' ? null : icon,
    metadata: parseMetadata(raw.metadata),
    identifiers: parseIdentifiers(raw.identifiers),
  }
}

/** One entry of `deviceManager.getBindings`: who provides a capability of this device, and where. */
export interface DeviceBinding {
  readonly capName: string
  readonly providerAddonId: string
  readonly providerNodeId: string
  readonly nativeAddonId: string
  readonly collectionSource: boolean
}

function parseBinding(raw: unknown): DeviceBinding | null {
  if (!isRecord(raw)) return null
  const capName = str(raw.capName)
  const providerAddonId = str(raw.providerAddonId)
  const providerNodeId = str(raw.providerNodeId)
  const nativeAddonId = str(raw.nativeAddonId)
  if (capName === null || providerAddonId === null || providerNodeId === null) return null
  if (nativeAddonId === null) return null
  return {
    capName,
    providerAddonId,
    providerNodeId,
    nativeAddonId,
    collectionSource: raw.collectionSource === true,
  }
}

export const parseDeviceBindings: Parser<readonly DeviceBinding[]> = (raw) => {
  if (!isRecord(raw) || !Array.isArray(raw.entries)) return null
  const out: DeviceBinding[] = []
  for (const item of raw.entries) {
    const parsed = parseBinding(item)
    if (parsed === null) return null
    out.push(parsed)
  }
  return out
}

export interface IdentityLinkSide {
  readonly addonId: string
  readonly stableId: string
  readonly deviceId: number | null
}
export type IdentityLinkKind = 'same-device' | 'poe-power'
export type IdentityLinkState = 'proposed' | 'linked' | 'dismissed'
export interface IdentityLink {
  readonly id: string
  readonly kind: IdentityLinkKind
  readonly state: IdentityLinkState
  readonly a: IdentityLinkSide
  readonly b: IdentityLinkSide
}
/** `deviceManager.listIdentityLinks`: the store may answer that it has not loaded. */
export type IdentityLinksAnswer =
  | { readonly status: 'not-loaded' }
  | { readonly status: 'answered'; readonly links: readonly IdentityLink[] }

function parseLinkSide(raw: unknown): IdentityLinkSide | null {
  if (!isRecord(raw)) return null
  const addonId = str(raw.addonId)
  const stableId = str(raw.stableId)
  if (addonId === null || stableId === null) return null
  return { addonId, stableId, deviceId: num(raw.deviceId) }
}

function linkKind(raw: unknown): IdentityLinkKind | null {
  return raw === 'same-device' || raw === 'poe-power' ? raw : null
}

function linkState(raw: unknown): IdentityLinkState | null {
  return raw === 'proposed' || raw === 'linked' || raw === 'dismissed' ? raw : null
}

function parseIdentityLink(raw: unknown): IdentityLink | null {
  if (!isRecord(raw)) return null
  const id = str(raw.id)
  const kind = linkKind(raw.kind)
  const state = linkState(raw.state)
  const a = parseLinkSide(raw.a)
  const b = parseLinkSide(raw.b)
  if (id === null || kind === null || state === null || a === null || b === null) return null
  return { id, kind, state, a, b }
}

export const parseIdentityLinks: Parser<IdentityLinksAnswer> = (raw) => {
  if (!isRecord(raw)) return null
  if (raw.status === 'not-loaded') return { status: 'not-loaded' }
  if (raw.status !== 'answered' || !Array.isArray(raw.links)) return null
  const links: IdentityLink[] = []
  for (const item of raw.links) {
    const parsed = parseIdentityLink(item)
    if (parsed === null) return null
    links.push(parsed)
  }
  return { status: 'answered', links }
}

/** `notificationRules.listDeviceMutes`. */
export const parseMutedDeviceIds: Parser<readonly number[]> = (raw) => {
  if (!isRecord(raw) || !Array.isArray(raw.mutedDeviceIds)) return null
  return raw.mutedDeviceIds.filter((id): id is number => typeof id === 'number')
}

/** `pipelineOrchestrator.getPipelineAssignment`: only the node that runs the camera's pipeline. */
export interface PipelineAssignment {
  readonly agentNodeId: string | null
}
export const parsePipelineAssignment: Parser<PipelineAssignment> = (raw) =>
  isRecord(raw) ? { agentNodeId: str(raw.agentNodeId) } : null

/** `pipelineRunner.getCameraMetrics`. A figure the runner did not send is `null`, never `0`. */
export interface CameraMetrics {
  readonly phase: string | null
  readonly detectionMode: string | null
  readonly configuredFps: number | null
  readonly actualFps: number | null
  readonly queueDepth: number | null
  readonly avgInferenceTimeMs: number | null
  readonly droppedFrames: number | null
}
export const parseCameraMetrics: Parser<CameraMetrics> = (raw) => {
  if (!isRecord(raw)) return null
  return {
    phase: str(raw.phase),
    detectionMode: str(raw.detectionMode),
    configuredFps: num(raw.configuredFps),
    actualFps: num(raw.actualFps),
    queueDepth: num(raw.queueDepth),
    avgInferenceTimeMs: num(raw.avgInferenceTimeMs),
    droppedFrames: num(raw.droppedFrames),
  }
}

/** `audioMetrics.getCurrentSnapshot`: the current level. */
export interface AudioLevel {
  readonly dbfs: number | null
}
export const parseAudioLevel: Parser<AudioLevel> = (raw) => {
  if (!isRecord(raw)) return null
  return { dbfs: isRecord(raw.level) ? num(raw.level.dbfs) : null }
}

/** One stream of `networkQuality.getDeviceStats`. */
export interface StreamStats {
  readonly streamId: string
  readonly nominalBitrateKbps: number | null
  readonly observedBitrateKbps: number | null
  readonly peakBitrateKbps: number | null
  readonly packetLossPercent: number | null
  readonly lastUpdated: number | null
}
export const parseStreamStats: Parser<readonly StreamStats[]> = (raw) => {
  if (!isRecord(raw) || !isRecord(raw.streams)) return null
  const out: StreamStats[] = []
  for (const [streamId, value] of Object.entries(raw.streams)) {
    if (!isRecord(value)) return null
    out.push({
      streamId,
      nominalBitrateKbps: num(value.nominalBitrateKbps),
      observedBitrateKbps: num(value.observedBitrateKbps),
      peakBitrateKbps: num(value.peakBitrateKbps),
      packetLossPercent: num(value.packetLossPercent),
      lastUpdated: num(value.lastUpdated),
    })
  }
  return out
}

/** `powerSource.getStatus`: the smart switch that feeds this device, when one is linked. */
export interface PowerStatus {
  readonly linked: boolean
  readonly switchName: string | null
  /** `null`: the hub did not say; only an explicit `false` hides on / off. */
  readonly switchSettable: boolean | null
  readonly switchOn: boolean | null
  readonly restartInProgress: boolean
}
export const parsePowerStatus: Parser<PowerStatus> = (raw) => {
  if (!isRecord(raw)) return null
  const linked = bool(raw.linked)
  if (linked === null) return null
  return {
    linked,
    switchName: str(raw.switchName),
    switchSettable: bool(raw.switchSettable),
    switchOn: bool(raw.switchOn),
    restartInProgress: raw.restartInProgress === true,
  }
}

/** The answer of a power command: accepted, or refused with the hub's own sentence. */
export type PowerAnswer =
  | { readonly accepted: true }
  | { readonly accepted: false; readonly message: string }
export function parsePowerAnswer(raw: unknown): PowerAnswer | null {
  if (!isRecord(raw)) return null
  if (raw.accepted === true) return { accepted: true }
  if (raw.accepted !== false) return null
  return {
    accepted: false,
    message: str(raw.message) ?? str(raw.reason) ?? '',
  }
}

/** `deviceAdminLink.getAdminLink`: the device's own web interface. */
export interface AdminLink {
  readonly url: string
  readonly label: string
  readonly target: 'device' | 'integration'
  readonly host: string | null
}
export const parseAdminLink: Parser<AdminLink> = (raw) => {
  if (!isRecord(raw)) return null
  const url = str(raw.url)
  const label = str(raw.label)
  if (url === null || url === '' || label === null) return null
  if (raw.target !== 'device' && raw.target !== 'integration') return null
  return { url, label, target: raw.target, host: str(raw.host) }
}

/** `deviceState.getSnapshot`: one slice per capability. */
export type StateSnapshot = Readonly<Record<string, Readonly<Record<string, unknown>>>>
export const parseStateSnapshot: Parser<StateSnapshot> = (raw) => {
  if (!isRecord(raw)) return null
  const out: Record<string, Readonly<Record<string, unknown>>> = {}
  for (const [cap, slice] of Object.entries(raw)) {
    if (isRecord(slice)) out[cap] = slice
  }
  return out
}

/** `userManagement.listUsers`, as far as a device's owner tag needs it. */
export interface OwnerUser {
  readonly id: string
  readonly username: string
  readonly displayName: string | null
}
export const parseOwnerUsers: Parser<readonly OwnerUser[]> = (raw) => {
  if (!Array.isArray(raw)) return null
  const out: OwnerUser[] = []
  for (const item of raw) {
    if (!isRecord(item)) return null
    const id = str(item.id)
    const username = str(item.username)
    if (id === null || username === null) return null
    out.push({ id, username, displayName: str(item.displayName) })
  }
  return out
}

/** `deviceManager.adoptionResync`. */
export interface ResyncAnswer {
  readonly changed: boolean
  readonly rebuiltChildren: number
}
export function parseResyncAnswer(raw: unknown): ResyncAnswer | null {
  if (!isRecord(raw)) return null
  const changed = bool(raw.changed)
  if (changed === null) return null
  return { changed, rebuiltChildren: num(raw.rebuiltChildren) ?? 0 }
}
