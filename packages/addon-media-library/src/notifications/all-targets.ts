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

function offersTargets(capabilities: readonly unknown[] | undefined): boolean {
  return (capabilities ?? []).some(
    (entry) =>
      entry === OUTPUT_CAP ||
      (typeof entry === 'object' && entry !== null && Reflect.get(entry, 'name') === OUTPUT_CAP),
  )
}

export async function readAllTargets(
  api: InstanceApi & RosterApi,
): Promise<NotificationTargetsRead> {
  const source = instanceSourceOverApi(api)
  let rosterError: string | null = null
  let installed: readonly string[] = []
  try {
    installed = (await api.addons.list.query({}))
      .filter(({ manifest }) => offersTargets(manifest.capabilities))
      .map(({ manifest }) => manifest.id)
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
  return rosterError === null
    ? read
    : { ...read, unreadable: [...read.unreadable, { addonId: ROSTER, error: rosterError }] }
}
