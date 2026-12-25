/**
 * The hub as {@link listAllNotificationTargets} asks it: the roster of installed addons, the
 * registry of running ones, and the targets of each. A spec stops an addon, it does not say what
 * the read answers.
 */
import {
  instanceApiOverTargets,
  TARGET_OWNER_KEY,
  type InstanceApi,
  type NotificationTargetRef,
} from '@dominevo/types'
import {
  listAllNotificationTargets,
  type AllNotificationTargetsRead,
  type RosterApi,
} from '../all-notification-targets.js'

export interface TargetsHub {
  readonly api: InstanceApi & RosterApi
  readonly read: () => Promise<AllNotificationTargetsRead>
  targets: readonly NotificationTargetRef[]
  /** Addons that are installed and not running. */
  stopped: readonly string[]
  /** Addons that run and do not answer. */
  silent: readonly string[]
  failRoster: boolean
}

export function targetsHub(targets: readonly NotificationTargetRef[]): TargetsHub {
  const holders = (): string[] => [
    ...new Set([...hub.targets.map((target) => target.addonId), ...hub.silent, ...hub.stopped]),
  ]
  const over = instanceApiOverTargets(() =>
    hub.targets.map(({ ownerUserId, ...target }) => ({
      ...target,
      config: ownerUserId === undefined ? {} : { [TARGET_OWNER_KEY]: ownerUserId },
    })),
  )
  const answering = (addonId: string): void => {
    if (hub.stopped.includes(addonId) || hub.silent.includes(addonId)) {
      throw new Error(`${addonId} does not answer`)
    }
  }
  const api: InstanceApi & RosterApi = {
    addons: {
      list: {
        query: async () => {
          if (hub.failRoster) throw new Error('the roster is down')
          return [
            ...holders().map((id) => ({
              manifest: { id, capabilities: [{ name: 'notification-output' }] },
            })),
            { manifest: { id: 'other', capabilities: ['broker'] } },
            { manifest: { id: 'bare' } },
          ]
        },
      },
    },
    capabilities: {
      getCapability: {
        query: async () => ({ providers: holders().filter((id) => !hub.stopped.includes(id)) }),
      },
    },
    integrationInstances: {
      describe: {
        query: async (input) => {
          answering(input.addonId)
          return over.integrationInstances.describe.query(input)
        },
      },
      listInstances: {
        query: async (input) => {
          answering(input.addonId)
          return over.integrationInstances.listInstances.query(input)
        },
      },
    },
  }
  const hub: TargetsHub = {
    api,
    read: () => listAllNotificationTargets(api),
    targets,
    stopped: [],
    silent: [],
    failRoster: false,
  }
  return hub
}
