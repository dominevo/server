/**
 * The dashboards of the hub: the caps `dashboards` and `sharing`, and its users, behind the port of the app.
 *
 * What changes something is sent now or not at all: a save asked while the hub is away must not run
 * when it is back, over what somebody else saved meanwhile.
 */
import type { System } from '@dominevo/sdk'
import type { ShareResource } from '@dominevo/types'
import type { DashboardGrant, DashboardsPort } from './port'
import type { SendNow } from './send-over'

export type HubClient = Pick<System['trpcClient'], 'dashboards' | 'sharing' | 'userManagement'>

const shared = (id: string): ShareResource => ({ kind: 'dashboard', id })

/**
 * `client` is asked for at every call: signing in again replaces it. `sendNow` is over the connection
 * of the app the port is made for.
 */
export function createHubPort(client: () => HubClient, sendNow: SendNow): DashboardsPort {
  return {
    list: () => client().dashboards.list.query({}),

    get: (id) => client().dashboards.get.query({ id }),

    create: (content) =>
      sendNow((signal) => client().dashboards.create.mutate({ content }, { signal })),

    update: (update) =>
      sendNow((signal) => client().dashboards.update.mutate({ ...update }, { signal })),

    duplicate: (copy) =>
      sendNow((signal) => client().dashboards.duplicate.mutate({ ...copy }, { signal })),

    delete: (id) => sendNow((signal) => client().dashboards.delete.mutate({ id }, { signal })),

    share: async ({ id, userId, level }) => {
      const input = { resource: shared(id), userId, level }
      const { grantedBy, grantedAt } = await sendNow((signal) =>
        client().sharing.grant.mutate(input, { signal }),
      )
      return { userId, level, grantedBy, grantedAt }
    },

    unshare: ({ id, userId }) =>
      sendNow((signal) =>
        client().sharing.revoke.mutate({ resource: shared(id), userId }, { signal }),
      ),

    listGrants: async (id) => {
      const grants = await client().sharing.listGrants.query({ resource: shared(id) })
      // A grant without a level opens no dashboard.
      return grants.flatMap(({ userId, level, grantedBy, grantedAt }): DashboardGrant[] =>
        level === undefined ? [] : [{ userId, level, grantedBy, grantedAt }],
      )
    },

    judgeConditions: (conditions) =>
      client().dashboards.judgeConditions.query({ conditions: [...conditions] }),

    listPeople: (id) => client().dashboards.listPeople.query({ id }),

    listEverybody: async () => {
      const users = await client().userManagement.listUsers.query()
      return users.map(({ id, username, displayName }) => ({
        userId: id,
        displayName: displayName?.trim() || username,
        isOwner: false,
      }))
    },
  }
}
