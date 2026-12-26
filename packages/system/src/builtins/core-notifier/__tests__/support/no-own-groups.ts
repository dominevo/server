import type { OwnGroupsProvider } from '../../own-groups.js'

const unused = async (): Promise<never> => {
  throw new Error('this spec does not call the methods of a person own groups')
}

/** For the specs of the other methods of the groups cap. */
export const NO_OWN_GROUPS: OwnGroupsProvider = {
  listOwn: unused,
  createOwn: unused,
  updateOwn: unused,
  deleteOwn: unused,
}
