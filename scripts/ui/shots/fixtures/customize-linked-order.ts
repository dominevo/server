/**
 * Customize tab of the Driveway camera (101) with an ordered linked set: the camera's own
 * accessory first (no handle), five picks the operator orders, and three linked actions.
 * `/devices/101?tab=customize`. Load alone (`--fixtures customize-linked-order`).
 */
import { defineFixtures } from './_define'
import customizeArea from './customize'

const base = customizeArea.handlers

const PICKS: readonly number[] = [306, 303, 304, 302, 305]
const NAMES: Readonly<Record<number, string>> = {
  302: 'Gate contact',
  303: 'Porch light',
  304: 'Garage lamp',
  305: 'Porch power meter',
  306: 'Porch plug',
  307: 'Front door button',
}
const source = (deviceId: number) => ({
  deviceId,
  name: NAMES[deviceId] ?? `#${String(deviceId)}`,
  health: 'ok',
})

export default defineFixtures({
  area: 'customize-linked-order',
  description:
    'Customize tab of a camera with five ordered linked devices and three linked actions',
  handlers: {
    ...base,
    'actions.getLinks': (i: { deviceId?: number }) => ({
      deviceId: i.deviceId ?? 0,
      actionIds:
        i.deviceId === 101
          ? ['internal:feed-dog', 'provider-homeassistant:movie-night', 'internal:night-lock']
          : [],
      notificationHiddenActionIds: [],
      updatedAt: 1,
    }),
    'deviceExtension.listSlots': (i: { deviceId: number }) => [
      {
        state: 'ok',
        slotRef: 'device-manager:linked-devices',
        slot: 'linked-devices',
        authority: 'device-manager:_linkedDeviceIds',
        activation: null,
        updatedAt: 1,
        value: {
          slot: 'linked-devices',
          deviceIds: i.deviceId === 101 ? PICKS : [],
          trackedDeviceIds: [],
        },
        sources: i.deviceId === 101 ? PICKS.map(source) : [],
        impliedSources: i.deviceId === 101 ? [source(307)] : [],
      },
    ],
  },
})
