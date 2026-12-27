import type { ServiceDeclaration } from '../declaration.js'

export const HOUR_MS = 3_600_000

/** A made-up service with one of everything. */
export const FAKE_SERVICE: ServiceDeclaration = {
  id: 'tides',
  name: 'Tides',
  icon: 'waves',
  feature: 'tides.view',
  item: { noun: 'Beach', owners: ['house', 'person'] },
  staleAfterMs: 6 * HOUR_MS,
  attribution: { short: 'Tables', long: 'Tables of a made-up office', url: 'https://example.com' },
  values: [
    {
      id: 'now.level',
      kind: 'number',
      quantity: 'length',
      label: 'Level now',
      icon: 'waves',
    },
    {
      id: 'day.count',
      kind: 'number',
      quantity: 'none',
      label: 'High tides',
      icon: 'list',
      nature: 'forecast',
      args: [
        {
          key: 'day',
          label: 'Day',
          offer: {
            kind: 'enum',
            values: [
              { value: 'today', label: 'Today' },
              { value: 'tomorrow', label: 'Tomorrow' },
            ],
          },
        },
      ],
    },
    {
      id: 'rising',
      kind: 'boolean',
      label: 'Rising',
      icon: 'trending-up',
      whenTrue: 'the tide is rising',
      whenFalse: 'the tide is falling',
    },
    {
      id: 'phase',
      kind: 'enum',
      label: 'Phase',
      icon: 'moon',
      values: [
        { value: 'spring', label: 'Spring tide' },
        { value: 'neap', label: 'Neap tide' },
      ],
    },
    { id: 'note', kind: 'text', label: 'Note', icon: 'list' },
  ],
  lists: [
    {
      id: 'next',
      label: 'Next tides',
      key: 'id',
      max: 5,
      columns: [
        { id: 'at', kind: 'time', label: 'At' },
        { id: 'level', kind: 'number', quantity: 'length', label: 'Level' },
        { id: 'note', kind: 'text', label: 'Note' },
      ],
    },
  ],
  events: [
    { id: 'turned', label: 'Tide turns', phrase: 'When the tide turns at {item}', icon: 'waves' },
  ],
  actions: [
    {
      id: 'mark',
      label: 'Mark a level',
      phrase: 'Mark {level} at {item}',
      icon: 'plus',
      args: [
        { key: 'level', label: 'Level', offer: { kind: 'number', min: 0, max: 10, unit: 'm' } },
      ],
    },
  ],
}
