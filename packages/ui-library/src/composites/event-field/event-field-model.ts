/** Which columns the event field draws, in which order, and when a step may be left. */
export type EventOrder = 'device-first' | 'event-first'
export type EventColumnId = 'device' | 'event' | 'options'

export function eventFieldColumnIds(
  order: EventOrder,
  hasOptions: boolean,
): readonly EventColumnId[] {
  const head: readonly EventColumnId[] =
    order === 'device-first' ? ['device', 'event'] : ['event', 'device']
  return hasOptions ? [...head, 'options'] : head
}

export interface LeaveContext {
  readonly deviceId: number | null
  readonly eventChosen: boolean
  /** The event column lists events even with no device (a fleet-wide list). */
  readonly eventsAlways: boolean
}

export function canLeaveColumn(id: EventColumnId, order: EventOrder, ctx: LeaveContext): boolean {
  if (id === 'event') return ctx.eventChosen
  if (id === 'device') {
    return order === 'event-first' || ctx.deviceId !== null || ctx.eventsAlways
  }
  return true
}

/** A narrow layout opens on the last step once a choice is made. */
export function initialEventStep(chosen: boolean, columnCount: number): number {
  return chosen ? columnCount - 1 : 0
}
