/**
 * Pure scope-access matcher.
 *
 * Extracted from `trpc.middleware.ts` so the spec can exercise it
 * without spinning up the tRPC initTRPC machinery. The function is
 * stateless aside from an optional {@link DeviceScopeLookup}.
 *
 * Algorithm (v3 — four scope types):
 *   1. Look the tRPC `path` up in `METHOD_ACCESS_MAP`. Unknown =
 *      FORBIDDEN (codegen drift; fail closed).
 *   2. For each scope on the caller, check if it matches:
 *      - `category`   — scope.target matches meta.capScope ('device'|'system')
 *      - `capability` — scope.target matches meta.capName exactly
 *      - `addon`      — scope.target matches meta.addonId (when set)
 *      - `device`     — the request's `input.deviceId` is covered by the
 *                       grant's v3 `selector` (all / ids / types / locations),
 *                       resolved against the device's persisted type/location
 *                       via {@link DeviceScopeLookup}. When the grant inherits
 *                       (view by default, or `includeLinked`), an ANCESTOR
 *                       match also covers the device — granting a Reolink
 *                       camera implicitly grants its siren / floodlight / PIR
 *                       children without re-listing them.
 *   3. On a target match, accept iff `scope.access` includes the
 *      method's required `access` flavour.
 *   4. No matching scope → FORBIDDEN with a human-readable reason.
 */
import type {
  Area,
  DeviceMetaLike,
  DeviceTokenScope,
  MethodAccess,
  GrantItem,
  UserScope,
} from '@dominevo/types'
import {
  deviceSelectorMatches,
  grantItemsOf,
  grantsAllDevices,
  grantsCoverDevice,
  grantsHoldRole,
  METHOD_ACCESS_MAP,
  METHOD_DEVICE_SELECTORS,
  scopeInherits,
} from '@dominevo/types'
import { effectiveFeaturesOfItems } from './effective-features.js'
import type { OwnPhoneReach } from './own-phone-reach.js'

export type ScopeAccessResult = { ok: true; access: MethodAccess } | { ok: false; reason: string }

/**
 * Resolves a deviceId to its ancestor chain (parent, grandparent, …).
 * Empty / omitted for top-level devices. Order is irrelevant — the
 * matcher only checks set membership.
 */
export type DeviceAncestorLookup = (deviceId: number) => readonly number[]

/**
 * The device metadata the v3 selector matcher needs, resolved synchronously
 * from the hub-process persisted mirror (never a fallible per-request read —
 * D49). `getAncestors` drives parent → child inheritance; `getType` /
 * `getLocation` resolve `types` / `locations` selectors. A missing metadatum
 * (device unknown to the mirror) reads as no-match — fail closed.
 */
export interface DeviceScopeLookup {
  getAncestors: DeviceAncestorLookup
  getType: (deviceId: number) => string | null
  getLocation: (deviceId: number) => string | null
  /** The area a device sits in; absent = unknown (an `areas` grant then admits nothing). */
  getAreaId?: (deviceId: number) => string | null
  /**
   * The area tree, CACHED in the device-meta mirror, refreshed by the `areaTree`
   * event and revalidated in the background once it is older than a minute: a grant
   * on a parent area reaches a device moved into a grandchild with no re-save.
   * Absent or never read = no tree known, so an `areas` grant admits nothing.
   */
  getAreas?: () => readonly Area[]
  /**
   * Told when a grant on a LEGACY `locations` selector is evaluated (it selects nothing now,
   * and the migration rewrites it to areas). The implementer logs it ONCE per selector —
   * this runs per request, so it must never log per call.
   */
  onLegacySelector?: (selector: { readonly locations: readonly string[] }) => void
  /**
   * The owning user of a device (planning#946), tri-state: a user id = owned,
   * `null` = known unowned, `undefined` = NOT KNOWN YET (a mirror not warmed).
   * Unknown must not look like unowned (D315): a non-admin is refused until it
   * is known. Absent on a lookup that has no ownership mirror: every device then
   * reads as unowned and today's rules apply unchanged.
   */
  getOwner?: (deviceId: number) => string | null | undefined
  /** The users an OWNED device is shared with (the `sharing` grants). */
  getGrantees?: (deviceId: number) => readonly string[]
  /**
   * Whether a read confirmed that the device does not exist. No access rule reads it: a device that
   * is gone is refused exactly as one that is not known. It only tells a person's own answer apart.
   */
  isConfirmedAbsent?: (deviceId: number) => boolean
}

/**
 * The ownership gate (planning#946): an owned device is visible only to its
 * owner, admins and `sharing` grantees, WHATEVER the caller's scopes say — an
 * all-devices viewer included. A device is owned when it or one of its
 * ancestors is (an accessory follows its camera).
 *
 * `null` = nothing in the chain is owned: fall through to today's rules,
 * exactly as before. A boolean is the final answer of the ownership gate.
 */
export function isOwnedDeviceVisible(
  userId: string,
  isAdmin: boolean,
  deviceId: number,
  lookup: DeviceScopeLookup | undefined,
): boolean | null {
  const getOwner = lookup?.getOwner
  if (lookup === undefined || getOwner === undefined) return null
  for (const id of [deviceId, ...lookup.getAncestors(deviceId)]) {
    const owner = getOwner(id)
    // Unknown ownership fails CLOSED for a non-admin until the mirror knows it.
    if (owner === undefined) return isAdmin
    if (owner === null) continue
    if (isAdmin || owner === userId) return true
    return (lookup.getGrantees?.(id) ?? []).includes(userId)
  }
  return null
}

/**
 * How a person is refused a device: one sentence for a device that is not theirs, one of somebody
 * else and one that does not exist, so a refusal never says which (planning#1695).
 */
export function deviceRefusal(deviceId: number): string {
  return `Device ${deviceId} is not shared with this user`
}

/**
 * Pull `deviceId` off a tRPC request input. Device-scope cap methods
 * uniformly take `{deviceId: number, ...}` per the DeviceProxy contract,
 * so a single extractor covers every device-scope call. Returns null when
 * the input doesn't carry a deviceId (system-scope cap, void input, …).
 */
function extractDeviceId(input: unknown): number | null {
  if (input === null || typeof input !== 'object') return null
  const candidate = (input as Record<string, unknown>)['deviceId']
  return typeof candidate === 'number' ? candidate : null
}

/**
 * The device candidates a request is matched against: the deviceId itself
 * plus (when the grant inherits) its ancestors, each carrying the metadata a
 * v3 selector needs. A parent camera whose grant inherits therefore covers an
 * accessory child, because the child's request tests the grant against the
 * PARENT's metadata too.
 */
function candidateMetas(
  deviceId: number,
  lookup: DeviceScopeLookup | undefined,
): readonly DeviceMetaLike[] {
  const toMeta = (id: number): DeviceMetaLike => ({
    id,
    type: lookup?.getType(id) ?? '',
    location: lookup?.getLocation(id) ?? null,
    areaId: lookup?.getAreaId?.(id) ?? null,
    parentDeviceId: null,
  })
  if (!lookup) return [toMeta(deviceId)]
  const out: DeviceMetaLike[] = [toMeta(deviceId)]
  for (const ancestor of lookup.getAncestors(deviceId)) out.push(toMeta(ancestor))
  return out
}

/** Whether a v3 `device` grant covers this request. Direct selector match on
 *  the device, or — when the grant inherits at this access — a match on an
 *  ancestor. */
function deviceScopeCovers(
  scope: DeviceTokenScope,
  access: MethodAccess,
  candidates: readonly DeviceMetaLike[],
  areas: readonly Area[],
): boolean {
  const inherit = scopeInherits(scope, access)
  return candidates.some((cand, index) => {
    // index 0 is the device itself (always eligible); ancestors only when the
    // grant inherits.
    if (index > 0 && !inherit) return false
    return deviceSelectorMatches(scope.selector, cand, areas)
  })
}

/** Tell the lookup a legacy `locations` grant was evaluated (see `onLegacySelector`). */
function noteLegacySelector(scope: DeviceTokenScope, lookup: DeviceScopeLookup | undefined): void {
  if (scope.selector.kind === 'locations') lookup?.onLegacySelector?.(scope.selector)
}

/** Render a device selector for the human-readable denial reason. */
function describeSelector(scope: DeviceTokenScope): string {
  const sel = scope.selector
  switch (sel.kind) {
    case 'all':
      return 'all'
    case 'ids':
      return `ids:${sel.ids.join(',')}`
    case 'types':
      return `types:${sel.types.join(',')}`
    case 'areas':
      return `areas:${sel.areas.join(',')}`
    case 'locations':
      return `locations:${sel.locations.join(',')}`
  }
}

/**
 * Methods that ENUMERATE devices rather than naming one — "which devices are
 * mine". A `device`-selector grant may reach these, and it is safe ONLY
 * because every one of them has its response cut to the caller's viewable set
 * before it leaves the server (`projectListAllForPrincipal`, applied in
 * `trpc.middleware.ts`).
 *
 * Adding a path here WITHOUT adding its projection hands the whole fleet to a
 * one-camera token. The pairing is asserted by
 * `scoped-list-projection.spec.ts`.
 */
export const DEVICE_ENUMERATION_METHODS: ReadonlySet<string> = new Set(['deviceManager.listAll'])

/**
 * Methods whose answer cannot be cut per caller after the fact (a limit and a truncation count are
 * applied before any cut), so a caller must NAME the cameras it searches. Only a caller whose
 * device reach is unrestricted (`category:device`, an `all` device grant, `all-devices`) may name
 * none; an administrator never reaches the matcher.
 */
export const DEVICES_MUST_BE_NAMED_METHODS: ReadonlySet<string> = new Set([
  'pipelineAnalytics.searchEvents',
  'pipelineAnalytics.listBirthDecisions',
  'pipelineAnalytics.listArchivedDebugNotes',
])

function mustNameDevices(path: string): string {
  return `'${path}' needs the cameras named (deviceId or deviceIds): list the ones you may see with deviceManager.listAll`
}

/**
 * Every deviceId a request NAMES, per the codegen'd
 * {@link METHOD_DEVICE_SELECTORS}. Absent / null / malformed values are
 * skipped: an optional `deviceId` that was not sent references no device, and
 * `linkDeviceId: null` means "clear the link".
 *
 * Exported because the tRPC `onError` logger needs the same answer: a refusal
 * on a device-scoped path has to say WHICH camera
 * (`trpc-error-device-tags.ts`).
 */
export function referencedDeviceIds(path: string, input: unknown): readonly number[] {
  const fields = METHOD_DEVICE_SELECTORS[path]
  if (!fields || input === null || typeof input !== 'object') return []
  const out: number[] = []
  for (const field of fields) {
    const raw: unknown = Reflect.get(input, field.name)
    if (raw === undefined || raw === null) continue
    if (field.form === 'single') {
      if (typeof raw === 'number' && Number.isFinite(raw)) out.push(raw)
      continue
    }
    if (!Array.isArray(raw)) continue
    for (const item of raw) {
      if (field.form === 'object-array') {
        // `targets[].deviceId` & co. — one nesting level, by design.
        if (item !== null && typeof item === 'object') {
          const nested: unknown = Reflect.get(item, field.itemField ?? 'deviceId')
          if (typeof nested === 'number' && Number.isFinite(nested)) out.push(nested)
        }
        continue
      }
      if (typeof item === 'number' && Number.isFinite(item)) out.push(item)
    }
  }
  return out
}

/**
 * True when the caller's device reach at `access` is UNRESTRICTED — admin-like
 * breadth expressed as `category:device[access]` or a `device` grant whose
 * selector is `all`. Such a caller is unaffected by the device-reference gate.
 */
function hasUnrestrictedDeviceReach(scopes: readonly UserScope[], access: MethodAccess): boolean {
  return scopes.some(
    (s) =>
      (s.type === 'category' && s.target === 'device' && s.access.includes(access)) ||
      (s.type === 'device' && s.selector.kind === 'all' && s.access.includes(access)),
  )
}

/**
 * The device-reference gate for SYSTEM-scope cap methods (F1 #3).
 *
 * ~124 system-scope methods take a deviceId (`recordingArchive.getDeviceConfig`,
 * `faceGallery.*`, `pipelineOrchestrator.*`, …) and were never device-filtered:
 * the matcher only extracted a deviceId when the CAP was `scope: 'device'`. So
 * a non-admin holding `category:system[view]` could read ANY camera's
 * recordings or faces regardless of the cameras they were granted. This closes
 * that.
 *
 * Applied ONLY to system-scope caps, and only ON TOP of an already-passing
 * cap-level grant — it never grants anything, it only subtracts. Device-scope
 * caps are deliberately untouched: there the `device` scope branch IS the
 * device check, and `capability:<name>` grants over device caps are
 * cross-device by documented design (the `events` cap, which the
 * `event-listener` preset depends on, is one). Making capability grants
 * device-restricted on device caps too is a separate, operator-visible
 * decision — not smuggled in here.
 */
function deviceRefsSatisfied(
  scopes: readonly UserScope[],
  path: string,
  input: unknown,
  access: MethodAccess,
  lookup: DeviceScopeLookup | undefined,
): { ok: true } | { ok: false; deviceId: number } {
  const refs = referencedDeviceIds(path, input)
  if (refs.length === 0) return { ok: true }
  if (hasUnrestrictedDeviceReach(scopes, access)) return { ok: true }
  const grants = scopes.filter(
    (s): s is DeviceTokenScope => s.type === 'device' && s.access.includes(access),
  )
  const areas = lookup?.getAreas?.() ?? []
  for (const g of grants) noteLegacySelector(g, lookup)
  for (const deviceId of refs) {
    const candidates = candidateMetas(deviceId, lookup)
    const covered = grants.some((g) => deviceScopeCovers(g, access, candidates, areas))
    if (!covered) return { ok: false, deviceId }
  }
  return { ok: true }
}

/**
 * A person's matcher (D1130). The method's ROLE decides what a person may call
 * (`baseline` and `device` always, `feature` when the person's effective
 * features hold it, never `admin`), and every device the request names must be covered by a
 * `device` item — itself or an ancestor, unknown parentage failing closed — or
 * by `all-devices`. A method that names no device is cross-device by nature (an
 * enumeration, a gallery): its answer is cut where one exists
 * (`DEVICE_ENUMERATION_METHODS`, the event firehose filter).
 */
function checkGrantsAccess(
  items: readonly GrantItem[],
  path: string,
  input: unknown,
  lookup: DeviceScopeLookup | undefined,
  ownPhone: OwnPhoneReach | null,
): ScopeAccessResult {
  const meta = METHOD_ACCESS_MAP[path]
  if (!meta) return { ok: false, reason: `Unknown method '${path}' — codegen drift` }
  if (!grantsHoldRole(meta.role, meta.featureId, effectiveFeaturesOfItems(items))) {
    return {
      ok: false,
      reason:
        meta.role === 'feature'
          ? `'${path}' needs the '${meta.featureId}' feature, which this person does not have`
          : `'${path}' is for administrators — a person cannot call it`,
    }
  }
  if (
    DEVICES_MUST_BE_NAMED_METHODS.has(path) &&
    referencedDeviceIds(path, input).length === 0 &&
    !grantsAllDevices(items)
  ) {
    return { ok: false, reason: mustNameDevices(path) }
  }
  const ancestors =
    lookup === undefined
      ? undefined
      : (id: number): readonly number[] | null =>
          lookup.getType(id) === null ? null : lookup.getAncestors(id)
  // The caller's own phone needs no grant (D1338); the other devices the call names still do.
  for (const deviceId of ownPhone?.otherDevices ?? referencedDeviceIds(path, input)) {
    if (!grantsCoverDevice(items, deviceId, ancestors)) {
      return { ok: false, reason: deviceRefusal(deviceId) }
    }
  }
  return { ok: true, access: meta.access }
}

/** A row of a kind this build still decides on; anything else is a retired shape. */
function isKnownScopeRow(s: UserScope): boolean {
  switch (s.type) {
    case 'category':
    case 'capability':
    case 'addon':
    case 'device':
    case 'grants':
      return true
    default:
      return false
  }
}

export function checkScopeAccess(
  scopes: readonly UserScope[],
  path: string,
  input?: unknown,
  lookup?: DeviceScopeLookup,
  deviceReachProven = false,
  ownPhone: OwnPhoneReach | null = null,
): ScopeAccessResult {
  // A person's grants decide alone (D1130).
  const grants = grantItemsOf(scopes)
  if (grants !== null) return checkGrantsAccess(grants, path, input, lookup, ownPhone)
  const meta = METHOD_ACCESS_MAP[path]
  if (!meta) {
    return { ok: false, reason: `Unknown method '${path}' — codegen drift` }
  }
  if (
    DEVICES_MUST_BE_NAMED_METHODS.has(path) &&
    referencedDeviceIds(path, input).length === 0 &&
    !hasUnrestrictedDeviceReach(scopes, meta.access)
  ) {
    return { ok: false, reason: mustNameDevices(path) }
  }
  const deviceId = meta.capScope === 'device' ? extractDeviceId(input) : null
  for (const s of scopes) {
    let targetMatches = false
    switch (s.type) {
      case 'category':
        targetMatches = s.target === meta.capScope
        break
      case 'capability':
        targetMatches = s.target === meta.capName
        break
      case 'addon':
        targetMatches = meta.addonId !== null && s.target === meta.addonId
        break
      case 'device': {
        // A device grant matches either:
        //  • a request NAMING devices — in ANY shape the selector codegen
        //    recorded (top-level `deviceId`, `deviceIds[]`, or one-level
        //    nested `targets[].deviceId`) — when the v3 selector covers
        //    EVERY referenced device (or an ancestor, when the grant
        //    inherits). A single uncovered reference fails the call closed:
        //    the viewer's batches are built from its already-projected
        //    camera list, so a legit client never trips this, and a
        //    one-camera token cannot launder the fleet through an array.
        //  • a DEVICE ENUMERATION method, which names no device precisely
        //    because it asks "which are mine". Those are safe to reach ONLY
        //    because the RESPONSE is cut to the caller's set (see
        //    `DEVICE_ENUMERATION_METHODS`); without that projection this
        //    branch would hand the whole fleet to a one-camera token.
        const refs = meta.capScope === 'device' ? referencedDeviceIds(path, input) : []
        noteLegacySelector(s, lookup)
        targetMatches =
          refs.length > 0
            ? refs.every((id) =>
                deviceScopeCovers(
                  s,
                  meta.access,
                  candidateMetas(id, lookup),
                  lookup?.getAreas?.() ?? [],
                ),
              )
            : DEVICE_ENUMERATION_METHODS.has(path)
        break
      }
      case 'grants':
        // Unreachable: a grants row is decided above, alone.
        continue
    }
    if (!targetMatches) continue
    if (!s.access.includes(meta.access)) continue
    // Cap-level grant passes. A SYSTEM-scope method that NAMES devices must
    // additionally be covered on each of them — otherwise `category:system`
    // reads every camera's recordings (F1 #3).
    if (meta.capScope === 'system' && !deviceReachProven) {
      const refs = deviceRefsSatisfied(scopes, path, input, meta.access, lookup)
      if (!refs.ok) {
        return {
          ok: false,
          reason: `Device ${refs.deviceId} is outside your device scope (referenced by '${path}')`,
        }
      }
    }
    return { ok: true, access: meta.access }
  }
  // A row this build no longer knows (the retired viewer row) has no access list: say so
  // cleanly instead of throwing while the reason is built.
  if (scopes.some((s) => !isKnownScopeRow(s))) {
    return { ok: false, reason: 'legacy-viewer-row' }
  }
  return {
    ok: false,
    reason: `No scope grants ${meta.access} on '${meta.capName}' (${meta.capScope}-scope cap${
      deviceId !== null ? `, device=${deviceId}` : ''
    }). Have: ${
      scopes
        .map((s) => {
          if (s.type === 'grants') return 'grants'
          const target = s.type === 'device' ? `[${describeSelector(s)}]` : s.target
          return `${s.type}:${target}[${s.access.join(',')}]`
        })
        .join(', ') || '(none)'
    }`,
  }
}
