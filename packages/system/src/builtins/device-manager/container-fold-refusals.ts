/**
 * What a container fold needs from outside, whom it must hear from, and the words of a refusal
 * (planning#1204). Shared by the fold, its way back and the phone merge.
 */
import type { DeviceRepointInput, DeviceRepointReport, DeviceUse } from '@dominevo/types'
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

/** The refusal prefix for a child that owns children: removal would cascade to them. */
export const CHILD_HAS_CHILDREN = 'child-has-children'

/** The refusal prefix for a required owner that is installed but has not registered its hook yet. */
export const OWNER_NOT_READY = 'owner-not-ready'

/**
 * The refusal prefix for a required owner that answered `failed` or `cannot`: it is there but could
 * not judge (its template store is not ready, say). Its readiness is the retry, as for `owner-not-ready`.
 */
export const OWNER_FAILED = 'owner-failed'

/** The refusal prefix for per-device settings that could not be listed: unknown is not nothing (D315). */
export const SETTINGS_UNKNOWN = 'settings-unknown'

/**
 * The refusal prefix for a fold on a device that still holds settings made for another form: they
 * would silently apply to this one. The readiness of the integration that returns them is the retry.
 */
export const SETTINGS_HELD = 'settings-held'

/** Why an apply must not go ahead, from one re-point report. Empty means it may. */
export function refusalsOf(
  report: DeviceRepointReport,
  installed: ReadonlySet<string>,
  required: ReadonlySet<string> = REPOINT_REQUIRED,
): readonly string[] {
  const out: string[] = []
  for (const owner of required) {
    if (owner === DEVICE_MANAGER_REPOINT_OWNER || !installed.has(owner)) continue
    if (!report.providers.some((p) => p.addonId === owner)) {
      out.push(
        `${OWNER_NOT_READY}:${owner}: it is installed but has not registered its device-removal-hook yet`,
      )
    }
  }
  for (const entry of report.settingsLost) {
    if (entry.startsWith('unknown:')) {
      out.push(
        `${SETTINGS_UNKNOWN}: the child's per-device settings could not be listed (${entry})`,
      )
    }
  }
  for (const provider of report.providers) {
    if (provider.read !== 'ok' && required.has(provider.addonId)) {
      const why =
        provider.read === 'failed' ? (provider.error ?? 'it failed') : 'it cannot re-point'
      out.push(`${OWNER_FAILED}:${provider.addonId} could not answer (${provider.read}): ${why}`)
    }
  }
  for (const ref of report.references) {
    if (ref.outcome === 'cannot-repoint') {
      out.push(`${ref.owner}: ${ref.label} (${ref.refId}) cannot be re-pointed: ${ref.detail}`)
    }
  }
  return out
}
