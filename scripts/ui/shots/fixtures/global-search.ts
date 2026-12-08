/**
 * The global search over a container and its cover child, with the integration that serves them.
 * Type `tapparella` into the search box (`--step fill:...`). Invented data only.
 */
import { defineFixtures } from './_define'

const ESP = {
  id: 'int_esp',
  addonId: 'provider-esphome',
  name: 'Casa',
  enabled: true,
  processState: 'running',
  info: {},
}

const device = (id: number, name: string, type: string, parentDeviceId: number | null) => ({
  id,
  stableId: `esp-${id}`,
  addonId: 'provider-esphome',
  integrationId: 'int_esp',
  type,
  name,
  location: null,
  disabled: false,
  parentDeviceId,
  role: null,
  online: true,
  probed: true,
  features: [],
  isCamera: false,
  config: {},
  secretConfigPaths: [],
  metadata: {},
})

export default defineFixtures({
  area: 'global-search',
  description: 'Global search: a container ranks after its child; the integration is its own line',
  handlers: {
    'integrations.list': [ESP],
    'integrations.getAvailableTypes': [{ addonId: 'provider-esphome', name: 'ESPHome Native' }],
    'deviceManager.listAll': [
      device(6169, 'tapparella-cucina', 'container', null),
      device(6192, 'Tapparella cucina', 'cover', 6169),
    ],
  },
})
