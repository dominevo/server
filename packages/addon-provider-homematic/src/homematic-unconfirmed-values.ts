import type { ValueConfirmedEvent, ValueUnreadEvent } from 'nodehomematic'

/** The interface part (`<central>-<interface>`) at the head of a data-point id. */
export function interfaceIdOf(dataPointId: string): string {
  return dataPointId.split(':')[0] ?? ''
}

/**
 * The values the library still holds although nobody can say whether they are true: the CCU only
 * sends them, so after a lost link they cannot be read again (`valueUnread` with `kept: true`).
 * `HmDataPoint.value` keeps returning the old one, so it has to be remembered here.
 *
 * A value leaves the list when the CCU tells it, changed or not, when its device is removed, and when its interface
 * is lost again: the library then says anew what it could not read.
 */
export class HmUnconfirmedValues {
  /** Data-point id to the address of its device. */
  readonly #kept = new Map<string, string>()

  has(dataPointId: string): boolean {
    return this.#kept.has(dataPointId)
  }

  /** A value that was not kept reads `null`: it needs no entry. */
  unread(event: Pick<ValueUnreadEvent, 'dpId' | 'device' | 'kept'>): void {
    if (event.kept) this.#kept.set(event.dpId, event.device)
    else this.#kept.delete(event.dpId)
  }

  /** The value is known again: a new one (`valueChanged`) or the same (`valueConfirmed`). */
  told(event: Pick<ValueConfirmedEvent, 'dpId'>): void {
    this.#kept.delete(event.dpId)
  }

  forgetDevice(address: string): void {
    this.#forget((_id, device) => device === address)
  }

  forgetInterface(interfaceId: string): void {
    const wanted = interfaceId.toLowerCase()
    this.#forget((id) => interfaceIdOf(id).toLowerCase() === wanted)
  }

  clear(): void {
    this.#kept.clear()
  }

  #forget(matches: (dataPointId: string, device: string) => boolean): void {
    for (const [id, device] of [...this.#kept]) if (matches(id, device)) this.#kept.delete(id)
  }
}
