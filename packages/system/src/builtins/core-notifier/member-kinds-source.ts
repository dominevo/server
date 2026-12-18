/**
 * Where the group look reads the kinds of a group's members from.
 *
 * Every OTHER holder is read over the api. core-notifier itself is answered from its own UNWRAPPED
 * provider: the hub routes `listInstances` for core-notifier back into the wrapped provider, whose
 * derive reads the member kinds again, so reading itself over the api never ended. A group cannot
 * contain a group (`refuseNestedGroups`), so the unwrapped read loses no member.
 */
import {
  type IIntegrationInstancesProvider,
  type InstanceApi,
  type InstanceSource,
  instanceSourceOverApi,
  NOTIFIER_GROUP_ADDON_ID,
} from '@dominevo/types'

export function memberKindsSource(
  api: InstanceApi,
  own: IIntegrationInstancesProvider,
): InstanceSource {
  const overApi = instanceSourceOverApi(api)
  return {
    ...overApi,
    listInstances: (addonId) =>
      addonId === NOTIFIER_GROUP_ADDON_ID ? own.listInstances({}) : overApi.listInstances(addonId),
  }
}
