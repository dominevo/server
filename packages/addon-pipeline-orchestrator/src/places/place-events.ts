/** The addon event kinds the places engine emits (planning#946). */
import { defineAddonEvents } from '@dominevo/types'
import { z } from 'zod'

const PlaceEventPayloadSchema = z.object({
  deviceId: z.number(),
  placeId: z.string(),
  placeName: z.string(),
  /** Ms epoch of the fix that decided the crossing. */
  fixAt: z.number(),
})

export const placeEvents = defineAddonEvents({
  'place-entered': {
    label: { key: 'pipeline-orchestrator:events.place-entered', en: 'Entered a place' },
    description: {
      key: 'pipeline-orchestrator:events.place-entered-description',
      en: 'A located device came inside one of the places.',
    },
    group: 'devices',
    payload: PlaceEventPayloadSchema,
  },
  'place-left': {
    label: { key: 'pipeline-orchestrator:events.place-left', en: 'Left a place' },
    description: {
      key: 'pipeline-orchestrator:events.place-left-description',
      en: 'A located device went out of one of the places, or the place was deleted while it was inside.',
    },
    group: 'devices',
    payload: PlaceEventPayloadSchema,
  },
})
