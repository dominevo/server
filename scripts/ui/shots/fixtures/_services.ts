/**
 * Two invented services behind the `services` door, a forecast and an agenda, with every way a
 * condition on one can fail to be known. Used by the areas that draw a service condition.
 */
import { defineService } from '../../../../packages/types/src/service/declaration.ts'
import { describeService } from '../../../../packages/types/src/service/describe.ts'
import type { ServiceValueRef } from '../../../../packages/types/src/service/refs.ts'
import { NOW } from './_time'

const WHEN = {
  key: 'when',
  label: 'When',
  offer: {
    kind: 'enum' as const,
    values: [
      { value: 'next-3-hours', label: 'Next 3 hours' },
      { value: 'today', label: 'Today' },
      { value: 'tomorrow', label: 'Tomorrow' },
    ],
  },
}

const FORECAST = defineService({
  id: 'weather',
  name: 'Weather',
  icon: 'cloud-sun',
  item: { noun: 'place', owners: ['house', 'person'] },
  staleAfterMs: 21_600_000,
  values: [
    {
      id: 'now.temperature',
      kind: 'number',
      quantity: 'temperature',
      label: 'Temperature now',
      icon: 'thermometer',
    },
    {
      id: 'now.condition',
      kind: 'enum',
      label: 'Sky now',
      icon: 'cloud-sun',
      values: [
        { value: 'clear', label: 'Clear' },
        { value: 'rain', label: 'Rain' },
      ],
    },
    {
      id: 'rain.chance',
      kind: 'number',
      quantity: 'percentage',
      nature: 'forecast',
      label: 'Chance of rain',
      icon: 'umbrella',
      args: [WHEN],
    },
  ],
})

const AGENDA = defineService({
  id: 'calendars',
  name: 'Calendars',
  icon: 'calendar',
  item: { noun: 'calendar', owners: ['house'], all: true },
  staleAfterMs: 900_000,
  values: [
    {
      id: 'event.now',
      kind: 'boolean',
      label: 'An event is on',
      whenTrue: 'Yes, now',
      whenFalse: 'No',
      icon: 'calendar-clock',
    },
  ],
})

function answerOf(ref: ServiceValueRef): Record<string, unknown> {
  const known = (value: number | boolean | string, quantity: string | null, unit: string) => ({
    value,
    quantity,
    display: { unit, precision: null },
    asOfMs: NOW,
    freshUntilMs: null,
  })
  if (ref.item === 'gone') {
    return {
      value: null,
      quantity: null,
      display: null,
      asOfMs: null,
      freshUntilMs: null,
      reason: 'item-removed',
    }
  }
  if (ref.value === 'rain.chance') return known(70, 'percentage', '%')
  if (ref.value === 'now.temperature') {
    return {
      value: null,
      quantity: 'temperature',
      display: null,
      asOfMs: null,
      freshUntilMs: null,
      reason: 'expired',
    }
  }
  return ref.value === 'now.condition' ? known('rain', null, '') : known(false, null, '')
}

export const serviceHandlers: Readonly<Record<string, unknown>> = {
  'services.describe': {
    services: [describeService(FORECAST), describeService(AGENDA)],
    complete: true,
    unavailable: [],
  },
  'services.listItems': (input: { service: string }) => ({
    items:
      input.service === 'weather'
        ? [
            { id: 'lake', name: 'Lake cabin', owner: 'house' },
            { id: 'hill', name: 'Hill cabin', owner: 'house' },
          ]
        : [{ id: 'waste', name: 'Waste', owner: 'house' }],
  }),
  'services.read': (input: { refs: ServiceValueRef[] }) => ({ answers: input.refs.map(answerOf) }),
}
