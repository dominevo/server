/** Media has one `notification-source`: the ready rules and the release rules behind one door. */
import type { INotificationSourceProvider } from '@dominevo/types'
import { releaseKindOf } from './releases/release-kinds.js'
import { releaseRuleRef } from './releases/release-store.js'

export function mediaRuleSource(
  ready: INotificationSourceProvider,
  releases: INotificationSourceProvider,
): INotificationSourceProvider {
  const ofRule = (id: string): INotificationSourceProvider =>
    releaseRuleRef(id) === null ? ready : releases
  return {
    listKinds: async (input) => [
      ...(await ready.listKinds(input)),
      ...(await releases.listKinds(input)),
    ],
    listRules: async (input) => {
      const lists = [await ready.listRules(input), await releases.listRules(input)]
      const unreadable = lists.flatMap((list) => list.unreadable ?? [])
      return {
        rules: lists.flatMap((list) => list.rules),
        ...(unreadable.length > 0 ? { unreadable } : {}),
      }
    },
    saveRule: (input) => (releaseKindOf(input.kindId) === null ? ready : releases).saveRule(input),
    setRuleEnabled: (input) => ofRule(input.id).setRuleEnabled(input),
    deleteRule: (input) => ofRule(input.id).deleteRule(input),
    testRule: (input) => (releaseKindOf(input.kindId) === null ? ready : releases).testRule(input),
    removeUser: async (input) => {
      await ready.removeUser(input)
      return releases.removeUser(input)
    },
  }
}
