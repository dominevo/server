/** Who is asking, which services and items are theirs to read, and which actions theirs to run. */
import {
  forbiddenError,
  type CapCaller,
  type ServiceAction,
  type ServiceDeclaration,
  type ServiceItem,
  type ServiceSourceItems,
  type SourceServiceItem,
} from '@dominevo/types'

/** The house (an addon's own call, or an administrator's token) or one signed-in person. */
export interface Reader {
  /** Whose own items they reach; `null` = nobody's, the house's alone. */
  readonly userId: string | null
  /** The account behind the call, for the log; `null` for an addon's own, which runs nothing. */
  readonly account: string | null
  readonly isAdministrator: boolean
  readonly holds: (feature: string) => boolean
}

export const THE_HOUSE: Reader = {
  userId: null,
  account: null,
  isAdministrator: false,
  holds: () => true,
}

/**
 * A phone or watch credential, a share link and a token that is nobody are refused whatever they
 * ask: what they may show of a service reaches them through the hub's own widget reads. A token
 * with an administrator's rights is not that person, so it has no items of its own.
 */
export function readerOf(caller: CapCaller | undefined): Reader {
  if (caller === undefined) return THE_HOUSE
  if (caller.userId === '') throw forbiddenError('sign in first')
  if (caller.deviceBinding !== undefined) {
    throw forbiddenError('a device credential does not reach the services')
  }
  if (caller.shareView === true) throw forbiddenError('a share link does not reach the services')
  const account = caller.userId
  if (caller.isAdmin) {
    const isPerson = caller.interactive === true && caller.viaToken !== true
    return { userId: isPerson ? account : null, account, isAdministrator: true, holds: () => true }
  }
  const { features } = caller
  if (features === undefined || caller.viaToken === true) {
    throw forbiddenError('only a signed-in person reaches the services')
  }
  return {
    userId: account,
    account,
    isAdministrator: false,
    holds: (feature) => features.includes(feature),
  }
}

/** An account of the hub, with the features it holds now. */
export interface OwnerAccount {
  readonly id: string
  readonly disabled: boolean
  readonly holds: (feature: string) => boolean
}

/** That person as a reader, with the features they hold now; it runs nothing. */
export function readerOfOwner({ id, holds }: OwnerAccount): Reader {
  return { userId: id, account: null, isAdministrator: false, holds }
}

export function mayUse(service: ServiceDeclaration, reader: Reader): boolean {
  return service.feature === undefined || reader.holds(service.feature)
}

/** Is there an item they may run it on? What the hub offers them; {@link mayRun} decides. */
export function couldRun(
  service: ServiceDeclaration,
  action: ServiceAction,
  reader: Reader,
): boolean {
  return mayRun(action, service.item?.owners.includes('person') === true, reader)
}

/**
 * May they run it? An administrator runs everything they see. Anybody else needs the feature the
 * action names, and without one it must be an item of their own.
 */
export function mayRun(action: ServiceAction, isTheirOwn: boolean, reader: Reader): boolean {
  if (reader.account === null) return false
  if (reader.isAdministrator) return true
  if (action.adminOnly === true) return false
  return action.feature === undefined ? isTheirOwn : reader.holds(action.feature)
}

function isTheirs(ownerUserId: string | null, reader: Reader): boolean {
  return ownerUserId === null || ownerUserId === reader.userId
}

/** The items this reader may see. One of somebody else, answered by mistake, stops here. */
export function visibleItems(
  read: ServiceSourceItems,
  reader: Reader,
): readonly SourceServiceItem[] {
  return read.items.filter((item) => isTheirs(item.ownerUserId, reader))
}

export function isOwnItem(
  item: string | undefined,
  read: ServiceSourceItems,
  reader: Reader,
): boolean {
  return read.items.some(
    ({ id, ownerUserId }) => id === item && ownerUserId !== null && ownerUserId === reader.userId,
  )
}

export function shownItem(item: SourceServiceItem): ServiceItem {
  return {
    id: item.id,
    name: item.name,
    owner: item.ownerUserId === null ? 'house' : 'mine',
    ...(item.timeZone === undefined ? {} : { timeZone: item.timeZone }),
  }
}

export type ItemVerdict = 'visible' | 'not-visible' | 'item-removed' | 'no-binding'

/**
 * May this reader name `item`? Somebody else's item and one that never was get one answer; a
 * removed one says so only to those who could see it.
 */
export function judgeItem(
  service: ServiceDeclaration,
  item: string | undefined,
  read: ServiceSourceItems,
  reader: Reader,
): ItemVerdict {
  if (service.item === undefined) return item === undefined ? 'visible' : 'no-binding'
  if (item === undefined) return service.item.all === true ? 'visible' : 'no-binding'
  if (visibleItems(read, reader).some((candidate) => candidate.id === item)) return 'visible'
  const removed = read.removed.some(
    (gone) => gone.id === item && isTheirs(gone.ownerUserId, reader),
  )
  return removed ? 'item-removed' : 'not-visible'
}
