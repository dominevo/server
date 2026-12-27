/** Tells the readers of a service that what it knows of an item changed: no value, only a wake-up. */
import { EventCategory, type IEventBus } from '@dominevo/types'
import { randomUUID } from 'node:crypto'

/** `null`: the service has no items, or every item of it changed. */
export type AnnounceServiceChange = (item: string | null) => void

export function serviceChangeAnnouncer(
  eventBus: Pick<IEventBus, 'emit'>,
  addonId: string,
  service: string,
): AnnounceServiceChange {
  return (item) => {
    eventBus.emit({
      id: randomUUID(),
      timestamp: new Date(),
      source: { type: 'addon', id: addonId },
      category: EventCategory.ServiceChanged,
      data: { service, item },
    })
  }
}
