/**
 * Camera 101's Recording tab with an `events` band that lists no trigger: the
 * stored shape that looks armed and records nothing. Load before `camera`
 * (`--fixtures camera-recording-unarmed,camera,helpers --route "/devices/101?tab=recording"`:
 * the first area wins).
 */
import { defineFixtures } from './_define'

export default defineFixtures({
  area: 'camera-recording-unarmed',
  description: 'Camera 101 recording settings with a stored events band that has no trigger',
  handlers: {
    'recordingArchive.getDeviceConfig': {
      enabled: true,
      profiles: ['high', 'low'],
      segmentSeconds: 10,
      bands: [
        { days: [0, 1, 2, 3, 4, 5, 6], start: '00:00', end: '23:59', mode: 'events', audio: 'on' },
      ],
      retention: { maxAgeDays: 14 },
    },
  },
})
