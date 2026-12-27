/** What the Notification Center asks the hub's `services` door, as the owner of a rule. */
import type {
  AddonApi,
  ServiceCheckDoor,
  ServiceValueAnswer,
  ServiceValueRef,
} from '@dominevo/types'

export interface NcServicesDoor extends ServiceCheckDoor {
  /** One answer per ref. No owner = the house's items alone. Rejects when it could not ask. */
  readonly read: (
    ownerUserId: string | undefined,
    refs: readonly ServiceValueRef[],
  ) => Promise<readonly ServiceValueAnswer[]>
}

export function servicesDoorOver(api: Pick<AddonApi, 'services'>): NcServicesDoor {
  const { services } = api
  return {
    describe: () => services.describe.query({}),
    listItems: (service) => services.listItems.query({ service }),
    read: async (userId, refs) => {
      const asked = [...refs]
      const { answers } =
        userId === undefined
          ? await services.read.query({ refs: asked })
          : await services.readForOwner.query({ userId, refs: asked })
      return answers
    },
  }
}
