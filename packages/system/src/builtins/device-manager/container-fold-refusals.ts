/**
 * What a container fold needs from outside, whom it must hear from, and what it refuses for
 * (planning#1204). Shared by the fold, its way back and the phone merge.
 */
import type {
  DeviceFormReason,
  DeviceRepointInput,
  DeviceRepointReport,
  DeviceUse,
} from '@dominevo/types'
import { DEVICE_MANAGER_REPOINT_OWNER } from './device-repoint.js'

/**
 * Owners whose references a fold would destroy if left behind: each must answer
 * `ok` when it is installed, else the apply refuses. "Installed" comes from the
 * addon roster, never from the capability list: an owner that is installed but has
 * not registered its hook yet (a forked addon coming up after device-manager) is
 * absent from that list and would read as "holds nothing" while it holds the
 * child's exports and automations. An owner that is not installed holds nothing.
 */
export const REPOINT_REQUIRED: ReadonlySet<string> = new Set([
  DEVICE_MANAGER_REPOINT_OWNER,
  'core-blocks',
  'pipeline-analytics',
  'export-hap',
  'export-alexa',
  'export-google',
  'export-onvif',
  'homeassistant-export',
  // Carries an endpoint child's per-device settings onto the node that folds into it.
  'matter-broker',
  // Carries an actuator child's per-device settings onto the container that folds into it.
  'provider-homematic',
])

/**
 * Owners whose references a PHONE merge would strand (planning#1301): two records of one phone
 * become one, and the removed record's app target, automations and notification rules must have
 * moved first. `core-notifier` holds the groups that name the phone; the personal devices hold the
 * mutes, call lists and watches. Judged against the roster, like the fold's owners.
 */
export const PHONE_MERGE_REPOINT_REQUIRED: ReadonlySet<string> = new Set([
  DEVICE_MANAGER_REPOINT_OWNER,
  'core-blocks',
  'pipeline-analytics',
  'core-notifier',
  'provider-personal-devices',
])

export interface ContainerFoldDeps {
  /** The C1 helper, bound to the owners and the settings store. */
  readonly repoint: (input: DeviceRepointInput) => Promise<DeviceRepointReport>
  /** The addon ids installed on the hub (the roster, not the capability list). A failure throws: not known is not none. */
  readonly installedAddons: () => Promise<ReadonlySet<string>>
  /** What names a device, over every owner and device-manager's own lists. */
  readonly usedBy: (deviceId: number) => Promise<DeviceUse>
  /** The names of the settings an integration keeps on a device. A failure throws: not known is not none. */
  readonly settingKeys: (deviceId: number, addonId: string) => Promise<readonly string[]>
}

/**
 * The refusals an owner that becomes ready may end: it is installed but has not registered its hook
 * yet, it answered but could not judge (its template store is not ready, say) or cannot re-point,
 * or it is the integration whose settings of another form are still on the device.
 */
export const WAITS_FOR_OWNER: ReadonlySet<DeviceFormReason['code']> = new Set([
  'owner-not-ready',
  'owner-failed',
  'owner-outdated',
  'settings-held',
])

/** `detail` for a reason: absent when the other side said nothing. */
export function wordsFrom(text: string | null | undefined): { readonly detail?: string } {
  return text === undefined || text === null || text === '' ? {} : { detail: text }
}

/** How `settingsLost` says that the settings could not be listed. */
const UNKNOWN = 'unknown:'

/** Why an apply must not go ahead, from one re-point report. Empty means it may. */
export function refusalsOf(
  report: DeviceRepointReport,
  installed: ReadonlySet<string>,
  required: ReadonlySet<string> = REPOINT_REQUIRED,
): readonly DeviceFormReason[] {
  const out: DeviceFormReason[] = []
  for (const owner of required) {
    if (owner === DEVICE_MANAGER_REPOINT_OWNER || !installed.has(owner)) continue
    if (!report.providers.some((p) => p.addonId === owner)) {
      out.push({ code: 'owner-not-ready', owner })
    }
  }
  for (const entry of report.settingsLost) {
    // Unknown is not nothing (D315).
    if (entry.startsWith(UNKNOWN)) {
      out.push({ code: 'settings-unknown', ...wordsFrom(entry.slice(UNKNOWN.length).trim()) })
    }
  }
  for (const { addonId, read, error } of report.providers) {
    if (read === 'ok' || !required.has(addonId)) continue
    out.push(
      read === 'failed'
        ? { code: 'owner-failed', owner: addonId, ...wordsFrom(error) }
        : { code: 'owner-outdated', owner: addonId },
    )
  }
  for (const { kind, owner, refId, label, outcome, detail } of report.references) {
    if (outcome !== 'cannot-repoint') continue
    out.push({
      code: 'thing-not-taken',
      thing: { kind, owner, refId, label },
      cause: { code: 'owner-refused', owner, ...wordsFrom(detail) },
    })
  }
  return out
}
