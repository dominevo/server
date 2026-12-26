import type { OwnGroupsProvider } from '../../own-groups.js'
import type { OwnNotifiersProvider } from '../../own-notifiers.js'

const unused = async (): Promise<never> => {
  throw new Error('this spec does not call the methods about own things')
}

/** For the specs of the other methods of the groups cap. */
export const NO_OWN_GROUPS: OwnGroupsProvider & OwnNotifiersProvider = {
  listOwn: unused,
  createOwn: unused,
  updateOwn: unused,
  deleteOwn: unused,
  listOwnNotifiers: unused,
  createOwnNotifier: unused,
  updateOwnNotifier: unused,
  deleteOwnNotifier: unused,
  testOwnNotifier: unused,
}
