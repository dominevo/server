/**
 * Every notification target, with the addons that could not say theirs. The registry knows only the
 * addons that run: an installed one that is not running is asked for through the roster, so its
 * target reads as "not seen", never as "gone".
 */
import {
  instanceSourceOverApi,
  listNotificationTargetsFrom,
  type InstanceApi,
  type NotificationTargetsRead,
} from '@dominevo/types'

const OUTPUT_CAP = 'notification-output'
/** What the app on a phone calls about its own device: who offers it holds the phones. */
const PHONES_CAP = 'personal-device-app'
/** The `unreadable` entry of a roster that did not answer: no addon has this id. */
const ROSTER = 'addon-roster'

export interface RosterApi {
  readonly addons: {
    readonly list: {
      query(input: Record<string, never>): Promise<
        readonly {
          readonly manifest: {
            readonly id: string
            readonly capabilities?: readonly unknown[] | undefined
          }
        }[]
      >
    }
  }
}

function offers(capabilities: readonly unknown[] | undefined, cap: string): boolean {
  return (capabilities ?? []).some(
    (entry) =>
      entry === cap ||
      (typeof entry === 'object' && entry !== null && Reflect.get(entry, 'name') === cap),
  )
}

export interface AllTargetsRead extends NotificationTargetsRead {
  /** Those of `unreadable` that hold phones with the app, or may: who is not in the roster may. */
  readonly unreadPhones: NotificationTargetsRead['unreadable']
}

export async function readAllTargets(api: InstanceApi & RosterApi): Promise<AllTargetsRead> {
  const source = instanceSourceOverApi(api)
  let rosterError: string | null = null
  let installed: readonly string[] = []
  let withoutPhones: ReadonlySet<string> = new Set()
  try {
    const holders = (await api.addons.list.query({})).filter(({ manifest }) =>
      offers(manifest.capabilities, OUTPUT_CAP),
    )
    installed = holders.map(({ manifest }) => manifest.id)
    withoutPhones = new Set(
      holders
        .filter(({ manifest }) => !offers(manifest.capabilities, PHONES_CAP))
        .map(({ manifest }) => manifest.id),
    )
  } catch (error: unknown) {
    rosterError = String(error)
  }
  const running = await source.holders(OUTPUT_CAP)
  const read = await listNotificationTargetsFrom({
    ...source,
    holders: async () => [...new Set([...running, ...installed])],
    describe: async (addonId) => {
      if (!running.includes(addonId)) throw new Error('the addon is not running')
      return source.describe(addonId)
    },
  })
  const unreadable =
    rosterError === null
      ? read.unreadable
      : [...read.unreadable, { addonId: ROSTER, error: rosterError }]
  return {
    targets: read.targets,
    unreadable,
    unreadPhones: unreadable.filter(({ addonId }) => !withoutPhones.has(addonId)),
  }
}
