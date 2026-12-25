/**
 * Every notification target, for a reader that concludes something from one that is NOT there
 * ("gone", "nothing to send to"). The registry knows only the addons that run, so the installed
 * ones come from the roster: one that offers targets and is not running is named in `unreadable`,
 * and so is a roster that cannot be read. What was read is answered all the same.
 */
import {
  instanceSourceOverApi,
  listNotificationTargetsFrom,
  type InstanceApi,
  type NotificationTargetsRead,
} from '@dominevo/types'

const NOTIFICATION_OUTPUT_CAP = 'notification-output'
/** The `unreadable` entry of a roster that did not answer: no addon has this id. */
const ROSTER = 'addon-roster'

/** One installed addon, running or not, as the addon roster lists it. */
export interface RosterEntry {
  readonly manifest: {
    readonly id: string
    readonly capabilities?: readonly unknown[] | undefined
  }
}

export interface RosterApi {
  readonly addons: {
    readonly list: { query(input: Record<string, never>): Promise<readonly RosterEntry[]> }
  }
}

export function declaresCapability(
  capabilities: readonly unknown[] | undefined,
  cap: string,
): boolean {
  return (capabilities ?? []).some(
    (entry) =>
      entry === cap ||
      (typeof entry === 'object' && entry !== null && Reflect.get(entry, 'name') === cap),
  )
}

/** The installed addons whose manifest declares `cap`, running or not. A failed read throws. */
export async function installedHoldersOf(api: RosterApi, cap: string): Promise<readonly string[]> {
  const roster = await api.addons.list.query({})
  return roster
    .filter((item) => declaresCapability(item.manifest.capabilities, cap))
    .map((item) => item.manifest.id)
}

export interface AllNotificationTargetsRead extends NotificationTargetsRead {
  /** The unreadable addons that RUN: they have targets now and did not say which. */
  readonly silent: readonly string[]
}

export async function listAllNotificationTargets(
  api: InstanceApi & RosterApi,
): Promise<AllNotificationTargetsRead> {
  const source = instanceSourceOverApi(api)
  const [running, installed] = await Promise.all([
    source.holders(NOTIFICATION_OUTPUT_CAP),
    installedHoldersOf(api, NOTIFICATION_OUTPUT_CAP).catch((error: unknown) => ({ error })),
  ])
  const declared = 'error' in installed ? [] : installed
  const read = await listNotificationTargetsFrom({
    ...source,
    holders: async () => [...new Set([...running, ...declared])],
    describe: async (addonId) => {
      if (!running.includes(addonId)) throw new Error('the addon is not running')
      return source.describe(addonId)
    },
  })
  const silent = read.unreadable
    .map((entry) => entry.addonId)
    .filter((addonId) => running.includes(addonId))
  if (!('error' in installed)) return { ...read, silent }
  const { error } = installed
  return {
    targets: read.targets,
    silent,
    unreadable: [
      ...read.unreadable,
      { addonId: ROSTER, error: error instanceof Error ? error.message : String(error) },
    ],
  }
}
