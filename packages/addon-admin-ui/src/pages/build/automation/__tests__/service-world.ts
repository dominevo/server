/** An invented service of the sea, declared as an addon would, behind the services door. */
import { defineService, describeService, type ServiceDescriptor } from '@dominevo/types'
import { vi } from 'vitest'

const WHEN = {
  key: 'when',
  label: 'When',
  offer: {
    kind: 'enum' as const,
    values: [
      { value: 'today', label: 'Today' },
      { value: 'tomorrow', label: 'Tomorrow' },
    ],
  },
}

export const TIDES: ServiceDescriptor = describeService(
  defineService({
    id: 'tides',
    name: 'Tides',
    icon: 'cloud-sun',
    item: { noun: 'harbour', owners: ['house', 'person'] },
    staleAfterMs: 900_000,
    values: [
      {
        id: 'sea.level',
        kind: 'number',
        quantity: 'length',
        label: 'Sea level',
        icon: 'gauge',
        args: [WHEN],
      },
      { id: 'boats', kind: 'number', quantity: 'none', label: 'Boats', icon: 'gauge' },
      {
        id: 'rising',
        kind: 'boolean',
        label: 'Rising',
        whenTrue: 'It rises',
        whenFalse: 'It falls',
        icon: 'gauge',
      },
      {
        id: 'moon',
        kind: 'enum',
        label: 'Moon',
        icon: 'gauge',
        values: [
          { value: 'new', label: 'New moon' },
          { value: 'full', label: 'Full moon' },
        ],
      },
      { id: 'note', kind: 'text', label: 'Note', icon: 'gauge' },
    ],
  }),
)

export function valueOf(id: string): ServiceDescriptor['values'][number] {
  const found = TIDES.values.find((value) => value.id === id)
  if (found === undefined) throw new Error(`no value ${id}`)
  return found
}

export const COVE = { id: 'cove', name: 'Blue cove', owner: 'house' }
export const PIER = { id: 'pier', name: 'My pier', owner: 'mine' }

/** The door, answering well; a spec replaces the answer it is about. */
export const door = {
  describe: vi.fn(),
  listItems: vi.fn(),
  read: vi.fn(),
  me: vi.fn(),
}

export function openDoor(): void {
  door.describe
    .mockReset()
    .mockResolvedValue({ services: [TIDES], complete: true, unavailable: [] })
  door.listItems.mockReset().mockResolvedValue({ items: [COVE, PIER] })
  door.read.mockReset().mockResolvedValue({
    answers: [
      {
        value: 2,
        quantity: 'length',
        display: { unit: 'm', precision: null },
        asOfMs: 1,
        freshUntilMs: null,
      },
    ],
  })
  door.me.mockReset().mockResolvedValue({ id: 'anna' })
}

export const doorClient = {
  services: {
    describe: { query: door.describe },
    listItems: { query: door.listItems },
    read: { query: door.read },
  },
  auth: { me: { query: door.me } },
}
